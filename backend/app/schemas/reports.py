"""Pydantic schemas for Safety Compliance Reports."""

from datetime import datetime
from typing import Any
from pydantic import BaseModel, Field


class ReportGenerateRequest(BaseModel):
    kind: str = Field(default="weekly", description="daily | weekly | monthly | executive")
    location_id: int | None = None


class ReportResponse(BaseModel):
    id: int
    organization_id: int
    kind: str
    params: dict[str, Any] | None = None
    created_by_name: str | None = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
