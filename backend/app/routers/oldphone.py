"""OldPhone CCTV Router — Manage Android phones running OldPhoneCCTV.apk."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..models import User
from ..security import current_user
from ..services.oldphone_manager import PHONE_PORT, oldphone_manager

router = APIRouter(prefix="/api/oldphone", tags=["OldPhone CCTV"])


class ConnectPhoneRequest(BaseModel):
    host: str = Field(min_length=3, description="Phone Wi-Fi IPv4 address (e.g. 192.168.1.42)")
    port: int = Field(default=PHONE_PORT, ge=1, le=65535)
    camera_id: int | None = None
    name: str | None = None


class PhoneCommandRequest(BaseModel):
    cmd: str = Field(description="set | key | rotate | record")
    lens: str | None = None
    torch: bool | None = None
    rotate: int | None = None
    record: bool | None = None


@router.get("/devices")
def list_oldphone_devices(user: User = Depends(current_user)):
    """List discovered and connected OldPhone CCTV Android devices."""
    return {"devices": oldphone_manager.list_devices()}


@router.post("/connect")
async def connect_oldphone_device(
    payload: ConnectPhoneRequest,
    user: User = Depends(current_user),
):
    """Manually connect to an Android phone running OldPhoneCCTV.apk by Wi-Fi IP."""
    host = payload.host.strip().removeprefix("http://").removeprefix("https://").split("/")[0]
    port = payload.port
    if ":" in host:
        h, _, p = host.rpartition(":")
        if p.isdigit():
            host = h
            port = int(p)
    else:
        # Handle accidental dot before port (e.g. 10.147.213.93.47801 -> 10.147.213.93:47801)
        parts = host.split(".")
        if len(parts) == 5 and all(part.isdigit() for part in parts):
            host = ".".join(parts[:4])
            port = int(parts[4])

    return await oldphone_manager.connect_manual(
        host=host,
        port=port,
        camera_id=payload.camera_id,
        org_id=user.organization_id,
        name=payload.name.strip() if payload.name else None,
    )


@router.post("/{phone_id}/command")
def send_oldphone_command(
    phone_id: str,
    payload: PhoneCommandRequest,
    user: User = Depends(current_user),
):
    """Send a control command (switch lens, toggle flashlight, rotate, record) to an OldPhone device."""
    dev = oldphone_manager.devices.get(phone_id)
    if not dev:
        raise HTTPException(status_code=404, detail="OldPhone device not found.")

    if payload.cmd == "rotate" and payload.rotate is not None:
        dev.cfg["rotate"] = int(payload.rotate) % 360
        oldphone_manager.save_cfg()
        return {"ok": True, "rotate": dev.cfg["rotate"]}

    if payload.cmd == "record" and payload.record is not None:
        dev.cfg["record"] = bool(payload.record)
        oldphone_manager.save_cfg()
        return {"ok": True, "record": dev.cfg["record"]}

    if not dev.connected:
        raise HTTPException(status_code=409, detail="Phone is currently offline.")

    cmd_obj: dict = {"cmd": payload.cmd}
    if payload.cmd == "set":
        if payload.lens is not None:
            cmd_obj["lens"] = payload.lens
        if payload.torch is not None:
            cmd_obj["torch"] = payload.torch

    ok = dev.cmd(cmd_obj)
    return {"ok": ok}


@router.get("/{phone_id}/clips")
def list_oldphone_clips(
    phone_id: str,
    user: User = Depends(current_user),
):
    """List recorded MP4 clips for an OldPhone device (when FFmpeg recording is active)."""
    return {"clips": oldphone_manager.get_clips(phone_id)}
