from __future__ import annotations

import datetime as dt
from collections import defaultdict
from decimal import Decimal
from typing import Any

from plutus.analytics.lots import RoundTrip, _buy_gross_and_fees, _sell_gross_and_fees
from plutus.analytics.scope import AccountScopeData, is_repo_flow
from plutus.models import CashFlowKind

ZERO = Decimal("0")
HUNDRED = Decimal("100")
MIN_COMMISSION = Decimal("5.00")


def _fmt2(val: Decimal) -> str:
    return format(val, ".2f")


def _fmt4(val: Decimal) -> str:
    return format(val, ".4f")


def compute_costs(
    *,
    scope: AccountScopeData,
    round_trips: list[RoundTrip],
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
) -> dict[str, Any]:
    """Analyze trading commissions, stamp tax, transfer fees, fee drag, and ¥5 min-commission hits."""
    commission = ZERO
    stamp_tax = ZERO
    transfer_fee = ZERO
    turnover = ZERO
    trade_fill_count = 0

    min_comm_hits = 0
    min_comm_total_fee = ZERO
    min_comm_turnover = ZERO

    repo_fees = ZERO
    repo_count = 0

    by_month: dict[str, dict[str, Decimal | int]] = {}
    by_security: dict[str, dict[str, Any]] = {}

    for aid in scope.account_ids:
        for cf in scope.cash_flows_by_account.get(aid, []):
            if from_date is not None and cf.date < from_date:
                continue
            if to_date is not None and cf.date > to_date:
                continue

            if is_repo_flow(cf):
                f_total = cf.fee + cf.stamp_tax + cf.transfer_fee
                if f_total > ZERO:
                    repo_fees += f_total
                    repo_count += 1
                continue

            if cf.kind not in (CashFlowKind.BUY.value, CashFlowKind.SELL.value):
                continue

            gross = (
                _buy_gross_and_fees(cf)[0]
                if cf.kind == CashFlowKind.BUY.value
                else _sell_gross_and_fees(cf)[0]
            )
            f_total = cf.fee + cf.stamp_tax + cf.transfer_fee

            trade_fill_count += 1
            commission += cf.fee
            stamp_tax += cf.stamp_tax
            transfer_fee += cf.transfer_fee
            turnover += gross

            # Detect ¥5 minimum commission rule hit (standard A-share floor)
            if cf.fee == MIN_COMMISSION and gross > ZERO and gross < Decimal("25000"):
                min_comm_hits += 1
                min_comm_total_fee += cf.fee
                min_comm_turnover += gross

            ym = cf.date.strftime("%Y-%m")
            m = by_month.setdefault(
                ym,
                {
                    "commission": ZERO,
                    "stamp_tax": ZERO,
                    "transfer_fee": ZERO,
                    "total_fees": ZERO,
                    "turnover": ZERO,
                    "fill_count": 0,
                },
            )
            m["commission"] = Decimal(m["commission"]) + cf.fee
            m["stamp_tax"] = Decimal(m["stamp_tax"]) + cf.stamp_tax
            m["transfer_fee"] = Decimal(m["transfer_fee"]) + cf.transfer_fee
            m["total_fees"] = Decimal(m["total_fees"]) + f_total
            m["turnover"] = Decimal(m["turnover"]) + gross
            m["fill_count"] = int(m["fill_count"]) + 1

            code = cf.code or "UNKNOWN"
            s = by_security.setdefault(
                code,
                {
                    "code": code,
                    "name": cf.name or code,
                    "market": cf.market or "",
                    "fill_count": 0,
                    "commission": ZERO,
                    "stamp_tax": ZERO,
                    "transfer_fee": ZERO,
                    "total_fees": ZERO,
                    "turnover": ZERO,
                    "min_comm_hits": 0,
                },
            )
            if cf.name and s["name"] == code:
                s["name"] = cf.name
            s["fill_count"] += 1
            s["commission"] += cf.fee
            s["stamp_tax"] += cf.stamp_tax
            s["transfer_fee"] += cf.transfer_fee
            s["total_fees"] += f_total
            s["turnover"] += gross
            if cf.fee == MIN_COMMISSION and gross > ZERO and gross < Decimal("25000"):
                s["min_comm_hits"] += 1

    total_fees = commission + stamp_tax + transfer_fee
    gross_pnl = sum((r.gross_pnl for r in round_trips), ZERO)

    fee_pct_of_turnover = (total_fees / turnover * HUNDRED) if turnover > ZERO else ZERO
    fee_bps_of_turnover = (total_fees / turnover * Decimal("10000")) if turnover > ZERO else ZERO
    fee_pct_of_gross_pnl = (total_fees / abs(gross_pnl) * HUNDRED) if gross_pnl != ZERO else None
    effective_comm_rate_bps = (commission / turnover * Decimal("10000")) if turnover > ZERO else ZERO
    min_comm_hit_rate = (
        Decimal(min_comm_hits) / Decimal(trade_fill_count) * HUNDRED if trade_fill_count > 0 else ZERO
    )
    min_comm_avg_trade = (min_comm_turnover / Decimal(min_comm_hits)) if min_comm_hits > 0 else ZERO

    monthly_list = [
        {
            "period": ym,
            "commission": _fmt2(Decimal(by_month[ym]["commission"])),
            "stamp_tax": _fmt2(Decimal(by_month[ym]["stamp_tax"])),
            "transfer_fee": _fmt2(Decimal(by_month[ym]["transfer_fee"])),
            "total_fees": _fmt2(Decimal(by_month[ym]["total_fees"])),
            "turnover": _fmt2(Decimal(by_month[ym]["turnover"])),
            "fill_count": int(by_month[ym]["fill_count"]),
        }
        for ym in sorted(by_month.keys())
    ]

    security_list = [
        {
            "code": s["code"],
            "name": s["name"],
            "market": s["market"],
            "fill_count": s["fill_count"],
            "commission": _fmt2(s["commission"]),
            "stamp_tax": _fmt2(s["stamp_tax"]),
            "transfer_fee": _fmt2(s["transfer_fee"]),
            "total_fees": _fmt2(s["total_fees"]),
            "turnover": _fmt2(s["turnover"]),
            "fee_bps": _fmt2(
                s["total_fees"] / s["turnover"] * Decimal("10000") if s["turnover"] > ZERO else ZERO
            ),
            "min_comm_hits": s["min_comm_hits"],
        }
        for s in sorted(by_security.values(), key=lambda x: (-x["total_fees"], x["code"]))
    ]

    return {
        "summary": {
            "total_fees": _fmt2(total_fees),
            "commission": _fmt2(commission),
            "stamp_tax": _fmt2(stamp_tax),
            "transfer_fee": _fmt2(transfer_fee),
            "turnover": _fmt2(turnover),
            "trade_fill_count": trade_fill_count,
            "fee_pct_of_turnover": _fmt4(fee_pct_of_turnover),
            "fee_bps_of_turnover": _fmt2(fee_bps_of_turnover),
            "effective_comm_rate_bps": _fmt2(effective_comm_rate_bps),
            "gross_pnl": _fmt2(gross_pnl),
            "fee_pct_of_gross_pnl": _fmt2(fee_pct_of_gross_pnl) if fee_pct_of_gross_pnl is not None else None,
            "min_commission_hits": min_comm_hits,
            "min_commission_hit_rate": _fmt2(min_comm_hit_rate),
            "min_commission_total_fee": _fmt2(min_comm_total_fee),
            "min_commission_avg_trade": _fmt2(min_comm_avg_trade),
            "repo_fees": _fmt2(repo_fees),
            "repo_fee_count": repo_count,
        },
        "by_month": monthly_list,
        "by_security": security_list,
    }
