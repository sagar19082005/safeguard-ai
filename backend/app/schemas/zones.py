"""Pydantic schemas for Monitoring Zones, PPE Requirements, and Camera Mapping."""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field


SeverityLevel = Literal["critical", "high", "medium", "low"]


class ZoneCameraSummary(BaseModel):
    id: int
    name: str
    kind: str
    status: str
    stream_active: bool = False


class ZonePPERequirement(BaseModel):
    ppe_type_id: int
    code: str
    name: str
    required: bool
    severity: str = "high"
    ai_supported: bool = False


class ZoneResponse(BaseModel):
    id: int
    organization_id: int
    name: str
    site: str | None = None
    cameras: list[ZoneCameraSummary] = []
    ppe_requirements: list[ZonePPERequirement] = []
    total_violations: int = 0
    active_alerts: int = 0
    created_at: datetime
    updated_at: datetime


class ZonePPEItemInput(BaseModel):
    code: str
    required: bool
    severity: SeverityLevel = "high"


class ZoneCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    site: str | None = Field(default=None, max_length=120)
    ppe_requirements: list[ZonePPEItemInput] = []
    camera_ids: list[int] = []


class ZoneUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    site: str | None = Field(default=None, max_length=120)
    ppe_requirements: list[ZonePPEItemInput] | None = None
    camera_ids: list[int] | None = None


class ZonePPEUpdateRequest(BaseModel):
    requirements: list[ZonePPEItemInput]


class ZoneCamerasUpdateRequest(BaseModel):
    camera_ids: list[int]
