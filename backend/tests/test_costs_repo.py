from __future__ import annotations

import datetime as dt
from decimal import Decimal

from plutus.analytics.costs import compute_costs
from plutus.analytics.lots import match_scope_lots
from plutus.analytics.repo import compute_repo_analytics
from plutus.analytics.scope import AccountScopeData
from plutus.models import CashFlow, CashFlowKind


def _cf(
    seq: int,
    *,
    date: dt.date,
    kind: CashFlowKind,
    code: str | None,
    name: str | None,
    qty: str,
    price: str,
    amount: str,
    fee: str = "0",
    stamp_tax: str = "0",
    transfer_fee: str = "0",
    balance: str = "50000.00",
) -> CashFlow:
    return CashFlow(
        id=seq,
        account_id=1,
        batch_id=1,
        date=date,
        seq=seq,
        kind=kind.value,
        raw_kind=kind.value,
        code=code,
        name=name,
        market="SH",
        qty=Decimal(qty),
        price=Decimal(price),
        amount=Decimal(amount),
        fee=Decimal(fee),
        stamp_tax=Decimal(stamp_tax),
        transfer_fee=Decimal(transfer_fee),
        balance=Decimal(balance),
        fingerprint=f"fp-{seq}",
    )


def test_costs_and_min_commission_hits() -> None:
    flows = [
        # Small buy hitting ¥5 minimum commission (gross 10000 < 25000, fee = 5.00)
        _cf(
            1,
            date=dt.date(2026, 1, 5),
            kind=CashFlowKind.BUY,
            code="600519",
            name="贵州茅台",
            qty="100",
            price="100.00",
            amount="-10005.10",
            fee="5.00",
            transfer_fee="0.10",
        ),
        # Larger sell not hitting ¥5 floor (gross 30000, fee = 7.50, stamp = 15.00)
        _cf(
            2,
            date=dt.date(2026, 1, 8),
            kind=CashFlowKind.SELL,
            code="600519",
            name="贵州茅台",
            qty="100",
            price="300.00",
            amount="29977.20",
            fee="7.50",
            stamp_tax="15.00",
            transfer_fee="0.30",
        ),
        # Repo fee is separated into repo_fees
        _cf(
            3,
            date=dt.date(2026, 1, 8),
            kind=CashFlowKind.REPO_LEND,
            code="204001",
            name="GC001",
            qty="1000",
            price="2.0000",
            amount="-100001.00",
            fee="1.00",
        ),
    ]
    scope = AccountScopeData(account_ids=[1], cash_flows_by_account={1: flows})
    matched = match_scope_lots(scope)
    costs = compute_costs(scope=scope, round_trips=matched.round_trips)

    s = costs["summary"]
    assert s["commission"] == "12.50"
    assert s["stamp_tax"] == "15.00"
    assert s["transfer_fee"] == "0.40"
    assert s["total_fees"] == "27.90"
    assert s["turnover"] == "40000.00"
    assert s["min_commission_hits"] == 1
    assert s["min_commission_total_fee"] == "5.00"
    assert s["repo_fees"] == "1.00"
    assert len(costs["by_month"]) == 1
    assert len(costs["by_security"]) == 1


def test_repo_pairing_and_annualized_yield() -> None:
    flows = [
        _cf(
            1,
            date=dt.date(2026, 1, 5),
            kind=CashFlowKind.REPO_LEND,
            code="204001",
            name="GC001",
            qty="1000",
            price="2.0000",
            amount="-100001.00",
            fee="1.00",
            balance="500.00",
        ),
        _cf(
            2,
            date=dt.date(2026, 1, 6),
            kind=CashFlowKind.REPO_RETURN,
            code="204001",
            name="GC001",
            qty="1000",
            price="2.0000",
            amount="100005.48",
            fee="0.00",
            balance="100505.48",
        ),
        _cf(
            3,
            date=dt.date(2026, 1, 6),
            kind=CashFlowKind.INTEREST,
            code=None,
            name=None,
            qty="0",
            price="0",
            amount="12.30",
            balance="100517.78",
        ),
    ]
    scope = AccountScopeData(account_ids=[1], cash_flows_by_account={1: flows})
    repo = compute_repo_analytics(scope=scope)

    s = repo["summary"]
    assert s["trade_count"] == 1
    assert s["gross_interest"] == "5.48"
    assert s["total_fees"] == "1.00"
    assert s["net_income"] == "4.48"
    assert s["interest_income"] == "12.30"
    assert s["total_cash_mgmt_income"] == "16.78"
    assert s["capital_days"] == "100000.00"
    # 4.48 / 100000 * 365 * 100 = 1.6352 -> 1.64%
    assert s["annualized_yield"] == "1.64"
    assert len(repo["pairs"]) == 1
    assert repo["pairs"][0]["days"] == 1
    assert len(repo["idle_cash_timeline"]) == 2
