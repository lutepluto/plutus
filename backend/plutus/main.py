from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

from plutus.api.accounts import router as accounts_router
from plutus.api.imports import router as imports_router
from plutus.api.ledger import router as ledger_router
from plutus.api.positions import router as positions_router
from plutus.config import get_settings
from plutus.db import init_db


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    init_db()
    yield


app = FastAPI(title="Plutus API", version="0.1.0", lifespan=lifespan)

app.include_router(accounts_router)
app.include_router(imports_router)
app.include_router(ledger_router)
app.include_router(positions_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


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
