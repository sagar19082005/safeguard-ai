"""Pydantic schemas for Safety Alerts and Incident Response."""

from datetime import datetime
from pydantic import BaseModel, Field


class AlertAssignmentInfo(BaseModel):
    user_id: int
    user_name: str
    user_email: str


class AlertResponse(BaseModel):
    id: int
    organization_id: int
    violation_id: int
    camera_id: int | None = None
    location_id: int | None = None
    status: str
    acknowledged_at: datetime | None = None
    resolved_at: datetime | None = None
    comment: str | None = None
    created_at: datetime
    updated_at: datetime

    # Denormalized violation info for UI display
    ppe_name: str | None = None
    ppe_code: str | None = None
    severity: str | None = None
    confidence: float | None = None
    location_name: str | None = None
    camera_name: str | None = None
    evidence_path: str | None = None
    assigned_users: list[AlertAssignmentInfo] = []

    class Config:
        from_attributes = True


class AlertAcknowledgeRequest(BaseModel):
    comment: str | None = None


class AlertResolveRequest(BaseModel):
    comment: str = Field(default="Safety issue corrected and verified.", min_length=2, description="Resolution notes")


class AlertAssignRequest(BaseModel):
    user_id: int
