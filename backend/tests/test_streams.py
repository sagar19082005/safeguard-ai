import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

from app.routers import streams


class _DisconnectAfter:
    def __init__(self, checks_before_disconnect):
        self.calls = 0
        self.checks_before_disconnect = checks_before_disconnect

    async def is_disconnected(self):
        self.calls += 1
        return self.calls > self.checks_before_disconnect


class MjpegStreamTests(unittest.IsolatedAsyncioTestCase):
    async def _get_iterator(self, request):
        response = await streams.mjpeg_stream_feed(
            camera_id=1,
            request=request,
            token="test-token",
            db=None,
        )
        return response.body_iterator

    async def test_cached_frame_is_not_repeated_while_idle(self):
        frame = b"jpeg-frame"
        request = _DisconnectAfter(checks_before_disconnect=2)
        with (
            patch.object(streams, "_validate_stream_token"),
            patch.object(streams.stream_manager, "get_camera_frame", return_value=frame),
            patch.object(
                streams.stream_manager,
                "get_stream_health",
                return_value={"active": True},
            ),
            patch.object(streams.asyncio, "sleep", new_callable=AsyncMock),
        ):
            iterator = await self._get_iterator(request)
            first_chunk = await iterator.__anext__()
            self.assertIn(frame, first_chunk)
            with self.assertRaises(StopAsyncIteration):
                await iterator.__anext__()

    async def test_inactive_stream_does_not_send_cached_frame(self):
        request = _DisconnectAfter(checks_before_disconnect=1)
        with (
            patch.object(streams, "_validate_stream_token"),
            patch.object(
                streams.stream_manager,
                "get_camera_frame",
                return_value=b"stale-jpeg-frame",
            ),
            patch.object(
                streams.stream_manager,
                "get_stream_health",
                return_value={"active": False},
            ),
            patch.object(streams.asyncio, "sleep", new_callable=AsyncMock),
        ):
            iterator = await self._get_iterator(request)
            with self.assertRaises(StopAsyncIteration):
                await iterator.__anext__()


class CameraConnectionStatusTests(unittest.IsolatedAsyncioTestCase):
    async def test_livekit_presence_without_recent_frames_is_offline(self):
        camera = SimpleNamespace(
            id=1,
            organization_id=7,
            name="Mobile camera",
            status="online",
        )
        db = MagicMock()
        db.get.return_value = camera
        user = SimpleNamespace(organization_id=7)

        with (
            patch.object(
                streams.stream_manager,
                "get_stream_health",
                return_value={"active": False, "seconds_since_last_frame": 8},
            ),
            patch.object(streams.livekit_service, "is_livekit_configured", return_value=True),
            patch.object(
                streams.livekit_service,
                "list_online_camera_ids",
                new_callable=AsyncMock,
                return_value={1},
            ),
            patch.object(streams.event_bus, "publish"),
        ):
            result = await streams.get_camera_connection_status(1, db=db, user=user)

        self.assertTrue(result["livekit_online"])
        self.assertEqual(result["status"], "offline")
        self.assertEqual(camera.status, "offline")
        db.commit.assert_called_once()

    async def test_recent_frame_keeps_camera_online(self):
        camera = SimpleNamespace(
            id=1,
            organization_id=7,
            name="Mobile camera",
            status="offline",
        )
        db = MagicMock()
        db.get.return_value = camera
        user = SimpleNamespace(organization_id=7)

        with (
            patch.object(
                streams.stream_manager,
                "get_stream_health",
                return_value={"active": True, "seconds_since_last_frame": 1},
            ),
            patch.object(streams.livekit_service, "is_livekit_configured", return_value=False),
            patch.object(streams.event_bus, "publish"),
        ):
            result = await streams.get_camera_connection_status(1, db=db, user=user)

        self.assertEqual(result["status"], "online")
        self.assertEqual(camera.status, "online")
        db.commit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
