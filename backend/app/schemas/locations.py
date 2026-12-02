"""Pydantic schemas for Locations and Sites."""

from datetime import datetime
from pydantic import BaseModel, Field


class LocationBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    site: str | None = Field(default=None, max_length=120)


class LocationCreate(LocationBase):
    pass


class LocationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    site: str | None = Field(default=None, max_length=120)


class LocationResponse(LocationBase):
    id: int
    organization_id: int
    created_at: datetime
    updated_at: datetime
    camera_count: int = 0
    active_rules_count: int = 0

    class Config:
        from_attributes = True
