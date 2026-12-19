from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_session
from plutus.models import Account, HoldingSnapshot, ImportBatch

router = APIRouter(prefix="/api/positions", tags=["positions"])


def _serialize_holding(h: HoldingSnapshot, acct: Account | None, batch: ImportBatch | None) -> dict[str, Any]:
    is_repo = h.code.startswith(("204", "1318"))
    cost_basis = h.qty * Decimal("100") if is_repo else h.qty * h.cost_price
    unrealized_pnl = Decimal("0") if is_repo else (h.market_value - cost_basis)
    unrealized_pct = (
        Decimal("0")
        if is_repo or cost_basis <= 0
        else (unrealized_pnl / cost_basis * Decimal("100"))
    )

    return {
        "id": h.id,
        "account_id": h.account_id,
        "account_no": acct.account_no if acct else "",
        "masked_account_no": mask_number(acct.account_no) if acct else "",
        "holder_name": acct.holder_name if acct else "",
        "masked_holder_name": mask_name(acct.holder_name) if acct else "",
        "account_label": acct.label if acct else None,
        "batch_id": h.batch_id,
        "source_file": batch.source_file if batch else "",
        "as_of": h.as_of.isoformat(),
        "market": h.market,
        "code": h.code,
        "name": h.name,
        "qty": format(h.qty, "f"),
        "price": format(h.price, "f"),
        "cost_price": format(h.cost_price, "f"),
        "market_value": format(h.market_value, ".2f"),
        "unrealized_pnl": format(unrealized_pnl, ".2f"),
        "unrealized_pct": format(unrealized_pct, ".2f"),
        "is_repo": is_repo,
    }


@router.get("")
def get_positions(
    accounts: str | None = Query(default=None),
    batch_id: int | None = Query(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)

    batch_stmt = select(ImportBatch).order_by(ImportBatch.period_end.desc(), ImportBatch.id.desc())
    if account_ids is not None:
        batch_stmt = batch_stmt.where(ImportBatch.account_id.in_(account_ids))
    batches = session.exec(batch_stmt).all()

    accts = {a.id: a for a in session.exec(select(Account)).all() if a.id is not None}
    batches_by_id = {b.id: b for b in batches if b.id is not None}

    if batch_id is not None:
        target_batch_ids = [batch_id] if batch_id in batches_by_id else []
    else:
        # Pick the latest batch per selected account
        latest_per_account: dict[int, int] = {}
        for b in batches:
            assert b.id is not None
            if b.account_id not in latest_per_account:
                latest_per_account[b.account_id] = b.id
        target_batch_ids = list(latest_per_account.values())

    holdings: list[HoldingSnapshot] = []
    if target_batch_ids:
        holdings = list(
            session.exec(
                select(HoldingSnapshot).where(HoldingSnapshot.batch_id.in_(target_batch_ids))
            ).all()
        )
        holdings.sort(key=lambda h: (-h.market_value, h.code))

    total_mv = sum((h.market_value for h in holdings), Decimal("0"))
    items = [_serialize_holding(h, accts.get(h.account_id), batches_by_id.get(h.batch_id)) for h in holdings]
    total_unrealized = sum((Decimal(item["unrealized_pnl"]) for item in items), Decimal("0"))

    batch_options: list[dict[str, Any]] = []
    for b in batches:
        assert b.id is not None
        acct = accts.get(b.account_id)
        try:
            hdr = json.loads(b.header_json) if b.header_json else {}
        except Exception:
            hdr = {}
        batch_options.append(
            {
                "id": b.id,
                "account_id": b.account_id,
                "account_no": acct.account_no if acct else "",
                "masked_account_no": mask_number(acct.account_no) if acct else "",
                "holder_name": acct.holder_name if acct else "",
                "masked_holder_name": mask_name(acct.holder_name) if acct else "",
                "account_label": acct.label if acct else None,
                "source_file": b.source_file,
                "period_start": b.period_start.isoformat(),
                "period_end": b.period_end.isoformat(),
                "printed_at": b.printed_at.isoformat() if b.printed_at else None,
                "total_assets_rmb": hdr.get("总资产(RMB)"),
                "market_value_rmb": hdr.get("证券市值(RMB)"),
                "cash_balance_rmb": hdr.get("资金余额(RMB)"),
            }
        )

    return {
        "active_batch_ids": target_batch_ids,
        "batches": batch_options,
        "summary": {
            "holding_count": len(items),
            "total_market_value": format(total_mv, ".2f"),
            "total_unrealized_pnl": format(total_unrealized, ".2f"),
        },
        "items": items,
    }
