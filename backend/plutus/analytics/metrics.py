from __future__ import annotations

import datetime as dt
import math
from collections import defaultdict
from decimal import Decimal
from statistics import median
from typing import Any

from plutus.analytics.lots import OpenLot, RoundTrip
from plutus.analytics.scope import AccountScopeData, is_repo_flow
from plutus.models import CashFlowKind

ZERO = Decimal("0")
HUNDRED = Decimal("100")


def _fmt2(val: Decimal) -> str:
    return format(val, ".2f")


def _fmt4(val: Decimal) -> str:
    return format(val, ".4f")


def _holding_bucket(days: int) -> str:
    if days == 0:
        return "0d (T+0)"
    if days == 1:
        return "1d"
    if days <= 5:
        return "2-5d"
    if days <= 20:
        return "6-20d"
    if days <= 60:
        return "21-60d"
    return "60d+"


HOLDING_BUCKET_ORDER = ["0d (T+0)", "1d", "2-5d", "6-20d", "21-60d", "60d+"]


def _build_pnl_histogram(round_trips: list[RoundTrip], bin_count: int = 12) -> list[dict[str, Any]]:
    if not round_trips:
        return []
    vals = [float(rt.net_pnl) for rt in round_trips]
    lo = min(vals)
    hi = max(vals)
    if lo == hi:
        return [
            {
                "label": f"¥{lo:,.0f}",
                "min": round(lo, 2),
                "max": round(hi, 2),
                "count": len(vals),
                "is_positive": lo >= 0,
            }
        ]

    # Symmetric nice step around zero when possible
    span = hi - lo
    raw_step = span / max(1, bin_count)
    magnitude = 10 ** math.floor(math.log10(raw_step))
    nice_step = magnitude
    for mult in (1, 2, 2.5, 5, 10):
        if raw_step <= mult * magnitude:
            nice_step = mult * magnitude
            break

    start = math.floor(lo / nice_step) * nice_step
    end = math.ceil(hi / nice_step) * nice_step
    if end <= start:
        end = start + nice_step

    buckets: list[dict[str, Any]] = []
    cur = start
    while cur < end - 1e-9:
        nxt = cur + nice_step
        buckets.append(
            {
                "label": f"{cur:,.0f} to {nxt:,.0f}",
                "min": round(cur, 2),
                "max": round(nxt, 2),
                "count": 0,
                "is_positive": (cur + nxt) / 2 >= 0,
            }
        )
        cur = nxt

    for v in vals:
        idx = int(math.floor((v - start) / nice_step))
        idx = max(0, min(len(buckets) - 1, idx))
        buckets[idx]["count"] += 1

    return buckets


def compute_summary_metrics(round_trips: list[RoundTrip]) -> dict[str, Any]:
    """Compute core trading performance KPIs, distributions, and monthly/yearly series."""
    chronological = sorted(round_trips, key=lambda r: (r.exit_date, r.entry_date, r.id))

    trade_count = len(chronological)
    wins = [r for r in chronological if r.net_pnl > ZERO]
    losses = [r for r in chronological if r.net_pnl < ZERO]
    breakevens = [r for r in chronological if r.net_pnl == ZERO]

    gross_pnl = sum((r.gross_pnl for r in chronological), ZERO)
    total_fees = sum((r.fees for r in chronological), ZERO)
    net_pnl = sum((r.net_pnl for r in chronological), ZERO)

    sum_wins = sum((r.net_pnl for r in wins), ZERO)
    sum_losses = sum((r.net_pnl for r in losses), ZERO)  # negative or zero

    win_rate = (Decimal(len(wins)) / Decimal(trade_count) * HUNDRED) if trade_count > 0 else ZERO
    avg_win = (sum_wins / Decimal(len(wins))) if wins else ZERO
    avg_loss = (sum_losses / Decimal(len(losses))) if losses else ZERO
    payoff_ratio = (avg_win / abs(avg_loss)) if losses and abs(avg_loss) > ZERO else None
    profit_factor = (sum_wins / abs(sum_losses)) if losses and abs(sum_losses) > ZERO else None
    expectancy = (net_pnl / Decimal(trade_count)) if trade_count > 0 else ZERO

    largest_win = max((r.net_pnl for r in wins), default=ZERO)
    largest_loss = min((r.net_pnl for r in losses), default=ZERO)

    max_losing_streak = 0
    cur_losing = 0
    max_winning_streak = 0
    cur_winning = 0
    for r in chronological:
        if r.net_pnl < ZERO:
            cur_losing += 1
            cur_winning = 0
            max_losing_streak = max(max_losing_streak, cur_losing)
        elif r.net_pnl > ZERO:
            cur_winning += 1
            cur_losing = 0
            max_winning_streak = max(max_winning_streak, cur_winning)
        else:
            cur_losing = 0
            cur_winning = 0

    hold_days_all = [r.holding_days for r in chronological]
    avg_holding_days = round(sum(hold_days_all) / len(hold_days_all), 1) if hold_days_all else 0.0
    median_holding_days = float(median(hold_days_all)) if hold_days_all else 0.0
    avg_win_hold = round(sum(r.holding_days for r in wins) / len(wins), 1) if wins else 0.0
    avg_loss_hold = round(sum(r.holding_days for r in losses) / len(losses), 1) if losses else 0.0
    estimated_basis_count = sum(1 for r in chronological if r.basis_estimated)

    # Holding-period distribution
    hold_dist_map: dict[str, dict[str, Any]] = {
        label: {"bucket": label, "count": 0, "net_pnl": ZERO, "wins": 0}
        for label in HOLDING_BUCKET_ORDER
    }
    for r in chronological:
        b = _holding_bucket(r.holding_days)
        hold_dist_map[b]["count"] += 1
        hold_dist_map[b]["net_pnl"] += r.net_pnl
        if r.net_pnl > ZERO:
            hold_dist_map[b]["wins"] += 1

    holding_distribution = [
        {
            "bucket": b["bucket"],
            "count": b["count"],
            "net_pnl": _fmt2(b["net_pnl"]),
            "win_rate": _fmt2(Decimal(b["wins"]) / Decimal(b["count"]) * HUNDRED) if b["count"] > 0 else "0.00",
        }
        for b in (hold_dist_map[k] for k in HOLDING_BUCKET_ORDER)
    ]

    # Monthly and yearly breakdown
    by_month_map: dict[str, dict[str, Any]] = {}
    by_year_map: dict[str, dict[str, Any]] = {}
    for r in chronological:
        ym = r.exit_date.strftime("%Y-%m")
        yr = r.exit_date.strftime("%Y")
        for mapping, key in ((by_month_map, ym), (by_year_map, yr)):
            entry = mapping.setdefault(
                key,
                {
                    "period": key,
                    "trade_count": 0,
                    "win_count": 0,
                    "loss_count": 0,
                    "gross_pnl": ZERO,
                    "fees": ZERO,
                    "net_pnl": ZERO,
                },
            )
            entry["trade_count"] += 1
            if r.net_pnl > ZERO:
                entry["win_count"] += 1
            elif r.net_pnl < ZERO:
                entry["loss_count"] += 1
            entry["gross_pnl"] += r.gross_pnl
            entry["fees"] += r.fees
            entry["net_pnl"] += r.net_pnl

    def _serialize_periods(m: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {
                "period": e["period"],
                "trade_count": e["trade_count"],
                "win_count": e["win_count"],
                "loss_count": e["loss_count"],
                "win_rate": _fmt2(
                    Decimal(e["win_count"]) / Decimal(e["trade_count"]) * HUNDRED
                    if e["trade_count"] > 0
                    else ZERO
                ),
                "gross_pnl": _fmt2(e["gross_pnl"]),
                "fees": _fmt2(e["fees"]),
                "net_pnl": _fmt2(e["net_pnl"]),
            }
            for e in (m[k] for k in sorted(m.keys()))
        ]

    hold_vs_return = [
        {
            "id": r.id,
            "account_id": r.account_id,
            "code": r.code,
            "name": r.name,
            "entry_date": r.entry_date.isoformat(),
            "exit_date": r.exit_date.isoformat(),
            "holding_days": r.holding_days,
            "return_pct": float(round(r.return_pct, 2)),
            "net_pnl": float(round(r.net_pnl, 2)),
            "qty": float(r.qty),
        }
        for r in chronological
    ]

    return {
        "kpis": {
            "trade_count": trade_count,
            "win_count": len(wins),
            "loss_count": len(losses),
            "breakeven_count": len(breakevens),
            "win_rate": _fmt2(win_rate),
            "gross_pnl": _fmt2(gross_pnl),
            "total_fees": _fmt2(total_fees),
            "net_pnl": _fmt2(net_pnl),
            "avg_win": _fmt2(avg_win),
            "avg_loss": _fmt2(avg_loss),
            "payoff_ratio": _fmt2(payoff_ratio) if payoff_ratio is not None else None,
            "profit_factor": _fmt2(profit_factor) if profit_factor is not None else None,
            "expectancy": _fmt2(expectancy),
            "largest_win": _fmt2(largest_win),
            "largest_loss": _fmt2(largest_loss),
            "max_losing_streak": max_losing_streak,
            "max_winning_streak": max_winning_streak,
            "avg_holding_days": avg_holding_days,
            "median_holding_days": median_holding_days,
            "avg_win_holding_days": avg_win_hold,
            "avg_loss_holding_days": avg_loss_hold,
            "estimated_basis_count": estimated_basis_count,
        },
        "pnl_histogram": _build_pnl_histogram(chronological),
        "holding_distribution": holding_distribution,
        "hold_vs_return": hold_vs_return,
        "by_month": _serialize_periods(by_month_map),
        "by_year": _serialize_periods(by_year_map),
    }


def compute_by_security(
    *,
    scope: AccountScopeData,
    round_trips: list[RoundTrip],
    open_lots: list[OpenLot],
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
) -> dict[str, Any]:
    """Compute per-security scorecard across all selected accounts."""
    stats: dict[str, dict[str, Any]] = {}

    def _get(code: str, name: str | None = None, market: str | None = None) -> dict[str, Any]:
        entry = stats.get(code)
        if entry is None:
            entry = {
                "code": code,
                "name": name or code,
                "market": market or "",
                "trade_count": 0,
                "win_count": 0,
                "loss_count": 0,
                "gross_pnl": ZERO,
                "fees": ZERO,
                "net_pnl": ZERO,
                "buy_value": ZERO,
                "sell_value": ZERO,
                "dividends": ZERO,
                "taxes": ZERO,
                "hold_days_sum": 0,
                "largest_win": ZERO,
                "largest_loss": ZERO,
                "open_qty": ZERO,
                "basis_estimated": False,
            }
            stats[code] = entry
        else:
            if name and entry["name"] == code:
                entry["name"] = name
            if market and not entry["market"]:
                entry["market"] = market
        return entry

    for rt in round_trips:
        e = _get(rt.code, rt.name, rt.market)
        e["trade_count"] += 1
        if rt.net_pnl > ZERO:
            e["win_count"] += 1
            if rt.net_pnl > e["largest_win"]:
                e["largest_win"] = rt.net_pnl
        elif rt.net_pnl < ZERO:
            e["loss_count"] += 1
            if rt.net_pnl < e["largest_loss"]:
                e["largest_loss"] = rt.net_pnl
        e["gross_pnl"] += rt.gross_pnl
        e["fees"] += rt.fees
        e["net_pnl"] += rt.net_pnl
        e["buy_value"] += rt.buy_value
        e["sell_value"] += rt.sell_value
        e["hold_days_sum"] += rt.holding_days
        if rt.basis_estimated:
            e["basis_estimated"] = True

    for lot in open_lots:
        e = _get(lot.code, lot.name, lot.market)
        e["open_qty"] += lot.qty

    # Add dividend and dividend-tax flows per security within the date range
    for aid in scope.account_ids:
        for cf in scope.cash_flows_by_account.get(aid, []):
            if not cf.code or is_repo_flow(cf):
                continue
            if from_date is not None and cf.date < from_date:
                continue
            if to_date is not None and cf.date > to_date:
                continue
            if cf.kind == CashFlowKind.DIVIDEND.value:
                e = _get(cf.code, cf.name, cf.market)
                e["dividends"] += cf.amount
            elif cf.kind == CashFlowKind.TAX.value:
                e = _get(cf.code, cf.name, cf.market)
                e["taxes"] += cf.amount

    items: list[dict[str, Any]] = []
    for e in stats.values():
        tc = e["trade_count"]
        win_rate = (Decimal(e["win_count"]) / Decimal(tc) * HUNDRED) if tc > 0 else ZERO
        avg_hold = round(e["hold_days_sum"] / tc, 1) if tc > 0 else 0.0
        total_return = e["net_pnl"] + e["dividends"] + e["taxes"]
        items.append(
            {
                "code": e["code"],
                "name": e["name"],
                "market": e["market"],
                "trade_count": tc,
                "win_count": e["win_count"],
                "loss_count": e["loss_count"],
                "win_rate": _fmt2(win_rate),
                "gross_pnl": _fmt2(e["gross_pnl"]),
                "fees": _fmt2(e["fees"]),
                "net_pnl": _fmt2(e["net_pnl"]),
                "dividends": _fmt2(e["dividends"]),
                "taxes": _fmt2(e["taxes"]),
                "total_pnl": _fmt2(total_return),
                "buy_value": _fmt2(e["buy_value"]),
                "sell_value": _fmt2(e["sell_value"]),
                "avg_holding_days": avg_hold,
                "largest_win": _fmt2(e["largest_win"]),
                "largest_loss": _fmt2(e["largest_loss"]),
                "open_qty": format(e["open_qty"], "f"),
                "basis_estimated": e["basis_estimated"],
            }
        )

    items.sort(key=lambda x: (-Decimal(x["net_pnl"]), x["code"]))

    profitable_count = sum(1 for i in items if Decimal(i["net_pnl"]) > ZERO)
    losing_count = sum(1 for i in items if Decimal(i["net_pnl"]) < ZERO)
    total_net_pnl = sum((Decimal(i["net_pnl"]) for i in items), ZERO)
    total_dividends = sum((Decimal(i["dividends"]) for i in items), ZERO)

    return {
        "summary": {
            "security_count": len(items),
            "profitable_count": profitable_count,
            "losing_count": losing_count,
            "total_net_pnl": _fmt2(total_net_pnl),
            "total_dividends": _fmt2(total_dividends),
        },
        "items": items,
    }
