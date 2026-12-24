from __future__ import annotations

import datetime as dt
import json
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from plutus.analytics.lots import sync_implied_opening_lots
from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_session
from plutus.models import Account, HoldingSnapshot, ImportBatch, OpeningLot

router = APIRouter(prefix="/api/positions", tags=["positions"])
opening_lots_router = APIRouter(prefix="/api/opening-lots", tags=["opening-lots"])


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


def _serialize_opening_lot(lot: OpeningLot, acct: Account | None) -> dict[str, Any]:
    return {
        "id": lot.id,
        "account_id": lot.account_id,
        "account_no": acct.account_no if acct else "",
        "masked_account_no": mask_number(acct.account_no) if acct else "",
        "holder_name": acct.holder_name if acct else "",
        "masked_holder_name": mask_name(acct.holder_name) if acct else "",
        "account_label": acct.label if acct else None,
        "code": lot.code,
        "name": lot.name or lot.code,
        "market": lot.market or "",
        "qty": format(lot.qty, "f"),
        "cost_price": format(lot.cost_price, ".4f"),
        "cost_value": format(lot.qty * lot.cost_price, ".2f"),
        "as_of": lot.as_of.isoformat(),
        "source": lot.source,
    }


class OpeningLotUpsert(BaseModel):
    id: int | None = None
    account_id: int
    code: str = Field(min_length=1, max_length=20)
    name: str | None = None
    market: str | None = None
    qty: Decimal = Field(gt=0)
    cost_price: Decimal = Field(ge=0)
    as_of: dt.date


@opening_lots_router.get("")
def list_opening_lots(
    accounts: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    account_ids = parse_account_ids(accounts)
    acct_stmt = select(Account).order_by(Account.id)
    if account_ids is not None:
        acct_stmt = acct_stmt.where(Account.id.in_(account_ids))
    accts_list = list(session.exec(acct_stmt).all())
    accts = {a.id: a for a in accts_list if a.id is not None}

    # Ensure implied opening lots are populated on first access for accounts that have batches but no lots yet
    for aid in accts:
        existing = session.exec(select(OpeningLot.id).where(OpeningLot.account_id == aid)).first()
        if existing is None:
            has_batch = session.exec(select(ImportBatch.id).where(ImportBatch.account_id == aid)).first()
            if has_batch is not None:
                sync_implied_opening_lots(session, aid)
                session.commit()

    stmt = select(OpeningLot).order_by(OpeningLot.account_id.asc(), OpeningLot.code.asc(), OpeningLot.as_of.asc())
    if account_ids is not None:
        stmt = stmt.where(OpeningLot.account_id.in_(account_ids))
    lots = list(session.exec(stmt).all())
    return [_serialize_opening_lot(lot, accts.get(lot.account_id)) for lot in lots]


@opening_lots_router.put("")
def upsert_opening_lot(
    body: OpeningLotUpsert,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    acct = session.get(Account, body.account_id)
    if acct is None:
        raise HTTPException(status_code=404, detail=f"Account {body.account_id} not found")

    code = body.code.strip().upper()
    lot: OpeningLot | None = None
    if body.id is not None:
        lot = session.get(OpeningLot, body.id)
        if lot is None:
            raise HTTPException(status_code=404, detail=f"Opening lot {body.id} not found")
    else:
        lot = session.exec(
            select(OpeningLot).where(
                OpeningLot.account_id == body.account_id,
                OpeningLot.code == code,
            )
        ).first()

    if lot is None:
        lot = OpeningLot(
            account_id=body.account_id,
            code=code,
            name=body.name.strip() if body.name and body.name.strip() else None,
            market=body.market.strip().upper() if body.market and body.market.strip() else None,
            qty=body.qty,
            cost_price=body.cost_price,
            as_of=body.as_of,
            source="manual",
        )
        session.add(lot)
    else:
        lot.account_id = body.account_id
        lot.code = code
        if body.name is not None:
            lot.name = body.name.strip() or None
        if body.market is not None:
            lot.market = body.market.strip().upper() or None
        lot.qty = body.qty
        lot.cost_price = body.cost_price
        lot.as_of = body.as_of
        lot.source = "manual"
        session.add(lot)

    session.commit()
    session.refresh(lot)
    return _serialize_opening_lot(lot, acct)


@opening_lots_router.delete("/{lot_id}")
def delete_opening_lot(
    lot_id: int,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    lot = session.get(OpeningLot, lot_id)
    if lot is None:
        raise HTTPException(status_code=404, detail=f"Opening lot {lot_id} not found")
    session.delete(lot)
    session.commit()
    return {"deleted_id": lot_id}


@opening_lots_router.post("/recompute")
def recompute_opening_lots(
    accounts: str | None = Query(default=None),
    overwrite_manual: bool = Query(default=False),
    session: Session = Depends(get_session),
) -> list[dict[str, Any]]:
    account_ids = parse_account_ids(accounts)
    acct_stmt = select(Account).order_by(Account.id)
    if account_ids is not None:
        acct_stmt = acct_stmt.where(Account.id.in_(account_ids))
    accts_list = list(session.exec(acct_stmt).all())
    accts = {a.id: a for a in accts_list if a.id is not None}

    result: list[OpeningLot] = []
    for aid in accts:
        lots = sync_implied_opening_lots(session, aid, overwrite_manual=overwrite_manual)
        result.extend(lots)
    session.commit()
    return [_serialize_opening_lot(lot, accts.get(lot.account_id)) for lot in result]
