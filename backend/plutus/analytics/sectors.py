from __future__ import annotations

import datetime as dt
from collections import defaultdict
from decimal import Decimal
from typing import Any

from sqlmodel import Session, select

from plutus.analytics.lots import OpenLot, RoundTrip
from plutus.analytics.metrics import compute_by_security
from plutus.analytics.scope import AccountScopeData
from plutus.marketdata.provider import SecType, classify
from plutus.models import FxRate, PriceBar, Security

ZERO = Decimal("0")
HUNDRED = Decimal("100")
DEFAULT_HKD_FX = Decimal("0.92")


def _resolve_sector(code: str, market: str, sec: Security | None) -> str:
    if sec is not None and sec.industry:
        return sec.industry
    sec_type = SecType(sec.type) if sec is not None else classify(code, market)
    if sec_type == SecType.HK_CONNECT:
        return "港股"
    if sec_type == SecType.ETF:
        return "ETF"
    return "未分类"


def compute_by_sector(
    *,
    session: Session,
    scope: AccountScopeData,
    round_trips: list[RoundTrip],
    open_lots: list[OpenLot],
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
) -> dict[str, Any]:
    """Aggregate P&L, win rate, and open-position exposure by security industry/sector."""
    by_sec = compute_by_security(
        scope=scope,
        round_trips=round_trips,
        open_lots=open_lots,
        from_date=from_date,
        to_date=to_date,
    )
    sec_items = by_sec["items"]
    if not sec_items:
        return {
            "summary": {
                "sector_count": 0,
                "profitable_count": 0,
                "losing_count": 0,
                "total_net_pnl": "0.00",
                "total_open_market_value": "0.00",
            },
            "items": [],
        }

    codes = [item["code"] for item in sec_items]
    sec_map = {
        s.code: s
        for s in session.exec(select(Security).where(Security.code.in_(codes))).all()  # type: ignore[union-attr]
    }

    # Latest cached close price per code for open exposure valuation
    latest_bar: dict[str, PriceBar] = {}
    for b in session.exec(
        select(PriceBar)
        .where(PriceBar.code.in_(codes))  # type: ignore[union-attr]
        .order_by(PriceBar.code.asc(), PriceBar.date.desc())
    ).all():
        if b.code not in latest_bar:
            latest_bar[b.code] = b

    latest_fx_row = session.exec(
        select(FxRate).where(FxRate.pair == "HKDCNY").order_by(FxRate.date.desc())
    ).first()
    fx_hkd = latest_fx_row.rate if latest_fx_row is not None else DEFAULT_HKD_FX

    # Fallback cost basis from open_lots if no price bar
    open_cost_by_code: dict[str, Decimal] = defaultdict(Decimal)
    for lot in open_lots:
        open_cost_by_code[lot.code] += lot.qty * lot.unit_cost

    buckets: dict[str, dict[str, Any]] = {}
    for item in sec_items:
        code = item["code"]
        sec = sec_map.get(code)
        sector = _resolve_sector(code, item["market"], sec)
        b = buckets.setdefault(
            sector,
            {
                "sector": sector,
                "security_count": 0,
                "trade_count": 0,
                "win_count": 0,
                "loss_count": 0,
                "gross_pnl": ZERO,
                "fees": ZERO,
                "net_pnl": ZERO,
                "dividends": ZERO,
                "total_pnl": ZERO,
                "open_market_value": ZERO,
                "codes": [],
            },
        )
        b["security_count"] += 1
        b["trade_count"] += int(item["trade_count"])
        b["win_count"] += int(item["win_count"])
        b["loss_count"] += int(item["loss_count"])
        b["gross_pnl"] += Decimal(item["gross_pnl"])
        b["fees"] += Decimal(item["fees"])
        b["net_pnl"] += Decimal(item["net_pnl"])
        b["dividends"] += Decimal(item["dividends"])
        b["total_pnl"] += Decimal(item["total_pnl"])
        b["codes"].append(code)

        open_qty = Decimal(item["open_qty"])
        if open_qty > ZERO:
            bar = latest_bar.get(code)
            if bar is not None:
                px_cny = bar.close * fx_hkd if bar.currency == "HKD" else bar.close
                b["open_market_value"] += open_qty * px_cny
            else:
                b["open_market_value"] += open_cost_by_code.get(code, ZERO)

    total_open_mv = sum((b["open_market_value"] for b in buckets.values()), ZERO)
    rows: list[dict[str, Any]] = []
    for b in buckets.values():
        tc = b["trade_count"]
        win_rate = (Decimal(b["win_count"]) / Decimal(tc) * HUNDRED) if tc > 0 else ZERO
        exposure_pct = (b["open_market_value"] / total_open_mv * HUNDRED) if total_open_mv > ZERO else ZERO
        rows.append(
            {
                "sector": b["sector"],
                "security_count": b["security_count"],
                "trade_count": tc,
                "win_count": b["win_count"],
                "loss_count": b["loss_count"],
                "win_rate": format(win_rate, ".2f"),
                "gross_pnl": format(b["gross_pnl"], ".2f"),
                "fees": format(b["fees"], ".2f"),
                "net_pnl": format(b["net_pnl"], ".2f"),
                "dividends": format(b["dividends"], ".2f"),
                "total_pnl": format(b["total_pnl"], ".2f"),
                "open_market_value": format(b["open_market_value"], ".2f"),
                "exposure_pct": format(exposure_pct, ".2f"),
                "codes": sorted(b["codes"]),
            }
        )

    rows.sort(key=lambda r: Decimal(r["net_pnl"]), reverse=True)
    profitable = sum(1 for r in rows if Decimal(r["net_pnl"]) > ZERO)
    losing = sum(1 for r in rows if Decimal(r["net_pnl"]) < ZERO)
    total_net = sum((Decimal(r["net_pnl"]) for r in rows), ZERO)

    return {
        "summary": {
            "sector_count": len(rows),
            "profitable_count": profitable,
            "losing_count": losing,
            "total_net_pnl": format(total_net, ".2f"),
            "total_open_market_value": format(total_open_mv, ".2f"),
        },
        "items": rows,
    }
