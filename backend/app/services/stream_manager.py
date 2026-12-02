"""Multi-Camera Stream Manager — Handles Webcams, Mobile Pairing Tokens, and RTSP Gateways."""

import logging
import secrets
import threading
import time
from typing import Any

import cv2

logger = logging.getLogger(__name__)


class StreamManager:
    """Manages active camera stream buffers, mobile camera pairing tokens, and RTSP feeds."""

    def __init__(self):
        self._lock = threading.Lock()
        # camera_id -> latest JPEG bytes
        self._frame_cache: dict[int, bytes] = {}
        # camera_id -> timestamp of last frame received
        self._last_frame_time: dict[int, float] = {}
        # camera_id -> total frame counter
        self._frame_counts: dict[int, int] = {}
        # token -> {"camera_id": int, "created_at": float, "expires_at": float, "is_active": bool}
        self._pairing_tokens: dict[str, dict[str, Any]] = {}
        # camera_id -> latest PPE inference snapshot
        self._analysis: dict[int, dict[str, Any]] = {}

    def create_mobile_pairing_token(self, camera_id: int, expiry_minutes: int = 20) -> str:
        """Generate a cryptographically random, short-lived mobile pairing token."""
        token = secrets.token_urlsafe(18)
        now = time.time()
        with self._lock:
            # Prune expired tokens before adding a new one to keep memory bounded
            expired = [k for k, v in self._pairing_tokens.items() if now > v["expires_at"]]
            for k in expired:
                del self._pairing_tokens[k]
            if len(self._pairing_tokens) >= 500:
                oldest_key = min(self._pairing_tokens, key=lambda k: self._pairing_tokens[k]["created_at"])
                del self._pairing_tokens[oldest_key]
            self._pairing_tokens[token] = {
                "camera_id": camera_id,
                "created_at": now,
                "expires_at": now + (expiry_minutes * 60),
                "is_active": True,
            }
        return token

    def prune_stale_state(self, max_idle_seconds: float = 600.0) -> int:
        """Evict expired pairing tokens and stale frame caches to keep memory flat over long runs."""
        now = time.time()
        removed = 0
        with self._lock:
            expired_tokens = [k for k, v in self._pairing_tokens.items() if now > v["expires_at"]]
            for k in expired_tokens:
                del self._pairing_tokens[k]
                removed += 1

            stale_cams = [
                cid for cid, last_t in self._last_frame_time.items()
                if (now - last_t) > max_idle_seconds
            ]
            for cid in stale_cams:
                self._frame_cache.pop(cid, None)
                self._last_frame_time.pop(cid, None)
                self._frame_counts.pop(cid, None)
                self._analysis.pop(cid, None)
                removed += 1
        return removed

    def validate_pairing_token(self, token: str) -> dict[str, Any] | None:
        """Verify token is valid, active, and not expired."""
        with self._lock:
            record = self._pairing_tokens.get(token)
            if not record or not record.get("is_active", True):
                return None
            if time.time() > record["expires_at"]:
                del self._pairing_tokens[token]
                return None
            return dict(record)

    def invalidate_camera_tokens(self, camera_id: int) -> None:
        """Revoke all mobile pairing tokens associated with a camera."""
        with self._lock:
            to_delete = [
                tok
                for tok, rec in self._pairing_tokens.items()
                if rec.get("camera_id") == camera_id
            ]
            for tok in to_delete:
                del self._pairing_tokens[tok]

    def update_camera_frame(self, camera_id: int, jpeg_bytes: bytes) -> None:
        """Update the latest frame cache for a camera feed."""
        with self._lock:
            self._frame_cache[camera_id] = jpeg_bytes
            self._last_frame_time[camera_id] = time.time()
            self._frame_counts[camera_id] = self._frame_counts.get(camera_id, 0) + 1

    def get_camera_frame(self, camera_id: int) -> bytes | None:
        """Retrieve the latest cached frame for a camera."""
        with self._lock:
            return self._frame_cache.get(camera_id)

    def clear_camera_stream(self, camera_id: int) -> None:
        """Clear cached frames, analysis, and pairing tokens when a camera disconnects."""
        with self._lock:
            self._frame_cache.pop(camera_id, None)
            self._last_frame_time.pop(camera_id, None)
            self._frame_counts.pop(camera_id, None)
            self._analysis.pop(camera_id, None)
        self.invalidate_camera_tokens(camera_id)

    def clear_analysis(self, camera_id: int) -> None:
        """Clear latest inference snapshot so zone rule changes take immediate visual effect."""
        with self._lock:
            self._analysis.pop(camera_id, None)

    def set_analysis(self, camera_id: int, snapshot: dict[str, Any]) -> None:
        """Store the latest PPE inference result for a camera."""
        with self._lock:
            self._analysis[camera_id] = snapshot

    def get_analysis(self, camera_id: int) -> dict[str, Any] | None:
        """Return the latest PPE inference result, if one exists."""
        with self._lock:
            return self._analysis.get(camera_id)

    def get_stream_health(self, camera_id: int) -> dict[str, Any]:
        """Check if camera has sent a recent frame within last 6.0 seconds."""
        with self._lock:
            last_t = self._last_frame_time.get(camera_id)
            total = self._frame_counts.get(camera_id, 0)
        if not last_t:
            return {"active": False, "seconds_since_last_frame": None, "total_frames": 0}
        diff = round(time.time() - last_t, 2)
        return {
            "active": diff <= 6.0,
            "seconds_since_last_frame": diff,
            "total_frames": total,
        }

    def test_rtsp_stream(self, rtsp_url: str, timeout_seconds: int = 4) -> dict[str, Any]:
        """Validate RTSP or IP camera stream accessibility without freezing server threads."""
        cap = None
        try:
            timeout_ms = max(1, int(timeout_seconds * 1000))
            cap = cv2.VideoCapture()
            opened = cap.open(
                rtsp_url,
                cv2.CAP_FFMPEG,
                [
                    cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,
                    timeout_ms,
                    cv2.CAP_PROP_READ_TIMEOUT_MSEC,
                    timeout_ms,
                ],
            )
            if not opened or not cap.isOpened():
                return {"ok": False, "message": "Unable to open RTSP/IP camera stream."}
            success, frame = cap.read()
            if success and frame is not None:
                h, w = frame.shape[:2]
                return {"ok": True, "resolution": f"{w}x{h}", "message": "Connection verified successfully"}
            return {"ok": False, "message": "Camera reached but stream frame could not be read."}
        except Exception as exc:
            logger.warning("RTSP/IP camera validation failed (%s).", type(exc).__name__)
            return {"ok": False, "message": "Camera stream validation failed."}
        finally:
            if cap is not None:
                cap.release()


stream_manager = StreamManager()
