from __future__ import annotations

import datetime as dt
import os
from decimal import Decimal

import pytest
from sqlmodel import Session, select

from plutus.db import build_sqlite_engine, init_db
from plutus.marketdata.provider import (
    BarRecord,
    FxRecord,
    SecType,
    SecurityInfoRecord,
    classify,
    infer_currency,
    infer_market,
)
from plutus.marketdata.service import MarketDataService, compute_missing_ranges
from plutus.models import Account, AdjFactor, CashFlow, CashFlowKind, FxRate, ImportBatch, PriceBar, Security


class FakeMarketProvider:
    """Deterministic offline provider for unit tests."""

    def __init__(self, *, fail_codes: set[str] | None = None) -> None:
        self.fail_codes = fail_codes or set()
        self.bar_calls: list[tuple[str, dt.date, dt.date, str]] = []
        self.info_calls: list[str] = []
        self.fx_calls: list[tuple[str, dt.date, dt.date]] = []

    def fetch_bars(
        self,
        code: str,
        sec_type: SecType,
        start: dt.date,
        end: dt.date,
        adjust: str = "",
    ) -> list[BarRecord]:
        self.bar_calls.append((code, start, end, adjust))
        if code in self.fail_codes:
            raise RuntimeError(f"Simulated network error for {code}")

        currency = infer_currency(sec_type)
        base_price = Decimal("350.00") if sec_type == SecType.HK_CONNECT else Decimal("80.00")
        factor = Decimal("0.90") if adjust == "qfq" else Decimal("1.00")

        out: list[BarRecord] = []
        cur = start
        step = 0
        while cur <= end:
            if cur.weekday() < 5:
                raw_close = base_price + Decimal(step)
                open_p = (raw_close - Decimal("1")) * factor
                high_p = (raw_close + Decimal("3")) * factor
                low_p = (raw_close - Decimal("2")) * factor
                close_p = raw_close * factor
                out.append(
                    BarRecord(
                        date=cur,
                        open=open_p,
                        high=high_p,
                        low=low_p,
                        close=close_p,
                        volume=Decimal("10000"),
                        amount=Decimal("800000"),
                        currency=currency,
                    )
                )
                step += 1
            cur += dt.timedelta(days=1)
        return out

    def fetch_security_info(
        self,
        code: str,
        sec_type: SecType,
        name_hint: str | None = None,
    ) -> SecurityInfoRecord | None:
        self.info_calls.append(code)
        if sec_type == SecType.HK_CONNECT:
            return SecurityInfoRecord(code=code, name=name_hint, industry="港股")
        if sec_type == SecType.ETF:
            return SecurityInfoRecord(code=code, name=name_hint, industry="行业主题ETF")
        return SecurityInfoRecord(code=code, name=name_hint or "麦格米特", industry="电力设备")

    def fetch_fx_rates(
        self,
        pair: str,
        start: dt.date,
        end: dt.date,
    ) -> list[FxRecord]:
        self.fx_calls.append((pair, start, end))
        out: list[FxRecord] = []
        cur = start
        while cur <= end:
            if cur.weekday() < 5:
                out.append(FxRecord(pair=pair, date=cur, rate=Decimal("0.92000")))
            cur += dt.timedelta(days=1)
        return out


def _make_session() -> Session:
    engine = build_sqlite_engine(":memory:")
    init_db(engine)
    return Session(engine)


def test_classify_and_infer_market() -> None:
    assert classify("002851") == SecType.STOCK
    assert classify("600519") == SecType.STOCK
    assert classify("513010") == SecType.ETF
    assert classify("159325") == SecType.ETF
    assert classify("562880") == SecType.ETF
    assert classify("204001") == SecType.REPO
    assert classify("131810") == SecType.REPO
    assert classify("00700") == SecType.HK_CONNECT
    assert classify("00981", "HK") == SecType.HK_CONNECT

    assert infer_market("600519") == "SH"
    assert infer_market("513010") == "SH"
    assert infer_market("002851") == "SZ"
    assert infer_market("00700") == "HK"
    assert infer_currency(SecType.HK_CONNECT) == "HKD"
    assert infer_currency(SecType.STOCK) == "CNY"


def test_compute_missing_ranges() -> None:
    d1 = dt.date(2025, 1, 10)
    d2 = dt.date(2025, 1, 20)
    assert compute_missing_ranges([], d1, d2) == [(d1, d2)]
    assert compute_missing_ranges([d1, d2], d1, d2) == []
    assert compute_missing_ranges([d1, d2], dt.date(2025, 1, 1), d2) == [
        (dt.date(2025, 1, 1), dt.date(2025, 1, 9))
    ]
    assert compute_missing_ranges([d1, d2], d1, dt.date(2025, 1, 25)) == [
        (dt.date(2025, 1, 21), dt.date(2025, 1, 25))
    ]
    assert compute_missing_ranges([d1, d2], dt.date(2025, 1, 1), dt.date(2025, 1, 25)) == [
        (dt.date(2025, 1, 1), dt.date(2025, 1, 9)),
        (dt.date(2025, 1, 21), dt.date(2025, 1, 25)),
    ]


def test_incremental_bars_and_adj_factors() -> None:
    provider = FakeMarketProvider()
    service = MarketDataService(provider=provider)
    with _make_session() as session:
        count1 = service.ensure_bars(session, "002851", dt.date(2025, 12, 1), dt.date(2025, 12, 5))
        session.commit()
        assert count1 == 5
        assert len(provider.bar_calls) == 2  # raw + qfq

        # Re-requesting the same span is a no-op
        count2 = service.ensure_bars(session, "002851", dt.date(2025, 12, 1), dt.date(2025, 12, 5))
        assert count2 == 0
        assert len(provider.bar_calls) == 2

        # Extending trailing range only fetches the missing tail
        count3 = service.ensure_bars(session, "002851", dt.date(2025, 12, 1), dt.date(2025, 12, 10))
        session.commit()
        assert count3 == 3  # Dec 8, 9, 10 (Mon-Wed)
        assert provider.bar_calls[-2][1] == dt.date(2025, 12, 6)

        # Verify unadjusted vs qfq adjusted bars
        raw = service.get_adjusted_bars(session, "002851", adjust="none")
        qfq = service.get_adjusted_bars(session, "002851", adjust="qfq")
        assert len(raw) == len(qfq) == 8
        assert qfq[0]["close"] == pytest.approx(raw[0]["close"] * 0.90, rel=1e-4)
        assert qfq[0]["adj_factor"] == pytest.approx(0.90, rel=1e-4)

        adjs = list(session.exec(select(AdjFactor).where(AdjFactor.code == "002851")).all())
        assert len(adjs) == 8


def test_hk_execution_price_recovery() -> None:
    provider = FakeMarketProvider()
    service = MarketDataService(provider=provider)
    with _make_session() as session:
        acct = Account(broker="eastmoney", account_no="541070253662", holder_name="舒玉秋")
        session.add(acct)
        session.flush()
        assert acct.id is not None
        batch = ImportBatch(
            account_id=acct.id,
            source_file="shu.pdf",
            file_sha256="sha-hk-1",
            period_start=dt.date(2026, 1, 1),
            period_end=dt.date(2026, 1, 31),
            parser="eastmoney_pdf",
            parser_version="1.0",
        )
        session.add(batch)
        session.flush()
        assert batch.id is not None

        # Bar on 2026-01-05 has HKD range [348, 353], FX = 0.92 -> CNY equivalent ~ 322.00
        # Row 1: statement price is RMB equivalent (322.00 = 350.00 * 0.92) -> should recover 350.000 HKD
        cf_rmb = CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2026, 1, 5),
            seq=1,
            kind=CashFlowKind.BUY.value,
            raw_kind="证券买入",
            code="00700",
            name="腾讯控股",
            market="HK",
            qty=Decimal("200"),
            price=Decimal("322.00"),
            amount=Decimal("-64450.00"),
            price_exec=Decimal("322.00"),
            currency_exec="HKD",
            fee=Decimal("50.00"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("100000.00"),
            fingerprint="fp-hk-1",
        )
        # Row 2: statement price is already HKD (351.50 inside [348, 353]) -> stays 351.50 HKD
        cf_hkd = CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=dt.date(2026, 1, 5),
            seq=2,
            kind=CashFlowKind.BUY.value,
            raw_kind="证券买入",
            code="00700",
            name="腾讯控股",
            market="HK",
            qty=Decimal("100"),
            price=Decimal("351.50"),
            amount=Decimal("-32360.00"),
            price_exec=Decimal("351.50"),
            currency_exec="HKD",
            fee=Decimal("22.00"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("67640.00"),
            fingerprint="fp-hk-2",
        )
        session.add(cf_rmb)
        session.add(cf_hkd)
        session.commit()

        service.ensure_bars(session, "00700", dt.date(2026, 1, 5), dt.date(2026, 1, 5))
        service.ensure_fx(session, "HKDCNY", dt.date(2026, 1, 5), dt.date(2026, 1, 5))
        updated = service.recover_hk_execution_prices(session, ["00700"])
        session.commit()

        assert updated == 1
        session.refresh(cf_rmb)
        session.refresh(cf_hkd)
        assert cf_rmb.price_exec == Decimal("350.000")
        assert cf_rmb.currency_exec == "HKD"
        assert cf_hkd.price_exec == Decimal("351.50")
        assert cf_hkd.currency_exec == "HKD"


def test_refresh_codes_and_error_isolation() -> None:
    provider = FakeMarketProvider(fail_codes={"00981"})
    service = MarketDataService(provider=provider)
    with _make_session() as session:
        acct = Account(broker="eastmoney", account_no="541100223207", holder_name="刘子渊")
        session.add(acct)
        session.flush()
        assert acct.id is not None
        batch = ImportBatch(
            account_id=acct.id,
            source_file="liu.pdf",
            file_sha256="sha-ref-1",
            period_start=dt.date(2025, 12, 1),
            period_end=dt.date(2025, 12, 31),
            parser="eastmoney_pdf",
            parser_version="1.0",
        )
        session.add(batch)
        session.flush()
        assert batch.id is not None

        for idx, (code, name, mkt) in enumerate(
            [("002851", "麦格米特", "SZ"), ("00981", "中芯国际", "HK"), ("204001", "GC001", "SH")],
            start=1,
        ):
            session.add(
                CashFlow(
                    account_id=acct.id,
                    batch_id=batch.id,
                    date=dt.date(2025, 12, 10),
                    seq=idx,
                    kind=CashFlowKind.REPO_LEND.value if code == "204001" else CashFlowKind.BUY.value,
                    raw_kind="融券回购" if code == "204001" else "证券买入",
                    code=code,
                    name=name,
                    market=mkt,
                    qty=Decimal("100"),
                    price=Decimal("80.00"),
                    amount=Decimal("-8005.00"),
                    fee=Decimal("5.00"),
                    stamp_tax=Decimal("0"),
                    transfer_fee=Decimal("0"),
                    balance=Decimal("50000.00"),
                    fingerprint=f"fp-ref-{idx}",
                )
            )
        session.commit()

        job = service.refresh_codes(session, today=dt.date(2025, 12, 15))
        assert job.status == "completed"
        assert job.total_codes == 2  # REPO 204001 excluded
        assert job.completed_codes == 2
        assert job.bars_upserted > 0
        assert job.fx_upserted > 0
        assert "00981" in job.errors
        assert "002851" not in job.errors

        sec = session.get(Security, "002851")
        assert sec is not None
        assert sec.industry == "电力设备"

        summary = service.get_cache_summary(session, today=dt.date(2025, 12, 15))
        assert summary["security_count"] == 2
        assert summary["cached_security_count"] == 1
        assert summary["missing_codes"] == ["00981"]
        assert len(list(session.exec(select(PriceBar).where(PriceBar.code == "002851")).all())) > 0
        assert len(list(session.exec(select(FxRate).where(FxRate.pair == "HKDCNY")).all())) > 0


@pytest.mark.network
@pytest.mark.skipif(
    os.environ.get("PLUTUS_NETWORK_TESTS") != "1",
    reason="Set PLUTUS_NETWORK_TESTS=1 to run live AKShare network verification",
)
def test_live_akshare_002851_bars() -> None:
    from plutus.marketdata.akshare_provider import AkShareProvider

    provider = AkShareProvider(min_interval_sec=0.2)
    bars = provider.fetch_bars("002851", SecType.STOCK, dt.date(2025, 12, 1), dt.date(2025, 12, 15), adjust="")
    assert len(bars) >= 8
    dec12 = [b for b in bars if b.date == dt.date(2025, 12, 12)]
    assert dec12
    assert dec12[0].low <= dec12[0].close <= dec12[0].high
