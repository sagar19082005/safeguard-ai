import os
import unittest

os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = "sqlite:///./test-security.db"
os.environ["SECRET_KEY"] = "unit-test-secret-key-that-is-at-least-32-characters"

import bcrypt

from app.routers.cameras import _mask_stream_url
from app.security import hash_password, verify_password


class SecurityTests(unittest.TestCase):
    def test_long_passwords_use_bcrypt_sha256_and_verify(self):
        password = "safety-" * 20
        hashed = hash_password(password)

        self.assertTrue(hashed.startswith("bcrypt-sha256$"))
        self.assertTrue(verify_password(password, hashed))
        self.assertFalse(verify_password(password + "different", hashed))

    def test_legacy_bcrypt_hashes_keep_their_72_byte_compatibility(self):
        password = "x" * 80
        legacy_hash = bcrypt.hashpw(password.encode()[:72], bcrypt.gensalt()).decode()

        self.assertTrue(verify_password(password, legacy_hash))
        self.assertFalse(verify_password("y" + password[1:], legacy_hash))

    def test_camera_connection_source_masks_url_credentials(self):
        connection = _mask_stream_url(
            "rtsp://operator:password@camera.example:554/live?token=secret&profile=low"
        )

        self.assertNotIn("operator", connection)
        self.assertNotIn("password", connection)
        self.assertNotIn("secret", connection)
        self.assertIn("***:***@camera.example:554", connection)
        self.assertIn("token=***", connection)
        self.assertIn("profile=low", connection)


if __name__ == "__main__":
    unittest.main()
