from __future__ import annotations

import datetime as dt
from decimal import Decimal

from plutus.analytics.lots import RoundTrip
from plutus.analytics.metrics import compute_by_security, compute_summary_metrics
from plutus.analytics.scope import AccountScopeData


def _rt(
    idx: int,
    *,
    code: str = "002851",
    name: str = "麦格米特",
    entry: dt.date,
    exit: dt.date,
    gross_pnl: str,
    fees: str = "10.00",
    buy_value: str = "10000.00",
    basis_estimated: bool = False,
) -> RoundTrip:
    g = Decimal(gross_pnl)
    f = Decimal(fees)
    net = g - f
    bv = Decimal(buy_value)
    sv = bv + g
    ret = (net / (bv + f) * Decimal("100")) if bv > 0 else Decimal("0")
    return RoundTrip(
        id=f"1:{code}:{exit}:{idx}",
        account_id=1,
        code=code,
        name=name,
        market="SZ",
        entry_date=entry,
        exit_date=exit,
        qty=Decimal("100"),
        avg_buy_price=bv / Decimal("100"),
        avg_sell_price=sv / Decimal("100"),
        buy_value=bv,
        sell_value=sv,
        gross_pnl=g,
        fees=f,
        net_pnl=net,
        return_pct=ret,
        holding_days=(exit - entry).days,
        basis_estimated=basis_estimated,
        lot_count=1,
    )


def test_summary_metrics_hand_computed() -> None:
    rts = [
        _rt(1, entry=dt.date(2025, 11, 1), exit=dt.date(2025, 11, 2), gross_pnl="510.00", fees="10.00"),  # +500
        _rt(2, entry=dt.date(2025, 11, 3), exit=dt.date(2025, 11, 8), gross_pnl="-190.00", fees="10.00"),  # -200
        _rt(3, entry=dt.date(2025, 11, 10), exit=dt.date(2025, 11, 20), gross_pnl="-90.00", fees="10.00"),  # -100
        _rt(4, entry=dt.date(2025, 12, 1), exit=dt.date(2025, 12, 1), gross_pnl="310.00", fees="10.00", basis_estimated=True),  # +300
    ]

    out = compute_summary_metrics(rts)
    k = out["kpis"]
    assert k["trade_count"] == 4
    assert k["win_count"] == 2
    assert k["loss_count"] == 2
    assert k["win_rate"] == "50.00"
    assert k["net_pnl"] == "500.00"
    assert k["total_fees"] == "40.00"
    assert k["avg_win"] == "400.00"
    assert k["avg_loss"] == "-150.00"
    # payoff = 400 / 150 = 2.67, profit_factor = 800 / 300 = 2.67
    assert k["payoff_ratio"] == "2.67"
    assert k["profit_factor"] == "2.67"
    assert k["expectancy"] == "125.00"
    assert k["largest_win"] == "500.00"
    assert k["largest_loss"] == "-200.00"
    assert k["max_losing_streak"] == 2
    assert k["max_winning_streak"] == 1
    assert k["estimated_basis_count"] == 1
    assert len(out["by_month"]) == 2
    assert out["by_month"][0]["period"] == "2025-11"
    assert out["by_month"][0]["net_pnl"] == "200.00"
    assert out["by_month"][1]["period"] == "2025-12"
    assert out["by_month"][1]["net_pnl"] == "300.00"
    assert len(out["pnl_histogram"]) >= 1
    assert len(out["hold_vs_return"]) == 4


def test_by_security_scorecard() -> None:
    rts = [
        _rt(1, code="002851", name="麦格米特", entry=dt.date(2025, 12, 1), exit=dt.date(2025, 12, 5), gross_pnl="610.00"),
        _rt(2, code="002156", name="通富微电", entry=dt.date(2025, 12, 2), exit=dt.date(2025, 12, 4), gross_pnl="-190.00"),
    ]
    scope = AccountScopeData(account_ids=[1], cash_flows_by_account={1: []})
    res = compute_by_security(scope=scope, round_trips=rts, open_lots=[])
    assert res["summary"]["security_count"] == 2
    assert res["summary"]["profitable_count"] == 1
    assert res["summary"]["losing_count"] == 1
    assert res["summary"]["total_net_pnl"] == "400.00"
    assert res["items"][0]["code"] == "002851"
    assert res["items"][1]["code"] == "002156"
