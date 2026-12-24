from __future__ import annotations

import datetime as dt
import logging
import threading
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from sqlmodel import Session, select

from plutus.marketdata.akshare_provider import AkShareProvider
from plutus.marketdata.provider import (
    MarketDataProvider,
    SecType,
    classify,
    infer_market,
)
from plutus.models import (
    AdjFactor,
    CashFlow,
    CashFlowKind,
    FxRate,
    HoldingSnapshot,
    OpeningLot,
    PriceBar,
    Security,
)

logger = logging.getLogger(__name__)

WARMUP_DAYS = 120
INFO_STALE_DAYS = 30
BAR_STALE_DAYS = 3
HK_PRICE_TOL = Decimal("0.015")  # 1.5% tolerance around daily [low, high]


def compute_missing_ranges(
    existing_dates: list[dt.date],
    start: dt.date,
    end: dt.date,
) -> list[tuple[dt.date, dt.date]]:
    """Compute leading/trailing date ranges missing from existing_dates within [start, end]."""
    if start > end:
        return []
    if not existing_dates:
        return [(start, end)]
    min_d = min(existing_dates)
    max_d = max(existing_dates)
    ranges: list[tuple[dt.date, dt.date]] = []
    if start < min_d:
        ranges.append((start, min(end, min_d - dt.timedelta(days=1))))
    if end > max_d:
        ranges.append((max(start, max_d + dt.timedelta(days=1)), end))
    return [(s, e) for s, e in ranges if s <= e]


@dataclass
class RefreshJobStatus:
    job_id: str
    status: str = "idle"  # idle | running | completed | failed
    started_at: str | None = None
    finished_at: str | None = None
    total_codes: int = 0
    completed_codes: int = 0
    bars_upserted: int = 0
    fx_upserted: int = 0
    hk_prices_recovered: int = 0
    errors: dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "status": self.status,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "total_codes": self.total_codes,
            "completed_codes": self.completed_codes,
            "bars_upserted": self.bars_upserted,
            "fx_upserted": self.fx_upserted,
            "hk_prices_recovered": self.hk_prices_recovered,
            "errors": dict(self.errors),
        }


_JOB_LOCK = threading.Lock()
_LATEST_JOB: RefreshJobStatus | None = None


def get_latest_job_status() -> dict[str, Any] | None:
    with _JOB_LOCK:
        return _LATEST_JOB.to_dict() if _LATEST_JOB is not None else None


class MarketDataService:
    """SQLite-backed market data cache with incremental refresh and HKD price recovery."""

    def __init__(self, provider: MarketDataProvider | None = None) -> None:
        self.provider: MarketDataProvider = provider or AkShareProvider()

    def sync_securities_from_ledger(self, session: Session) -> list[Security]:
        """Ensure every code seen in CashFlow, HoldingSnapshot, or OpeningLot has a Security row."""
        meta: dict[str, tuple[str, str | None]] = {}

        for cf in session.exec(select(CashFlow).where(CashFlow.code.is_not(None))).all():  # type: ignore[union-attr]
            if not cf.code:
                continue
            code = cf.code.strip()
            if not code:
                continue
            prev_name, prev_mkt = meta.get(code, (code, None))
            meta[code] = (cf.name or prev_name, cf.market or prev_mkt)

        for h in session.exec(select(HoldingSnapshot)).all():
            code = h.code.strip()
            if not code:
                continue
            prev_name, prev_mkt = meta.get(code, (code, None))
            meta[code] = (h.name or prev_name, h.market or prev_mkt)

        for lot in session.exec(select(OpeningLot)).all():
            code = lot.code.strip()
            if not code:
                continue
            prev_name, prev_mkt = meta.get(code, (code, None))
            meta[code] = (lot.name or prev_name, lot.market or prev_mkt)

        existing = {s.code: s for s in session.exec(select(Security)).all()}
        changed = False
        result: list[Security] = []

        for code, (name, mkt_hint) in sorted(meta.items()):
            sec_type = classify(code, mkt_hint)
            market = infer_market(code, mkt_hint)
            sec = existing.get(code)
            if sec is None:
                sec = Security(
                    code=code,
                    name=name or code,
                    market=market,
                    type=sec_type.value,
                )
                session.add(sec)
                changed = True
            else:
                if name and (sec.name == sec.code or not sec.name):
                    sec.name = name
                    changed = True
                if not sec.market:
                    sec.market = market
                    changed = True
                if not sec.type:
                    sec.type = sec_type.value
                    changed = True
            result.append(sec)

        if changed:
            session.flush()
        return result

    def ensure_security_info(
        self,
        session: Session,
        code: str,
        *,
        force: bool = False,
        now: dt.datetime | None = None,
    ) -> Security | None:
        sec = session.get(Security, code)
        if sec is None:
            self.sync_securities_from_ledger(session)
            sec = session.get(Security, code)
        if sec is None:
            sec_type = classify(code)
            sec = Security(
                code=code,
                name=code,
                market=infer_market(code),
                type=sec_type.value,
            )
            session.add(sec)
            session.flush()

        ts = now or dt.datetime.now(dt.timezone.utc)
        if (
            not force
            and sec.industry
            and sec.info_updated_at is not None
            and (ts - sec.info_updated_at.replace(tzinfo=dt.timezone.utc)).days < INFO_STALE_DAYS
        ):
            return sec

        sec_type = SecType(sec.type)
        info = self.provider.fetch_security_info(code, sec_type, name_hint=sec.name)
        if info is not None:
            if info.industry:
                sec.industry = info.industry
            if info.name and (not sec.name or sec.name == sec.code):
                sec.name = info.name
            sec.info_updated_at = ts
            session.add(sec)
            session.flush()
        return sec

    def ensure_bars(
        self,
        session: Session,
        code: str,
        start: dt.date,
        end: dt.date,
        *,
        force: bool = False,
    ) -> int:
        """Incrementally fetch missing unadjusted bars & compute qfq AdjFactors for `code`."""
        sec = session.get(Security, code)
        sec_type = SecType(sec.type) if sec is not None else classify(code)
        if sec_type == SecType.REPO or start > end:
            return 0

        existing_rows = list(
            session.exec(
                select(PriceBar.date).where(PriceBar.code == code).order_by(PriceBar.date.asc())
            ).all()
        )
        ranges = [(start, end)] if force else compute_missing_ranges(existing_rows, start, end)
        if not ranges:
            return 0

        upserted = 0
        for r_start, r_end in ranges:
            raw_bars = self.provider.fetch_bars(code, sec_type, r_start, r_end, adjust="")
            if not raw_bars:
                continue

            # Fetch qfq bars for the same span to compute AdjFactor = qfq_close / raw_close
            qfq_by_date: dict[dt.date, Decimal] = {}
            try:
                qfq_bars = self.provider.fetch_bars(code, sec_type, r_start, r_end, adjust="qfq")
                qfq_by_date = {b.date: b.close for b in qfq_bars if b.close > 0}
            except Exception as exc:  # noqa: BLE001
                logger.warning("Failed to fetch qfq bars for %s (%s..%s): %s", code, r_start, r_end, exc)

            for bar in raw_bars:
                existing_bar = session.get(PriceBar, (code, bar.date))
                if existing_bar is None:
                    session.add(
                        PriceBar(
                            code=code,
                            date=bar.date,
                            open=bar.open,
                            high=bar.high,
                            low=bar.low,
                            close=bar.close,
                            volume=bar.volume,
                            amount=bar.amount,
                            currency=bar.currency,
                        )
                    )
                else:
                    existing_bar.open = bar.open
                    existing_bar.high = bar.high
                    existing_bar.low = bar.low
                    existing_bar.close = bar.close
                    existing_bar.volume = bar.volume
                    existing_bar.amount = bar.amount
                    existing_bar.currency = bar.currency
                    session.add(existing_bar)
                upserted += 1

                if bar.close > 0:
                    qfq_close = qfq_by_date.get(bar.date)
                    factor = float(qfq_close / bar.close) if qfq_close is not None else 1.0
                    existing_adj = session.get(AdjFactor, (code, bar.date))
                    if existing_adj is None:
                        session.add(AdjFactor(code=code, date=bar.date, factor=factor))
                    else:
                        existing_adj.factor = factor
                        session.add(existing_adj)

        session.flush()
        return upserted

    def ensure_fx(
        self,
        session: Session,
        pair: str = "HKDCNY",
        start: dt.date | None = None,
        end: dt.date | None = None,
        *,
        force: bool = False,
    ) -> int:
        today = end or dt.date.today()
        eff_start = start or (today - dt.timedelta(days=365 * 2))
        if eff_start > today:
            return 0

        existing_dates = list(
            session.exec(
                select(FxRate.date).where(FxRate.pair == pair).order_by(FxRate.date.asc())
            ).all()
        )
        ranges = [(eff_start, today)] if force else compute_missing_ranges(existing_dates, eff_start, today)
        if not ranges:
            return 0

        upserted = 0
        for r_start, r_end in ranges:
            fx_rows = self.provider.fetch_fx_rates(pair, r_start, r_end)
            for row in fx_rows:
                existing = session.get(FxRate, (pair, row.date))
                if existing is None:
                    session.add(FxRate(pair=pair, date=row.date, rate=row.rate))
                else:
                    existing.rate = row.rate
                    session.add(existing)
                upserted += 1

        session.flush()
        return upserted

    def recover_hk_execution_prices(
        self,
        session: Session,
        codes: list[str] | None = None,
    ) -> int:
        """
        Recover HKD execution price (`price_exec`, `currency_exec='HKD'`) for 沪港通 fills.

        Checks `cf.price` against that day's HKD `[low, high]` bar:
        - If `cf.price` falls within `[low, high]` (with small tolerance), it is already in HKD.
        - Otherwise, divides `cf.price` by that day's HKD/CNY FX rate and checks if the result
          falls within `[low, high]`; if so, stores the recovered HKD price in `price_exec`.
        """
        stmt = select(CashFlow).where(
            CashFlow.kind.in_([CashFlowKind.BUY.value, CashFlowKind.SELL.value]),  # type: ignore[union-attr]
            CashFlow.code.is_not(None),  # type: ignore[union-attr]
        )
        if codes is not None:
            stmt = stmt.where(CashFlow.code.in_(codes))  # type: ignore[union-attr]
        flows = [
            cf
            for cf in session.exec(stmt).all()
            if cf.code and classify(cf.code, cf.market) == SecType.HK_CONNECT
        ]
        if not flows:
            return 0

        hk_codes = sorted({cf.code for cf in flows if cf.code})
        bars_by_key: dict[tuple[str, dt.date], PriceBar] = {
            (b.code, b.date): b
            for b in session.exec(select(PriceBar).where(PriceBar.code.in_(hk_codes))).all()  # type: ignore[union-attr]
        }
        fx_rows = list(
            session.exec(
                select(FxRate).where(FxRate.pair == "HKDCNY").order_by(FxRate.date.asc())
            ).all()
        )

        def _fx_on_or_before(d: dt.date) -> Decimal | None:
            rate: Decimal | None = None
            for row in fx_rows:
                if row.date <= d:
                    rate = row.rate
                else:
                    break
            return rate

        updated = 0
        for cf in flows:
            assert cf.code is not None
            bar = bars_by_key.get((cf.code, cf.date))
            if bar is None:
                continue
            lo = bar.low * (Decimal("1") - HK_PRICE_TOL)
            hi = bar.high * (Decimal("1") + HK_PRICE_TOL)

            new_exec: Decimal | None = None
            if lo <= cf.price <= hi:
                new_exec = cf.price
            else:
                fx = _fx_on_or_before(cf.date)
                if fx is not None and fx > 0:
                    candidate = (cf.price / fx).quantize(Decimal("0.001"))
                    if lo <= candidate <= hi:
                        new_exec = candidate
                # Also try implied settlement rate from amount/qty if FX didn't match closely
                if new_exec is None and cf.qty > 0 and cf.amount != 0:
                    fx_fallback = _fx_on_or_before(cf.date)
                    if fx_fallback is not None and fx_fallback > 0:
                        est_hkd = (cf.price / fx_fallback).quantize(Decimal("0.001"))
                        # Accept if much closer to bar midpoint than raw cf.price
                        mid = (bar.low + bar.high) / Decimal("2")
                        if abs(est_hkd - mid) < abs(cf.price - mid):
                            new_exec = est_hkd

            if new_exec is not None and (cf.price_exec != new_exec or cf.currency_exec != "HKD"):
                cf.price_exec = new_exec
                cf.currency_exec = "HKD"
                session.add(cf)
                updated += 1

        if updated:
            session.flush()
        return updated

    def _compute_code_date_windows(
        self,
        session: Session,
        codes: list[str],
        today: dt.date,
    ) -> dict[str, tuple[dt.date, dt.date]]:
        earliest_by_code: dict[str, dt.date] = {}
        for cf in session.exec(select(CashFlow).where(CashFlow.code.in_(codes))).all():  # type: ignore[union-attr]
            if not cf.code:
                continue
            prev = earliest_by_code.get(cf.code)
            if prev is None or cf.date < prev:
                earliest_by_code[cf.code] = cf.date

        for h in session.exec(select(HoldingSnapshot).where(HoldingSnapshot.code.in_(codes))).all():  # type: ignore[union-attr]
            prev = earliest_by_code.get(h.code)
            if prev is None or h.as_of < prev:
                earliest_by_code[h.code] = h.as_of

        for lot in session.exec(select(OpeningLot).where(OpeningLot.code.in_(codes))).all():  # type: ignore[union-attr]
            prev = earliest_by_code.get(lot.code)
            if prev is None or lot.as_of < prev:
                earliest_by_code[lot.code] = lot.as_of

        windows: dict[str, tuple[dt.date, dt.date]] = {}
        for code in codes:
            first_d = earliest_by_code.get(code, today - dt.timedelta(days=365))
            start = first_d - dt.timedelta(days=WARMUP_DAYS)
            windows[code] = (start, today)
        return windows

    def refresh_codes(
        self,
        session: Session,
        codes: list[str] | None = None,
        *,
        force: bool = False,
        today: dt.date | None = None,
    ) -> RefreshJobStatus:
        """Refresh security metadata, FX rates, OHLCV bars, and HKD execution prices."""
        global _LATEST_JOB
        ref_today = today or dt.date.today()
        job = RefreshJobStatus(
            job_id=uuid.uuid4().hex[:12],
            status="running",
            started_at=dt.datetime.now(dt.timezone.utc).isoformat(),
        )
        with _JOB_LOCK:
            _LATEST_JOB = job

        try:
            self.sync_securities_from_ledger(session)
            all_secs = list(session.exec(select(Security)).all())
            if codes is not None:
                req_set = {c.strip() for c in codes if c.strip()}
                target_codes = sorted(req_set)
            else:
                target_codes = sorted(
                    s.code for s in all_secs if s.type != SecType.REPO.value
                )

            job.total_codes = len(target_codes)
            if not target_codes:
                job.status = "completed"
                job.finished_at = dt.datetime.now(dt.timezone.utc).isoformat()
                session.commit()
                return job

            windows = self._compute_code_date_windows(session, target_codes, ref_today)

            # Fetch HKDCNY FX rates if any HK security is present
            has_hk = any(classify(c) == SecType.HK_CONNECT for c in target_codes)
            if has_hk:
                fx_start = min(w[0] for c, w in windows.items() if classify(c) == SecType.HK_CONNECT)
                try:
                    job.fx_upserted = self.ensure_fx(session, "HKDCNY", fx_start, ref_today, force=force)
                except Exception as exc:  # noqa: BLE001
                    job.errors["HKDCNY"] = str(exc)

            for code in target_codes:
                start_d, end_d = windows[code]
                try:
                    self.ensure_security_info(session, code, force=force)
                except Exception as exc:  # noqa: BLE001
                    job.errors[f"{code}:info"] = str(exc)

                try:
                    job.bars_upserted += self.ensure_bars(session, code, start_d, end_d, force=force)
                except Exception as exc:  # noqa: BLE001
                    job.errors[code] = str(exc)
                finally:
                    job.completed_codes += 1

            if has_hk:
                hk_codes = [c for c in target_codes if classify(c) == SecType.HK_CONNECT]
                job.hk_prices_recovered = self.recover_hk_execution_prices(session, hk_codes)

            session.commit()
            job.status = "completed"
            job.finished_at = dt.datetime.now(dt.timezone.utc).isoformat()
        except Exception as exc:  # noqa: BLE001
            session.rollback()
            job.status = "failed"
            job.errors["_global"] = str(exc)
            job.finished_at = dt.datetime.now(dt.timezone.utc).isoformat()
            logger.exception("Market data refresh failed")

        with _JOB_LOCK:
            _LATEST_JOB = job
        return job

    def get_adjusted_bars(
        self,
        session: Session,
        code: str,
        *,
        adjust: str = "none",
        from_date: dt.date | None = None,
        to_date: dt.date | None = None,
    ) -> list[dict[str, Any]]:
        """Return unadjusted or qfq-adjusted daily OHLCV bars for `code`."""
        stmt = select(PriceBar).where(PriceBar.code == code).order_by(PriceBar.date.asc())
        if from_date is not None:
            stmt = stmt.where(PriceBar.date >= from_date)
        if to_date is not None:
            stmt = stmt.where(PriceBar.date <= to_date)
        bars = list(session.exec(stmt).all())
        if not bars:
            return []

        adj_map: dict[dt.date, float] = {}
        if adjust == "qfq":
            adj_rows = session.exec(select(AdjFactor).where(AdjFactor.code == code)).all()
            adj_map = {a.date: a.factor for a in adj_rows}

        result: list[dict[str, Any]] = []
        for b in bars:
            factor = adj_map.get(b.date, 1.0) if adjust == "qfq" else 1.0
            f_dec = Decimal(str(factor))
            result.append(
                {
                    "date": b.date.isoformat(),
                    "open": float((b.open * f_dec).quantize(Decimal("0.0001"))),
                    "high": float((b.high * f_dec).quantize(Decimal("0.0001"))),
                    "low": float((b.low * f_dec).quantize(Decimal("0.0001"))),
                    "close": float((b.close * f_dec).quantize(Decimal("0.0001"))),
                    "volume": float(b.volume),
                    "amount": float(b.amount),
                    "currency": b.currency,
                    "adj_factor": round(factor, 6),
                }
            )
        return result

    def get_cache_summary(self, session: Session, *, today: dt.date | None = None) -> dict[str, Any]:
        """Return cache coverage, per-code last bar date, and stale codes."""
        self.sync_securities_from_ledger(session)
        ref_today = today or dt.date.today()
        securities = list(session.exec(select(Security)).all())
        non_repo = [s for s in securities if s.type != SecType.REPO.value]

        bars_by_code: dict[str, list[dt.date]] = defaultdict(list)
        for code, d in session.exec(select(PriceBar.code, PriceBar.date)).all():
            bars_by_code[code].append(d)

        stale_codes: list[str] = []
        missing_codes: list[str] = []
        latest_overall: dt.date | None = None
        total_bars = 0

        for sec in non_repo:
            dates = bars_by_code.get(sec.code, [])
            total_bars += len(dates)
            if not dates:
                missing_codes.append(sec.code)
                stale_codes.append(sec.code)
            else:
                last_d = max(dates)
                if latest_overall is None or last_d > latest_overall:
                    latest_overall = last_d
                if (ref_today - last_d).days > BAR_STALE_DAYS:
                    stale_codes.append(sec.code)

        fx_dates = list(session.exec(select(FxRate.date).where(FxRate.pair == "HKDCNY")).all())
        return {
            "security_count": len(non_repo),
            "cached_security_count": len(non_repo) - len(missing_codes),
            "total_bars": total_bars,
            "latest_bar_date": latest_overall.isoformat() if latest_overall else None,
            "fx_rate_count": len(fx_dates),
            "latest_fx_date": max(fx_dates).isoformat() if fx_dates else None,
            "missing_codes": sorted(missing_codes),
            "stale_codes": sorted(stale_codes),
            "latest_job": get_latest_job_status(),
        }
