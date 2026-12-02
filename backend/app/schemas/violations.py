"""Pydantic schemas for Violations and Detections."""

from datetime import datetime
from pydantic import BaseModel, Field


class ViolationResponse(BaseModel):
    id: int
    organization_id: int
    camera_id: int
    camera_name: str | None = None
    location_id: int | None = None
    location_name: str | None = None
    ppe_type_id: int
    ppe_name: str | None = None
    ppe_code: str | None = None
    tracking_id: int | None = None
    confidence: float | None = None
    severity: str
    evidence_path: str | None = None
    review_status: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class ViolationReviewUpdate(BaseModel):
    review_status: str = Field(description="new | reviewed | dismissed")
    comment: str | None = None
