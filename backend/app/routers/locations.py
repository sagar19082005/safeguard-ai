"""Locations and Sites management router."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Camera, Location, SafetyRule, User
from ..schemas.locations import LocationCreate, LocationResponse, LocationUpdate
from ..security import current_user, require_roles

router = APIRouter(prefix="/api/locations", tags=["Locations"])


@router.get("", response_model=list[LocationResponse])
def list_locations(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List all locations in the organization with related counts."""
    org_id = user.organization_id
    locations = db.scalars(
        select(Location).where(Location.organization_id == org_id).order_by(Location.name)
    ).all()

    result = []
    for loc in locations:
        cam_count = db.scalar(
            select(func.count(Camera.id)).where(Camera.location_id == loc.id)
        ) or 0
        rule_count = db.scalar(
            select(func.count(SafetyRule.id)).where(
                SafetyRule.location_id == loc.id, SafetyRule.enabled.is_(True)
            )
        ) or 0

        res_item = LocationResponse(
            id=loc.id,
            organization_id=loc.organization_id,
            name=loc.name,
            site=loc.site,
            created_at=loc.created_at,
            updated_at=loc.updated_at,
            camera_count=cam_count,
            active_rules_count=rule_count,
        )
        result.append(res_item)
    return result


@router.post("", response_model=LocationResponse, status_code=status.HTTP_201_CREATED)
def create_location(
    data: LocationCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Create a new location."""
    loc = Location(
        organization_id=user.organization_id,
        name=data.name.strip(),
        site=data.site.strip() if data.site else None,
    )
    db.add(loc)
    db.commit()
    db.refresh(loc)
    return LocationResponse(
        id=loc.id,
        organization_id=loc.organization_id,
        name=loc.name,
        site=loc.site,
        created_at=loc.created_at,
        updated_at=loc.updated_at,
        camera_count=0,
        active_rules_count=0,
    )


@router.put("/{location_id}", response_model=LocationResponse)
def update_location(
    location_id: int,
    data: LocationUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Update an existing location."""
    loc = db.scalar(
        select(Location).where(
            Location.id == location_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")

    if data.name is not None:
        loc.name = data.name.strip()
    if data.site is not None:
        loc.site = data.site.strip() if data.site else None

    db.commit()
    db.refresh(loc)

    cam_count = db.scalar(select(func.count(Camera.id)).where(Camera.location_id == loc.id)) or 0
    rule_count = db.scalar(
        select(func.count(SafetyRule.id)).where(
            SafetyRule.location_id == loc.id, SafetyRule.enabled.is_(True)
        )
    ) or 0

    return LocationResponse(
        id=loc.id,
        organization_id=loc.organization_id,
        name=loc.name,
        site=loc.site,
        created_at=loc.created_at,
        updated_at=loc.updated_at,
        camera_count=cam_count,
        active_rules_count=rule_count,
    )


@router.delete("/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_location(
    location_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin")),
):
    """Delete a location."""
    loc = db.scalar(
        select(Location).where(
            Location.id == location_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")
    db.delete(loc)
    db.commit()
