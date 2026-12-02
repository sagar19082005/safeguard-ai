"""Database engine and session management with production pooling and SQLite WAL concurrency."""

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from .config import settings


def _build_engine():
    """Create the SQLAlchemy engine with driver-appropriate options."""
    url = settings.database_url
    connect_args = {}
    engine_kwargs = {
        "pool_pre_ping": True,
    }

    if url.startswith("sqlite"):
        # SQLite needs check_same_thread=False and a busy timeout for concurrent FastAPI usage
        connect_args["check_same_thread"] = False
        connect_args["timeout"] = 10
    else:
        # Production PostgreSQL pool tuning for sustained concurrent traffic
        engine_kwargs.update({
            "pool_size": 15,
            "max_overflow": 30,
            "pool_recycle": 300,
            "pool_timeout": 30,
        })

    eng = create_engine(
        url,
        connect_args=connect_args,
        **engine_kwargs,
    )

    if url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _configure_sqlite_pragmas(dbapi_conn, _connection_record):
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=5000")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


engine = _build_engine()

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    expire_on_commit=False,
)


def get_db():
    """FastAPI dependency — yields a database session, ensures cleanup."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
