"""Run the pinned PPE model on live camera frames and record zone-aware violations."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import logging
import os
import threading
import time
import uuid

import cv2
from sqlalchemy import select

from ..db import SessionLocal
from ..models import (
    Alert,
    Camera,
    DetectionEvent,
    Location,
    Organization,
    PPEType,
    SafetyRule,
    Violation,
)
from .ai_detector import EVIDENCE_DIR, SUPPORTED_PPE_CODES, ai_engine
from .event_bus import event_bus
from .stream_manager import stream_manager

logger = logging.getLogger(__name__)

INFERENCE_INTERVAL_SECONDS = 2.0
DETECTION_LOG_INTERVAL_SECONDS = 10.0
DEFAULT_COOLDOWN_SECONDS = 180
MODEL_ID = "infra-intelligence/ppe-rfdetr-small"

_guard = threading.Lock()
_inference_inflight: set[int] = set()
_last_inference_at: dict[int, float] = {}
_last_detection_log_at: dict[int, float] = {}
_rtsp_workers: dict[int, threading.Event] = {}
_inference_executor = ThreadPoolExecutor(
    max_workers=max(2, min(4, os.cpu_count() or 2)),
    thread_name_prefix="ppe-infer",
)


def note_frame(camera_id: int, jpeg_bytes: bytes) -> None:
    """Store a JPEG frame and schedule PPE inference without blocking the caller."""
    stream_manager.update_camera_frame(camera_id, jpeg_bytes)
    schedule_inference(camera_id)


def schedule_inference(camera_id: int) -> None:
    """Queue one bounded inference job per camera, throttled to INFERENCE_INTERVAL_SECONDS."""
    now = time.time()
    with _guard:
        if camera_id in _inference_inflight:
            return
        if now - _last_inference_at.get(camera_id, 0) < INFERENCE_INTERVAL_SECONDS:
            return
        _inference_inflight.add(camera_id)
    try:
        _inference_executor.submit(_infer_camera, camera_id)
    except RuntimeError:
        with _guard:
            _inference_inflight.discard(camera_id)


def clear_camera_state(camera_id: int) -> None:
    """Clean per-camera throttling maps on disconnect or deletion."""
    with _guard:
        _last_inference_at.pop(camera_id, None)
        _last_detection_log_at.pop(camera_id, None)


def stop_all_rtsp_workers() -> None:
    """Stop all active RTSP capture threads cleanly during shutdown."""
    with _guard:
        events = list(_rtsp_workers.values())
        _rtsp_workers.clear()
    for ev in events:
        ev.set()


def shutdown_inference_executor() -> None:
    """Gracefully stop background RTSP workers and inference pool."""
    stop_all_rtsp_workers()
    _inference_executor.shutdown(wait=False, cancel_futures=True)


def start_rtsp_worker(camera_id: int, rtsp_url: str) -> None:
    """Start a continuous background RTSP capture loop for an IP camera."""
    stop_rtsp_worker(camera_id)
    stop_event = threading.Event()
    with _guard:
        _rtsp_workers[camera_id] = stop_event
    threading.Thread(
        target=_rtsp_loop,
        args=(camera_id, rtsp_url, stop_event),
        name=f"rtsp-worker-{camera_id}",
        daemon=True,
    ).start()


def stop_rtsp_worker(camera_id: int) -> None:
    """Signal any running RTSP capture loop for this camera to stop."""
    with _guard:
        ev = _rtsp_workers.pop(camera_id, None)
    if ev is not None:
        ev.set()


def is_rtsp_worker_running(camera_id: int) -> bool:
    with _guard:
        ev = _rtsp_workers.get(camera_id)
        return ev is not None and not ev.is_set()


def _set_camera_status_db(camera_id: int, status_val: str) -> None:
    try:
        with SessionLocal() as db:
            cam = db.get(Camera, camera_id)
            if cam and cam.status != status_val:
                cam.status = status_val
                db.commit()
                event_bus.publish(
                    cam.organization_id,
                    "camera.status",
                    {"camera_id": cam.id, "status": status_val, "name": cam.name},
                )
    except Exception:
        logger.exception("Failed updating DB status for camera %s", camera_id)


def _rtsp_loop(camera_id: int, rtsp_url: str, stop_event: threading.Event) -> None:
    """Continuously read frames from an RTSP/IP stream until stopped."""
    cap = None
    consecutive_failures = 0
    try:
        while not stop_event.is_set():
            if cap is None or not cap.isOpened():
                cap = cv2.VideoCapture()
                opened = cap.open(
                    rtsp_url,
                    cv2.CAP_FFMPEG,
                    [
                        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,
                        4000,
                        cv2.CAP_PROP_READ_TIMEOUT_MSEC,
                        4000,
                    ],
                )
                if not opened or not cap.isOpened():
                    cap.release()
                    cap = None
                    consecutive_failures += 1
                    stream_manager.set_analysis(
                        camera_id,
                        _empty_snapshot(
                            "Could not open RTSP stream. Retrying...",
                            error="rtsp_open_failed",
                        ),
                    )
                    _set_camera_status_db(camera_id, "offline")
                    if stop_event.wait(3.0):
                        break
                    continue

            ok, frame = cap.read()
            if not ok or frame is None:
                consecutive_failures += 1
                if consecutive_failures >= 3:
                    stream_manager.set_analysis(
                        camera_id,
                        _empty_snapshot(
                            "RTSP camera stopped returning frames. Reconnecting...",
                            error="no_frame",
                        ),
                    )
                    _set_camera_status_db(camera_id, "offline")
                    cap.release()
                    cap = None
                    if stop_event.wait(2.5):
                        break
                else:
                    if stop_event.wait(0.5):
                        break
                continue

            consecutive_failures = 0
            _set_camera_status_db(camera_id, "online")
            encoded, buffer = cv2.imencode(
                ".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80]
            )
            if encoded:
                note_frame(camera_id, buffer.tobytes())

            # Sample RTSP at ~2 FPS to keep CPU usage bounded
            if stop_event.wait(0.5):
                break
    except Exception as exc:
        logger.warning(
            "RTSP worker error for camera %s (%s).",
            camera_id,
            type(exc).__name__,
        )
        stream_manager.set_analysis(
            camera_id,
            _empty_snapshot("RTSP stream error.", error="rtsp_worker_error"),
        )
        _set_camera_status_db(camera_id, "offline")
    finally:
        if cap is not None:
            cap.release()
        with _guard:
            if _rtsp_workers.get(camera_id) is stop_event:
                _rtsp_workers.pop(camera_id, None)


def _load_camera_zone_policy(camera_id: int) -> dict | None:
    """Load camera, zone name, required PPE severities, and org cooldown from DB."""
    with SessionLocal() as db:
        cam = db.get(Camera, camera_id)
        if not cam:
            return None

        org = db.get(Organization, cam.organization_id)
        cooldown_seconds = (
            org.alert_cooldown_seconds
            if org and org.alert_cooldown_seconds is not None
            else DEFAULT_COOLDOWN_SECONDS
        )

        zone_name = None
        required_ppe: dict[str, tuple[int, str]] = {}
        if cam.location_id:
            loc = db.get(Location, cam.location_id)
            zone_name = loc.name if loc else None
            rows = db.execute(
                select(SafetyRule, PPEType)
                .join(PPEType, SafetyRule.ppe_type_id == PPEType.id)
                .where(
                    SafetyRule.location_id == cam.location_id,
                    SafetyRule.enabled.is_(True),
                    SafetyRule.requirement == "required",
                )
            ).all()
            for rule, ppe in rows:
                if ppe.code in SUPPORTED_PPE_CODES:
                    required_ppe[ppe.code] = (ppe.id, rule.severity)

        return {
            "camera_id": cam.id,
            "organization_id": cam.organization_id,
            "location_id": cam.location_id,
            "zone_name": zone_name,
            "confidence_threshold": cam.confidence_threshold,
            "required_ppe": required_ppe,
            "cooldown_seconds": max(5, int(cooldown_seconds)),
        }


def _infer_camera(camera_id: int) -> None:
    try:
        frame = stream_manager.get_camera_frame(camera_id)
        if not frame:
            return

        policy = _load_camera_zone_policy(camera_id)
        if not policy:
            return

        rgb_image = ai_engine._decode_image(frame)
        required_codes = set(policy["required_ppe"].keys())
        frame_result = ai_engine._analyze_frame(
            rgb_image,
            required_ppe=required_codes,
            confidence_threshold=policy["confidence_threshold"],
        )
        snapshot = _snapshot_from_frame(
            frame_result,
            zone_name=policy["zone_name"],
            required_codes=sorted(required_codes),
        )
        stream_manager.set_analysis(camera_id, snapshot)

        _persist_detection_and_violations(policy, rgb_image, frame_result)
    except Exception as exc:
        logger.exception("Live PPE inference failed for camera %s", camera_id)
        stream_manager.set_analysis(
            camera_id,
            _empty_snapshot("PPE inference failed.", error=str(exc)),
        )
    finally:
        with _guard:
            _inference_inflight.discard(camera_id)
            _last_inference_at[camera_id] = time.time()


def inference_running(camera_id: int) -> bool:
    with _guard:
        return camera_id in _inference_inflight or camera_id in _rtsp_workers


def _snapshot_from_frame(
    frame_result: dict,
    *,
    zone_name: str | None = None,
    required_codes: list[str] | None = None,
) -> dict:
    workers = frame_result["workers"]
    required_set = set(required_codes or [])
    helmet_on = sum(1 for w in workers if w["helmet_status"] == "on")
    helmet_off = sum(1 for w in workers if w["helmet_status"] == "off")
    helmet_unknown = sum(1 for w in workers if w["helmet_status"] == "unknown")
    vest_on = sum(1 for w in workers if w["vest_status"] == "on")
    vest_off = sum(1 for w in workers if w["vest_status"] == "off")

    compliant_count = sum(1 for w in workers if w["compliance_status"] == "compliant")
    non_compliant_count = sum(1 for w in workers if w["compliance_status"] == "non_compliant")
    judged = compliant_count + non_compliant_count
    compliance = round(compliant_count / judged * 100) if judged else 100

    detections = []
    for worker in workers:
        missing_items = [m["item"] for m in worker["missing_ppe"]]
        status = worker["compliance_status"]
        conf = worker["confidence"]
        if missing_items:
            conf = max((m["confidence"] or 0) for m in worker["missing_ppe"]) or conf
        elif worker["helmet_confidence"]:
            conf = worker["helmet_confidence"]

        detections.append({
            "tracking_id": worker["worker_index"],
            "status": status,
            "confidence": conf,
            "missing_item": ", ".join(missing_items) if missing_items else None,
            "missing_items": missing_items,
            "helmet_status": worker["helmet_status"],
            "vest_status": worker["vest_status"],
            "box": {
                "x": worker["box"]["x"],
                "y": worker["box"]["y"],
                "width": worker["box"]["w"],
                "height": worker["box"]["h"],
            },
        })

    if not workers:
        summary = "No people detected in the latest frame."
    elif not required_set:
        summary = f"{len(workers)} person(s) detected. No PPE required in {zone_name or 'unassigned zone'}."
    else:
        summary = (
            f"{len(workers)} person(s) in {zone_name or 'zone'}: "
            f"{compliant_count} compliant, {non_compliant_count} violation(s)."
        )

    return {
        "model": MODEL_ID,
        "zone_name": zone_name,
        "required_ppe": sorted(required_set),
        "width": frame_result["width"],
        "height": frame_result["height"],
        "people_count": len(workers),
        "compliant_count": compliant_count,
        "non_compliant_count": non_compliant_count,
        "helmets_on": helmet_on,
        "helmets_off": helmet_off,
        "helmets_unknown": helmet_unknown,
        "vests_on": vest_on,
        "vests_off": vest_off,
        "compliance_pct": compliance,
        "summary": summary,
        "detections": detections,
        "error": None,
        "analyzed_at": datetime.now(timezone.utc).isoformat(),
    }


def _empty_snapshot(message: str, error: str | None = None) -> dict:
    return {
        "model": MODEL_ID,
        "zone_name": None,
        "required_ppe": [],
        "width": None,
        "height": None,
        "people_count": 0,
        "compliant_count": 0,
        "non_compliant_count": 0,
        "helmets_on": 0,
        "helmets_off": 0,
        "helmets_unknown": 0,
        "vests_on": 0,
        "vests_off": 0,
        "compliance_pct": 100,
        "summary": message,
        "detections": [],
        "error": error,
        "analyzed_at": None,
    }


def _persist_detection_and_violations(policy: dict, rgb_image, frame_result: dict) -> None:
    """Log detection telemetry and persist zone-enforced violations with cooldown."""
    workers = frame_result["workers"]
    if not workers:
        return

    camera_id = policy["camera_id"]
    org_id = policy["organization_id"]
    location_id = policy["location_id"]
    required_ppe = policy["required_ppe"]
    cooldown = timedelta(seconds=policy["cooldown_seconds"])

    # Collect missing required PPE grouped by PPE code
    offenders_by_code: dict[str, list[tuple[dict, dict]]] = {}
    for worker in workers:
        for missing in worker["missing_ppe"]:
            code = missing["code"]
            if code in required_ppe:
                offenders_by_code.setdefault(code, []).append((worker, missing))

    now_ts = time.time()
    with _guard:
        last_log = _last_detection_log_at.get(camera_id, 0)
        should_log_event = bool(offenders_by_code) or (now_ts - last_log >= DETECTION_LOG_INTERVAL_SECONDS)
        if should_log_event:
            _last_detection_log_at[camera_id] = now_ts

    if not should_log_event and not offenders_by_code:
        return

    try:
        with SessionLocal() as db:
            cam = db.get(Camera, camera_id)
            if cam is None:
                return

            now_dt = datetime.now(timezone.utc)
            created_alerts: list[dict] = []

            if offenders_by_code:
                annotated = None
                evidence_path = None
                cutoff = now_dt - cooldown

                for code, items in offenders_by_code.items():
                    ppe_type_id, severity = required_ppe[code]
                    recent = db.scalar(
                        select(Violation.id).where(
                            Violation.camera_id == cam.id,
                            Violation.ppe_type_id == ppe_type_id,
                            Violation.created_at >= cutoff,
                        )
                    )
                    if recent:
                        continue

                    if annotated is None:
                        annotated = ai_engine._draw_detections(rgb_image[:, :, ::-1], frame_result)
                        filename = f"live_{cam.id}_{uuid.uuid4().hex[:10]}.jpg"
                        evidence_file = EVIDENCE_DIR / filename
                        if cv2.imwrite(str(evidence_file), annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 85]):
                            evidence_path = f"/static/uploads/evidence/{filename}"

                    primary_worker, primary_missing = max(
                        items, key=lambda pair: pair[1]["confidence"] or 0
                    )
                    violation = Violation(
                        organization_id=org_id,
                        camera_id=cam.id,
                        location_id=location_id,
                        ppe_type_id=ppe_type_id,
                        tracking_id=primary_worker["worker_index"],
                        confidence=primary_missing["confidence"],
                        severity=severity,
                        evidence_path=evidence_path,
                        review_status="new",
                    )
                    db.add(violation)
                    db.flush()

                    alert = Alert(
                        organization_id=org_id,
                        violation_id=violation.id,
                        status="new",
                    )
                    db.add(alert)
                    db.flush()

                    db.add(DetectionEvent(
                        camera_id=cam.id,
                        tracking_id=primary_worker["worker_index"],
                        status="non_compliant",
                        confidence=primary_missing["confidence"],
                        detail={
                            "item": primary_missing["item"],
                            "code": code,
                            "offenders_count": len(items),
                            "source": "live",
                            "model": MODEL_ID,
                        },
                    ))
                    created_alerts.append({
                        "alert_id": alert.id,
                        "violation_id": violation.id,
                        "camera_id": cam.id,
                        "camera_name": cam.name,
                        "zone_name": policy["zone_name"],
                        "ppe_name": primary_missing["item"],
                        "severity": severity,
                    })
            else:
                # Log periodic compliant / uncertain observation when people are present
                has_compliant = any(w["compliance_status"] == "compliant" for w in workers)
                ev_status = "compliant" if has_compliant else "uncertain"
                avg_conf = round(sum(w["confidence"] for w in workers) / len(workers), 3)
                db.add(DetectionEvent(
                    camera_id=cam.id,
                    tracking_id=workers[0]["worker_index"],
                    status=ev_status,
                    confidence=avg_conf,
                    detail={
                        "people_count": len(workers),
                        "source": "live",
                        "model": MODEL_ID,
                    },
                ))

            db.commit()

            for alert_info in created_alerts:
                event_bus.publish(org_id, "alert.created", alert_info)
            if created_alerts or should_log_event:
                event_bus.publish(org_id, "dashboard.updated", {"camera_id": cam.id})
    except Exception:
        logger.exception("Could not persist live detection/violation for camera %s", camera_id)
