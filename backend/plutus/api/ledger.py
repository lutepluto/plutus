from __future__ import annotations

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import or_
from sqlmodel import Session, select

from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_session
from plutus.models import Account, CashFlow

router = APIRouter(prefix="/api/ledger", tags=["ledger"])


def _build_filtered_query(
    *,
    account_ids: list[int] | None,
    from_date: dt.date | None,
    to_date: dt.date | None,
    kind: str | None,
    code: str | None,
    q: str | None,
    batch_id: int | None,
) -> Any:
    stmt = select(CashFlow)
    if account_ids is not None:
        stmt = stmt.where(CashFlow.account_id.in_(account_ids))
    if batch_id is not None:
        stmt = stmt.where(CashFlow.batch_id == batch_id)
    if from_date is not None:
        stmt = stmt.where(CashFlow.date >= from_date)
    if to_date is not None:
        stmt = stmt.where(CashFlow.date <= to_date)
    if kind:
        kinds = [k.strip().upper() for k in kind.split(",") if k.strip()]
        if kinds:
            stmt = stmt.where(CashFlow.kind.in_(kinds))
    if code and code.strip():
        c_term = f"%{code.strip()}%"
        stmt = stmt.where(or_(CashFlow.code.ilike(c_term), CashFlow.name.ilike(c_term)))
    if q and q.strip():
        q_term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                CashFlow.code.ilike(q_term),
                CashFlow.name.ilike(q_term),
                CashFlow.raw_kind.ilike(q_term),
                CashFlow.kind.ilike(q_term),
            )
        )
    return stmt


def _sort_flows(rows: list[CashFlow], sort_by: str, sort_dir: str) -> list[CashFlow]:
    reverse = sort_dir.lower() != "asc"
    if sort_by == "amount":
        return sorted(rows, key=lambda r: (r.amount, r.date, r.seq), reverse=reverse)
    if sort_by == "balance":
        return sorted(rows, key=lambda r: (r.balance, r.date, r.seq), reverse=reverse)
    if sort_by == "code":
        return sorted(rows, key=lambda r: (r.code or "", r.date, r.seq), reverse=reverse)
    if sort_by == "kind":
        return sorted(rows, key=lambda r: (r.kind, r.date, r.seq), reverse=reverse)
    return sorted(rows, key=lambda r: (r.date, r.seq, r.id or 0), reverse=reverse)


def _serialize_flow(cf: CashFlow, acct: Account | None) -> dict[str, Any]:
    return {
        "id": cf.id,
        "account_id": cf.account_id,
        "account_no": acct.account_no if acct else "",
        "masked_account_no": mask_number(acct.account_no) if acct else "",
        "holder_name": acct.holder_name if acct else "",
        "masked_holder_name": mask_name(acct.holder_name) if acct else "",
        "account_label": acct.label if acct else None,
        "batch_id": cf.batch_id,
        "date": cf.date.isoformat(),
        "seq": cf.seq,
        "kind": cf.kind,
        "raw_kind": cf.raw_kind,
        "code": cf.code,
        "name": cf.name,
        "market": cf.market,
        "qty": format(cf.qty, "f"),
        "price": format(cf.price, "f"),
        "amount": format(cf.amount, "f"),
        "price_exec": format(cf.price_exec, "f") if cf.price_exec is not None else None,
        "currency_exec": cf.currency_exec,
        "fee": format(cf.fee, "f"),
        "stamp_tax": format(cf.stamp_tax, "f"),
        "transfer_fee": format(cf.transfer_fee, "f"),
        "total_fee": format(cf.fee + cf.stamp_tax + cf.transfer_fee, "f"),
        "balance": format(cf.balance, "f"),
    }


@router.get("")
def get_ledger(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    kind: str | None = Query(default=None),
    code: str | None = Query(default=None),
    q: str | None = Query(default=None),
    batch_id: int | None = Query(default=None),
    sort_by: str = Query(default="date"),
    sort_dir: str = Query(default="desc"),
    limit: int = Query(default=100, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    base_stmt = _build_filtered_query(
        account_ids=account_ids,
        from_date=from_date,
        to_date=to_date,
        kind=kind,
        code=code,
        q=q,
        batch_id=batch_id,
    )
    all_matching = _sort_flows(list(session.exec(base_stmt).all()), sort_by, sort_dir)
    total = len(all_matching)

    inflow = Decimal("0")
    outflow = Decimal("0")
    total_fees = Decimal("0")
    for row in all_matching:
        if row.amount > 0:
            inflow += row.amount
        elif row.amount < 0:
            outflow += row.amount
        total_fees += row.fee + row.stamp_tax + row.transfer_fee

    page_rows = all_matching[offset : offset + limit]
    accts = {a.id: a for a in session.exec(select(Account)).all() if a.id is not None}

    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "summary": {
            "inflow": format(inflow, ".2f"),
            "outflow": format(outflow, ".2f"),
            "net_flow": format(inflow + outflow, ".2f"),
            "total_fees": format(total_fees, ".2f"),
        },
        "items": [_serialize_flow(cf, accts.get(cf.account_id)) for cf in page_rows],
    }


@router.get("/export.csv")
def export_ledger_csv(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    kind: str | None = Query(default=None),
    code: str | None = Query(default=None),
    q: str | None = Query(default=None),
    batch_id: int | None = Query(default=None),
    sort_by: str = Query(default="date"),
    sort_dir: str = Query(default="desc"),
    session: Session = Depends(get_session),
) -> StreamingResponse:
    account_ids = parse_account_ids(accounts)
    base_stmt = _build_filtered_query(
        account_ids=account_ids,
        from_date=from_date,
        to_date=to_date,
        kind=kind,
        code=code,
        q=q,
        batch_id=batch_id,
    )
    rows = _sort_flows(list(session.exec(base_stmt).all()), sort_by, sort_dir)
    accts = {a.id: a for a in session.exec(select(Account)).all() if a.id is not None}

    buf = io.StringIO()
    # UTF-8 BOM so spreadsheet tools render Chinese text properly
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "account_no",
            "date",
            "seq",
            "kind",
            "raw_kind",
            "market",
            "code",
            "name",
            "qty",
            "price",
            "amount",
            "fee",
            "stamp_tax",
            "transfer_fee",
            "balance",
        ]
    )
    for cf in rows:
        acct = accts.get(cf.account_id)
        writer.writerow(
            [
                acct.account_no if acct else "",
                cf.date.isoformat(),
                cf.seq,
                cf.kind,
                cf.raw_kind,
                cf.market or "",
                cf.code or "",
                cf.name or "",
                format(cf.qty, "f"),
                format(cf.price, "f"),
                format(cf.amount, "f"),
                format(cf.fee, "f"),
                format(cf.stamp_tax, "f"),
                format(cf.transfer_fee, "f"),
                format(cf.balance, "f"),
            ]
        )

    csv_bytes = buf.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="plutus_ledger.csv"'},
    )
