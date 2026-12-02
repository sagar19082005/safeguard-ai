import unittest
from unittest.mock import patch

from app.services.stream_manager import StreamManager, cv2


class StreamManagerTests(unittest.TestCase):
    def test_rtsp_timeouts_are_passed_when_opening_capture(self):
        manager = StreamManager()
        timeout_ms = 1500

        with patch("app.services.stream_manager.cv2.VideoCapture") as capture_factory:
            capture = capture_factory.return_value
            capture.open.return_value = False

            result = manager.test_rtsp_stream(
                "rtsp://127.0.0.1:1/stream",
                timeout_seconds=1.5,
            )

        self.assertFalse(result["ok"])
        capture.open.assert_called_once_with(
            "rtsp://127.0.0.1:1/stream",
            cv2.CAP_FFMPEG,
            [
                cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,
                timeout_ms,
                cv2.CAP_PROP_READ_TIMEOUT_MSEC,
                timeout_ms,
            ],
        )
        capture.release.assert_called_once()

    def test_rtsp_validation_does_not_echo_credentials_on_error(self):
        manager = StreamManager()

        with patch("app.services.stream_manager.cv2.VideoCapture") as capture_factory:
            capture = capture_factory.return_value
            capture.open.side_effect = RuntimeError(
                "failed to open rtsp://operator:private-password@camera.example"
            )

            result = manager.test_rtsp_stream(
                "rtsp://operator:private-password@camera.example",
                timeout_seconds=1,
            )

        self.assertFalse(result["ok"])
        self.assertNotIn("operator", result["message"])
        self.assertNotIn("private-password", result["message"])
        capture.release.assert_called_once()


if __name__ == "__main__":
    unittest.main()
