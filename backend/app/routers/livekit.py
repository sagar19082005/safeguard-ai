"""LiveKit token endpoints — secrets stay on the server."""

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import Camera, Location, User
from ..security import current_user
from ..services import livekit_service
from ..services.stream_manager import stream_manager

router = APIRouter(prefix="/api/livekit", tags=["LiveKit"])


class ViewerTokenRequest(BaseModel):
    ttl_minutes: int = Field(default=240, ge=15, le=720)


class PublisherTokenByCameraRequest(BaseModel):
    camera_id: int
    ttl_minutes: int = Field(default=120, ge=15, le=720)


@router.get("/status")
def livekit_status(user: User = Depends(current_user)):
    """Whether LiveKit WebRTC is available for this deployment."""
    configured = livekit_service.is_livekit_configured()
    return {
        "configured": configured,
        "url": settings.livekit_url.strip() if configured else None,
        "room_name": livekit_service.org_room_name(user.organization_id) if configured else None,
        "architecture": "one room per organization; identity cam-{id} per mobile publisher",
    }


@router.post("/viewer-token")
def issue_viewer_token(
    body: ViewerTokenRequest | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Dashboard token: subscribe-only for every camera in the org LiveKit room."""
    if not livekit_service.is_livekit_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit is not configured. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.",
        )
    ttl = body.ttl_minutes if body else 240
    try:
        payload = livekit_service.create_viewer_token(
            organization_id=user.organization_id,
            user_id=user.id,
            user_name=user.full_name or user.email,
            ttl_minutes=ttl,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not create LiveKit viewer token: {exc}") from exc

    cameras = db.scalars(
        select(Camera).where(Camera.organization_id == user.organization_id).order_by(Camera.name)
    ).all()
    return {
        **payload,
        "cameras": [
            {
                "id": cam.id,
                "name": cam.name,
                "kind": cam.kind,
                "status": cam.status,
                "identity": livekit_service.camera_identity(cam.id),
            }
            for cam in cameras
        ],
    }


@router.post("/publisher-token")
def issue_publisher_token_for_camera(
    body: PublisherTokenByCameraRequest,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Authenticated dashboard helper to mint a publisher token for an existing camera."""
    if not livekit_service.is_livekit_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit is not configured.",
        )
    cam = db.scalar(
        select(Camera).where(
            Camera.id == body.camera_id,
            Camera.organization_id == user.organization_id,
        )
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera not found")

    location_name = None
    if cam.location_id:
        loc = db.get(Location, cam.location_id)
        location_name = loc.name if loc else None

    try:
        payload = livekit_service.create_publisher_token(
            organization_id=cam.organization_id,
            camera_id=cam.id,
            camera_name=cam.name,
            location_name=location_name,
            ttl_minutes=body.ttl_minutes,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not create LiveKit publisher token: {exc}") from exc

    return payload


@router.get("/publisher-token/{pairing_token}")
def issue_publisher_token_from_pairing(
    pairing_token: str,
    db: Session = Depends(get_db),
):
    """Mobile page uses the short-lived pairing token (not the API secret) to get a LiveKit JWT."""
    if not livekit_service.is_livekit_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit is not configured on this server.",
        )
    pair = stream_manager.validate_pairing_token(pairing_token)
    if not pair:
        raise HTTPException(status_code=401, detail="Pairing token is invalid or has expired.")

    cam = db.get(Camera, pair["camera_id"])
    if not cam:
        raise HTTPException(status_code=404, detail="Assigned camera no longer exists.")

    location_name = None
    if cam.location_id:
        loc = db.get(Location, cam.location_id)
        location_name = loc.name if loc else None

    try:
        payload = livekit_service.create_publisher_token(
            organization_id=cam.organization_id,
            camera_id=cam.id,
            camera_name=cam.name,
            location_name=location_name,
            ttl_minutes=120,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not create LiveKit publisher token: {exc}") from exc

    return {
        **payload,
        "camera_id": cam.id,
        "camera_name": cam.name,
        "location_name": location_name,
        "organization_id": cam.organization_id,
    }
