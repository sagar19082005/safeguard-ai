"""Safety Alerts and Incident Management router."""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import (
    Alert,
    AlertAssignment,
    Camera,
    Location,
    PPEType,
    User,
    Violation,
)
from ..schemas.alerts import (
    AlertAcknowledgeRequest,
    AlertAssignRequest,
    AlertAssignmentInfo,
    AlertResolveRequest,
    AlertResponse,
)
from ..security import current_user, require_roles
from ..services.event_bus import event_bus

router = APIRouter(prefix="/api/alerts", tags=["Alerts"])


def _build_alert_response(
    alert: Alert,
    violation: Violation | None,
    loc: Location | None,
    cam: Camera | None,
    ppe: PPEType | None,
    assignments: list[AlertAssignment],
    users_map: dict[int, User],
) -> AlertResponse:
    assigned_infos = []
    for a in assignments:
        u = users_map.get(a.user_id)
        if u:
            assigned_infos.append(
                AlertAssignmentInfo(user_id=u.id, user_name=u.full_name, user_email=u.email)
            )

    return AlertResponse(
        id=alert.id,
        organization_id=alert.organization_id,
        violation_id=alert.violation_id,
        camera_id=violation.camera_id if violation else None,
        location_id=violation.location_id if violation else None,
        status=alert.status,
        acknowledged_at=alert.acknowledged_at,
        resolved_at=alert.resolved_at,
        comment=alert.comment,
        created_at=alert.created_at,
        updated_at=alert.updated_at,
        ppe_name=ppe.name if ppe else None,
        ppe_code=ppe.code if ppe else None,
        severity=violation.severity if violation else "high",
        confidence=violation.confidence if violation else None,
        location_name=loc.name if loc else None,
        camera_name=cam.name if cam else None,
        evidence_path=violation.evidence_path if violation else None,
        assigned_users=assigned_infos,
    )


def _get_single_alert_response(db: Session, alert: Alert) -> AlertResponse:
    v = db.get(Violation, alert.violation_id)
    loc = db.get(Location, v.location_id) if v and v.location_id else None
    cam = db.get(Camera, v.camera_id) if v else None
    ppe = db.get(PPEType, v.ppe_type_id) if v else None
    assignments = db.scalars(
        select(AlertAssignment).where(AlertAssignment.alert_id == alert.id)
    ).all()
    user_ids = [a.user_id for a in assignments]
    users_map = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()}
        if user_ids
        else {}
    )
    return _build_alert_response(alert, v, loc, cam, ppe, assignments, users_map)


@router.get("", response_model=list[AlertResponse])
def list_alerts(
    status: str | None = None,
    camera_id: int | None = None,
    location_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List safety alerts with violation context and evidence."""
    query = (
        select(Alert)
        .join(Violation, Alert.violation_id == Violation.id)
        .where(Alert.organization_id == user.organization_id)
        .order_by(desc(Alert.created_at))
    )
    if status:
        query = query.where(Alert.status == status)
    if camera_id:
        query = query.where(Violation.camera_id == camera_id)
    if location_id:
        query = query.where(Violation.location_id == location_id)

    alerts = db.scalars(query).all()
    if not alerts:
        return []

    v_ids = [a.violation_id for a in alerts]
    violations = {v.id: v for v in db.scalars(select(Violation).where(Violation.id.in_(v_ids))).all()}

    loc_ids = [v.location_id for v in violations.values() if v.location_id]
    locations = {l.id: l for l in db.scalars(select(Location).where(Location.id.in_(loc_ids))).all()} if loc_ids else {}

    cam_ids = [v.camera_id for v in violations.values()]
    cameras = {c.id: c for c in db.scalars(select(Camera).where(Camera.id.in_(cam_ids))).all()} if cam_ids else {}

    ppe_ids = [v.ppe_type_id for v in violations.values()]
    ppes = {p.id: p for p in db.scalars(select(PPEType).where(PPEType.id.in_(ppe_ids))).all()} if ppe_ids else {}

    alert_ids = [a.id for a in alerts]
    assignments = db.scalars(select(AlertAssignment).where(AlertAssignment.alert_id.in_(alert_ids))).all()
    assignments_by_alert: dict[int, list[AlertAssignment]] = {}
    for a in assignments:
        assignments_by_alert.setdefault(a.alert_id, []).append(a)

    user_ids = [a.user_id for a in assignments]
    users_map = {u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()} if user_ids else {}

    results = []
    for alert in alerts:
        v = violations.get(alert.violation_id)
        loc = locations.get(v.location_id) if v and v.location_id else None
        cam = cameras.get(v.camera_id) if v else None
        ppe = ppes.get(v.ppe_type_id) if v else None
        ass = assignments_by_alert.get(alert.id, [])
        results.append(_build_alert_response(alert, v, loc, cam, ppe, ass, users_map))
    return results


@router.post("/{alert_id}/acknowledge", response_model=AlertResponse)
def acknowledge_alert(
    alert_id: int,
    data: AlertAcknowledgeRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Mark an alert as acknowledged by a safety officer."""
    alert = db.scalar(
        select(Alert).where(Alert.id == alert_id, Alert.organization_id == user.organization_id)
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    if alert.status == "resolved":
        raise HTTPException(status_code=400, detail="Alert is already resolved.")

    alert.status = "acknowledged"
    alert.acknowledged_at = alert.acknowledged_at or datetime.now(timezone.utc)
    if data.comment and data.comment.strip():
        note = f"[Acknowledged by {user.full_name}]: {data.comment.strip()}"
        alert.comment = f"{alert.comment}\n{note}" if alert.comment else note

    existing_assign = db.scalar(
        select(AlertAssignment).where(
            AlertAssignment.alert_id == alert.id, AlertAssignment.user_id == user.id
        )
    )
    if not existing_assign:
        db.add(AlertAssignment(alert_id=alert.id, user_id=user.id))

    db.commit()
    db.refresh(alert)

    event_bus.publish(user.organization_id, "alert.updated", {"alert_id": alert.id, "status": alert.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"alert_id": alert.id})
    return _get_single_alert_response(db, alert)


@router.post("/{alert_id}/resolve", response_model=AlertResponse)
def resolve_alert(
    alert_id: int,
    data: AlertResolveRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Resolve an alert with safety resolution notes."""
    alert = db.scalar(
        select(Alert).where(Alert.id == alert_id, Alert.organization_id == user.organization_id)
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    alert.status = "resolved"
    alert.acknowledged_at = alert.acknowledged_at or datetime.now(timezone.utc)
    alert.resolved_at = datetime.now(timezone.utc)
    note = f"[Resolved by {user.full_name}]: {data.comment.strip()}"
    alert.comment = f"{alert.comment}\n{note}" if alert.comment else note

    violation = db.get(Violation, alert.violation_id)
    if violation and violation.review_status == "new":
        violation.review_status = "reviewed"

    db.commit()
    db.refresh(alert)

    event_bus.publish(user.organization_id, "alert.updated", {"alert_id": alert.id, "status": alert.status})
    event_bus.publish(user.organization_id, "dashboard.updated", {"alert_id": alert.id})
    return _get_single_alert_response(db, alert)


@router.post("/{alert_id}/assign")
def assign_alert(
    alert_id: int,
    data: AlertAssignRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Assign an alert to a team member."""
    alert = db.scalar(
        select(Alert).where(Alert.id == alert_id, Alert.organization_id == user.organization_id)
    )
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")

    target_user = db.scalar(
        select(User).where(User.id == data.user_id, User.organization_id == user.organization_id)
    )
    if not target_user:
        raise HTTPException(status_code=404, detail="Target user not found")

    existing = db.scalar(
        select(AlertAssignment).where(
            AlertAssignment.alert_id == alert.id, AlertAssignment.user_id == target_user.id
        )
    )
    if not existing:
        db.add(AlertAssignment(alert_id=alert.id, user_id=target_user.id))
        db.commit()
        event_bus.publish(user.organization_id, "alert.updated", {"alert_id": alert.id, "status": alert.status})
    return {"ok": True, "assigned_to": target_user.full_name}
