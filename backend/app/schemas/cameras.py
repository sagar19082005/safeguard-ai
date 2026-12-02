"""Pydantic schemas for Cameras."""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


CameraKind = Literal["mobile", "webcam", "ip"]


class CameraBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    location_id: int | None = None
    kind: CameraKind = Field(default="webcam", description="mobile | webcam | ip")
    confidence_threshold: float = Field(default=0.5, ge=0.3, le=0.95)


class CameraCreate(CameraBase):
    stream_url: str | None = None


class CameraUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    location_id: int | None = None
    kind: CameraKind | None = None
    status: str | None = None
    stream_url: str | None = None
    confidence_threshold: float | None = Field(default=None, ge=0.3, le=0.95)


class CameraResponse(CameraBase):
    id: int
    organization_id: int
    status: str
    stream_active: bool = False
    connection_source: str = ""
    has_stream_url: bool = False
    location_name: str | None = None
    site_name: str | None = None
    required_ppe: list[str] = []
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
