from __future__ import annotations

import datetime as dt
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session

from plutus.analytics.costs import compute_costs
from plutus.analytics.equity import compute_equity_curve
from plutus.analytics.lots import RoundTrip, filter_round_trips, match_scope_lots
from plutus.analytics.metrics import compute_by_security, compute_summary_metrics
from plutus.analytics.repo import compute_repo_analytics
from plutus.analytics.scope import load_scope
from plutus.analytics.sectors import compute_by_sector
from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_session
from plutus.models import Account

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def _serialize_round_trip(rt: RoundTrip, acct: Account | None) -> dict[str, Any]:
    return {
        "id": rt.id,
        "account_id": rt.account_id,
        "account_no": acct.account_no if acct else "",
        "masked_account_no": mask_number(acct.account_no) if acct else "",
        "holder_name": acct.holder_name if acct else "",
        "masked_holder_name": mask_name(acct.holder_name) if acct else "",
        "account_label": acct.label if acct else None,
        "code": rt.code,
        "name": rt.name,
        "market": rt.market or "",
        "entry_date": rt.entry_date.isoformat(),
        "exit_date": rt.exit_date.isoformat(),
        "qty": format(rt.qty, "f"),
        "avg_buy_price": format(rt.avg_buy_price, ".4f"),
        "avg_sell_price": format(rt.avg_sell_price, ".4f"),
        "buy_value": format(rt.buy_value, ".2f"),
        "sell_value": format(rt.sell_value, ".2f"),
        "gross_pnl": format(rt.gross_pnl, ".2f"),
        "fees": format(rt.fees, ".2f"),
        "net_pnl": format(rt.net_pnl, ".2f"),
        "return_pct": format(rt.return_pct, ".2f"),
        "holding_days": rt.holding_days,
        "basis_estimated": rt.basis_estimated,
        "lot_count": rt.lot_count,
    }


@router.get("/summary")
def get_analytics_summary(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    filtered = filter_round_trips(matched.round_trips, from_date=from_date, to_date=to_date)
    return compute_summary_metrics(filtered)


@router.get("/roundtrips")
def get_analytics_roundtrips(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    code: str | None = Query(default=None),
    sort_by: str = Query(default="exit_date"),
    sort_dir: str = Query(default="desc"),
    limit: int = Query(default=200, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    filtered = filter_round_trips(
        matched.round_trips,
        from_date=from_date,
        to_date=to_date,
        code=code,
    )

    reverse = sort_dir.lower() != "asc"
    if sort_by == "net_pnl":
        filtered.sort(key=lambda r: (r.net_pnl, r.exit_date), reverse=reverse)
    elif sort_by == "return_pct":
        filtered.sort(key=lambda r: (r.return_pct, r.exit_date), reverse=reverse)
    elif sort_by == "holding_days":
        filtered.sort(key=lambda r: (r.holding_days, r.exit_date), reverse=reverse)
    elif sort_by == "code":
        filtered.sort(key=lambda r: (r.code, r.exit_date), reverse=reverse)
    else:
        filtered.sort(key=lambda r: (r.exit_date, r.entry_date, r.id), reverse=reverse)

    total = len(filtered)
    page_rows = filtered[offset : offset + limit]
    return {
        "total": total,
        "offset": offset,
        "limit": limit,
        "items": [_serialize_round_trip(rt, scope.accounts.get(rt.account_id)) for rt in page_rows],
    }


@router.get("/by-security")
def get_analytics_by_security(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    filtered = filter_round_trips(matched.round_trips, from_date=from_date, to_date=to_date)
    return compute_by_security(
        scope=scope,
        round_trips=filtered,
        open_lots=matched.open_lots,
        from_date=from_date,
        to_date=to_date,
    )


@router.get("/costs")
def get_analytics_costs(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    filtered = filter_round_trips(matched.round_trips, from_date=from_date, to_date=to_date)
    return compute_costs(
        scope=scope,
        round_trips=filtered,
        from_date=from_date,
        to_date=to_date,
    )


@router.get("/repo")
def get_analytics_repo(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    result = compute_repo_analytics(scope=scope, from_date=from_date, to_date=to_date)
    # Enrich pairs with account display fields for combined mode
    for pair in result["pairs"]:
        acct = scope.accounts.get(pair["account_id"])
        pair["account_no"] = acct.account_no if acct else ""
        pair["masked_account_no"] = mask_number(acct.account_no) if acct else ""
        pair["holder_name"] = acct.holder_name if acct else ""
        pair["masked_holder_name"] = mask_name(acct.holder_name) if acct else ""
        pair["account_label"] = acct.label if acct else None
    return result


@router.get("/equity")
def get_analytics_equity(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    return compute_equity_curve(session, scope, from_date=from_date, to_date=to_date)


@router.get("/by-sector")
def get_analytics_by_sector(
    accounts: str | None = Query(default=None),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    filtered = filter_round_trips(matched.round_trips, from_date=from_date, to_date=to_date)
    return compute_by_sector(
        session=session,
        scope=scope,
        round_trips=filtered,
        open_lots=matched.open_lots,
        from_date=from_date,
        to_date=to_date,
    )
