"""Safety compliance reporting router."""

from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import PlainTextResponse
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Camera, DetectionEvent, Location, PPEType, Report, User, Violation
from ..schemas.reports import ReportGenerateRequest, ReportResponse
from ..security import current_user, require_roles

router = APIRouter(prefix="/api/reports", tags=["Reports"])


@router.get("", response_model=list[ReportResponse])
def list_reports(
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """List historical safety compliance audit reports."""
    query = (
        select(Report, User.full_name)
        .outerjoin(User, Report.created_by == User.id)
        .where(Report.organization_id == user.organization_id)
        .order_by(desc(Report.created_at))
    )
    rows = db.execute(query).all()
    return [
        ReportResponse(
            id=rep.id,
            organization_id=rep.organization_id,
            kind=rep.kind,
            params=rep.params,
            created_by_name=creator_name,
            created_at=rep.created_at,
            updated_at=rep.updated_at,
        )
        for rep, creator_name in rows
    ]


@router.post("/generate", response_model=ReportResponse, status_code=status.HTTP_201_CREATED)
def generate_report(
    data: ReportGenerateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "safety_officer")),
):
    """Generate an on-demand compliance summary report."""
    org_id = user.organization_id
    now = datetime.now(timezone.utc)
    days = 1 if data.kind == "daily" else (30 if data.kind == "monthly" else 7)
    start_time = now - timedelta(days=days)

    v_query = select(func.count(Violation.id)).where(
        Violation.organization_id == org_id, Violation.created_at >= start_time
    )
    if data.location_id:
        v_query = v_query.where(Violation.location_id == data.location_id)
    v_count = db.scalar(v_query) or 0

    ppe_q = (
        select(PPEType.name, func.count(Violation.id))
        .join(Violation, Violation.ppe_type_id == PPEType.id)
        .where(Violation.organization_id == org_id, Violation.created_at >= start_time)
    )
    if data.location_id:
        ppe_q = ppe_q.where(Violation.location_id == data.location_id)
    ppe_stats = db.execute(ppe_q.group_by(PPEType.name).order_by(func.count(Violation.id).desc())).all()

    loc_q = (
        select(Location.name, func.count(Violation.id))
        .join(Violation, Violation.location_id == Location.id)
        .where(Violation.organization_id == org_id, Violation.created_at >= start_time)
    )
    if data.location_id:
        loc_q = loc_q.where(Violation.location_id == data.location_id)
    loc_stats = db.execute(loc_q.group_by(Location.name).order_by(func.count(Violation.id).desc())).all()

    det_q = (
        select(DetectionEvent.status, func.count(DetectionEvent.id))
        .join(Camera, DetectionEvent.camera_id == Camera.id)
        .where(Camera.organization_id == org_id, DetectionEvent.detected_at >= start_time)
    )
    if data.location_id:
        det_q = det_q.where(Camera.location_id == data.location_id)
    det_counts = dict(db.execute(det_q.group_by(DetectionEvent.status)).all())
    compliant_cnt = det_counts.get("compliant", 0)
    non_compliant_cnt = det_counts.get("non_compliant", 0)
    judged_cnt = compliant_cnt + non_compliant_cnt
    compliance_score = round(100.0 * compliant_cnt / judged_cnt, 1) if judged_cnt else None

    stats_payload = {
        "period_days": days,
        "location_id": data.location_id,
        "total_violations": v_count,
        "by_ppe": {name: count for name, count in ppe_stats},
        "by_location": {name: count for name, count in loc_stats},
        "overall_compliance_score": compliance_score,
        "generated_at": now.isoformat(),
    }

    report = Report(
        organization_id=org_id,
        kind=data.kind,
        params=stats_payload,
        created_by=user.id,
    )
    db.add(report)
    db.commit()
    db.refresh(report)

    return ReportResponse(
        id=report.id,
        organization_id=report.organization_id,
        kind=report.kind,
        params=report.params,
        created_by_name=user.full_name,
        created_at=report.created_at,
        updated_at=report.updated_at,
    )


@router.get("/{report_id}/export-csv")
def export_report_csv(
    report_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Export report breakdown as downloadable CSV."""
    rep = db.scalar(
        select(Report).where(Report.id == report_id, Report.organization_id == user.organization_id)
    )
    if not rep or not rep.params:
        raise HTTPException(status_code=404, detail="Report not found")

    lines = ["Category,Metric,Count/Value"]
    params = rep.params
    lines.append(f"Summary,Total Violations,{params.get('total_violations', 0)}")
    lines.append(f"Summary,Compliance Score,{params.get('overall_compliance_score', 0)}%")
    for ppe, count in params.get("by_ppe", {}).items():
        lines.append(f"PPE Violation,{ppe},{count}")
    for loc, count in params.get("by_location", {}).items():
        lines.append(f"Location Violation,{loc},{count}")

    csv_content = "\n".join(lines)
    return PlainTextResponse(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=safeguard_report_{report_id}.csv"},
    )
