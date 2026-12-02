"""Periodic background maintenance: memory cache pruning and evidence retention cleanup."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
import time

from sqlalchemy import func, select

from ..db import SessionLocal
from ..models import Organization
from .ai_detector import EVIDENCE_DIR, UPLOAD_DIR
from .stream_manager import stream_manager

logger = logging.getLogger(__name__)

MAINTENANCE_INTERVAL_SECONDS = 1800.0  # 30 minutes
TEMP_ANALYSIS_RETENTION_SECONDS = 7 * 86400  # 7 days for uploaded analysis temp files


def _cleanup_old_files(directory: Path, prefix: str | None, max_age_seconds: float) -> int:
    if not directory.is_dir():
        return 0
    cutoff = time.time() - max_age_seconds
    deleted = 0
    for path in directory.iterdir():
        if not path.is_file():
            continue
        if prefix and not path.name.startswith(prefix):
            continue
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
                deleted += 1
        except OSError:
            pass
    return deleted


def run_maintenance_cycle() -> dict[str, int]:
    """Run one synchronous maintenance cycle across memory caches and upload directories."""
    from ..routers.analysis import prune_video_tasks

    pruned_streams = stream_manager.prune_stale_state()
    pruned_tasks = prune_video_tasks()

    retention_days = 30
    try:
        with SessionLocal() as db:
            max_days = db.scalar(select(func.max(Organization.evidence_retention_days)))
            if max_days and max_days >= 1:
                retention_days = int(max_days)
    except Exception:
        logger.debug("Could not query organization retention policy; using default %s days.", retention_days)

    removed_files = 0
    removed_files += _cleanup_old_files(UPLOAD_DIR / "images", None, TEMP_ANALYSIS_RETENTION_SECONDS)
    removed_files += _cleanup_old_files(UPLOAD_DIR / "videos", None, TEMP_ANALYSIS_RETENTION_SECONDS)
    removed_files += _cleanup_old_files(EVIDENCE_DIR, "analysis_", TEMP_ANALYSIS_RETENTION_SECONDS)
    removed_files += _cleanup_old_files(EVIDENCE_DIR, "live_", retention_days * 86400.0)

    return {
        "pruned_streams": pruned_streams,
        "pruned_tasks": pruned_tasks,
        "removed_files": removed_files,
    }


async def maintenance_loop(stop_event: asyncio.Event) -> None:
    """Background asyncio task running maintenance periodically without blocking requests."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=MAINTENANCE_INTERVAL_SECONDS)
            break
        except asyncio.TimeoutError:
            pass

        try:
            summary = await asyncio.to_thread(run_maintenance_cycle)
            if any(summary.values()):
                logger.info("Maintenance cycle completed: %s", summary)
        except Exception:
            logger.exception("Maintenance cycle failed.")
