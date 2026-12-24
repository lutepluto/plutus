from __future__ import annotations

import datetime as dt
from collections import defaultdict, deque
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from plutus.analytics.scope import AccountScopeData, is_repo_flow
from plutus.models import CashFlow, CashFlowKind

ZERO = Decimal("0")
HUNDRED = Decimal("100")
DAYS_IN_YEAR = Decimal("365")


def _fmt2(val: Decimal) -> str:
    return format(val, ".2f")


@dataclass
class RepoPair:
    account_id: int
    code: str
    name: str
    lend_date: dt.date
    return_date: dt.date
    principal: Decimal
    rate_pct: Decimal
    days: int
    gross_interest: Decimal
    fee: Decimal
    net_income: Decimal
    unpaired: bool = False


def _pair_account_repos(account_id: int, cash_flows: list[CashFlow]) -> list[RepoPair]:
    """Pair REPO_LEND and REPO_RETURN flows per account using FIFO matching."""
    # Queue keyed by (code, qty, price) with fallback to (code, qty)
    open_lends: deque[CashFlow] = deque()
    pairs: list[RepoPair] = []

    for cf in sorted(cash_flows, key=lambda c: (c.date, c.seq, c.id or 0)):
        if not is_repo_flow(cf):
            continue

        if cf.kind == CashFlowKind.REPO_LEND.value:
            open_lends.append(cf)
        elif cf.kind == CashFlowKind.REPO_RETURN.value:
            matched_idx: int | None = None
            # Exact match on (code, qty, price) first
            for i, lend in enumerate(open_lends):
                if lend.code == cf.code and lend.qty == cf.qty and lend.price == cf.price:
                    matched_idx = i
                    break
            # Fallback match on (code, qty)
            if matched_idx is None:
                for i, lend in enumerate(open_lends):
                    if lend.code == cf.code and lend.qty == cf.qty:
                        matched_idx = i
                        break

            if matched_idx is not None:
                lend = open_lends[matched_idx]
                del open_lends[matched_idx]
                principal = abs(lend.amount) - lend.fee
                if principal <= ZERO:
                    principal = lend.qty * HUNDRED
                gross_interest = cf.amount - principal
                fee = lend.fee + cf.fee
                net_income = cf.amount + lend.amount
                days = max(1, (cf.date - lend.date).days)
                pairs.append(
                    RepoPair(
                        account_id=account_id,
                        code=cf.code or lend.code or "",
                        name=cf.name or lend.name or "REPO",
                        lend_date=lend.date,
                        return_date=cf.date,
                        principal=principal,
                        rate_pct=lend.price if lend.price > ZERO else cf.price,
                        days=days,
                        gross_interest=gross_interest,
                        fee=fee,
                        net_income=net_income,
                        unpaired=False,
                    )
                )
            else:
                # Unpaired return (e.g. lent before period_start)
                principal = cf.qty * HUNDRED
                gross_interest = cf.amount - principal
                if gross_interest < ZERO:
                    gross_interest = ZERO
                fee = cf.fee
                net_income = gross_interest - fee
                pairs.append(
                    RepoPair(
                        account_id=account_id,
                        code=cf.code or "",
                        name=cf.name or "REPO",
                        lend_date=cf.date - dt.timedelta(days=1),
                        return_date=cf.date,
                        principal=principal,
                        rate_pct=cf.price,
                        days=1,
                        gross_interest=gross_interest,
                        fee=fee,
                        net_income=net_income,
                        unpaired=True,
                    )
                )

    return pairs


def compute_repo_analytics(
    *,
    scope: AccountScopeData,
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
) -> dict[str, Any]:
    """Compute reverse-repo (GC001/R-001) cash management income, yield, and idle cash timeline."""
    all_pairs: list[RepoPair] = []
    # Track daily end-of-day cash balance and repo deployed per account, then sum across selected accounts
    daily_cash_by_acct: dict[int, dict[dt.date, Decimal]] = defaultdict(dict)
    daily_repo_by_acct: dict[int, dict[dt.date, Decimal]] = defaultdict(lambda: defaultdict(lambda: ZERO))
    interest_income = ZERO

    for aid in scope.account_ids:
        flows = scope.cash_flows_by_account.get(aid, [])
        acct_pairs = _pair_account_repos(aid, flows)
        for p in acct_pairs:
            if from_date is not None and p.return_date < from_date:
                continue
            if to_date is not None and p.return_date > to_date:
                continue
            all_pairs.append(p)

        for cf in sorted(flows, key=lambda c: (c.date, c.seq, c.id or 0)):
            if from_date is not None and cf.date < from_date:
                continue
            if to_date is not None and cf.date > to_date:
                continue
            # Last cash balance on each active date
            daily_cash_by_acct[aid][cf.date] = cf.balance
            if cf.kind == CashFlowKind.REPO_LEND.value:
                principal = abs(cf.amount) - cf.fee
                if principal <= ZERO:
                    principal = cf.qty * HUNDRED
                daily_repo_by_acct[aid][cf.date] += principal
            elif cf.kind == CashFlowKind.INTEREST.value:
                interest_income += cf.amount

    total_income = sum((p.net_income for p in all_pairs), ZERO)
    gross_interest = sum((p.gross_interest for p in all_pairs), ZERO)
    total_repo_fees = sum((p.fee for p in all_pairs), ZERO)
    total_principal = sum((p.principal for p in all_pairs), ZERO)
    capital_days = sum((p.principal * Decimal(p.days) for p in all_pairs), ZERO)

    weighted_annualized_yield = (
        (total_income / capital_days * DAYS_IN_YEAR * HUNDRED) if capital_days > ZERO else ZERO
    )
    avg_rate_pct = (
        (sum((p.rate_pct * p.principal for p in all_pairs), ZERO) / total_principal)
        if total_principal > ZERO
        else ZERO
    )

    # Monthly series
    by_month_map: dict[str, dict[str, Any]] = {}
    for p in all_pairs:
        ym = p.return_date.strftime("%Y-%m")
        m = by_month_map.setdefault(
            ym,
            {
                "period": ym,
                "trade_count": 0,
                "principal": ZERO,
                "capital_days": ZERO,
                "gross_interest": ZERO,
                "fees": ZERO,
                "net_income": ZERO,
            },
        )
        m["trade_count"] += 1
        m["principal"] += p.principal
        m["capital_days"] += p.principal * Decimal(p.days)
        m["gross_interest"] += p.gross_interest
        m["fees"] += p.fee
        m["net_income"] += p.net_income

    by_month = [
        {
            "period": m["period"],
            "trade_count": m["trade_count"],
            "principal": _fmt2(m["principal"]),
            "gross_interest": _fmt2(m["gross_interest"]),
            "fees": _fmt2(m["fees"]),
            "net_income": _fmt2(m["net_income"]),
            "annualized_yield": _fmt2(
                m["net_income"] / m["capital_days"] * DAYS_IN_YEAR * HUNDRED
                if m["capital_days"] > ZERO
                else ZERO
            ),
        }
        for m in (by_month_map[k] for k in sorted(by_month_map.keys()))
    ]

    # Build idle-cash timeline across all active dates (forward-fill each account's latest cash balance)
    all_dates = sorted(
        {d for acct_map in daily_cash_by_acct.values() for d in acct_map.keys()}
        | {d for acct_map in daily_repo_by_acct.values() for d in acct_map.keys()}
    )
    last_cash: dict[int, Decimal] = {}
    idle_timeline: list[dict[str, Any]] = []
    for d in all_dates:
        total_cash = ZERO
        total_deployed = ZERO
        for aid in scope.account_ids:
            if d in daily_cash_by_acct[aid]:
                last_cash[aid] = daily_cash_by_acct[aid][d]
            total_cash += last_cash.get(aid, ZERO)
            total_deployed += daily_repo_by_acct[aid].get(d, ZERO)
        idle_timeline.append(
            {
                "date": d.isoformat(),
                "idle_cash": _fmt2(total_cash),
                "repo_deployed": _fmt2(total_deployed),
                "total_liquid": _fmt2(total_cash + total_deployed),
            }
        )

    avg_idle_cash = (
        sum((Decimal(pt["idle_cash"]) for pt in idle_timeline), ZERO) / Decimal(len(idle_timeline))
        if idle_timeline
        else ZERO
    )
    avg_deployed = (
        sum((Decimal(pt["repo_deployed"]) for pt in idle_timeline), ZERO) / Decimal(len(idle_timeline))
        if idle_timeline
        else ZERO
    )
    utilization_pct = (
        (avg_deployed / (avg_idle_cash + avg_deployed) * HUNDRED)
        if (avg_idle_cash + avg_deployed) > ZERO
        else ZERO
    )

    all_pairs.sort(key=lambda p: (p.return_date, p.lend_date, p.principal), reverse=True)

    return {
        "summary": {
            "trade_count": len(all_pairs),
            "gross_interest": _fmt2(gross_interest),
            "total_fees": _fmt2(total_repo_fees),
            "net_income": _fmt2(total_income),
            "interest_income": _fmt2(interest_income),
            "total_cash_mgmt_income": _fmt2(total_income + interest_income),
            "total_principal": _fmt2(total_principal),
            "capital_days": _fmt2(capital_days),
            "annualized_yield": _fmt2(weighted_annualized_yield),
            "avg_rate_pct": _fmt2(avg_rate_pct),
            "avg_idle_cash": _fmt2(avg_idle_cash),
            "avg_repo_deployed": _fmt2(avg_deployed),
            "cash_utilization_pct": _fmt2(utilization_pct),
        },
        "by_month": by_month,
        "idle_cash_timeline": idle_timeline,
        "pairs": [
            {
                "account_id": p.account_id,
                "code": p.code,
                "name": p.name,
                "lend_date": p.lend_date.isoformat(),
                "return_date": p.return_date.isoformat(),
                "principal": _fmt2(p.principal),
                "rate_pct": format(p.rate_pct, ".4f"),
                "days": p.days,
                "gross_interest": _fmt2(p.gross_interest),
                "fee": _fmt2(p.fee),
                "net_income": _fmt2(p.net_income),
                "unpaired": p.unpaired,
            }
            for p in all_pairs[:200]
        ],
    }
