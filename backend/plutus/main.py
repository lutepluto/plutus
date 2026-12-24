from __future__ import annotations

import json
import os
import sys
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse

from plutus.api.accounts import router as accounts_router
from plutus.api.analytics import router as analytics_router
from plutus.api.imports import router as imports_router
from plutus.api.ledger import router as ledger_router
from plutus.api.market import market_router, securities_router
from plutus.api.positions import opening_lots_router, router as positions_router
from plutus.config import get_settings
from plutus.db import init_db


def _detect_bound_endpoint() -> tuple[str, int] | None:
    """Detect host/port when running under Uvicorn or `plutus serve`."""
    env_host = os.environ.get("PLUTUS_BOUND_HOST")
    env_port = os.environ.get("PLUTUS_BOUND_PORT")
    if env_host and env_port and env_port.isdigit():
        return env_host, int(env_port)

    argv0 = os.path.basename(sys.argv[0]) if sys.argv else ""
    is_uvicorn = "uvicorn" in argv0 or (len(sys.argv) > 1 and "plutus.main:app" in sys.argv)
    if not is_uvicorn:
        return None

    host = os.environ.get("BACKEND_HOST") or os.environ.get("UVICORN_HOST") or "127.0.0.1"
    port_str = os.environ.get("BACKEND_PORT") or os.environ.get("UVICORN_PORT") or "8000"
    args = sys.argv[1:]
    for i, arg in enumerate(args):
        if arg == "--host" and i + 1 < len(args):
            host = args[i + 1]
        elif arg.startswith("--host="):
            host = arg.split("=", 1)[1]
        elif arg in ("--port", "-p") and i + 1 < len(args):
            port_str = args[i + 1]
        elif arg.startswith("--port="):
            port_str = arg.split("=", 1)[1]

    if not port_str.isdigit():
        return None
    connect_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    return connect_host, int(port_str)


def write_runtime_backend_info(host: str, port: int) -> None:
    settings = get_settings()
    settings.ensure_dirs()
    connect_host = "127.0.0.1" if host in ("0.0.0.0", "::") else host
    payload = {
        "host": connect_host,
        "port": port,
        "url": f"http://{connect_host}:{port}",
        "pid": os.getpid(),
    }
    tmp_file = settings.runtime_backend_file.with_suffix(".json.tmp")
    tmp_file.write_text(json.dumps(payload), encoding="utf-8")
    tmp_file.replace(settings.runtime_backend_file)


def clear_runtime_backend_info() -> None:
    runtime_file = get_settings().runtime_backend_file
    if not runtime_file.is_file():
        return
    try:
        data = json.loads(runtime_file.read_text(encoding="utf-8"))
        if data.get("pid") == os.getpid():
            runtime_file.unlink(missing_ok=True)
    except Exception:
        pass


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    init_db()
    endpoint = _detect_bound_endpoint()
    if endpoint is not None:
        write_runtime_backend_info(endpoint[0], endpoint[1])
    try:
        yield
    finally:
        if endpoint is not None:
            clear_runtime_backend_info()


app = FastAPI(title="Plutus API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def add_plutus_header(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    response = await call_next(request)
    response.headers["X-Plutus-Api"] = "1"
    return response


app.include_router(accounts_router)
app.include_router(imports_router)
app.include_router(ledger_router)
app.include_router(positions_router)
app.include_router(opening_lots_router)
app.include_router(analytics_router)
app.include_router(securities_router)
app.include_router(market_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "plutus"}


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str) -> FileResponse:
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not found")
    dist_dir = get_settings().frontend_dist_dir
    index_html = dist_dir / "index.html"
    if not index_html.is_file():
        raise HTTPException(
            status_code=404,
            detail="Frontend bundle not built. Run `make dev` for development or `make start` to build & serve.",
        )
    candidate = (dist_dir / full_path).resolve()
    if full_path and candidate.is_file() and str(candidate).startswith(str(dist_dir.resolve())):
        return FileResponse(candidate)
    return FileResponse(index_html)
