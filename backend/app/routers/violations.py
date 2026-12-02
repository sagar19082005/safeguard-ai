"""Violations and infractions management router."""

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from pathlib import Path
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Camera, Location, PPEType, User, Violation
from ..schemas.violations import ViolationResponse, ViolationReviewUpdate
from ..security import current_user, require_roles
from ..config import settings

router = APIRouter(prefix="/api/violations", tags=["Violations"])


@router.get("/evidence/{filename}")
def get_violation_evidence(
    filename: str,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Serve violation evidence only to members of the owning organization."""
    if (
        "/" in filename
        or "\\" in filename
        or not filename.startswith("live_")
        or not filename.endswith(".jpg")
    ):
        raise HTTPException(status_code=404, detail="Evidence not found.")

    evidence_path = f"/static/uploads/evidence/{filename}"
    owned_violation = db.scalar(
        select(Violation.id).where(
            Violation.organization_id == user.organization_id,
            Violation.evidence_path == evidence_path,
        )
    )
    if not owned_violation:
        raise HTTPException(status_code=404, detail="Evidence not found.")

    directory = (settings.uploads_dir / "evidence").resolve()
    file_path = (directory / filename).resolve()
    if file_path.parent != directory or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Evidence not found.")

    return FileResponse(
        file_path,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
        },
    )


@router.get("", response_model=list[ViolationResponse])
def list_violations(
    status: str | None = Query(default=None, description="new | reviewed | dismissed"),
    severity: str | None = Query(default=None, description="critical | high | medium | low"),
    ppe_type_id: int | None = None,
    location_id: int | None = None,
    limit: int = Query(default=50, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List detected safety violations with camera and zone metadata."""
    query = (
        select(
            Violation,
            Camera.name.label("camera_name"),
            Location.name.label("location_name"),
            PPEType.name.label("ppe_name"),
            PPEType.code.label("ppe_code"),
        )
        .join(Camera, Violation.camera_id == Camera.id)
        .outerjoin(Location, Violation.location_id == Location.id)
        .join(PPEType, Violation.ppe_type_id == PPEType.id)
        .where(Violation.organization_id == user.organization_id)
        .order_by(desc(Violation.created_at))
        .limit(limit)
    )

    if status:
        query = query.where(Violation.review_status == status)
    if severity:
        query = query.where(Violation.severity == severity)
    if ppe_type_id:
        query = query.where(Violation.ppe_type_id == ppe_type_id)
    if location_id:
        query = query.where(Violation.location_id == location_id)

    rows = db.execute(query).all()
    result = []
    for row in rows:
        v = row.Violation
        result.append(
            ViolationResponse(
                id=v.id,
                organization_id=v.organization_id,
                camera_id=v.camera_id,
                camera_name=row.camera_name,
                location_id=v.location_id,
                location_name=row.location_name,
                ppe_type_id=v.ppe_type_id,
                ppe_name=row.ppe_name,
                ppe_code=row.ppe_code,
                tracking_id=v.tracking_id,
                confidence=v.confidence,
                severity=v.severity,
                evidence_path=v.evidence_path,
                review_status=v.review_status,
                created_at=v.created_at,
                updated_at=v.updated_at,
            )
        )
    return result


@router.get("/{violation_id}", response_model=ViolationResponse)
def get_violation(
    violation_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Retrieve full details for a single violation."""
    query = (
        select(
            Violation,
            Camera.name.label("camera_name"),
            Location.name.label("location_name"),
            PPEType.name.label("ppe_name"),
            PPEType.code.label("ppe_code"),
        )
        .join(Camera, Violation.camera_id == Camera.id)
        .outerjoin(Location, Violation.location_id == Location.id)
        .join(PPEType, Violation.ppe_type_id == PPEType.id)
        .where(
            Violation.id == violation_id,
            Violation.organization_id == user.organization_id,
        )
    )
    row = db.execute(query).first()
    if not row:
        raise HTTPException(status_code=404, detail="Violation not found")

    v = row.Violation
    return ViolationResponse(
        id=v.id,
        organization_id=v.organization_id,
        camera_id=v.camera_id,
        camera_name=row.camera_name,
        location_id=v.location_id,
        location_name=row.location_name,
        ppe_type_id=v.ppe_type_id,
        ppe_name=row.ppe_name,
        ppe_code=row.ppe_code,
        tracking_id=v.tracking_id,
        confidence=v.confidence,
        severity=v.severity,
        evidence_path=v.evidence_path,
        review_status=v.review_status,
        created_at=v.created_at,
        updated_at=v.updated_at,
    )


@router.put("/{violation_id}/review", response_model=ViolationResponse)
def update_violation_review(
    violation_id: int,
    data: ViolationReviewUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Update officer review status (reviewed, dismissed)."""
    v = db.scalar(
        select(Violation).where(
            Violation.id == violation_id, Violation.organization_id == user.organization_id
        )
    )
    if not v:
        raise HTTPException(status_code=404, detail="Violation not found")

    v.review_status = data.review_status
    db.commit()
    db.refresh(v)
    return get_violation(violation_id, db, user)
