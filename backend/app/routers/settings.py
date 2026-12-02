"""Settings, Organization preferences, and Team Management router."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AuditLog, NotificationSetting, Organization, User
from ..schemas.settings import (
    NotificationSettingsResponse,
    NotificationSettingsUpdate,
    OrgSettingsResponse,
    OrgSettingsUpdate,
    TeamMemberCreate,
    TeamMemberResponse,
)
from ..security import current_user, hash_password, require_roles

router = APIRouter(prefix="/api/settings", tags=["Settings"])


@router.get("/organization", response_model=OrgSettingsResponse)
def get_organization_settings(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Get current organization settings."""
    org = db.get(Organization, user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    return OrgSettingsResponse(
        id=org.id,
        name=org.name,
        evidence_retention_days=org.evidence_retention_days,
        alert_cooldown_seconds=org.alert_cooldown_seconds if org.alert_cooldown_seconds is not None else 180,
        created_at=org.created_at,
    )


@router.put("/organization", response_model=OrgSettingsResponse)
def update_organization_settings(
    data: OrgSettingsUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin")),
):
    """Update organization name, retention policy, and alert cooldown."""
    org = db.get(Organization, user.organization_id)
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    if data.name is not None:
        org.name = data.name.strip()
    if data.evidence_retention_days is not None:
        org.evidence_retention_days = data.evidence_retention_days
    if data.alert_cooldown_seconds is not None:
        org.alert_cooldown_seconds = data.alert_cooldown_seconds

    db.commit()
    db.refresh(org)
    return OrgSettingsResponse(
        id=org.id,
        name=org.name,
        evidence_retention_days=org.evidence_retention_days,
        alert_cooldown_seconds=org.alert_cooldown_seconds if org.alert_cooldown_seconds is not None else 180,
        created_at=org.created_at,
    )


@router.get("/notifications", response_model=NotificationSettingsResponse)
def get_notification_settings(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Get user's notification preferences."""
    ns = db.scalar(select(NotificationSetting).where(NotificationSetting.user_id == user.id))
    if not ns:
        ns = NotificationSetting(
            user_id=user.id,
            browser_enabled=True,
            email_enabled=False,
            sound_enabled=True,
            escalation_minutes=10,
        )
        db.add(ns)
        db.commit()
        db.refresh(ns)
    return NotificationSettingsResponse(
        browser_enabled=ns.browser_enabled,
        email_enabled=ns.email_enabled,
        sound_enabled=ns.sound_enabled,
        escalation_minutes=ns.escalation_minutes,
    )


@router.put("/notifications", response_model=NotificationSettingsResponse)
def update_notification_settings(
    data: NotificationSettingsUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Update user's notification preferences."""
    ns = db.scalar(select(NotificationSetting).where(NotificationSetting.user_id == user.id))
    if not ns:
        ns = NotificationSetting(user_id=user.id)
        db.add(ns)

    if data.browser_enabled is not None:
        ns.browser_enabled = data.browser_enabled
    if data.email_enabled is not None:
        ns.email_enabled = data.email_enabled
    if data.sound_enabled is not None:
        ns.sound_enabled = data.sound_enabled
    if data.escalation_minutes is not None:
        ns.escalation_minutes = data.escalation_minutes

    db.commit()
    db.refresh(ns)
    return NotificationSettingsResponse(
        browser_enabled=ns.browser_enabled,
        email_enabled=ns.email_enabled,
        sound_enabled=ns.sound_enabled,
        escalation_minutes=ns.escalation_minutes,
    )


@router.get("/team", response_model=list[TeamMemberResponse])
def list_team_members(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List team members in the organization."""
    members = db.scalars(
        select(User).where(User.organization_id == user.organization_id).order_by(User.full_name)
    ).all()
    return members


@router.post("/team", response_model=TeamMemberResponse, status_code=status.HTTP_201_CREATED)
def invite_team_member(
    data: TeamMemberCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin")),
):
    """Add a new officer or viewer to the team."""
    existing = db.scalar(select(User).where(User.email == data.email.lower().strip()))
    if existing:
        raise HTTPException(status_code=409, detail="A user with this email already exists")

    new_user = User(
        organization_id=user.organization_id,
        email=data.email.lower().strip(),
        full_name=data.full_name.strip(),
        role=data.role,
        password_hash=hash_password(data.password),
        is_active=True,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return new_user


@router.get("/audit-logs")
def get_audit_logs(
    limit: int = 30,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin")),
):
    """List administrative audit events."""
    logs = db.scalars(
        select(AuditLog)
        .where(AuditLog.organization_id == user.organization_id)
        .order_by(desc(AuditLog.created_at))
        .limit(limit)
    ).all()
    return [
        {
            "id": l.id,
            "action": l.action,
            "detail": l.detail,
            "created_at": l.created_at,
        }
        for l in logs
    ]
