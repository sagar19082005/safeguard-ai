"""FastAPI application factory — entry point for SafeGuard AI backend."""

import asyncio
import logging
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import inspect, select, text
from sqlalchemy.exc import SQLAlchemyError

from .config import settings
from .db import SessionLocal, engine
from .models import Base, Camera, PPEType
from .services.ai_detector import ai_engine
from .services.live_inference import shutdown_inference_executor
from .services.maintenance import maintenance_loop
from .routers import (
    alerts,
    analysis,
    auth,
    cameras,
    dashboard,
    events,
    livekit,
    locations,
    network,
    oldphone,
    reports,
    rules,
    settings as settings_router,
    streams,
    violations,
    zones,
)
from .routers.analysis import shutdown_analysis_executor
from .services.oldphone_manager import oldphone_manager

logger = logging.getLogger(__name__)

# Standard PPE types seeded on first run
_DEFAULT_PPE_TYPES = [
    ("helmet", "Helmet"),
    ("vest", "Safety vest"),
    ("gloves", "Gloves"),
    ("shoes", "Safety shoes"),
    ("goggles", "Safety goggles"),
    ("mask", "Face mask"),
    ("ear", "Ear protection"),
    ("harness", "Safety harness"),
]


def _ensure_schema_migrations() -> None:
    """Apply lightweight, backwards-compatible column additions for existing databases."""
    inspector = inspect(engine)
    if "organizations" in inspector.get_table_names():
        org_cols = {col["name"] for col in inspector.get_columns("organizations")}
        if "alert_cooldown_seconds" not in org_cols:
            with engine.begin() as conn:
                conn.execute(
                    text("ALTER TABLE organizations ADD COLUMN alert_cooldown_seconds INTEGER DEFAULT 180")
                )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Startup: create tables, run migrations, seed PPE types, and reset stale camera states."""
    Base.metadata.create_all(engine)
    _ensure_schema_migrations()

    with SessionLocal() as db:
        existing_codes = set(db.scalars(select(PPEType.code)).all())
        added = False
        for code, name in _DEFAULT_PPE_TYPES:
            if code not in existing_codes:
                db.add(PPEType(code=code, name=name))
                added = True
        # Reset stale online flags on server startup; active streams mark themselves online
        online_cams = db.scalars(select(Camera).where(Camera.status != "offline")).all()
        for cam in online_cams:
            cam.status = "offline"
        if added or online_cams:
            db.commit()

    threading.Thread(target=_warm_ppe_models, name="ppe-model-warmup", daemon=True).start()
    await oldphone_manager.start()

    maint_stop = asyncio.Event()
    maint_task = asyncio.create_task(maintenance_loop(maint_stop), name="safeguard-maintenance")

    try:
        yield
    finally:
        maint_stop.set()
        maint_task.cancel()
        try:
            await maint_task
        except asyncio.CancelledError:
            pass
        shutdown_inference_executor()
        shutdown_analysis_executor()
        await oldphone_manager.stop()


def _warm_ppe_models() -> None:
    """Load the pinned ONNX sessions once so the first live frame is not a cold start."""
    try:
        ai_engine._get_sessions()
        logger.info("PPE detector and helmet classifier are loaded.")
    except Exception:
        logger.exception("PPE models could not be preloaded. Analysis will report the load error.")


app = FastAPI(
    title="SafeGuard AI API",
    version="1.0.0",
    description="Multi-Camera AI Workplace Safety Monitoring & Analysis Platform",
    lifespan=lifespan,
)

# ── CORS ──────────────────────────────────────────────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Mount Uploaded Static Files ──────────────────────────────
_uploads_dir = settings.uploads_dir
_uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/static/uploads", StaticFiles(directory=str(_uploads_dir)), name="uploads")

# ── Register Routers ─────────────────────────────────────────
app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(locations.router)
app.include_router(cameras.router)
app.include_router(streams.router)
app.include_router(livekit.router)
app.include_router(analysis.router)
app.include_router(rules.router)
app.include_router(violations.router)
app.include_router(alerts.router)
app.include_router(zones.router)
app.include_router(reports.router)
app.include_router(network.router)
app.include_router(oldphone.router)
app.include_router(settings_router.router)
app.include_router(events.router)


# ── Health check ──────────────────────────────────────────────
@app.get("/api/health", tags=["System"])
def health():
    """Health check — verifies API runtime and database connectivity."""
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
        return {"ok": True, "database": "connected"}
    except SQLAlchemyError:
        logger.exception("Health check database query failed.")
        return JSONResponse(
            status_code=503,
            content={"ok": False, "database": "unreachable"},
        )


# ── Serve frontend static files (optional single-service mode) ─
_possible_static_dirs = [
    Path(__file__).resolve().parent.parent / "static",
    Path(__file__).resolve().parent.parent.parent / "frontend" / "dist",
]

_static_dir = None
for p in _possible_static_dirs:
    if p.is_dir() and (p / "index.html").is_file():
        _static_dir = p
        break

if _static_dir:
    _assets_dir = _static_dir / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(request: Request, full_path: str):
        if full_path.startswith("api/") or full_path.startswith("static/"):
            return {"detail": "Not Found"}
        target_file = _static_dir / full_path
        if target_file.is_file():
            return FileResponse(str(target_file))
        return FileResponse(str(_static_dir / "index.html"))
