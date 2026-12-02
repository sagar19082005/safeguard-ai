"""Dashboard router — real-time aggregated statistics from database and active streams."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (
    Alert,
    Camera,
    DetectionEvent,
    Location,
    PPEType,
    SafetyRule,
    User,
    Violation,
)
from ..security import current_user
from ..services.ai_detector import SUPPORTED_PPE_CODES
from ..services.live_inference import is_rtsp_worker_running
from ..services.stream_manager import stream_manager

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])


@router.get("/summary")
def summary(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Return real database and active stream telemetry for the organization."""
    org_id = user.organization_id
    now = datetime.now(timezone.utc)
    start_of_today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    start_of_week = start_of_today - timedelta(days=6)

    # ── Cameras & active monitoring status ──
    cam_rows = db.execute(
        select(Camera, Location.name)
        .outerjoin(Location, Camera.location_id == Location.id)
        .where(Camera.organization_id == org_id)
        .order_by(Camera.name)
    ).all()

    total_cameras = len(cam_rows)
    cameras_online = 0
    active_monitoring_cameras = 0
    camera_status = []
    cam_effective_by_loc: dict[int, list[tuple[bool, bool]]] = {}

    for cam, zone_name in cam_rows:
        health = stream_manager.get_stream_health(cam.id)
        stream_active = bool(health["active"] or is_rtsp_worker_running(cam.id))
        is_online = stream_active or cam.status == "online"
        if is_online:
            cameras_online += 1
        if stream_active:
            active_monitoring_cameras += 1

        if cam.location_id:
            cam_effective_by_loc.setdefault(cam.location_id, []).append((is_online, stream_active))

        snapshot = stream_manager.get_analysis(cam.id) if stream_active else None
        camera_status.append({
            "id": cam.id,
            "name": cam.name,
            "kind": cam.kind,
            "zone_id": cam.location_id,
            "zone_name": zone_name,
            "status": "online" if stream_active else cam.status,
            "stream_active": stream_active,
            "people_count": snapshot.get("people_count", 0) if snapshot else 0,
            "compliance_pct": snapshot.get("compliance_pct") if snapshot else None,
            "analyzed_at": snapshot.get("analyzed_at") if snapshot else None,
        })

    cameras_offline = max(0, total_cameras - cameras_online)

    # ── Detection counts (last 24 hours) ──
    detection_counts = dict(
        db.execute(
            select(DetectionEvent.status, func.count())
            .join(Camera)
            .where(
                Camera.organization_id == org_id,
                DetectionEvent.detected_at >= now - timedelta(hours=24),
            )
            .group_by(DetectionEvent.status)
        ).all()
    )

    compliant = detection_counts.get("compliant", 0)
    non_compliant = detection_counts.get("non_compliant", 0)
    judged = compliant + non_compliant

    # ── Violation counts & 7-day trend ──
    total_violations = db.scalar(
        select(func.count(Violation.id)).where(Violation.organization_id == org_id)
    ) or 0

    violations_today = db.scalar(
        select(func.count(Violation.id)).where(
            Violation.organization_id == org_id,
            Violation.created_at >= start_of_today,
        )
    ) or 0

    daily_violations = {
        str(k): v
        for k, v in db.execute(
            select(func.date(Violation.created_at), func.count())
            .where(
                Violation.organization_id == org_id,
                Violation.created_at >= start_of_week,
            )
            .group_by(func.date(Violation.created_at))
        ).all()
    }

    trend = [
        {
            "date": (start_of_week + timedelta(days=i)).date().isoformat(),
            "violations": daily_violations.get(
                (start_of_week + timedelta(days=i)).date().isoformat(), 0
            ),
        }
        for i in range(7)
    ]

    by_ppe = db.execute(
        select(PPEType.name, func.count())
        .join(Violation, Violation.ppe_type_id == PPEType.id)
        .where(Violation.organization_id == org_id)
        .group_by(PPEType.name)
        .order_by(func.count().desc())
    ).all()

    by_location = db.execute(
        select(Location.name, func.count())
        .join(Violation, Violation.location_id == Location.id)
        .where(Violation.organization_id == org_id)
        .group_by(Location.name)
        .order_by(func.count().desc())
        .limit(8)
    ).all()

    # ── Alerts summary & recent alerts ──
    active_alerts = db.scalar(
        select(func.count(Alert.id)).where(
            Alert.organization_id == org_id,
            Alert.status.in_(["new", "acknowledged"]),
        )
    ) or 0

    recent_alert_rows = db.execute(
        select(
            Alert,
            Violation,
            Camera.name.label("camera_name"),
            Location.name.label("zone_name"),
            PPEType.name.label("ppe_name"),
        )
        .join(Violation, Alert.violation_id == Violation.id)
        .join(Camera, Violation.camera_id == Camera.id)
        .outerjoin(Location, Violation.location_id == Location.id)
        .join(PPEType, Violation.ppe_type_id == PPEType.id)
        .where(Alert.organization_id == org_id)
        .order_by(desc(Alert.created_at))
        .limit(8)
    ).all()

    recent_alerts = [
        {
            "id": alert.id,
            "status": alert.status,
            "severity": violation.severity,
            "ppe_name": ppe_name,
            "camera_name": camera_name,
            "zone_name": zone_name,
            "evidence_path": violation.evidence_path,
            "created_at": alert.created_at,
        }
        for alert, violation, camera_name, zone_name, ppe_name in recent_alert_rows
    ]

    # ── Zone-wise safety status ──
    zones = db.scalars(
        select(Location).where(Location.organization_id == org_id).order_by(Location.name)
    ).all()

    zone_rules_rows = db.execute(
        select(SafetyRule.location_id, PPEType.code, PPEType.name)
        .join(PPEType, SafetyRule.ppe_type_id == PPEType.id)
        .join(Location, SafetyRule.location_id == Location.id)
        .where(
            Location.organization_id == org_id,
            SafetyRule.enabled.is_(True),
            SafetyRule.requirement == "required",
        )
    ).all()
    required_by_zone: dict[int, list[str]] = {}
    for loc_id, code, name in zone_rules_rows:
        if code in SUPPORTED_PPE_CODES:
            required_by_zone.setdefault(loc_id, []).append(name)

    zone_violations_map = dict(
        db.execute(
            select(Violation.location_id, func.count(Violation.id))
            .where(Violation.organization_id == org_id, Violation.location_id.is_not(None))
            .group_by(Violation.location_id)
        ).all()
    )

    zone_active_alerts_map = dict(
        db.execute(
            select(Violation.location_id, func.count(Alert.id))
            .join(Violation, Alert.violation_id == Violation.id)
            .where(
                Alert.organization_id == org_id,
                Violation.location_id.is_not(None),
                Alert.status.in_(["new", "acknowledged"]),
            )
            .group_by(Violation.location_id)
        ).all()
    )

    zone_status = []
    for z in zones:
        cam_states = cam_effective_by_loc.get(z.id, [])
        online_cnt = sum(1 for online, _ in cam_states if online)
        active_cnt = sum(1 for _, active in cam_states if active)
        z_active_alerts = zone_active_alerts_map.get(z.id, 0)
        z_violations = zone_violations_map.get(z.id, 0)
        z_state = (
            "alert"
            if z_active_alerts > 0
            else "monitoring"
            if active_cnt > 0
            else "idle"
        )
        zone_status.append({
            "id": z.id,
            "name": z.name,
            "site": z.site,
            "camera_count": len(cam_states),
            "online_cameras": online_cnt,
            "active_monitoring_cameras": active_cnt,
            "required_ppe": sorted(required_by_zone.get(z.id, [])),
            "active_alerts": z_active_alerts,
            "total_violations": z_violations,
            "status": z_state,
        })

    return {
        "people_detected": sum(detection_counts.values()),
        "compliant": compliant,
        "non_compliant": non_compliant,
        "uncertain": detection_counts.get("uncertain", 0),
        "compliance_pct": round(100 * compliant / judged, 1) if judged else None,
        "total_violations": total_violations,
        "violations_today": violations_today,
        "active_alerts": active_alerts,
        "total_cameras": total_cameras,
        "cameras_online": cameras_online,
        "cameras_offline": cameras_offline,
        "active_monitoring_cameras": active_monitoring_cameras,
        "trend": trend,
        "by_ppe": [{"name": name, "count": count} for name, count in by_ppe],
        "by_location": [{"name": name, "count": count} for name, count in by_location],
        "recent_alerts": recent_alerts,
        "zone_status": zone_status,
        "camera_status": camera_status,
    }
