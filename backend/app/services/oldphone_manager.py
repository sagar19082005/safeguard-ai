"""OldPhone CCTV Integration Manager for SafeGuard AI.

Connects to Android phones running OldPhoneCCTV.apk over Wi-Fi (UDP discovery on
port 47800, TCP stream on port 47801) or manual IP, reuses OldPhone CCTV's
recording/media pipeline (`oldphone_media.py`), decodes H.264 frames via PyAV,
and feeds them into SafeGuard AI's `live_inference.note_frame` for live MJPEG
streaming and real-time PPE safety detection.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import socket
import struct
import time
from pathlib import Path
from typing import Any

import av
import cv2
from sqlalchemy import select

from ..db import SessionLocal
from ..models import Camera, Organization
from .live_inference import note_frame
from .oldphone_media import Recorder, find_tool, list_clips

logger = logging.getLogger(__name__)

BEACON_PORT = 47800
PHONE_PORT = 47801

# Wire protocol message types from OldPhone CCTV
T_HELLO = 1
T_VIDEO = 2
T_AUDIO = 3
T_STATUS = 4
T_MOTION = 5
T_SNAPSHOT = 6
T_CMD = 0x11

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
_CONFIG_PATH = _BACKEND_DIR / "oldphone_config.json"
_RECORDINGS_DIR = _BACKEND_DIR / "recordings"

_CAMERA_DEFAULTS = {
    "name": "",
    "record": True,
    "rotate": 0,
    "camera_id": None,
}

_APP_CFG_DEFAULTS = {
    "segment_minutes": 5,
    "audio_bitrate": "64k",
}


class OldPhoneDevice:
    """Represents one Android phone running OldPhoneCCTV.apk."""

    def __init__(self, manager: OldPhoneManager, phone_id: str):
        self.manager = manager
        self.id = phone_id
        self.writer: asyncio.StreamWriter | None = None
        self.target: tuple[str, Any] | None = None
        self.addr: str | None = None
        self.since: float | None = None
        self.hello: dict[str, Any] | None = None
        self.status: dict[str, Any] | None = None
        self.config_annexb: bytes | None = None
        self.error: str | None = None
        self.motion_on: bool = False
        self.last_key_request: float = 0.0
        self.rec_restart: bool = False
        self.recorder = Recorder(self)

        # H.264 decoder state (PyAV)
        self._decoder: av.CodecContext | None = None
        self._need_keyframe: bool = True
        self._last_emit_at: float = 0.0
        self._last_db_online_at: float = 0.0

    @property
    def cfg(self) -> dict[str, Any]:
        c = self.manager.cfg["cameras"].setdefault(self.id, dict(_CAMERA_DEFAULTS))
        for k, v in _CAMERA_DEFAULTS.items():
            c.setdefault(k, v)
        return c

    @property
    def name(self) -> str:
        return self.cfg.get("name") or (self.hello or {}).get("name") or self.id

    @property
    def dir(self) -> str:
        return str(_RECORDINGS_DIR / self.id)

    @property
    def connected(self) -> bool:
        return self.writer is not None and self.hello is not None

    @property
    def linked_camera_id(self) -> int | None:
        return self.cfg.get("camera_id")

    def send(self, msg_type: int, payload: bytes) -> bool:
        w = self.writer
        if w is None:
            return False
        try:
            w.write(bytes([msg_type]) + struct.pack(">I", len(payload)) + payload)
            return True
        except Exception:
            return False

    def cmd(self, obj: dict[str, Any]) -> bool:
        return self.send(T_CMD, json.dumps(obj).encode())

    def request_key(self) -> None:
        now = time.time()
        if now - self.last_key_request > 1.0:
            self.last_key_request = now
            self.cmd({"cmd": "key"})

    def video_size(self) -> tuple[int, int]:
        try:
            wh = self.hello["video"].split(" ")[0].split("x")
            return int(wh[0]), int(wh[1])
        except Exception:
            return 1280, 720

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "connected": self.connected,
            "addr": self.addr,
            "since": self.since,
            "hello": self.hello,
            "status": self.status,
            "error": self.error,
            "rotate": self.cfg.get("rotate", 0),
            "camera_id": self.cfg.get("camera_id"),
            "motion": self.motion_on,
            "rec": {
                "enabled": self.cfg.get("record", True),
                "active": self.recorder.active,
                "error": self.recorder.error,
            },
        }

    def _ensure_camera_record(self, org_id: int | None = None) -> int | None:
        """Find or create the linked SafeGuard AI Camera row for this phone."""
        existing_id = self.cfg.get("camera_id")
        secret_tag = f"oldphone://{self.id}"
        with SessionLocal() as db:
            if existing_id:
                cam = db.get(Camera, existing_id)
                if cam:
                    if cam.status != "online":
                        cam.status = "online"
                        db.commit()
                    return cam.id

            cam = db.scalar(select(Camera).where(Camera.stream_secret_enc == secret_tag))
            if cam:
                self.cfg["camera_id"] = cam.id
                if cam.status != "online":
                    cam.status = "online"
                    db.commit()
                self.manager.save_cfg()
                return cam.id

            target_org_id = org_id
            if not target_org_id:
                first_org = db.scalar(select(Organization).limit(1))
                if not first_org:
                    return None
                target_org_id = first_org.id

            cam = Camera(
                organization_id=target_org_id,
                name=self.name,
                kind="mobile",
                status="online",
                stream_secret_enc=secret_tag,
                confidence_threshold=0.65,
            )
            db.add(cam)
            db.commit()
            db.refresh(cam)
            self.cfg["camera_id"] = cam.id
            self.manager.save_cfg()
            logger.info("Registered OldPhone camera '%s' as SafeGuard Camera #%s", self.name, cam.id)
            return cam.id

    def _mark_camera_status(self, status_val: str) -> None:
        cam_id = self.cfg.get("camera_id")
        if not cam_id:
            return
        try:
            with SessionLocal() as db:
                cam = db.get(Camera, cam_id)
                if cam and cam.status != status_val:
                    cam.status = status_val
                    db.commit()
        except Exception as exc:
            logger.debug("Could not update camera status: %s", exc)

    async def on_message(self, msg_type: int, data: bytes) -> None:
        if msg_type == T_VIDEO:
            await self.on_video(data)
        elif msg_type == T_AUDIO:
            if len(data) > 8:
                pts = struct.unpack(">q", data[:8])[0]
                self.recorder.audio(pts, data[8:])
        elif msg_type == T_STATUS:
            self.status = json.loads(data)
        elif msg_type == T_HELLO:
            old = self.hello
            self.hello = json.loads(data)
            if old and (
                old.get("cfg", {}).get("audio") != self.hello.get("cfg", {}).get("audio")
                or old.get("video") != self.hello.get("video")
            ):
                self.rec_restart = True
            self._ensure_camera_record()
        elif msg_type == T_MOTION:
            j = json.loads(data)
            self.motion_on = bool(j.get("on"))
        await self.recorder.drain()

    async def on_video(self, data: bytes) -> None:
        if len(data) < 9:
            return
        flags = data[0]
        pts = struct.unpack(">q", data[1:9])[0]
        frame = data[9:]

        if flags & 2:
            # SPS / PPS codec configuration (Annex-B)
            if self.config_annexb != frame:
                if self.config_annexb is not None:
                    self.rec_restart = True
                self.config_annexb = frame
                self._decoder = av.CodecContext.create("h264", "r")
                self._need_keyframe = True
            return

        key = bool(flags & 1)

        # Start / restart FFmpeg recording if ffmpeg is available
        want_rec = bool(self.cfg.get("record", True))
        if key and (self.rec_restart or (want_rec and not self.recorder.active)):
            self.rec_restart = False
            await self.recorder.stop()
            if want_rec and self.config_annexb and self.manager.ffmpeg:
                w, h = self.video_size()
                has_audio = bool(self.hello and self.hello.get("cfg", {}).get("audio"))
                await self.recorder.start(
                    self.config_annexb,
                    has_audio,
                    w,
                    h,
                    self.cfg.get("rotate", 0),
                    _APP_CFG_DEFAULTS,
                    self.manager.ffmpeg,
                )
        self.recorder.video(pts, key, frame)

        # Decode H.264 frame to RGB/JPEG and push into SafeGuard AI pipeline
        cam_id = self.cfg.get("camera_id") or self._ensure_camera_record()
        if not cam_id:
            return

        if self._need_keyframe:
            if not key:
                self.request_key()
                return
            self._need_keyframe = False

        if self._decoder is None:
            self._decoder = av.CodecContext.create("h264", "r")

        pkt_bytes = (self.config_annexb + frame) if (key and self.config_annexb) else frame
        try:
            packet = av.Packet(pkt_bytes)
            decoded_frames = self._decoder.decode(packet)
        except Exception as exc:
            logger.debug("H.264 decode error for %s: %s", self.id, exc)
            self._need_keyframe = True
            self.request_key()
            return

        now = time.time()
        if not decoded_frames or (now - self._last_emit_at < 0.065):
            return

        self._last_emit_at = now
        vf = decoded_frames[-1]
        img = vf.to_ndarray(format="bgr24")
        rot = int(self.cfg.get("rotate", 0)) % 360
        if rot == 90:
            img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
        elif rot == 180:
            img = cv2.rotate(img, cv2.ROTATE_180)
        elif rot == 270:
            img = cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)

        ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
        if ok:
            note_frame(cam_id, buf.tobytes())
            if now - self._last_db_online_at > 15.0:
                self._last_db_online_at = now
                self._mark_camera_status("online")


class OldPhoneManager:
    """Manages UDP beacon discovery, TCP connections, and commands for OldPhone CCTV devices."""

    def __init__(self):
        self.cfg = self._load_cfg()
        self.ffmpeg = find_tool("ffmpeg", None, str(_BACKEND_DIR))
        self.devices: dict[str, OldPhoneDevice] = {}
        self.discovered: dict[str, dict[str, Any]] = {}  # ip -> {id, name, port, paired, seen}
        self.links: dict[tuple[str, Any], asyncio.Task] = {}
        self.suppressed: dict[tuple[str, Any], float] = {}
        self._tasks: list[asyncio.Task] = []
        self._beacon_sock: socket.socket | None = None
        self._running = False

    def _load_cfg(self) -> dict[str, Any]:
        if _CONFIG_PATH.exists():
            try:
                cfg = json.loads(_CONFIG_PATH.read_text(encoding="utf-8"))
                cfg.setdefault("key", secrets.token_hex(16))
                cfg.setdefault("cameras", {})
                cfg.setdefault("manual_hosts", [])
                return cfg
            except Exception:
                pass
        cfg = {
            "key": secrets.token_hex(16),
            "cameras": {},
            "manual_hosts": [],
        }
        _CONFIG_PATH.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        return cfg

    def save_cfg(self) -> None:
        _CONFIG_PATH.write_text(json.dumps(self.cfg, indent=2), encoding="utf-8")

    def get_device(self, phone_id: str) -> OldPhoneDevice:
        dev = self.devices.get(phone_id)
        if not dev:
            dev = OldPhoneDevice(self, phone_id)
            self.devices[phone_id] = dev
        return dev

    async def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._tasks = [
            asyncio.create_task(self._beacon_listener(), name="oldphone-beacon"),
            asyncio.create_task(self._supervisor(), name="oldphone-supervisor"),
        ]
        logger.info("OldPhone CCTV manager started (UDP %s / TCP %s)", BEACON_PORT, PHONE_PORT)

    async def stop(self) -> None:
        self._running = False
        for t in self._tasks:
            t.cancel()
        self._tasks.clear()
        for t in self.links.values():
            t.cancel()
        self.links.clear()
        if self._beacon_sock:
            try:
                self._beacon_sock.close()
            except Exception:
                pass
            self._beacon_sock = None
        for dev in self.devices.values():
            await dev.recorder.stop()
            if dev.writer:
                try:
                    dev.writer.close()
                except Exception:
                    pass

    async def _beacon_listener(self) -> None:
        """Listen for OldPhoneCCTV.apk UDP broadcast beacons on port 47800."""
        loop = asyncio.get_running_loop()
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("", BEACON_PORT))
        except OSError as exc:
            logger.warning("Could not bind OldPhone UDP beacon port %s: %s", BEACON_PORT, exc)
            sock.close()
            return
        sock.setblocking(False)
        self._beacon_sock = sock

        while self._running:
            try:
                data, (ip, _) = await loop.sock_recvfrom(sock, 4096)
                msg = json.loads(data.decode(errors="replace"))
                if msg.get("oldphonecctv") != 1:
                    continue
                self.discovered[ip] = {
                    "id": msg.get("id") or ip,
                    "name": msg.get("name") or ip,
                    "port": int(msg.get("port") or PHONE_PORT),
                    "paired": bool(msg.get("paired")),
                    "seen": time.time(),
                }
            except asyncio.CancelledError:
                break
            except Exception:
                await asyncio.sleep(0.5)

    def _desired_targets(self) -> set[tuple[str, Any]]:
        now = time.time()
        targets: set[tuple[str, Any]] = set()
        for ip, info in list(self.discovered.items()):
            if now - info["seen"] < 30:
                targets.add(("wifi", f"{ip}:{info['port']}"))
        for host in self.cfg.get("manual_hosts", []):
            if ":" in str(host):
                targets.add(("wifi", str(host)))
            else:
                targets.add(("wifi", f"{host}:{PHONE_PORT}"))
        for dev in self.devices.values():
            if dev.target:
                targets.add(dev.target)
        return {t for t in targets if self.suppressed.get(t, 0) < now}

    async def _supervisor(self) -> None:
        while self._running:
            try:
                for target in self._desired_targets():
                    task = self.links.get(target)
                    if task is None or task.done():
                        self.links[target] = asyncio.create_task(self._link(target))
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.debug("OldPhone supervisor error: %s", exc)
            await asyncio.sleep(3)

    async def _ping(self, dev: OldPhoneDevice, w: asyncio.StreamWriter) -> None:
        while dev.writer is w:
            await asyncio.sleep(10)
            if dev.writer is w:
                dev.cmd({"cmd": "ping"})

    async def _link(self, target: tuple[str, Any]) -> None:
        _, val = target
        host, _, port_str = str(val).rpartition(":")
        port = int(port_str) if port_str else PHONE_PORT
        try:
            r, w = await asyncio.wait_for(asyncio.open_connection(host, port), 5)
        except Exception:
            await asyncio.sleep(3)
            return

        auth_payload = json.dumps({"cmd": "auth", "key": self.cfg["key"]}).encode()
        w.write(bytes([T_CMD]) + struct.pack(">I", len(auth_payload)) + auth_payload)

        dev: OldPhoneDevice | None = None
        pinger: asyncio.Task | None = None
        try:
            while self._running:
                hdr = await asyncio.wait_for(r.readexactly(5), 20 if dev else 10)
                msg_type, length = hdr[0], struct.unpack(">I", hdr[1:])[0]
                data = await asyncio.wait_for(r.readexactly(length), 20)

                if dev is None:
                    if msg_type == T_STATUS and b"bad key" in data:
                        logger.warning(
                            "OldPhone at %s is paired with another PC. Reset pairing on the phone to connect here.",
                            host,
                        )
                        self.suppressed[target] = time.time() + 120
                        return
                    if msg_type != T_HELLO:
                        continue
                    hello = json.loads(data)
                    phone_id = hello.get("id") or f"{hello.get('model', 'phone')}-{host}"
                    dev = self.get_device(phone_id)
                    if dev.writer is not None and dev.writer is not w:
                        try:
                            dev.writer.close()
                        except Exception:
                            pass
                    dev.writer = w
                    dev.target = target
                    dev.since = time.time()
                    dev.addr = f"{host}:{port}"
                    dev.error = None
                    if hello.get("name") and not dev.cfg.get("name"):
                        dev.cfg["name"] = hello["name"]
                        self.save_cfg()
                    logger.info("[%s] OldPhone connected via %s (%s)", dev.name, dev.addr, hello.get("video"))
                    pinger = asyncio.create_task(self._ping(dev, w))
                    await dev.on_message(msg_type, data)
                    continue

                await dev.on_message(msg_type, data)
        except (asyncio.IncompleteReadError, ConnectionError, asyncio.TimeoutError, OSError):
            pass
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.debug("OldPhone link error (%s): %s", host, exc)
        finally:
            if pinger:
                pinger.cancel()
            try:
                w.close()
            except Exception:
                pass
            if dev and dev.writer is w:
                dev.writer = None
                dev.hello = None
                dev.config_annexb = None
                dev.status = None
                dev.since = None
                dev.motion_on = False
                dev.error = "Lost connection to phone — reconnecting..."
                dev._mark_camera_status("offline")
                await dev.recorder.stop()

    async def connect_manual(
        self,
        host: str,
        port: int = PHONE_PORT,
        camera_id: int | None = None,
        org_id: int | None = None,
        name: str | None = None,
    ) -> dict[str, Any]:
        host = host.strip()
        target_str = f"{host}:{port}"

        # Quick TCP reachability check so we give immediate, actionable feedback
        try:
            _, test_w = await asyncio.wait_for(asyncio.open_connection(host, port), 3.5)
            test_w.close()
            try:
                await test_w.wait_closed()
            except Exception:
                pass
        except asyncio.TimeoutError:
            return {
                "connected": False,
                "target": target_str,
                "message": (
                    f"Timed out connecting to {target_str}. "
                    "Make sure OldPhoneCCTV is open with 'Start camera' tapped, and both devices are on the same Wi-Fi (not a guest/isolated hotspot)."
                ),
            }
        except ConnectionRefusedError:
            return {
                "connected": False,
                "target": target_str,
                "message": (
                    f"Phone at {host} refused port {port}. "
                    "Open OldPhoneCCTV on your phone and tap 'Start camera' first."
                ),
            }
        except OSError as exc:
            return {
                "connected": False,
                "target": target_str,
                "message": f"Cannot reach {target_str}: {exc}",
            }

        if target_str not in self.cfg["manual_hosts"]:
            self.cfg["manual_hosts"].append(target_str)
            self.save_cfg()

        target = ("wifi", target_str)
        self.suppressed.pop(target, None)
        task = self.links.get(target)
        if task is None or task.done():
            self.links[target] = asyncio.create_task(self._link(target))

        # Wait briefly for HELLO so we can bind camera_id/name immediately if online
        for _ in range(16):
            await asyncio.sleep(0.25)
            for dev in self.devices.values():
                if dev.addr == target_str and dev.connected:
                    if name:
                        dev.cfg["name"] = name
                    if camera_id:
                        dev.cfg["camera_id"] = camera_id
                    self.save_cfg()
                    dev._ensure_camera_record(org_id=org_id)
                    return {"connected": True, "device": dev.public()}
        return {
            "connected": False,
            "target": target_str,
            "message": f"Reached {target_str}, waiting for camera handshake. If it was paired to another PC, tap Reset Pairing in the phone app.",
        }

    def list_devices(self) -> list[dict[str, Any]]:
        out = [dev.public() for dev in self.devices.values()]
        known_addrs = {d["addr"] for d in out if d.get("addr")}
        now = time.time()
        for ip, info in self.discovered.items():
            addr = f"{ip}:{info['port']}"
            if now - info["seen"] < 30 and addr not in known_addrs:
                out.append({
                    "id": info["id"],
                    "name": info["name"],
                    "connected": False,
                    "addr": addr,
                    "since": None,
                    "hello": None,
                    "status": None,
                    "error": "Discovered on Wi-Fi — connecting...",
                    "rotate": 0,
                    "camera_id": None,
                    "motion": False,
                    "rec": {"enabled": True, "active": False, "error": None},
                })
        return out

    def get_clips(self, phone_id: str) -> list[dict[str, Any]]:
        dev = self.devices.get(phone_id)
        if not dev:
            return []
        return list_clips(dev.dir, dev.recorder.active)


oldphone_manager = OldPhoneManager()
