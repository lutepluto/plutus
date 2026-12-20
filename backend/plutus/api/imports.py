from __future__ import annotations

import json
import tempfile
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel
from sqlalchemy import func
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_session
from plutus.importer import commit_import, load_preview, preview_import, rollback_import
from plutus.models import Account, CashFlow, HoldingSnapshot, ImportBatch

router = APIRouter(prefix="/api/imports", tags=["imports"])


class CommitRequest(BaseModel):
    allow_errors: bool = False


def _sanitize_header_for_ui(header: dict[str, Any]) -> dict[str, Any]:
    out = dict(header)
    if "证件号码" in out and isinstance(out["证件号码"], str):
        out["证件号码"] = mask_number(out["证件号码"]) or "***"
    return out


def _serialize_preview(prev_dict: dict[str, Any]) -> dict[str, Any]:
    prev_dict["masked_account_no"] = mask_number(prev_dict.get("account_no"))
    prev_dict["masked_holder_name"] = mask_name(prev_dict.get("holder_name", ""))
    prev_dict["header"] = _sanitize_header_for_ui(prev_dict.get("header", {}))
    return prev_dict


@router.post("")
async def upload_and_preview(
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    filename = file.filename or "statement.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF statement files are supported.")

    contents = await file.read()
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    with tempfile.TemporaryDirectory(prefix="plutus_upload_") as tmp_dir:
        tmp_pdf = Path(tmp_dir) / Path(filename).name
        tmp_pdf.write_bytes(contents)
        try:
            preview = await run_in_threadpool(
                preview_import,
                session,
                tmp_pdf,
                source_filename=Path(filename).name,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    return _serialize_preview(asdict(preview))


@router.get("/previews/{token}")
def get_import_preview(token: str) -> dict[str, Any]:
    try:
        preview = load_preview(token)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return _serialize_preview(asdict(preview))


@router.post("/{token}/commit")
def commit_import_endpoint(
    token: str,
    payload: CommitRequest | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    allow_errors = payload.allow_errors if payload else False
    try:
        result = commit_import(session, token, allow_errors=allow_errors)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return asdict(result)


@router.get("")
def list_import_batches(
    accounts: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    account_ids = parse_account_ids(accounts)
    stmt = select(ImportBatch).order_by(ImportBatch.imported_at.desc(), ImportBatch.id.desc())
    if account_ids is not None:
        stmt = stmt.where(ImportBatch.account_id.in_(account_ids))
    batches = session.exec(stmt).all()
    if not batches:
        return []

    accts = {a.id: a for a in session.exec(select(Account)).all() if a.id is not None}
    batch_ids = [b.id for b in batches if b.id is not None]

    flow_counts = dict(
        session.exec(
            select(CashFlow.batch_id, func.count(CashFlow.id))
            .where(CashFlow.batch_id.in_(batch_ids))
            .group_by(CashFlow.batch_id)
        ).all()
    )
    holding_counts = dict(
        session.exec(
            select(HoldingSnapshot.batch_id, func.count(HoldingSnapshot.id))
            .where(HoldingSnapshot.batch_id.in_(batch_ids))
            .group_by(HoldingSnapshot.batch_id)
        ).all()
    )

    out: list[dict[str, Any]] = []
    for b in batches:
        assert b.id is not None
        acct = accts.get(b.account_id)
        try:
            header = json.loads(b.header_json) if b.header_json else {}
        except Exception:
            header = {}
        out.append(
            {
                "id": b.id,
                "account_id": b.account_id,
                "account_no": acct.account_no if acct else "",
                "masked_account_no": mask_number(acct.account_no) if acct else "",
                "holder_name": acct.holder_name if acct else "",
                "masked_holder_name": mask_name(acct.holder_name) if acct else "",
                "account_label": acct.label if acct else None,
                "source_file": b.source_file,
                "file_sha256": b.file_sha256,
                "period_start": b.period_start.isoformat(),
                "period_end": b.period_end.isoformat(),
                "printed_at": b.printed_at.isoformat() if b.printed_at else None,
                "parser": b.parser,
                "parser_version": b.parser_version,
                "imported_at": b.imported_at.isoformat(),
                "cash_flow_count": int(flow_counts.get(b.id, 0)),
                "holding_count": int(holding_counts.get(b.id, 0)),
                "header": _sanitize_header_for_ui(header),
            }
        )
    return out


@router.delete("/{batch_id}")
def delete_import_batch(
    batch_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    try:
        return rollback_import(session, batch_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
