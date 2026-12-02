"""Application configuration loaded from environment variables."""

import os
from pathlib import Path
from typing import Union
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _find_env_file() -> str | None:
    """Locate .env relative to this file or current working directory."""
    # Check parent of app (i.e. backend/.env)
    backend_env = Path(__file__).resolve().parent.parent / ".env"
    if backend_env.is_file():
        return str(backend_env)
    # Check root .env
    root_env = Path(__file__).resolve().parent.parent.parent / ".env"
    if root_env.is_file():
        return str(root_env)
    # Check current directory
    cwd_env = Path(".env")
    if cwd_env.is_file():
        return str(cwd_env)
    return None


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_find_env_file(),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Security — required secret key for JWT encoding/decoding
    secret_key: str

    app_env: str = "production"

    # Database — SQLite for local development, PostgreSQL for production
    database_url: str = "sqlite:///./safeguard.db"

    # Uploaded images, videos, and evidence. Set to a mounted volume in production
    # when persistent local storage is configured.
    uploads_dir: Path = Path(__file__).resolve().parent.parent / "static" / "uploads"

    # JWT token lifetime in minutes
    access_token_minutes: int = 480

    # Password recovery email delivery (optional in local development)
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_use_tls: bool = True

    # LiveKit Cloud (WebRTC). API secret stays on the backend only.
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""

    # Allowed CORS origins (can be list or comma-separated string from env)
    cors_origins: Union[list[str], str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    @field_validator("database_url", mode="before")
    @classmethod
    def fix_database_url(cls, v: str) -> str:
        if not v:
            return "sqlite:///./safeguard.db"
        # Render PostgreSQL URLs start with postgres://, which SQLAlchemy 2.0 rejects
        if v.startswith("postgres://"):
            return v.replace("postgres://", "postgresql+psycopg://", 1)
        if v.startswith("postgresql://") and not v.startswith("postgresql+"):
            return v.replace("postgresql://", "postgresql+psycopg://", 1)
        return v

    @field_validator("secret_key")
    @classmethod
    def validate_secret_key(cls, value: str) -> str:
        if len(value) < 32:
            raise ValueError("SECRET_KEY must contain at least 32 characters.")
        if value.lower().startswith(("change-me", "replace-with", "your-")):
            raise ValueError("SECRET_KEY must be replaced with a generated secret.")
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, v: Union[list[str], str]) -> list[str]:
        if isinstance(v, str):
            origins = [origin.strip() for origin in v.split(",") if origin.strip()]
        else:
            origins = v
        if "*" in origins:
            raise ValueError("CORS_ORIGINS must list explicit trusted origins; wildcard is not allowed.")
        return origins

    @model_validator(mode="after")
    def validate_production_storage(self):
        if self.app_env.strip().lower() in {"production", "prod"}:
            if self.database_url.startswith("sqlite"):
                raise ValueError("Production deployments require a persistent PostgreSQL DATABASE_URL.")
            if not os.environ.get("UPLOADS_DIR"):
                raise ValueError("Production deployments require UPLOADS_DIR on persistent storage.")
        return self

    @property
    def email_delivery_configured(self) -> bool:
        return bool(
            self.smtp_host.strip()
            and self.smtp_from_email.strip()
            and (bool(self.smtp_username.strip()) == bool(self.smtp_password))
        )


settings = Settings()
