from __future__ import annotations

import datetime as dt
from collections.abc import Generator
from decimal import Decimal

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from plutus.db import build_sqlite_engine, get_session, init_db
from plutus.main import app
from plutus.models import Account, AdjFactor, CashFlow, CashFlowKind, FxRate, ImportBatch, PriceBar, Security


@pytest.fixture()
def client(tmp_path: Path) -> Generator[TestClient, None, None]:
    engine = build_sqlite_engine(tmp_path / "test_market_api.db")
    init_db(engine)

    with Session(engine) as session:
        acct = Account(broker="eastmoney", account_no="541100223207", holder_name="刘子渊", label="Liu")
        session.add(acct)
        session.flush()
        assert acct.id is not None

        batch = ImportBatch(
            account_id=acct.id,
            source_file="liu_2025.pdf",
            file_sha256="sha-mkt-api",
            period_start=dt.date(2025, 12, 1),
            period_end=dt.date(2025, 12, 31),
            parser="eastmoney_pdf",
            parser_version="1.0",
        )
        session.add(batch)
        session.flush()
        assert batch.id is not None

        # Two same-day buys of 002851 (300 + 200 @ 80.23 -> 500 * 80.23 = 40,115 -> "B ¥40,115")
        session.add(
            CashFlow(
                account_id=acct.id,
                batch_id=batch.id,
                date=dt.date(2025, 12, 10),
                seq=1,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("300"),
                price=Decimal("80.23"),
                price_exec=Decimal("80.23"),
                currency_exec="CNY",
                amount=Decimal("-24074.00"),
                fee=Decimal("5.00"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("75926.00"),
                fingerprint="mkt-1",
            )
        )
        session.add(
            CashFlow(
                account_id=acct.id,
                batch_id=batch.id,
                date=dt.date(2025, 12, 10),
                seq=2,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("200"),
                price=Decimal("80.23"),
                price_exec=Decimal("80.23"),
                currency_exec="CNY",
                amount=Decimal("-16051.00"),
                fee=Decimal("5.00"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("59875.00"),
                fingerprint="mkt-2",
            )
        )
        session.add(
            CashFlow(
                account_id=acct.id,
                batch_id=batch.id,
                date=dt.date(2025, 12, 12),
                seq=3,
                kind=CashFlowKind.SELL.value,
                raw_kind="证券卖出",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("500"),
                price=Decimal("95.64"),
                price_exec=Decimal("95.64"),
                currency_exec="CNY",
                amount=Decimal("47790.00"),
                fee=Decimal("6.00"),
                stamp_tax=Decimal("24.00"),
                transfer_fee=Decimal("0"),
                balance=Decimal("107665.00"),
                fingerprint="mkt-3",
            )
        )
        # HK Connect buy: 200 * 351.50 HKD = 70,300 -> "B HK$70,300"
        session.add(
            CashFlow(
                account_id=acct.id,
                batch_id=batch.id,
                date=dt.date(2025, 12, 11),
                seq=4,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="00700",
                name="腾讯控股",
                market="HK",
                qty=Decimal("200"),
                price=Decimal("323.38"),
                price_exec=Decimal("351.50"),
                currency_exec="HKD",
                amount=Decimal("-64700.00"),
                fee=Decimal("24.00"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("42965.00"),
                fingerprint="mkt-4",
            )
        )

        session.add(Security(code="002851", name="麦格米特", market="SZ", type="STOCK", industry="电力设备"))
        session.add(Security(code="00700", name="腾讯控股", market="HK", type="HK_CONNECT", industry="港股"))

        for d, o, h, lo, cl, f in [
            (dt.date(2025, 12, 10), Decimal("79"), Decimal("82"), Decimal("78"), Decimal("81"), 0.95),
            (dt.date(2025, 12, 11), Decimal("81"), Decimal("90"), Decimal("80"), Decimal("88"), 0.95),
            (dt.date(2025, 12, 12), Decimal("89"), Decimal("97"), Decimal("88"), Decimal("95"), 1.0),
        ]:
            session.add(
                PriceBar(
                    code="002851",
                    date=d,
                    open=o,
                    high=h,
                    low=lo,
                    close=cl,
                    volume=Decimal("100000"),
                    amount=Decimal("8500000"),
                    currency="CNY",
                )
            )
            session.add(AdjFactor(code="002851", date=d, factor=f))

        session.add(
            PriceBar(
                code="00700",
                date=dt.date(2025, 12, 11),
                open=Decimal("350"),
                high=Decimal("355"),
                low=Decimal("348"),
                close=Decimal("352"),
                volume=Decimal("50000"),
                amount=Decimal("17500000"),
                currency="HKD",
            )
        )
        session.add(FxRate(pair="HKDCNY", date=dt.date(2025, 12, 11), rate=Decimal("0.92")))
        session.commit()

    def _override_session() -> Generator[Session, None, None]:
        with Session(engine) as s:
            yield s

    app.dependency_overrides[get_session] = _override_session
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        app.dependency_overrides.clear()


def test_security_detail_bars_and_trades_endpoints(client: TestClient) -> None:
    r_det = client.get("/api/securities/002851")
    assert r_det.status_code == 200
    det = r_det.json()
    assert det["security"]["code"] == "002851"
    assert det["security"]["industry"] == "电力设备"
    assert det["security"]["bar_count"] == 3
    assert det["stats"]["trade_count"] == 1

    r_404 = client.get("/api/securities/999999")
    assert r_404.status_code == 404

    r_bars = client.get("/api/securities/002851/bars?adjust=none")
    assert r_bars.status_code == 200
    bars_raw = r_bars.json()["bars"]
    assert len(bars_raw) == 3
    assert bars_raw[0]["close"] == pytest.approx(81.0)

    r_bars_qfq = client.get("/api/securities/002851/bars?adjust=qfq")
    assert r_bars_qfq.status_code == 200
    bars_qfq = r_bars_qfq.json()["bars"]
    assert bars_qfq[0]["close"] == pytest.approx(81.0 * 0.95)

    r_trades = client.get("/api/securities/002851/trades")
    assert r_trades.status_code == 200
    trades = r_trades.json()
    assert len(trades["fills"]) == 3
    # Same-day buys merged into one marker with label "B ¥40,115"
    assert len(trades["markers"]) == 2
    buy_marker = next(m for m in trades["markers"] if m["side"] == "B")
    sell_marker = next(m for m in trades["markers"] if m["side"] == "S")
    assert buy_marker["label"] == "B ¥40,115"
    assert buy_marker["fill_count"] == 2
    assert sell_marker["label"] == "S ¥47,820"
    assert len(trades["avg_cost_series"]) == 2  # open on Dec 10 and Dec 11, closed on Dec 12
    assert len(trades["holding_periods"]) == 1
    assert trades["holding_periods"][0]["is_win"] is True

    # HK marker label format
    r_hk = client.get("/api/securities/00700/trades")
    assert r_hk.status_code == 200
    hk_markers = r_hk.json()["markers"]
    assert len(hk_markers) == 1
    assert hk_markers[0]["label"] == "B HK$70,300"


def test_equity_sector_and_market_status_endpoints(client: TestClient) -> None:
    r_eq = client.get("/api/analytics/equity")
    assert r_eq.status_code == 200
    eq = r_eq.json()
    assert len(eq["series"]) == 3
    assert "latest_equity" in eq["summary"]

    r_sec = client.get("/api/analytics/by-sector")
    assert r_sec.status_code == 200
    sec = r_sec.json()
    assert sec["summary"]["sector_count"] == 2

    r_st = client.get("/api/market/status")
    assert r_st.status_code == 200
    st = r_st.json()
    assert st["security_count"] == 2
    assert st["cached_security_count"] == 2
    assert st["total_bars"] == 4
