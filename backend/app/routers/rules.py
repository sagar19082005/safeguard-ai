"""Safety Rules and PPE types router."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Location, PPEType, SafetyRule, User
from ..schemas.rules import (
    PPETypeResponse,
    SafetyRuleCreate,
    SafetyRuleResponse,
    SafetyRuleUpdate,
)
from ..security import current_user, require_roles

router = APIRouter(prefix="/api/rules", tags=["Safety Rules"])


@router.get("/ppe-types", response_model=list[PPETypeResponse])
def list_ppe_types(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """List all available standard PPE types."""
    ppes = db.scalars(select(PPEType).order_by(PPEType.name)).all()
    return ppes


@router.get("", response_model=list[SafetyRuleResponse])
def list_rules(
    location_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List all safety rules configured for the organization's locations."""
    query = (
        select(SafetyRule, Location.name, Location.site, PPEType.code, PPEType.name)
        .join(Location, SafetyRule.location_id == Location.id)
        .join(PPEType, SafetyRule.ppe_type_id == PPEType.id)
        .where(Location.organization_id == user.organization_id)
        .order_by(Location.name, PPEType.name)
    )
    if location_id:
        query = query.where(SafetyRule.location_id == location_id)

    rows = db.execute(query).all()
    result = []
    for rule, loc_name, site_name, ppe_code, ppe_name in rows:
        result.append(
            SafetyRuleResponse(
                id=rule.id,
                location_id=rule.location_id,
                ppe_type_id=rule.ppe_type_id,
                requirement=rule.requirement,
                severity=rule.severity,
                enabled=rule.enabled,
                location_name=loc_name,
                site_name=site_name,
                ppe_code=ppe_code,
                ppe_name=ppe_name,
                created_at=rule.created_at,
                updated_at=rule.updated_at,
            )
        )
    return result


@router.post("", response_model=SafetyRuleResponse, status_code=status.HTTP_201_CREATED)
def create_rule(
    data: SafetyRuleCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Add a required or optional PPE safety rule to a location."""
    # Verify location belongs to organization
    loc = db.scalar(
        select(Location).where(
            Location.id == data.location_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")

    ppe = db.get(PPEType, data.ppe_type_id)
    if not ppe:
        raise HTTPException(status_code=404, detail="PPE Type not found")

    existing = db.scalar(
        select(SafetyRule).where(
            SafetyRule.location_id == data.location_id,
            SafetyRule.ppe_type_id == data.ppe_type_id,
        )
    )
    if existing:
        raise HTTPException(status_code=409, detail="A rule for this PPE item and location already exists")

    rule = SafetyRule(
        location_id=data.location_id,
        ppe_type_id=data.ppe_type_id,
        requirement=data.requirement,
        severity=data.severity,
        enabled=data.enabled,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)

    return SafetyRuleResponse(
        id=rule.id,
        location_id=rule.location_id,
        ppe_type_id=rule.ppe_type_id,
        requirement=rule.requirement,
        severity=rule.severity,
        enabled=rule.enabled,
        location_name=loc.name,
        site_name=loc.site,
        ppe_code=ppe.code,
        ppe_name=ppe.name,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


@router.put("/{rule_id}", response_model=SafetyRuleResponse)
def update_rule(
    rule_id: int,
    data: SafetyRuleUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Update rule requirement, severity, or toggle enabled status."""
    query = (
        select(SafetyRule, Location.name, Location.site, PPEType.code, PPEType.name)
        .join(Location, SafetyRule.location_id == Location.id)
        .join(PPEType, SafetyRule.ppe_type_id == PPEType.id)
        .where(SafetyRule.id == rule_id, Location.organization_id == user.organization_id)
    )
    row = db.execute(query).first()
    if not row:
        raise HTTPException(status_code=404, detail="Safety rule not found")

    rule, loc_name, site_name, ppe_code, ppe_name = row
    if data.requirement is not None:
        rule.requirement = data.requirement
    if data.severity is not None:
        rule.severity = data.severity
    if data.enabled is not None:
        rule.enabled = data.enabled

    db.commit()
    db.refresh(rule)

    return SafetyRuleResponse(
        id=rule.id,
        location_id=rule.location_id,
        ppe_type_id=rule.ppe_type_id,
        requirement=rule.requirement,
        severity=rule.severity,
        enabled=rule.enabled,
        location_name=loc_name,
        site_name=site_name,
        ppe_code=ppe_code,
        ppe_name=ppe_name,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


@router.delete("/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin")),
):
    """Delete a safety rule."""
    rule = db.scalar(
        select(SafetyRule)
        .join(Location)
        .where(SafetyRule.id == rule_id, Location.organization_id == user.organization_id)
    )
    if not rule:
        raise HTTPException(status_code=404, detail="Safety rule not found")
    db.delete(rule)
    db.commit()
