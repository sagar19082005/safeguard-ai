"""Pydantic schemas for Organization and User Settings."""

from datetime import datetime
from pydantic import BaseModel, Field


class OrgSettingsResponse(BaseModel):
    id: int
    name: str
    evidence_retention_days: int
    alert_cooldown_seconds: int = 180
    created_at: datetime


class OrgSettingsUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    evidence_retention_days: int | None = Field(default=None, ge=1, le=365)
    alert_cooldown_seconds: int | None = Field(default=None, ge=10, le=3600)


class NotificationSettingsResponse(BaseModel):
    browser_enabled: bool
    email_enabled: bool
    sound_enabled: bool
    escalation_minutes: int


class NotificationSettingsUpdate(BaseModel):
    browser_enabled: bool | None = None
    email_enabled: bool | None = None
    sound_enabled: bool | None = None
    escalation_minutes: int | None = Field(default=None, ge=1, le=120)


class TeamMemberCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=254)
    role: str = Field(default="safety_officer", description="admin | safety_officer | viewer")
    password: str = Field(min_length=8)


class TeamMemberResponse(BaseModel):
    id: int
    full_name: str
    email: str
    role: str
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True
