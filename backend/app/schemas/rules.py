"""Pydantic schemas for Safety Rules and PPE Types."""

from datetime import datetime
from pydantic import BaseModel, Field


class PPETypeResponse(BaseModel):
    id: int
    code: str
    name: str

    class Config:
        from_attributes = True


class SafetyRuleBase(BaseModel):
    location_id: int
    ppe_type_id: int
    requirement: str = Field(default="required", description="required | optional")
    severity: str = Field(default="high", description="critical | high | medium | low")
    enabled: bool = True


class SafetyRuleCreate(SafetyRuleBase):
    pass


class SafetyRuleUpdate(BaseModel):
    requirement: str | None = None
    severity: str | None = None
    enabled: bool | None = None


class SafetyRuleResponse(SafetyRuleBase):
    id: int
    location_name: str | None = None
    site_name: str | None = None
    ppe_code: str | None = None
    ppe_name: str | None = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True
