"""Cameras management, connection lifecycle, and live stream status router."""

import urllib.parse
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Camera, Location, PPEType, SafetyRule, User
from ..schemas.cameras import CameraCreate, CameraResponse, CameraUpdate
from ..security import current_user, require_roles
from ..services.ai_detector import SUPPORTED_PPE_CODES
from ..services.event_bus import event_bus
from ..services.live_inference import (
    clear_camera_state,
    inference_running,
    is_rtsp_worker_running,
    start_rtsp_worker,
    stop_rtsp_worker,
)
from ..services.stream_manager import stream_manager

router = APIRouter(prefix="/api/cameras", tags=["Cameras"])


def _mask_stream_url(url: str | None) -> str:
    if not url:
        return ""
    if url.startswith("oldphone://"):
        return f"Android OldPhone ({url.removeprefix('oldphone://')})"
    try:
        parsed = urllib.parse.urlparse(url)
        netloc = parsed.netloc
        if parsed.username is not None or parsed.password is not None:
            host = parsed.hostname or ""
            if ":" in host and not host.startswith("["):
                host = f"[{host}]"
            netloc = f"***:***@{host}"
            if parsed.port:
                netloc += f":{parsed.port}"

        sensitive_query_keys = {
            "auth",
            "authorization",
            "api_key",
            "apikey",
            "client_secret",
            "credential",
            "key",
            "password",
            "pass",
            "passwd",
            "pwd",
            "refresh_token",
            "secret",
            "token",
            "access_token",
            "auth_token",
            "username",
            "user",
        }
        query = urllib.parse.urlencode(
            [
                (
                    key,
                    "***"
                    if key.lower().replace("-", "_") in sensitive_query_keys
                    else value,
                )
                for key, value in urllib.parse.parse_qsl(
                    parsed.query,
                    keep_blank_values=True,
                )
            ],
            safe="*",
        )
        return urllib.parse.urlunparse(parsed._replace(netloc=netloc, query=query))
    except (TypeError, ValueError):
        return "Configured camera stream"


def _connection_source(cam: Camera) -> str:
    if cam.kind == "ip":
        return _mask_stream_url(cam.stream_secret_enc) or "RTSP URL not configured"
    if cam.kind == "mobile":
        if cam.stream_secret_enc and cam.stream_secret_enc.startswith("oldphone://"):
            return _mask_stream_url(cam.stream_secret_enc)
        return "Mobile Phone Camera (QR / WebRTC)"
    return "Laptop / USB Webcam"


def _zone_required_ppe(db: Session, location_id: int | None) -> list[str]:
    if not location_id:
        return []
    rows = db.execute(
        select(PPEType.code, PPEType.name)
        .join(SafetyRule, SafetyRule.ppe_type_id == PPEType.id)
        .where(
            SafetyRule.location_id == location_id,
            SafetyRule.enabled.is_(True),
            SafetyRule.requirement == "required",
        )
        .order_by(PPEType.name)
    ).all()
    return [name for code, name in rows if code in SUPPORTED_PPE_CODES]


def _to_camera_response(
    db: Session,
    cam: Camera,
    loc_name: str | None = None,
    site_name: str | None = None,
) -> CameraResponse:
    health = stream_manager.get_stream_health(cam.id)
    stream_active = health["active"]
    effective_status = "online" if stream_active else (
        "offline" if cam.status == "online" else cam.status
    )
    return CameraResponse(
        id=cam.id,
        organization_id=cam.organization_id,
        location_id=cam.location_id,
        name=cam.name,
        kind=cam.kind,
        status=effective_status,
        stream_active=stream_active,
        connection_source=_connection_source(cam),
        has_stream_url=bool(cam.stream_secret_enc),
        confidence_threshold=cam.confidence_threshold,
        location_name=loc_name,
        site_name=site_name,
        required_ppe=_zone_required_ppe(db, cam.location_id),
        created_at=cam.created_at,
        updated_at=cam.updated_at,
    )


def _validate_unique_name(db: Session, org_id: int, name: str, exclude_id: int | None = None) -> str:
    clean_name = name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Camera name is required.")
    query = select(Camera).where(
        Camera.organization_id == org_id,
        func.lower(Camera.name) == clean_name.lower(),
    )
    if exclude_id is not None:
        query = query.where(Camera.id != exclude_id)
    if db.scalar(query):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A camera named '{clean_name}' already exists. Choose a unique name.",
        )
    return clean_name


def _validate_location(db: Session, org_id: int, location_id: int | None) -> Location | None:
    if location_id is None:
        return None
    loc = db.scalar(
        select(Location).where(
            Location.id == location_id,
            Location.organization_id == org_id,
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Selected monitoring zone not found.")
    return loc


@router.get("", response_model=list[CameraResponse])
def list_cameras(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List all cameras configured for the organization."""
    query = (
        select(Camera, Location.name, Location.site)
        .outerjoin(Location, Camera.location_id == Location.id)
        .where(Camera.organization_id == user.organization_id)
        .order_by(Camera.name)
    )
    rows = db.execute(query).all()
    return [_to_camera_response(db, cam, loc_name, site_name) for cam, loc_name, site_name in rows]


@router.post("", response_model=CameraResponse, status_code=status.HTTP_201_CREATED)
def create_camera(
    data: CameraCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Register a new camera feed (starts offline until connected)."""
    clean_name = _validate_unique_name(db, user.organization_id, data.name)
    loc = _validate_location(db, user.organization_id, data.location_id)

    stream_url = (data.stream_url or "").strip() or None
    if data.kind == "ip" and not stream_url:
        raise HTTPException(
            status_code=400,
            detail="RTSP / IP stream URL is required for IP/CCTV cameras.",
        )

    cam = Camera(
        organization_id=user.organization_id,
        location_id=loc.id if loc else None,
        name=clean_name,
        kind=data.kind,
        status="offline",
        stream_secret_enc=stream_url,
        confidence_threshold=data.confidence_threshold,
    )
    db.add(cam)
    db.commit()
    db.refresh(cam)

    event_bus.publish(user.organization_id, "camera.status", {"camera_id": cam.id, "status": cam.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"camera_id": cam.id})

    return _to_camera_response(db, cam, loc.name if loc else None, loc.site if loc else None)


@router.put("/{camera_id}", response_model=CameraResponse)
def update_camera(
    camera_id: int,
    data: CameraUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Update camera configuration, zone assignment, or stream source."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    if data.name is not None:
        cam.name = _validate_unique_name(db, user.organization_id, data.name, exclude_id=cam.id)

    zone_changed = False
    if "location_id" in data.model_fields_set:
        loc = _validate_location(db, user.organization_id, data.location_id)
        new_loc_id = loc.id if loc else None
        if cam.location_id != new_loc_id:
            cam.location_id = new_loc_id
            zone_changed = True

    if data.kind is not None:
        if cam.kind != data.kind:
            stop_rtsp_worker(cam.id)
            stream_manager.clear_camera_stream(cam.id)
            cam.status = "offline"
        cam.kind = data.kind

    if data.stream_url is not None and data.stream_url.strip():
        cam.stream_secret_enc = data.stream_url.strip()
        if cam.kind == "ip" and cam.status == "online":
            start_rtsp_worker(cam.id, cam.stream_secret_enc)

    if data.confidence_threshold is not None:
        cam.confidence_threshold = data.confidence_threshold

    if data.status is not None:
        cam.status = data.status

    if cam.kind == "ip" and not cam.stream_secret_enc:
        raise HTTPException(
            status_code=400,
            detail="RTSP / IP stream URL is required for IP/CCTV cameras.",
        )

    db.commit()
    db.refresh(cam)

    if zone_changed:
        stream_manager.clear_analysis(cam.id)

    loc = db.get(Location, cam.location_id) if cam.location_id else None
    event_bus.publish(user.organization_id, "camera.status", {"camera_id": cam.id, "status": cam.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"camera_id": cam.id})

    return _to_camera_response(db, cam, loc.name if loc else None, loc.site if loc else None)


@router.post("/{camera_id}/connect", response_model=CameraResponse)
def connect_camera(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Connect / start monitoring a camera feed."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    if cam.kind == "ip":
        if not cam.stream_secret_enc:
            raise HTTPException(status_code=400, detail="No RTSP/IP URL configured for this camera.")
        check = stream_manager.test_rtsp_stream(cam.stream_secret_enc, timeout_seconds=4)
        if not check.get("ok"):
            cam.status = "offline"
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=check.get("message") or "Could not connect to RTSP camera stream.",
            )
        start_rtsp_worker(cam.id, cam.stream_secret_enc)
        cam.status = "online"
    else:
        # A requested connection is not online until a real frame arrives.
        cam.status = "online" if stream_manager.get_stream_health(cam.id)["active"] else "offline"

    db.commit()
    db.refresh(cam)

    loc = db.get(Location, cam.location_id) if cam.location_id else None
    event_bus.publish(user.organization_id, "camera.status", {"camera_id": cam.id, "status": cam.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"camera_id": cam.id})
    return _to_camera_response(db, cam, loc.name if loc else None, loc.site if loc else None)


@router.post("/{camera_id}/disconnect", response_model=CameraResponse)
def disconnect_camera(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Disconnect a camera feed and stop active stream processing."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    stop_rtsp_worker(cam.id)
    clear_camera_state(cam.id)
    stream_manager.clear_camera_stream(cam.id)
    cam.status = "offline"
    db.commit()
    db.refresh(cam)

    loc = db.get(Location, cam.location_id) if cam.location_id else None
    event_bus.publish(user.organization_id, "camera.status", {"camera_id": cam.id, "status": cam.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"camera_id": cam.id})
    return _to_camera_response(db, cam, loc.name if loc else None, loc.site if loc else None)


@router.post("/{camera_id}/reconnect", response_model=CameraResponse)
def reconnect_camera(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Reset stream buffers and reconnect a camera feed."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    stop_rtsp_worker(cam.id)
    clear_camera_state(cam.id)
    stream_manager.clear_camera_stream(cam.id)
    cam.status = "offline"
    db.commit()

    return connect_camera(camera_id, db=db, user=user)


@router.post("/{camera_id}/toggle-status", response_model=CameraResponse)
def toggle_camera_status(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Toggle camera between connected (online) and disconnected (offline)."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    if cam.status == "online":
        return disconnect_camera(camera_id, db=db, user=user)
    return connect_camera(camera_id, db=db, user=user)


@router.delete("/{camera_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_camera(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Stop active streams and remove a camera."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    org_id = cam.organization_id
    stop_rtsp_worker(cam.id)
    clear_camera_state(cam.id)
    stream_manager.clear_camera_stream(cam.id)
    db.delete(cam)
    db.commit()
    event_bus.publish(org_id, "camera.status", {"camera_id": camera_id, "status": "deleted"})
    event_bus.publish(org_id, "dashboard.updated", {"camera_id": camera_id})


@router.get("/{camera_id}/live-detections")
def get_live_detections(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Return latest real PPE detections for a camera feed."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id, Camera.organization_id == user.organization_id
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    if cam.kind == "ip" and cam.status == "online" and cam.stream_secret_enc and not is_rtsp_worker_running(cam.id):
        start_rtsp_worker(cam.id, cam.stream_secret_enc)

    health = stream_manager.get_stream_health(cam.id)
    snapshot = stream_manager.get_analysis(cam.id) or {}
    running = inference_running(cam.id)
    if snapshot.get("error"):
        inference_state = "error"
    elif snapshot.get("analyzed_at"):
        inference_state = "ready"
    elif running:
        inference_state = "running"
    else:
        inference_state = "waiting_for_frame"

    loc = db.get(Location, cam.location_id) if cam.location_id else None
    required_names = _zone_required_ppe(db, cam.location_id)

    return {
        "camera_id": cam.id,
        "camera_name": cam.name,
        "zone_id": cam.location_id,
        "zone_name": loc.name if loc else None,
        "required_ppe_names": required_names,
        "required_ppe": snapshot.get("required_ppe", []),
        "status": "online" if health["active"] else "offline",
        "stream_active": health["active"],
        "stream_health": health,
        "model": snapshot.get("model") or "infra-intelligence/ppe-rfdetr-small",
        "inference_state": inference_state,
        "frame_width": snapshot.get("width"),
        "frame_height": snapshot.get("height"),
        "people_count": snapshot.get("people_count", 0) if health["active"] or snapshot.get("analyzed_at") else 0,
        "compliant_count": snapshot.get("compliant_count", 0),
        "non_compliant_count": snapshot.get("non_compliant_count", 0),
        "compliance_pct": snapshot.get("compliance_pct", 100),
        "helmets_on": snapshot.get("helmets_on", 0),
        "helmets_off": snapshot.get("helmets_off", 0),
        "helmets_unknown": snapshot.get("helmets_unknown", 0),
        "vests_on": snapshot.get("vests_on", 0),
        "vests_off": snapshot.get("vests_off", 0),
        "summary": snapshot.get("summary") or (
            "Running PPE detection on the latest frame."
            if running
            else "Waiting for a camera frame. Connect a webcam, phone, or RTSP stream."
        ),
        "analyzed_at": snapshot.get("analyzed_at"),
        "error": snapshot.get("error"),
        "detections": snapshot.get("detections", []) if health["active"] else [],
    }
