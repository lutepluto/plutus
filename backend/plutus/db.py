from __future__ import annotations

from collections.abc import Generator
from pathlib import Path
from typing import Any

from sqlalchemy import Engine, event
from sqlmodel import Session, SQLModel, create_engine

from plutus.config import get_settings

_engine: Engine | None = None
_engine_url: str | None = None


def build_sqlite_engine(db_path: Path | str) -> Engine:
    if str(db_path) == ":memory:":
        url = "sqlite://"
    else:
        path = Path(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        url = f"sqlite:///{path}"

    engine = create_engine(
        url,
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection: Any, _connection_record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        if str(db_path) != ":memory:":
            cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    return engine


def get_engine() -> Engine:
    global _engine, _engine_url
    settings = get_settings()
    settings.ensure_dirs()
    target_url = f"sqlite:///{settings.db_path}"
    if _engine is None or _engine_url != target_url:
        _engine = build_sqlite_engine(settings.db_path)
        _engine_url = target_url
    return _engine


def init_db(engine: Engine | None = None) -> None:
    import plutus.models  # noqa: F401 — ensure tables are registered

    target = engine or get_engine()
    SQLModel.metadata.create_all(target)


def get_session() -> Generator[Session, None, None]:
    engine = get_engine()
    with Session(engine) as session:
        yield session
