"""Image and Video AI Safety Analysis Router."""

from concurrent.futures import ThreadPoolExecutor
import cv2
import logging
import os
import threading
import time
import uuid
from io import BytesIO
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..config import settings
from ..models import Location, PPEType, SafetyRule, User
from ..security import current_user
from ..services.ai_detector import SUPPORTED_PPE_CODES, ai_engine

router = APIRouter(prefix="/api/analysis", tags=["Safety Analysis"])
logger = logging.getLogger(__name__)

UPLOAD_VIDEO_DIR = settings.uploads_dir / "videos"
UPLOAD_VIDEO_DIR.mkdir(parents=True, exist_ok=True)

MAX_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MB
MAX_IMAGE_PIXELS = 25_000_000
MAX_VIDEO_BYTES = 150 * 1024 * 1024  # 150 MB
MAX_PENDING_VIDEO_TASKS = 4
MAX_RETAINED_VIDEO_TASKS = 200

IMAGE_FORMAT_EXTENSIONS = {
    "BMP": ".bmp",
    "GIF": ".gif",
    "JPEG": ".jpg",
    "PNG": ".png",
    "TIFF": ".tiff",
    "WEBP": ".webp",
}

# In-memory store for async video processing tasks (bounded + TTL pruned)
video_tasks: dict[str, dict] = {}
_video_tasks_lock = threading.Lock()
_video_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="video-analysis")
VIDEO_TASK_TTL_SECONDS = 3600.0


def prune_video_tasks() -> int:
    """Remove finished video analysis tasks older than TTL to prevent unbounded memory growth."""
    now = time.time()
    removed = 0
    with _video_tasks_lock:
        stale_ids = [
            tid
            for tid, task in video_tasks.items()
            if task.get("status") in ("completed", "failed")
            and (now - task.get("updated_at", task.get("created_at", now))) > VIDEO_TASK_TTL_SECONDS
        ]
        for tid in stale_ids:
            del video_tasks[tid]
            removed += 1
        finished_ids = sorted(
            (
                tid
                for tid, task in video_tasks.items()
                if task.get("status") in ("completed", "failed")
            ),
            key=lambda tid: video_tasks[tid].get("created_at", now),
        )
        while len(video_tasks) > MAX_RETAINED_VIDEO_TASKS and finished_ids:
            del video_tasks[finished_ids.pop(0)]
            removed += 1
    return removed


def shutdown_analysis_executor() -> None:
    _video_executor.shutdown(wait=False, cancel_futures=True)


def _resolve_required_ppe(
    db: Session,
    org_id: int,
    zone_id: int | None,
    required_ppe_str: str | None,
) -> set[str]:
    if zone_id is not None:
        loc = db.scalar(
            select(Location).where(Location.id == zone_id, Location.organization_id == org_id)
        )
        if not loc:
            raise HTTPException(status_code=404, detail="Selected monitoring zone not found.")
        rows = db.execute(
            select(PPEType.code)
            .join(SafetyRule, SafetyRule.ppe_type_id == PPEType.id)
            .where(
                SafetyRule.location_id == loc.id,
                SafetyRule.enabled.is_(True),
                SafetyRule.requirement == "required",
            )
        ).all()
        return {code for (code,) in rows if code in SUPPORTED_PPE_CODES}

    if required_ppe_str is not None:
        items = {part.strip().lower() for part in required_ppe_str.split(",") if part.strip()}
        return {code for code in items if code in SUPPORTED_PPE_CODES}

    return set(SUPPORTED_PPE_CODES)


@router.post("/image")
async def analyze_image_upload(
    file: UploadFile = File(...),
    confidence_threshold: float = Form(default=0.5, ge=0.35, le=0.9),
    zone_id: int | None = Form(default=None),
    required_ppe: str | None = Form(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Analyze uploaded still image for personnel and supported PPE adherence."""
    chunks = []
    total_bytes = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > MAX_IMAGE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="File size exceeds the 15MB limit.",
            )
        chunks.append(chunk)
    content = b"".join(chunks)
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded image file is empty.",
        )

    try:
        with Image.open(BytesIO(content)) as uploaded_image:
            image_format = uploaded_image.format
            if uploaded_image.width * uploaded_image.height > MAX_IMAGE_PIXELS:
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail="Image dimensions exceed the 25 megapixel processing limit.",
                )
            uploaded_image.verify()
    except HTTPException:
        raise
    except (Image.DecompressionBombError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file is not a readable image.",
        ) from exc

    extension = IMAGE_FORMAT_EXTENSIONS.get(image_format or "")
    if extension is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Use JPEG, PNG, WEBP, BMP, GIF, or TIFF.",
        )

    active_required = _resolve_required_ppe(db, user.organization_id, zone_id, required_ppe)

    try:
        report = ai_engine.analyze_image(
            content,
            file_name=file.filename or "uploaded_image.jpg",
            required_ppe=active_required,
            confidence_threshold=confidence_threshold,
        )
        return report
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except Exception:
        logger.exception("Image safety analysis failed.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Safety analysis could not be completed. Check the backend logs for details.",
        ) from None


def _async_process_video_task(
    task_id: str,
    video_path: str,
    required_ppe: set[str],
    confidence_threshold: float,
):
    """Worker pool function for processing video over time."""
    try:
        def update_progress(pct: int):
            with _video_tasks_lock:
                if task_id in video_tasks:
                    video_tasks[task_id]["progress"] = pct
                    video_tasks[task_id]["updated_at"] = time.time()

        report = ai_engine.process_video(
            video_path,
            interval_seconds=1.0,
            progress_cb=update_progress,
            required_ppe=required_ppe,
            confidence_threshold=confidence_threshold,
        )
        with _video_tasks_lock:
            if task_id in video_tasks:
                video_tasks[task_id]["status"] = "completed"
                video_tasks[task_id]["progress"] = 100
                video_tasks[task_id]["result"] = report
                video_tasks[task_id]["updated_at"] = time.time()
    except Exception:
        logger.exception("Video analysis failed for task %s.", task_id)
        with _video_tasks_lock:
            if task_id in video_tasks:
                video_tasks[task_id]["status"] = "failed"
                video_tasks[task_id]["error"] = (
                    "Video analysis could not be completed. Check the backend logs for details."
                )
                video_tasks[task_id]["updated_at"] = time.time()


@router.post("/video")
async def analyze_video_upload(
    file: UploadFile = File(...),
    confidence_threshold: float = Form(default=0.5, ge=0.35, le=0.9),
    zone_id: int | None = Form(default=None),
    required_ppe: str | None = Form(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """Upload recorded video for asynchronous frame-by-frame timeline safety analysis."""
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in [".mp4", ".mov", ".avi", ".webm", ".mkv"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported video format. Please upload MP4, MOV, AVI, WEBM, or MKV.",
        )

    active_required = _resolve_required_ppe(db, user.organization_id, zone_id, required_ppe)

    task_id = uuid.uuid4().hex[:14]
    saved_filename = f"{task_id}{ext}"
    saved_path = UPLOAD_VIDEO_DIR / saved_filename

    total_bytes = 0
    try:
        with open(saved_path, "wb") as f:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > MAX_VIDEO_BYTES:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="Video file exceeds the 150MB maximum upload size.",
                    )
                f.write(chunk)
    except HTTPException:
        if saved_path.exists():
            saved_path.unlink(missing_ok=True)
        raise
    except Exception:
        logger.exception("Uploaded video could not be saved for analysis.")
        if saved_path.exists():
            saved_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=500,
            detail="The uploaded video could not be prepared for analysis.",
        ) from None

    if total_bytes == 0:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="The uploaded video file is empty.")

    capture = cv2.VideoCapture(str(saved_path))
    try:
        readable = capture.isOpened() and capture.read()[0]
    finally:
        capture.release()
    if not readable:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is not a readable video.",
        )

    prune_video_tasks()
    now = time.time()
    with _video_tasks_lock:
        pending_count = sum(
            task.get("status") == "processing" for task in video_tasks.values()
        )
        if pending_count >= MAX_PENDING_VIDEO_TASKS:
            saved_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Video analysis is busy. Wait for a queued analysis to finish and try again.",
            )
        video_tasks[task_id] = {
            "task_id": task_id,
            "organization_id": user.organization_id,
            "filename": file.filename,
            "status": "processing",
            "progress": 5,
            "result": None,
            "error": None,
            "created_at": now,
            "updated_at": now,
        }

    _video_executor.submit(
        _async_process_video_task,
        task_id,
        str(saved_path),
        active_required,
        confidence_threshold,
    )

    return {
        "task_id": task_id,
        "status": "processing",
        "message": "Video queued for frame analysis.",
    }


@router.get("/video/{task_id}/status")
def get_video_analysis_status(
    task_id: str,
    user: User = Depends(current_user),
):
    """Poll progress status and receive completed video analysis report."""
    with _video_tasks_lock:
        task = video_tasks.get(task_id)
        if not task or task.get("organization_id") != user.organization_id:
            raise HTTPException(status_code=404, detail="Analysis task not found.")
        return {
            key: task[key]
            for key in ("task_id", "status", "progress", "result", "error", "created_at", "updated_at")
        }
