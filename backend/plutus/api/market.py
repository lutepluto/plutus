from __future__ import annotations

import datetime as dt
import threading
from collections import defaultdict, deque
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session, select

from plutus.analytics.lots import (
    SHARE_IN_RAW_KINDS,
    filter_round_trips,
    match_scope_lots,
)
from plutus.analytics.scope import AccountScopeData, load_scope
from plutus.api.analytics import _serialize_round_trip
from plutus.api.deps import mask_name, mask_number, parse_account_ids
from plutus.db import get_engine, get_session
from plutus.marketdata.provider import SecType, classify, infer_currency, infer_market
from plutus.marketdata.service import BAR_STALE_DAYS, MarketDataService, get_latest_job_status
from plutus.models import AdjFactor, CashFlow, CashFlowKind, PriceBar, Security

securities_router = APIRouter(prefix="/api/securities", tags=["securities"])
market_router = APIRouter(prefix="/api/market", tags=["market"])

ZERO = Decimal("0")
HUNDRED = Decimal("100")


def _format_marker_label(side: str, currency: str, exec_value: Decimal) -> str:
    """Format K-line trade marker label: `B ¥40,115` or `B HK$70,300`."""
    symbol = "HK$" if currency == "HKD" else "¥"
    rounded = int(exec_value.quantize(Decimal("1")))
    return f"{side} {symbol}{rounded:,}"


def _build_avg_cost_series(
    scope: AccountScopeData,
    code: str,
    bar_dates: list[dt.date],
    adj_map: dict[dt.date, float],
    adjust: str,
) -> list[dict[str, Any]]:
    """Replay FIFO lots for `code` across selected accounts to produce daily avg-cost series while open."""
    if not bar_dates:
        return []

    # Per-account FIFO queues of [qty, unit_cost_exec]
    queues: dict[int, deque[list[Decimal]]] = {}
    flows_by_date: dict[dt.date, list[CashFlow]] = defaultdict(list)

    for aid in scope.account_ids:
        q: deque[list[Decimal]] = deque()
        for lot in scope.opening_lots_by_account.get(aid, []):
            if lot.code == code and lot.qty > ZERO:
                q.append([lot.qty, lot.cost_price])
        queues[aid] = q
        for cf in scope.cash_flows_by_account.get(aid, []):
            if cf.code == code and cf.kind in (CashFlowKind.BUY.value, CashFlowKind.SELL.value):
                flows_by_date[cf.date].append(cf)
            elif cf.code == code and cf.raw_kind in SHARE_IN_RAW_KINDS:
                flows_by_date[cf.date].append(cf)

    all_dates = sorted(set(bar_dates) | set(flows_by_date.keys()))
    bar_date_set = set(bar_dates)
    series: list[dict[str, Any]] = []

    for d in all_dates:
        for cf in flows_by_date.get(d, []):
            q = queues[cf.account_id]
            px = cf.price_exec if cf.price_exec is not None and cf.price_exec > ZERO else cf.price
            if cf.kind == CashFlowKind.BUY.value or cf.raw_kind in SHARE_IN_RAW_KINDS:
                if cf.qty > ZERO:
                    q.append([cf.qty, px])
            elif cf.kind == CashFlowKind.SELL.value:
                rem = cf.qty
                while rem > ZERO and q:
                    head = q[0]
                    if head[0] <= rem:
                        rem -= head[0]
                        q.popleft()
                    else:
                        head[0] -= rem
                        rem = ZERO

        if d not in bar_date_set:
            continue

        total_qty = ZERO
        total_cost = ZERO
        for q in queues.values():
            for lot_qty, lot_px in q:
                total_qty += lot_qty
                total_cost += lot_qty * lot_px

        if total_qty > ZERO:
            avg_cost = total_cost / total_qty
            factor = adj_map.get(d, 1.0) if adjust == "qfq" else 1.0
            plot_cost = avg_cost * Decimal(str(factor))
            series.append(
                {
                    "date": d.isoformat(),
                    "qty": format(total_qty, "f"),
                    "avg_cost": float(avg_cost.quantize(Decimal("0.0001"))),
                    "avg_cost_plot": float(plot_cost.quantize(Decimal("0.0001"))),
                }
            )

    return series


@securities_router.get("/{code}")
def get_security_detail(
    code: str,
    accounts: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    clean_code = code.strip()
    service = MarketDataService()
    service.sync_securities_from_ledger(session)

    sec = session.get(Security, clean_code)
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    rts = filter_round_trips(matched.round_trips, code=clean_code)
    open_lots = [lot for lot in matched.open_lots if lot.code == clean_code]

    bars = list(
        session.exec(
            select(PriceBar).where(PriceBar.code == clean_code).order_by(PriceBar.date.asc())
        ).all()
    )

    if sec is None and not rts and not open_lots and not bars:
        raise HTTPException(status_code=404, detail=f"Security {clean_code} not found")

    sec_type = SecType(sec.type) if sec is not None else classify(clean_code)
    market = sec.market if sec is not None else infer_market(clean_code)
    currency = infer_currency(sec_type)
    name = sec.name if sec is not None else clean_code
    industry = sec.industry if sec is not None else None

    last_bar = bars[-1] if bars else None
    is_stale = (
        last_bar is None
        or (dt.date.today() - last_bar.date).days > BAR_STALE_DAYS
    )

    trade_count = len(rts)
    win_count = sum(1 for r in rts if r.net_pnl > ZERO)
    loss_count = sum(1 for r in rts if r.net_pnl < ZERO)
    win_rate = (Decimal(win_count) / Decimal(trade_count) * HUNDRED) if trade_count > 0 else ZERO
    gross_pnl = sum((r.gross_pnl for r in rts), ZERO)
    fees = sum((r.fees for r in rts), ZERO)
    net_pnl = sum((r.net_pnl for r in rts), ZERO)
    avg_hold = round(sum(r.holding_days for r in rts) / trade_count, 1) if trade_count > 0 else 0.0

    open_qty = sum((lot.qty for lot in open_lots), ZERO)
    open_cost_total = sum((lot.qty * lot.unit_cost for lot in open_lots), ZERO)
    avg_open_cost = (open_cost_total / open_qty) if open_qty > ZERO else ZERO

    # Per-account summary breakdown
    per_account: list[dict[str, Any]] = []
    for aid in scope.account_ids:
        acct = scope.accounts.get(aid)
        a_rts = [r for r in rts if r.account_id == aid]
        a_lots = [lot for lot in open_lots if lot.account_id == aid]
        if not a_rts and not a_lots:
            continue
        a_tc = len(a_rts)
        a_wc = sum(1 for r in a_rts if r.net_pnl > ZERO)
        a_wr = (Decimal(a_wc) / Decimal(a_tc) * HUNDRED) if a_tc > 0 else ZERO
        a_net = sum((r.net_pnl for r in a_rts), ZERO)
        a_fees = sum((r.fees for r in a_rts), ZERO)
        a_open_qty = sum((lot.qty for lot in a_lots), ZERO)
        per_account.append(
            {
                "account_id": aid,
                "account_no": acct.account_no if acct else "",
                "masked_account_no": mask_number(acct.account_no) if acct else "",
                "holder_name": acct.holder_name if acct else "",
                "masked_holder_name": mask_name(acct.holder_name) if acct else "",
                "account_label": acct.label if acct else None,
                "trade_count": a_tc,
                "win_rate": format(a_wr, ".2f"),
                "net_pnl": format(a_net, ".2f"),
                "fees": format(a_fees, ".2f"),
                "open_qty": format(a_open_qty, "f"),
            }
        )

    return {
        "security": {
            "code": clean_code,
            "name": name,
            "market": market,
            "type": sec_type.value,
            "industry": industry,
            "currency": currency,
            "bar_count": len(bars),
            "first_bar_date": bars[0].date.isoformat() if bars else None,
            "last_bar_date": last_bar.date.isoformat() if last_bar else None,
            "latest_close": format(last_bar.close, ".4f") if last_bar else None,
            "is_stale": is_stale,
        },
        "stats": {
            "trade_count": trade_count,
            "win_count": win_count,
            "loss_count": loss_count,
            "win_rate": format(win_rate, ".2f"),
            "gross_pnl": format(gross_pnl, ".2f"),
            "fees": format(fees, ".2f"),
            "net_pnl": format(net_pnl, ".2f"),
            "avg_holding_days": avg_hold,
            "open_qty": format(open_qty, "f"),
            "avg_open_cost": format(avg_open_cost, ".4f") if open_qty > ZERO else None,
        },
        "per_account": per_account,
    }


@securities_router.get("/{code}/bars")
def get_security_bars(
    code: str,
    adjust: str = Query(default="none", pattern="^(none|qfq)$"),
    from_date: dt.date | None = Query(default=None, alias="from"),
    to_date: dt.date | None = Query(default=None, alias="to"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    clean_code = code.strip()
    service = MarketDataService()
    bars = service.get_adjusted_bars(
        session,
        clean_code,
        adjust=adjust,
        from_date=from_date,
        to_date=to_date,
    )
    sec = session.get(Security, clean_code)
    sec_type = SecType(sec.type) if sec is not None else classify(clean_code)
    currency = bars[-1]["currency"] if bars else infer_currency(sec_type)
    last_bar_date = bars[-1]["date"] if bars else None
    is_stale = (
        last_bar_date is None
        or (dt.date.today() - dt.date.fromisoformat(last_bar_date)).days > BAR_STALE_DAYS
    )
    return {
        "code": clean_code,
        "adjust": adjust,
        "currency": currency,
        "bar_count": len(bars),
        "last_bar_date": last_bar_date,
        "is_stale": is_stale,
        "bars": bars,
    }


@securities_router.get("/{code}/trades")
def get_security_trades(
    code: str,
    accounts: str | None = Query(default=None),
    adjust: str = Query(default="none", pattern="^(none|qfq)$"),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    clean_code = code.strip()
    account_ids = parse_account_ids(accounts)
    scope = load_scope(session, account_ids)
    matched = match_scope_lots(scope)
    rts = filter_round_trips(matched.round_trips, code=clean_code)

    bar_rows = list(
        session.exec(
            select(PriceBar).where(PriceBar.code == clean_code).order_by(PriceBar.date.asc())
        ).all()
    )
    bar_by_date = {b.date: b for b in bar_rows}
    bar_dates = [b.date for b in bar_rows]

    adj_map: dict[dt.date, float] = {}
    if adjust == "qfq":
        adj_rows = session.exec(select(AdjFactor).where(AdjFactor.code == clean_code)).all()
        adj_map = {a.date: a.factor for a in adj_rows}

    # Index realized P&L by (account_id, exit_date) for sell-fill tooltips
    rt_pnl_by_exit: dict[tuple[int, dt.date], Decimal] = defaultdict(Decimal)
    for rt in rts:
        rt_pnl_by_exit[(rt.account_id, rt.exit_date)] += rt.net_pnl

    sec_type = classify(clean_code)
    default_currency = infer_currency(sec_type)

    fills: list[dict[str, Any]] = []
    marker_groups: dict[tuple[str, str, int], list[dict[str, Any]]] = defaultdict(list)

    for aid in scope.account_ids:
        acct = scope.accounts.get(aid)
        for cf in scope.cash_flows_by_account.get(aid, []):
            if cf.code != clean_code:
                continue
            if cf.kind not in (CashFlowKind.BUY.value, CashFlowKind.SELL.value):
                continue

            px_exec = cf.price_exec if cf.price_exec is not None and cf.price_exec > ZERO else cf.price
            curr_exec = cf.currency_exec or default_currency
            exec_val = cf.qty * px_exec
            factor = adj_map.get(cf.date, 1.0) if adjust == "qfq" else 1.0
            px_plot = float((px_exec * Decimal(str(factor))).quantize(Decimal("0.0001")))

            bar = bar_by_date.get(cf.date)
            day_range_pct: float | None = None
            if bar is not None and bar.high > bar.low:
                pct = float((px_exec - bar.low) / (bar.high - bar.low) * HUNDRED)
                day_range_pct = round(max(0.0, min(100.0, pct)), 1)

            total_fee = cf.fee + cf.stamp_tax + cf.transfer_fee
            realized_pnl = (
                format(rt_pnl_by_exit[(aid, cf.date)], ".2f")
                if cf.kind == CashFlowKind.SELL.value and (aid, cf.date) in rt_pnl_by_exit
                else None
            )

            fill_item = {
                "id": cf.id,
                "account_id": aid,
                "account_no": acct.account_no if acct else "",
                "masked_account_no": mask_number(acct.account_no) if acct else "",
                "holder_name": acct.holder_name if acct else "",
                "masked_holder_name": mask_name(acct.holder_name) if acct else "",
                "account_label": acct.label if acct else None,
                "date": cf.date.isoformat(),
                "seq": cf.seq,
                "side": cf.kind,
                "qty": format(cf.qty, "f"),
                "price_exec": format(px_exec, ".4f"),
                "price_plot": px_plot,
                "currency_exec": curr_exec,
                "exec_value": format(exec_val, ".2f"),
                "amount_cny": format(cf.amount, ".2f"),
                "fee": format(cf.fee, ".2f"),
                "stamp_tax": format(cf.stamp_tax, ".2f"),
                "transfer_fee": format(cf.transfer_fee, ".2f"),
                "total_fee": format(total_fee, ".2f"),
                "day_range_pct": day_range_pct,
                "realized_pnl": realized_pnl,
            }
            fills.append(fill_item)
            side_code = "B" if cf.kind == CashFlowKind.BUY.value else "S"
            marker_groups[(cf.date.isoformat(), side_code, aid)].append(fill_item)

    fills.sort(key=lambda f: (f["date"], f["seq"]))

    # Merge same-day same-side fills per account into one K-line marker
    markers: list[dict[str, Any]] = []
    for (date_str, side_code, aid), grp in sorted(marker_groups.items()):
        total_qty = sum((Decimal(f["qty"]) for f in grp), ZERO)
        total_exec_val = sum((Decimal(f["exec_value"]) for f in grp), ZERO)
        avg_px_exec = (total_exec_val / total_qty) if total_qty > ZERO else ZERO
        curr_exec = grp[0]["currency_exec"]
        d_obj = dt.date.fromisoformat(date_str)
        factor = adj_map.get(d_obj, 1.0) if adjust == "qfq" else 1.0
        px_plot = float((avg_px_exec * Decimal(str(factor))).quantize(Decimal("0.0001")))
        markers.append(
            {
                "date": date_str,
                "side": side_code,
                "account_id": aid,
                "account_label": grp[0]["account_label"],
                "masked_holder_name": grp[0]["masked_holder_name"],
                "total_qty": format(total_qty, "f"),
                "avg_price_exec": format(avg_px_exec, ".4f"),
                "price_plot": px_plot,
                "currency_exec": curr_exec,
                "exec_value": format(total_exec_val, ".2f"),
                "label": _format_marker_label(side_code, curr_exec, total_exec_val),
                "fill_count": len(grp),
                "fills": grp,
            }
        )

    avg_cost_series = _build_avg_cost_series(scope, clean_code, bar_dates, adj_map, adjust)

    holding_periods = [
        {
            "id": rt.id,
            "account_id": rt.account_id,
            "start_date": rt.entry_date.isoformat(),
            "end_date": rt.exit_date.isoformat(),
            "is_win": rt.net_pnl >= ZERO,
            "net_pnl": format(rt.net_pnl, ".2f"),
            "return_pct": format(rt.return_pct, ".2f"),
        }
        for rt in sorted(rts, key=lambda r: (r.entry_date, r.exit_date))
    ]

    return {
        "code": clean_code,
        "adjust": adjust,
        "fills": fills,
        "markers": markers,
        "round_trips": [_serialize_round_trip(rt, scope.accounts.get(rt.account_id)) for rt in rts],
        "avg_cost_series": avg_cost_series,
        "holding_periods": holding_periods,
    }


class MarketRefreshRequest(BaseModel):
    codes: list[str] | None = None
    force: bool = False
    sync: bool = False


@market_router.post("/refresh")
def trigger_market_refresh(
    body: MarketRefreshRequest | None = None,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    req = body or MarketRefreshRequest()
    service = MarketDataService()

    if req.sync:
        job = service.refresh_codes(session, codes=req.codes, force=req.force)
        return job.to_dict()

    latest = get_latest_job_status()
    if latest is not None and latest.get("status") == "running":
        return latest

    engine = get_engine()

    def _run_bg() -> None:
        with Session(engine) as bg_session:
            service.refresh_codes(bg_session, codes=req.codes, force=req.force)

    thread = threading.Thread(target=_run_bg, name="plutus-market-refresh", daemon=True)
    thread.start()
    return {
        "job_id": "pending",
        "status": "running",
        "started_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "finished_at": None,
        "total_codes": len(req.codes) if req.codes else 0,
        "completed_codes": 0,
        "bars_upserted": 0,
        "fx_upserted": 0,
        "hk_prices_recovered": 0,
        "errors": {},
    }


@market_router.get("/status")
def get_market_status(
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    service = MarketDataService()
    return service.get_cache_summary(session)
