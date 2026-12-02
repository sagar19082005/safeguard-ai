"""LiveKit access-token helpers. API secret never leaves the backend."""

from __future__ import annotations

from datetime import timedelta
import json

from livekit import api

from ..config import settings


def is_livekit_configured() -> bool:
    return bool(
        settings.livekit_url.strip()
        and settings.livekit_api_key.strip()
        and settings.livekit_api_secret.strip()
    )


def org_room_name(organization_id: int) -> str:
    """One LiveKit room per organization; each camera is a distinct publisher identity."""
    return f"sg-org-{organization_id}"


def camera_identity(camera_id: int) -> str:
    return f"cam-{camera_id}"


def viewer_identity(user_id: int) -> str:
    return f"viewer-{user_id}"


def parse_camera_id_from_identity(identity: str | None) -> int | None:
    if not identity or not identity.startswith("cam-"):
        return None
    try:
        return int(identity.removeprefix("cam-"))
    except ValueError:
        return None


def create_publisher_token(
    *,
    organization_id: int,
    camera_id: int,
    camera_name: str,
    location_name: str | None = None,
    ttl_minutes: int = 120,
) -> dict:
    """Token for a mobile phone that publishes only its own camera track."""
    if not is_livekit_configured():
        raise RuntimeError("LiveKit is not configured on the backend.")

    room = org_room_name(organization_id)
    identity = camera_identity(camera_id)
    metadata = json.dumps(
        {
            "camera_id": camera_id,
            "camera_name": camera_name,
            "location_name": location_name or "",
            "role": "publisher",
        }
    )
    token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(identity)
        .with_name(camera_name)
        .with_metadata(metadata)
        .with_ttl(timedelta(minutes=ttl_minutes))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room,
                can_publish=True,
                can_subscribe=False,
                can_publish_data=True,
                can_update_own_metadata=True,
            )
        )
        .to_jwt()
    )
    return {
        "url": settings.livekit_url.strip(),
        "token": token,
        "room_name": room,
        "identity": identity,
        "ttl_minutes": ttl_minutes,
    }


async def list_online_camera_ids(organization_id: int) -> set[int]:
    """Return camera IDs currently publishing in the org LiveKit room."""
    if not is_livekit_configured():
        return set()

    http_url = settings.livekit_url.strip()
    if http_url.startswith("wss://"):
        http_url = "https://" + http_url[len("wss://") :]
    elif http_url.startswith("ws://"):
        http_url = "http://" + http_url[len("ws://") :]

    lkapi = api.LiveKitAPI(http_url, settings.livekit_api_key, settings.livekit_api_secret)
    try:
        response = await lkapi.room.list_participants(
            api.ListParticipantsRequest(room=org_room_name(organization_id))
        )
        online: set[int] = set()
        for participant in response.participants:
            camera_id = parse_camera_id_from_identity(participant.identity)
            if camera_id is not None:
                online.add(camera_id)
        return online
    except Exception:
        return set()
    finally:
        await lkapi.aclose()


def create_viewer_token(
    *,
    organization_id: int,
    user_id: int,
    user_name: str | None = None,
    ttl_minutes: int = 240,
) -> dict:
    """Token for the dashboard to subscribe to every camera in the org room."""
    if not is_livekit_configured():
        raise RuntimeError("LiveKit is not configured on the backend.")

    room = org_room_name(organization_id)
    identity = viewer_identity(user_id)
    token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(identity)
        .with_name(user_name or f"Viewer {user_id}")
        .with_metadata(json.dumps({"role": "viewer", "user_id": user_id}))
        .with_ttl(timedelta(minutes=ttl_minutes))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room,
                can_publish=False,
                can_subscribe=True,
                can_publish_data=False,
            )
        )
        .to_jwt()
    )
    return {
        "url": settings.livekit_url.strip(),
        "token": token,
        "room_name": room,
        "identity": identity,
        "ttl_minutes": ttl_minutes,
    }
