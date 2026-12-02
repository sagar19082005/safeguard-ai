"""SQLAlchemy ORM models — 16 tables for the SafeGuard AI schema."""

from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Base class for all models."""
    pass


class TimestampMixin:
    """Mixin that adds id, created_at, updated_at to every model."""

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )


def fk(table: str, *, nullable: bool = False, index: bool = True):
    """Shorthand for a foreign key column."""
    return mapped_column(
        ForeignKey(f"{table}.id", ondelete="CASCADE" if not nullable else "SET NULL"),
        nullable=nullable,
        index=index,
    )


# ── Core ──────────────────────────────────────────────────────


class Organization(TimestampMixin, Base):
    __tablename__ = "organizations"

    name: Mapped[str] = mapped_column(String(160))
    evidence_retention_days: Mapped[int] = mapped_column(Integer, default=30)
    alert_cooldown_seconds: Mapped[int] = mapped_column(Integer, default=180)


class User(TimestampMixin, Base):
    __tablename__ = "users"

    organization_id: Mapped[int] = fk("organizations")
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(100))
    role: Mapped[str] = mapped_column(String(20), default="viewer")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
    )
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[int] = mapped_column(Integer)


# ── Infrastructure ────────────────────────────────────────────


class Location(TimestampMixin, Base):
    __tablename__ = "locations"

    organization_id: Mapped[int] = fk("organizations")
    site: Mapped[str | None] = mapped_column(String(120))
    name: Mapped[str] = mapped_column(String(120))


class Camera(TimestampMixin, Base):
    __tablename__ = "cameras"

    organization_id: Mapped[int] = fk("organizations")
    location_id: Mapped[int | None] = fk("locations", nullable=True)
    name: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="offline", index=True)
    stream_secret_enc: Mapped[str | None] = mapped_column(Text)
    confidence_threshold: Mapped[float] = mapped_column(Float, default=0.5)


# ── PPE & Rules ───────────────────────────────────────────────


class PPEType(TimestampMixin, Base):
    __tablename__ = "ppe_types"

    code: Mapped[str] = mapped_column(String(30), unique=True)
    name: Mapped[str] = mapped_column(String(60))


class SafetyRule(TimestampMixin, Base):
    __tablename__ = "safety_rules"

    location_id: Mapped[int] = fk("locations")
    ppe_type_id: Mapped[int] = fk("ppe_types")
    requirement: Mapped[str] = mapped_column(String(10), default="required")
    severity: Mapped[str] = mapped_column(String(20), default="high")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)

    __table_args__ = (UniqueConstraint("location_id", "ppe_type_id"),)


# ── Detection & Violations ───────────────────────────────────


class DetectionEvent(TimestampMixin, Base):
    __tablename__ = "detection_events"

    camera_id: Mapped[int] = fk("cameras")
    tracking_id: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), index=True)
    confidence: Mapped[float | None] = mapped_column(Float)
    detected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        index=True,
    )
    detail: Mapped[dict | None] = mapped_column(JSON)


class Violation(TimestampMixin, Base):
    __tablename__ = "violations"

    organization_id: Mapped[int] = fk("organizations")
    camera_id: Mapped[int] = fk("cameras")
    location_id: Mapped[int | None] = fk("locations", nullable=True)
    ppe_type_id: Mapped[int] = fk("ppe_types")
    tracking_id: Mapped[int | None] = mapped_column(Integer)
    confidence: Mapped[float | None] = mapped_column(Float)
    severity: Mapped[str] = mapped_column(String(20), default="high")
    evidence_path: Mapped[str | None] = mapped_column(String(300))
    review_status: Mapped[str] = mapped_column(String(20), default="new", index=True)


# ── Alerts ────────────────────────────────────────────────────


class Alert(TimestampMixin, Base):
    __tablename__ = "alerts"

    organization_id: Mapped[int] = fk("organizations")
    violation_id: Mapped[int] = fk("violations")
    status: Mapped[str] = mapped_column(String(20), default="new", index=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    comment: Mapped[str | None] = mapped_column(Text)


class AlertAssignment(TimestampMixin, Base):
    __tablename__ = "alert_assignments"

    alert_id: Mapped[int] = fk("alerts")
    user_id: Mapped[int] = fk("users")


# ── Notifications ─────────────────────────────────────────────


class Notification(TimestampMixin, Base):
    __tablename__ = "notifications"

    user_id: Mapped[int] = fk("users")
    alert_id: Mapped[int | None] = fk("alerts", nullable=True)
    channel: Mapped[str] = mapped_column(String(20))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class NotificationSetting(TimestampMixin, Base):
    __tablename__ = "notification_settings"

    user_id: Mapped[int] = fk("users")
    browser_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    email_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    sound_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    escalation_minutes: Mapped[int] = mapped_column(Integer, default=10)


# ── Reports & Audit ──────────────────────────────────────────


class Report(TimestampMixin, Base):
    __tablename__ = "reports"

    organization_id: Mapped[int] = fk("organizations")
    kind: Mapped[str] = mapped_column(String(40))
    params: Mapped[dict | None] = mapped_column(JSON)
    created_by: Mapped[int | None] = fk("users", nullable=True)


class RestrictedZone(TimestampMixin, Base):
    __tablename__ = "restricted_zones"

    camera_id: Mapped[int] = fk("cameras")
    name: Mapped[str] = mapped_column(String(120))
    polygon: Mapped[list] = mapped_column(JSON)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class AuditLog(TimestampMixin, Base):
    __tablename__ = "audit_logs"

    organization_id: Mapped[int | None] = fk("organizations", nullable=True)
    user_id: Mapped[int | None] = fk("users", nullable=True)
    action: Mapped[str] = mapped_column(String(80))
    detail: Mapped[dict | None] = mapped_column(JSON)
