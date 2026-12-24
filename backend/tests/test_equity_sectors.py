from __future__ import annotations

import datetime as dt
from decimal import Decimal

import pytest
from sqlmodel import Session

from plutus.analytics.equity import compute_equity_curve
from plutus.analytics.lots import match_scope_lots
from plutus.analytics.scope import load_scope
from plutus.analytics.sectors import compute_by_sector
from plutus.db import build_sqlite_engine, init_db
from plutus.models import Account, CashFlow, CashFlowKind, FxRate, ImportBatch, PriceBar, Security


def _setup_session() -> tuple[Session, int]:
    engine = build_sqlite_engine(":memory:")
    init_db(engine)
    session = Session(engine)

    acct = Account(broker="eastmoney", account_no="541100223207", holder_name="刘子渊", label="Liu")
    session.add(acct)
    session.flush()
    assert acct.id is not None

    batch = ImportBatch(
        account_id=acct.id,
        source_file="liu_test.pdf",
        file_sha256="sha-eq-1",
        period_start=dt.date(2025, 1, 2),
        period_end=dt.date(2025, 2, 10),
        parser="eastmoney_pdf",
        parser_version="1.0",
    )
    session.add(batch)
    session.flush()
    assert batch.id is not None

    # Day 1 (2025-01-02): Bank in 100,000 -> cash 100,000
    # Day 2 (2025-01-03): Buy 1000 shares of 002851 @ 50.00 (cost 50,000, fee 0) -> cash 50,000
    # Day 3 (2025-01-06): 002851 rises to 60.00 -> equity = 50,000 + 60,000 = 110,000 (+10%)
    # Day 4 (2025-01-07): Bank in another 100,000 -> cash 150,000; 002851 stays 60.00 -> equity = 210,000
    #   TWR MUST stay +10% (deposit must NOT distort return or drawdown!)
    # Day 5 (2025-01-08): 002851 drops to 48.00 -> equity = 150,000 + 48,000 = 198,000 (drawdown from peak)
    # Day 6 (2025-01-09): Sell 1000 shares @ 55.00 -> cash 205,000, equity 205,000
    flows = [
        CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2025, 1, 2),
            seq=1,
            kind=CashFlowKind.BANK_IN.value,
            raw_kind="银行转证券",
            qty=Decimal("0"),
            price=Decimal("0"),
            amount=Decimal("100000"),
            fee=Decimal("0"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("100000"),
            fingerprint="eq-1",
        ),
        CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2025, 1, 3),
            seq=2,
            kind=CashFlowKind.BUY.value,
            raw_kind="证券买入",
            code="002851",
            name="麦格米特",
            market="SZ",
            qty=Decimal("1000"),
            price=Decimal("50"),
            amount=Decimal("-50000"),
            fee=Decimal("0"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("50000"),
            fingerprint="eq-2",
        ),
        CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2025, 1, 7),
            seq=3,
            kind=CashFlowKind.BANK_IN.value,
            raw_kind="银行转证券",
            qty=Decimal("0"),
            price=Decimal("0"),
            amount=Decimal("100000"),
            fee=Decimal("0"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("150000"),
            fingerprint="eq-3",
        ),
        CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2025, 1, 9),
            seq=4,
            kind=CashFlowKind.SELL.value,
            raw_kind="证券卖出",
            code="002851",
            name="麦格米特",
            market="SZ",
            qty=Decimal("1000"),
            price=Decimal("55"),
            amount=Decimal("55000"),
            fee=Decimal("0"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("205000"),
            fingerprint="eq-4",
        ),
    ]
    for cf in flows:
        session.add(cf)

    session.add(Security(code="002851", name="麦格米特", market="SZ", type="STOCK", industry="电力设备"))
    bars = [
        (dt.date(2025, 1, 2), Decimal("50")),
        (dt.date(2025, 1, 3), Decimal("50")),
        (dt.date(2025, 1, 6), Decimal("60")),
        (dt.date(2025, 1, 7), Decimal("60")),
        (dt.date(2025, 1, 8), Decimal("48")),
        (dt.date(2025, 1, 9), Decimal("55")),
    ]
    for d, cl in bars:
        session.add(
            PriceBar(
                code="002851",
                date=d,
                open=cl,
                high=cl,
                low=cl,
                close=cl,
                volume=Decimal("1000"),
                amount=Decimal("50000"),
                currency="CNY",
            )
        )
    session.commit()
    return session, acct.id


def test_equity_curve_twr_and_drawdown() -> None:
    session, acct_id = _setup_session()
    with session:
        scope = load_scope(session, [acct_id])
        res = compute_equity_curve(session, scope)
        summary = res["summary"]
        series = res["series"]

        assert len(series) == 6
        assert summary["latest_equity"] == "205000.00"
        assert summary["total_deposits"] == "200000.00"
        assert summary["total_pnl"] == "5000.00"

        by_date = {row["date"]: row for row in series}
        # Day 3 (Jan 6): +10% return on 100k
        assert by_date["2025-01-06"]["cumulative_return_pct"] == pytest.approx(10.0, abs=0.01)
        # Day 4 (Jan 7): 100k deposit, price flat -> daily return 0%, TWR still 10.0%
        assert by_date["2025-01-07"]["daily_return_pct"] == pytest.approx(0.0, abs=0.01)
        assert by_date["2025-01-07"]["cumulative_return_pct"] == pytest.approx(10.0, abs=0.01)
        assert by_date["2025-01-07"]["drawdown_pct"] == pytest.approx(0.0, abs=0.01)

        # Day 5 (Jan 8): dropped 12k on 210k -> -5.71% drawdown from peak
        assert by_date["2025-01-08"]["drawdown_pct"] == pytest.approx(-5.71, abs=0.05)
        assert summary["max_drawdown_pct"] == pytest.approx(-5.71, abs=0.05)
        assert summary["max_drawdown_trough_date"] == "2025-01-08"

        # Monthly P&L has 2025-01 with +5000.00
        assert len(res["monthly_pnl"]) == 1
        assert res["monthly_pnl"][0]["period"] == "2025-01"
        assert res["monthly_pnl"][0]["pnl"] == "5000.00"


def test_sectors_aggregation_and_hk_exposure() -> None:
    session, acct_id = _setup_session()
    with session:
        # Add an open HK position in 00700
        batch_id = 1
        session.add(
            CashFlow(
                account_id=acct_id,
                batch_id=batch_id,
                date=dt.date(2025, 1, 10),
                seq=5,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="00700",
                name="腾讯控股",
                market="HK",
                qty=Decimal("100"),
                price=Decimal("322.00"),
                price_exec=Decimal("350.00"),
                currency_exec="HKD",
                amount=Decimal("-32200"),
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("172800"),
                fingerprint="eq-5",
            )
        )
        session.add(Security(code="00700", name="腾讯控股", market="HK", type="HK_CONNECT", industry="港股"))
        session.add(
            PriceBar(
                code="00700",
                date=dt.date(2025, 1, 10),
                open=Decimal("350"),
                high=Decimal("360"),
                low=Decimal("345"),
                close=Decimal("360"),
                volume=Decimal("5000"),
                amount=Decimal("1800000"),
                currency="HKD",
            )
        )
        session.add(FxRate(pair="HKDCNY", date=dt.date(2025, 1, 10), rate=Decimal("0.92")))
        session.commit()

        scope = load_scope(session, [acct_id])
        matched = match_scope_lots(scope)
        res = compute_by_sector(
            session=session,
            scope=scope,
            round_trips=matched.round_trips,
            open_lots=matched.open_lots,
        )

        assert res["summary"]["sector_count"] == 2
        by_name = {i["sector"]: i for i in res["items"]}
        assert by_name["电力设备"]["net_pnl"] == "5000.00"
        assert by_name["电力设备"]["win_rate"] == "100.00"
        # 100 shares * 360 HKD * 0.92 = 33,120.00 CNY
        assert by_name["港股"]["open_market_value"] == "33120.00"
        assert by_name["港股"]["exposure_pct"] == "100.00"
