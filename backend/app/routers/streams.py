"""Multi-Camera Streaming Gateway — Webcams, Mobile QR Pairing, and RTSP Stream Validation."""

import asyncio
import binascii
import base64
from datetime import datetime, timedelta, timezone
from io import BytesIO
import ipaddress
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
import jwt
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..config import settings
from ..models import Camera, Location, User
from ..security import current_user
from ..services.event_bus import event_bus
from ..services.live_inference import note_frame
from ..services import livekit_service
from ..services.stream_manager import stream_manager
from sqlalchemy import func, select

import urllib.parse
from .network import get_lan_ips, get_ngrok_public_url

router = APIRouter(prefix="/api/streams", tags=["Streams"])
STREAM_TOKEN_TTL_MINUTES = 10
MAX_FRAME_PIXELS = 12_000_000


class MobilePairRequest(BaseModel):
    camera_id: int | None = None
    name: str | None = None
    location_id: int | None = None
    location_name: str | None = None
    description: str | None = None
    client_base_url: str | None = None
    use_https: bool = False


class ValidateRtspRequest(BaseModel):
    rtsp_url: str = Field(min_length=5, description="rtsp://... or http://...")


class MobileFramePayload(BaseModel):
    image_base64: str = Field(max_length=3_000_000, description="data:image/jpeg;base64,...")


def _decode_frame(payload: MobileFramePayload) -> bytes:
    encoded = payload.image_base64.split(",", 1)[-1]
    try:
        frame_bytes = base64.b64decode(encoded, validate=True)
        with Image.open(BytesIO(frame_bytes)) as image:
            if image.format != "JPEG":
                raise ValueError("Camera frames must be JPEG images.")
            if image.width * image.height > MAX_FRAME_PIXELS:
                raise ValueError("Camera frame dimensions exceed the supported limit.")
            image.verify()
    except (binascii.Error, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JPEG camera frame.") from exc
    if not frame_bytes:
        raise HTTPException(status_code=400, detail="Camera frame is empty.")
    return frame_bytes


def _validate_stream_token(camera_id: int, token: str, db: Session) -> None:
    try:
        claims = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        user_id = int(claims["sub"])
        token_camera_id = int(claims["camera_id"])
        organization_id = int(claims["organization_id"])
        if claims.get("scope") != "camera_stream" or token_camera_id != camera_id:
            raise ValueError("Invalid stream token scope.")
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired camera stream token.") from exc

    user = db.get(User, user_id)
    camera = db.get(Camera, camera_id)
    if (
        not user
        or not user.is_active
        or user.organization_id != organization_id
        or not camera
        or camera.organization_id != organization_id
    ):
        raise HTTPException(status_code=401, detail="Invalid or expired camera stream token.")


def _is_loopback_host(host: str) -> bool:
    if host.lower() == "localhost" or host.lower().endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _validated_pairing_base_url(value: str) -> str:
    parsed = urllib.parse.urlparse(value)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or _is_loopback_host(parsed.hostname)
    ):
        raise HTTPException(
            status_code=400,
            detail="Mobile pairing requires a reachable LAN address or the deployed site URL, not localhost.",
        )
    return value.rstrip("/")


@router.post("/mobile-pair")
def generate_mobile_pairing(
    data: MobilePairRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Generate a secure, temporary pairing token and URL for connecting a phone camera."""
    if data.camera_id:
        cam = db.get(Camera, data.camera_id)
        if not cam or cam.organization_id != user.organization_id:
            raise HTTPException(status_code=404, detail="Camera not found")
    elif data.name and data.name.strip():
        clean_name = data.name.strip()
        duplicate = db.scalar(
            select(Camera).where(
                Camera.organization_id == user.organization_id,
                func.lower(Camera.name) == clean_name.lower(),
            )
        )
        if duplicate:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"A camera named '{clean_name}' already exists. Select it from the list or use a unique name.",
            )

        # Resolve zone by location_id or location_name
        loc_id = None
        if data.location_id:
            loc = db.scalar(
                select(Location).where(
                    Location.id == data.location_id,
                    Location.organization_id == user.organization_id,
                )
            )
            if not loc:
                raise HTTPException(status_code=404, detail="Selected zone not found.")
            loc_id = loc.id
        elif data.location_name and data.location_name.strip():
            loc = db.scalar(
                select(Location).where(
                    Location.organization_id == user.organization_id,
                    func.lower(Location.name) == data.location_name.strip().lower(),
                )
            )
            if not loc:
                loc = Location(organization_id=user.organization_id, name=data.location_name.strip())
                db.add(loc)
                db.flush()
            loc_id = loc.id

        cam = Camera(
            organization_id=user.organization_id,
            location_id=loc_id,
            name=clean_name,
            kind="mobile",
            status="offline",
            confidence_threshold=0.65,
        )
        db.add(cam)
        db.commit()
        db.refresh(cam)
        event_bus.publish(user.organization_id, "camera.status", {"camera_id": cam.id, "status": cam.status})
        event_bus.publish(user.organization_id, "dashboard.updated", {"camera_id": cam.id})
    else:
        raise HTTPException(status_code=400, detail="Camera name is required to connect mobile phone.")

    token = stream_manager.create_mobile_pairing_token(cam.id, expiry_minutes=20)

    # Determine accessible base host URL for QR code connection link
    ngrok_url = get_ngrok_public_url()
    if data.client_base_url and data.client_base_url.strip():
        base_url = _validated_pairing_base_url(data.client_base_url.strip())
    elif ngrok_url:
        base_url = _validated_pairing_base_url(ngrok_url)
    else:
        origin = request.headers.get("origin") or f"{request.url.scheme}://{request.url.netloc}"
        parsed_origin = urllib.parse.urlparse(origin)
        if parsed_origin.hostname and _is_loopback_host(parsed_origin.hostname):
            lan_ips = get_lan_ips()
            if not lan_ips:
                raise HTTPException(
                    status_code=503,
                    detail="Could not detect a LAN IPv4 address. Set LAN_IP in backend/.env or enter the laptop's Wi-Fi IPv4 address.",
                )
            port = parsed_origin.port
            if port in (None, 8000):
                port = 5173
            scheme = "https" if data.use_https else parsed_origin.scheme
            base_url = f"{scheme}://{lan_ips[0]}:{port}"
        else:
            base_url = _validated_pairing_base_url(origin)

    pairing_url = f"{base_url}/mobile-camera?token={token}&cam_id={cam.id}"

    location_name = None
    if cam.location_id:
        loc = db.get(Location, cam.location_id)
        location_name = loc.name if loc else None

    livekit_payload = None
    if livekit_service.is_livekit_configured():
        try:
            livekit_payload = livekit_service.create_publisher_token(
                organization_id=cam.organization_id,
                camera_id=cam.id,
                camera_name=cam.name,
                location_name=location_name,
                ttl_minutes=120,
            )
        except Exception:
            livekit_payload = None

    return {
        "token": token,
        "camera_id": cam.id,
        "camera_name": cam.name,
        "location_name": location_name,
        "pairing_url": pairing_url,
        "base_url": base_url,
        "expires_in_minutes": 20,
        "status": cam.status,
        "livekit_enabled": livekit_payload is not None,
        "livekit": livekit_payload,
        "transport": "livekit+jpeg" if livekit_payload else "jpeg",
    }


@router.get("/{camera_id}/connection-status")
async def get_camera_connection_status(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Check live connection status and frame delivery health for a camera."""
    cam = db.get(Camera, camera_id)
    if not cam or cam.organization_id != user.organization_id:
        raise HTTPException(status_code=404, detail="Camera not found")

    health = stream_manager.get_stream_health(cam.id)
    livekit_online = False
    if livekit_service.is_livekit_configured():
        online_ids = await livekit_service.list_online_camera_ids(cam.organization_id)
        livekit_online = cam.id in online_ids

    actual_status = "online" if health["active"] or livekit_online else "offline"
    if cam.status != actual_status:
        cam.status = actual_status
        db.commit()
        event_bus.publish(cam.organization_id, "camera.status", {"camera_id": cam.id, "status": actual_status})
        event_bus.publish(cam.organization_id, "dashboard.updated", {"camera_id": cam.id})

    return {
        "camera_id": cam.id,
        "name": cam.name,
        "status": cam.status,
        "stream_health": health,
        "livekit_online": livekit_online,
        "livekit_enabled": livekit_service.is_livekit_configured(),
    }


@router.post("/{camera_id}/view-token")
def issue_camera_stream_token(
    camera_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Issue a short-lived, camera-scoped token for HTML video stream clients."""
    camera = db.scalar(
        select(Camera).where(
            Camera.id == camera_id,
            Camera.organization_id == user.organization_id,
        )
    )
    if not camera:
        raise HTTPException(status_code=404, detail="Camera not found.")

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=STREAM_TOKEN_TTL_MINUTES)
    stream_token = jwt.encode(
        {
            "sub": str(user.id),
            "organization_id": user.organization_id,
            "camera_id": camera.id,
            "scope": "camera_stream",
            "exp": expires_at,
        },
        settings.secret_key,
        algorithm="HS256",
    )
    return {"token": stream_token, "expires_in": STREAM_TOKEN_TTL_MINUTES * 60}


@router.get("/mobile-info/{token}")
def get_mobile_pairing_info(
    token: str,
    db: Session = Depends(get_db),
):
    """Mobile device calls this to verify pairing token and get camera target details."""
    pair = stream_manager.validate_pairing_token(token)
    if not pair:
        raise HTTPException(status_code=401, detail="Pairing token is invalid or has expired.")

    cam = db.get(Camera, pair["camera_id"])
    if not cam:
        raise HTTPException(status_code=404, detail="Assigned camera no longer exists.")

    location_name = None
    if cam.location_id:
        loc = db.get(Location, cam.location_id)
        location_name = loc.name if loc else None

    livekit_payload = None
    if livekit_service.is_livekit_configured():
        try:
            livekit_payload = livekit_service.create_publisher_token(
                organization_id=cam.organization_id,
                camera_id=cam.id,
                camera_name=cam.name,
                location_name=location_name,
                ttl_minutes=120,
            )
        except Exception:
            livekit_payload = None

    return {
        "camera_id": cam.id,
        "camera_name": cam.name,
        "location_name": location_name,
        "organization_id": cam.organization_id,
        "expires_at": pair["expires_at"],
        "livekit_enabled": livekit_payload is not None,
        "livekit": livekit_payload,
        "transport": "livekit+jpeg" if livekit_payload else "jpeg",
    }


@router.post("/mobile-frame/{token}")
def ingest_mobile_frame(
    token: str,
    payload: MobileFramePayload,
    db: Session = Depends(get_db),
):
    """Mobile device continuously posts live camera frames."""
    pair = stream_manager.validate_pairing_token(token)
    if not pair:
        raise HTTPException(status_code=401, detail="Pairing token expired.")

    try:
        frame_bytes = _decode_frame(payload)
        cam = db.get(Camera, pair["camera_id"])
        if not cam:
            stream_manager.invalidate_camera_tokens(pair["camera_id"])
            raise HTTPException(status_code=404, detail="Assigned camera no longer exists.")
        note_frame(pair["camera_id"], frame_bytes)

        # Mark camera online only after a valid frame has been received.
        if cam.status != "online":
            cam.status = "online"
            db.commit()
            event_bus.publish(cam.organization_id, "camera.status", {"camera_id": cam.id, "status": "online"})
            event_bus.publish(cam.organization_id, "dashboard.updated", {"camera_id": cam.id})

        return {"ok": True}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Camera frame could not be processed.") from exc


@router.post("/{camera_id}/frame")
def ingest_authenticated_frame(
    camera_id: int,
    payload: MobileFramePayload,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Accept a JPEG frame from the dashboard webcam and queue PPE inference."""
    cam = db.scalar(
        select(Camera).where(
            Camera.id == camera_id,
            Camera.organization_id == user.organization_id,
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    try:
        note_frame(cam.id, _decode_frame(payload))
        if cam.status != "online":
            cam.status = "online"
            db.commit()
            event_bus.publish(cam.organization_id, "camera.status", {"camera_id": cam.id, "status": "online"})
            event_bus.publish(cam.organization_id, "dashboard.updated", {"camera_id": cam.id})
        return {"ok": True, "camera_id": cam.id}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Camera frame could not be processed.") from exc


@router.get("/{camera_id}/live-frame")
def get_latest_camera_frame(
    camera_id: int,
    token: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """Retrieve the latest live frame for a camera feed with cache-busting headers."""
    _validate_stream_token(camera_id, token or "", db)
    frame_bytes = stream_manager.get_camera_frame(camera_id)
    if not frame_bytes:
        raise HTTPException(status_code=404, detail="No active stream frame received yet.")
    return Response(
        content=frame_bytes,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
            "Referrer-Policy": "no-referrer",
        },
    )


@router.get("/{camera_id}/mjpeg")
async def mjpeg_stream_feed(
    camera_id: int,
    request: Request,
    token: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """Non-blocking async MJPEG streaming endpoint for HTML5 <img> embedding."""
    _validate_stream_token(camera_id, token or "", db)

    async def frame_generator():
        last_yielded = None
        idle_cycles = 0
        while True:
            if await request.is_disconnected():
                break
            frame_bytes = stream_manager.get_camera_frame(camera_id)
            if frame_bytes and (frame_bytes is not last_yielded or idle_cycles > 8):
                last_yielded = frame_bytes
                idle_cycles = 0
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + frame_bytes + b"\r\n"
                )
            else:
                idle_cycles += 1
            await asyncio.sleep(0.08)

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
            "Connection": "close",
            "X-Accel-Buffering": "no",
            "Referrer-Policy": "no-referrer",
        },
    )


@router.post("/validate-camera")
def validate_camera_connection(
    data: ValidateRtspRequest,
    user: User = Depends(current_user),
):
    """Test and validate RTSP, ONVIF, or IP camera connection before saving credentials."""
    result = stream_manager.test_rtsp_stream(data.rtsp_url, timeout_seconds=4)
    return result
