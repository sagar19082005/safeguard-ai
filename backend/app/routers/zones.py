"""Monitoring Zones, PPE Requirements, and Camera Mapping router."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Alert, Camera, Location, PPEType, SafetyRule, User, Violation
from ..schemas.zones import (
    ZoneCameraSummary,
    ZoneCamerasUpdateRequest,
    ZoneCreate,
    ZonePPERequirement,
    ZonePPEUpdateRequest,
    ZoneResponse,
    ZoneUpdate,
)
from ..security import current_user, require_roles
from ..services.ai_detector import SUPPORTED_PPE_CODES
from ..services.event_bus import event_bus
from ..services.live_inference import is_rtsp_worker_running
from ..services.stream_manager import stream_manager

router = APIRouter(prefix="/api/zones", tags=["Zones"])


def _build_zone_response(db: Session, loc: Location, ppe_types: list[PPEType]) -> ZoneResponse:
    cams = db.scalars(
        select(Camera)
        .where(Camera.organization_id == loc.organization_id, Camera.location_id == loc.id)
        .order_by(Camera.name)
    ).all()

    cam_summaries = []
    for cam in cams:
        health = stream_manager.get_stream_health(cam.id)
        active = bool(health["active"] or is_rtsp_worker_running(cam.id))
        cam_summaries.append(
            ZoneCameraSummary(
                id=cam.id,
                name=cam.name,
                kind=cam.kind,
                status="online" if active else cam.status,
                stream_active=active,
            )
        )

    existing_rules = {
        rule.ppe_type_id: rule
        for rule in db.scalars(
            select(SafetyRule).where(SafetyRule.location_id == loc.id)
        ).all()
    }

    # Order AI-supported PPE types (helmet, vest) first, then others
    ordered_ppes = sorted(
        ppe_types,
        key=lambda p: (0 if p.code in SUPPORTED_PPE_CODES else 1, p.name),
    )
    ppe_reqs = []
    for ppe in ordered_ppes:
        rule = existing_rules.get(ppe.id)
        is_req = bool(rule and rule.enabled and rule.requirement == "required")
        ppe_reqs.append(
            ZonePPERequirement(
                ppe_type_id=ppe.id,
                code=ppe.code,
                name=ppe.name,
                required=is_req,
                severity=rule.severity if rule else ("critical" if ppe.code == "helmet" else "high"),
                ai_supported=ppe.code in SUPPORTED_PPE_CODES,
            )
        )

    total_violations = db.scalar(
        select(func.count(Violation.id)).where(
            Violation.organization_id == loc.organization_id,
            Violation.location_id == loc.id,
        )
    ) or 0

    active_alerts = db.scalar(
        select(func.count(Alert.id))
        .join(Violation, Alert.violation_id == Violation.id)
        .where(
            Alert.organization_id == loc.organization_id,
            Violation.location_id == loc.id,
            Alert.status.in_(["new", "acknowledged"]),
        )
    ) or 0

    return ZoneResponse(
        id=loc.id,
        organization_id=loc.organization_id,
        name=loc.name,
        site=loc.site,
        cameras=cam_summaries,
        ppe_requirements=ppe_reqs,
        total_violations=total_violations,
        active_alerts=active_alerts,
        created_at=loc.created_at,
        updated_at=loc.updated_at,
    )


def _apply_ppe_requirements(
    db: Session,
    location_id: int,
    requirements: list,
    ppe_by_code: dict[str, PPEType],
) -> None:
    for item in requirements:
        ppe = ppe_by_code.get(item.code.lower().strip())
        if not ppe:
            raise HTTPException(status_code=400, detail=f"Unknown PPE type '{item.code}'.")
        if item.required and ppe.code not in SUPPORTED_PPE_CODES:
            raise HTTPException(
                status_code=400,
                detail=f"{ppe.name} detection is not supported by the current AI model.",
            )

        rule = db.scalar(
            select(SafetyRule).where(
                SafetyRule.location_id == location_id,
                SafetyRule.ppe_type_id == ppe.id,
            )
        )
        req_val = "required" if item.required else "optional"
        if rule is None:
            db.add(
                SafetyRule(
                    location_id=location_id,
                    ppe_type_id=ppe.id,
                    requirement=req_val,
                    severity=item.severity,
                    enabled=bool(item.required),
                )
            )
        else:
            rule.requirement = req_val
            rule.severity = item.severity
            rule.enabled = bool(item.required)


def _assign_zone_cameras(
    db: Session,
    org_id: int,
    zone_id: int,
    camera_ids: list[int],
) -> set[int]:
    """Assign exact set of cameras to zone_id, preventing duplicate/conflicting assignments."""
    unique_ids = list(dict.fromkeys(camera_ids))
    affected_ids: set[int] = set()

    if unique_ids:
        target_cams = db.scalars(
            select(Camera).where(Camera.id.in_(unique_ids), Camera.organization_id == org_id)
        ).all()
        if len(target_cams) != len(unique_ids):
            raise HTTPException(status_code=404, detail="One or more selected cameras were not found.")
    else:
        target_cams = []

    current_cams = db.scalars(
        select(Camera).where(Camera.organization_id == org_id, Camera.location_id == zone_id)
    ).all()
    for cam in current_cams:
        if cam.id not in unique_ids:
            cam.location_id = None
            affected_ids.add(cam.id)

    for cam in target_cams:
        if cam.location_id != zone_id:
            cam.location_id = zone_id
            affected_ids.add(cam.id)

    return affected_ids


def _clear_zone_camera_analyses(db: Session, org_id: int, zone_id: int, extra_cam_ids: set[int] | None = None) -> None:
    cam_ids = set(
        db.scalars(
            select(Camera.id).where(Camera.organization_id == org_id, Camera.location_id == zone_id)
        ).all()
    )
    if extra_cam_ids:
        cam_ids.update(extra_cam_ids)
    for cid in cam_ids:
        stream_manager.clear_analysis(cid)


@router.get("", response_model=list[ZoneResponse])
def list_zones(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List all monitoring zones with assigned cameras and PPE requirements."""
    locs = db.scalars(
        select(Location).where(Location.organization_id == user.organization_id).order_by(Location.name)
    ).all()
    ppe_types = db.scalars(select(PPEType)).all()
    return [_build_zone_response(db, loc, ppe_types) for loc in locs]


@router.post("", response_model=ZoneResponse, status_code=status.HTTP_201_CREATED)
def create_zone(
    data: ZoneCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Create a monitoring zone with independent PPE rules and assigned cameras."""
    clean_name = data.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Zone name is required.")
    dup = db.scalar(
        select(Location).where(
            Location.organization_id == user.organization_id,
            func.lower(Location.name) == clean_name.lower(),
        )
    )
    if dup:
        raise HTTPException(status_code=409, detail=f"A zone named '{clean_name}' already exists.")

    loc = Location(
        organization_id=user.organization_id,
        name=clean_name,
        site=data.site.strip() if data.site and data.site.strip() else None,
    )
    db.add(loc)
    db.flush()

    ppe_types = db.scalars(select(PPEType)).all()
    ppe_by_code = {p.code: p for p in ppe_types}
    if data.ppe_requirements:
        _apply_ppe_requirements(db, loc.id, data.ppe_requirements, ppe_by_code)

    affected = set()
    if data.camera_ids:
        affected = _assign_zone_cameras(db, user.organization_id, loc.id, data.camera_ids)

    db.commit()
    db.refresh(loc)
    _clear_zone_camera_analyses(db, user.organization_id, loc.id, affected)

    event_bus.publish(user.organization_id, "zone.updated", {"zone_id": loc.id})
    event_bus.publish(user.organization_id, "dashboard.updated", {"zone_id": loc.id})
    if affected:
        event_bus.publish(user.organization_id, "camera.status", {"zone_id": loc.id})

    return _build_zone_response(db, loc, ppe_types)


@router.put("/{zone_id}", response_model=ZoneResponse)
def update_zone(
    zone_id: int,
    data: ZoneUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Update zone details, PPE requirements, and/or camera assignments."""
    loc = db.scalar(
        select(Location).where(
            Location.id == zone_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Monitoring zone not found.")

    if data.name is not None:
        clean_name = data.name.strip()
        if not clean_name:
            raise HTTPException(status_code=400, detail="Zone name cannot be empty.")
        dup = db.scalar(
            select(Location).where(
                Location.organization_id == user.organization_id,
                func.lower(Location.name) == clean_name.lower(),
                Location.id != loc.id,
            )
        )
        if dup:
            raise HTTPException(status_code=409, detail=f"A zone named '{clean_name}' already exists.")
        loc.name = clean_name

    if "site" in data.model_fields_set:
        loc.site = data.site.strip() if data.site and data.site.strip() else None

    ppe_types = db.scalars(select(PPEType)).all()
    ppe_by_code = {p.code: p for p in ppe_types}
    if data.ppe_requirements is not None:
        _apply_ppe_requirements(db, loc.id, data.ppe_requirements, ppe_by_code)

    affected = set()
    if data.camera_ids is not None:
        affected = _assign_zone_cameras(db, user.organization_id, loc.id, data.camera_ids)

    db.commit()
    db.refresh(loc)
    _clear_zone_camera_analyses(db, user.organization_id, loc.id, affected)

    event_bus.publish(user.organization_id, "zone.updated", {"zone_id": loc.id})
    event_bus.publish(user.organization_id, "dashboard.updated", {"zone_id": loc.id})
    if affected:
        event_bus.publish(user.organization_id, "camera.status", {"zone_id": loc.id})

    return _build_zone_response(db, loc, ppe_types)


@router.put("/{zone_id}/ppe", response_model=ZoneResponse)
def update_zone_ppe(
    zone_id: int,
    data: ZonePPEUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Enable or disable individual PPE requirements for a zone."""
    loc = db.scalar(
        select(Location).where(
            Location.id == zone_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Monitoring zone not found.")

    ppe_types = db.scalars(select(PPEType)).all()
    ppe_by_code = {p.code: p for p in ppe_types}
    _apply_ppe_requirements(db, loc.id, data.requirements, ppe_by_code)

    db.commit()
    db.refresh(loc)
    _clear_zone_camera_analyses(db, user.organization_id, loc.id)

    event_bus.publish(user.organization_id, "zone.updated", {"zone_id": loc.id})
    event_bus.publish(user.organization_id, "dashboard.updated", {"zone_id": loc.id})

    return _build_zone_response(db, loc, ppe_types)


@router.put("/{zone_id}/cameras", response_model=ZoneResponse)
def update_zone_cameras(
    zone_id: int,
    data: ZoneCamerasUpdateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Assign cameras to a zone without duplicate or conflicting assignments."""
    loc = db.scalar(
        select(Location).where(
            Location.id == zone_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Monitoring zone not found.")

    affected = _assign_zone_cameras(db, user.organization_id, loc.id, data.camera_ids)
    db.commit()
    db.refresh(loc)
    _clear_zone_camera_analyses(db, user.organization_id, loc.id, affected)

    ppe_types = db.scalars(select(PPEType)).all()
    event_bus.publish(user.organization_id, "zone.updated", {"zone_id": loc.id})
    event_bus.publish(user.organization_id, "camera.status", {"zone_id": loc.id})
    event_bus.publish(user.organization_id, "dashboard.updated", {"zone_id": loc.id})

    return _build_zone_response(db, loc, ppe_types)


@router.delete("/{zone_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_zone(
    zone_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Delete a monitoring zone and unassign its cameras."""
    loc = db.scalar(
        select(Location).where(
            Location.id == zone_id, Location.organization_id == user.organization_id
        )
    )
    if not loc:
        raise HTTPException(status_code=404, detail="Monitoring zone not found.")

    cams = db.scalars(
        select(Camera).where(Camera.organization_id == user.organization_id, Camera.location_id == loc.id)
    ).all()
    affected = {cam.id for cam in cams}
    for cam in cams:
        cam.location_id = None

    db.delete(loc)
    db.commit()

    for cid in affected:
        stream_manager.clear_analysis(cid)
    event_bus.publish(user.organization_id, "zone.updated", {"zone_id": zone_id, "deleted": True})
    event_bus.publish(user.organization_id, "camera.status", {"zone_id": zone_id})
    event_bus.publish(user.organization_id, "dashboard.updated", {"zone_id": zone_id})
