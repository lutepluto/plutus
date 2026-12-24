from __future__ import annotations

import datetime as dt
import logging
import time
from collections.abc import Callable
from decimal import Decimal, InvalidOperation
from typing import Any

from plutus.marketdata.provider import (
    BarRecord,
    FxRecord,
    SecType,
    SecurityInfoRecord,
    infer_currency,
)

logger = logging.getLogger(__name__)


def _to_decimal(val: Any, default: Decimal = Decimal("0")) -> Decimal:
    if val is None:
        return default
    s = str(val).strip().replace(",", "")
    if not s or s.lower() in ("nan", "none", "-", "--"):
        return default
    try:
        return Decimal(s)
    except InvalidOperation:
        return default


def _to_date(val: Any) -> dt.date | None:
    if val is None:
        return None
    if isinstance(val, dt.datetime):
        return val.date()
    if isinstance(val, dt.date):
        return val
    s = str(val).strip()
    if not s:
        return None
    if len(s) >= 10 and s[4] in ("-", "/"):
        try:
            return dt.date.fromisoformat(s[:10].replace("/", "-"))
        except ValueError:
            return None
    if len(s) == 8 and s.isdigit():
        try:
            return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
        except ValueError:
            return None
    return None


def _pick_col(columns: list[str], *candidates: str) -> str | None:
    for cand in candidates:
        if cand in columns:
            return cand
    lower_map = {c.lower(): c for c in columns}
    for cand in candidates:
        if cand.lower() in lower_map:
            return lower_map[cand.lower()]
    return None


def _infer_etf_industry(name_hint: str | None) -> str:
    if not name_hint:
        return "ETF"
    n = name_hint.upper()
    if any(k in n for k in ("恒生", "港股", "纳指", "标普", "日经", "中概", "H股", "跨境")):
        return "跨境ETF"
    if any(k in n for k in ("沪深300", "中证500", "中证1000", "创业板", "科创", "上证50", "A50", "红利")):
        return "宽基ETF"
    if any(k in n for k in ("债", "国债", "政金债", "货币")):
        return "债券/货币ETF"
    if any(k in n for k in ("黄金", "豆粕", "能源", "有色", "煤炭")):
        return "商品ETF"
    return "行业主题ETF"


class AkShareProvider:
    """AKShare-backed market data provider with rate limiting and retries."""

    def __init__(self, *, min_interval_sec: float = 0.5, max_retries: int = 2) -> None:
        self._min_interval = min_interval_sec
        self._max_retries = max_retries
        self._last_request_at = 0.0

    def _throttle(self) -> None:
        if self._min_interval <= 0:
            return
        now = time.monotonic()
        elapsed = now - self._last_request_at
        if elapsed < self._min_interval:
            time.sleep(self._min_interval - elapsed)
        self._last_request_at = time.monotonic()

    def _call_with_retry(self, fn: Callable[[], Any], label: str) -> Any:
        last_exc: Exception | None = None
        for attempt in range(self._max_retries + 1):
            try:
                self._throttle()
                return fn()
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                if attempt < self._max_retries:
                    time.sleep(0.5 * (attempt + 1))
                else:
                    logger.warning("AKShare call failed (%s): %s", label, exc)
        if last_exc is not None:
            raise last_exc
        return None

    def _get_ak(self) -> Any:
        import akshare as ak  # lazy import so offline tests don't pay import cost

        return ak

    def _resolve_ak_fn(self, ak: Any, *names: str) -> Callable[..., Any]:
        for name in names:
            fn = getattr(ak, name, None)
            if fn is not None:
                return fn
        raise AttributeError(f"None of {names} found on akshare")

    def fetch_bars(
        self,
        code: str,
        sec_type: SecType,
        start: dt.date,
        end: dt.date,
        adjust: str = "",
    ) -> list[BarRecord]:
        if sec_type == SecType.REPO or start > end:
            return []

        ak = self._get_ak()
        s_str = start.strftime("%Y%m%d")
        e_str = end.strftime("%Y%m%d")

        if sec_type == SecType.STOCK:
            fn = self._resolve_ak_fn(ak, "stock_zh_a_hist_em", "stock_zh_a_hist")
        elif sec_type == SecType.ETF:
            fn = self._resolve_ak_fn(ak, "fund_etf_hist_em")
        elif sec_type == SecType.HK_CONNECT:
            fn = self._resolve_ak_fn(ak, "stock_hk_hist_em", "stock_hk_hist")
        else:
            return []

        df = self._call_with_retry(
            lambda: fn(symbol=code, period="daily", start_date=s_str, end_date=e_str, adjust=adjust),
            f"bars:{code}:{adjust or 'raw'}",
        )
        if df is None or df.empty:
            return []

        cols = list(df.columns)
        c_date = _pick_col(cols, "日期", "date")
        c_open = _pick_col(cols, "开盘", "open")
        c_high = _pick_col(cols, "最高", "high")
        c_low = _pick_col(cols, "最低", "low")
        c_close = _pick_col(cols, "收盘", "close")
        c_vol = _pick_col(cols, "成交量", "volume")
        c_amt = _pick_col(cols, "成交额", "amount")
        if not all([c_date, c_open, c_high, c_low, c_close]):
            return []

        currency = infer_currency(sec_type)
        records: list[BarRecord] = []
        for _, row in df.iterrows():
            d = _to_date(row[c_date])
            if d is None or d < start or d > end:
                continue
            o = _to_decimal(row[c_open])
            h = _to_decimal(row[c_high])
            lo = _to_decimal(row[c_low])
            cl = _to_decimal(row[c_close])
            if cl <= 0:
                continue
            vol = _to_decimal(row[c_vol]) if c_vol else Decimal("0")
            amt = _to_decimal(row[c_amt]) if c_amt else Decimal("0")
            records.append(
                BarRecord(
                    date=d,
                    open=o,
                    high=h,
                    low=lo,
                    close=cl,
                    volume=vol,
                    amount=amt,
                    currency=currency,
                )
            )
        records.sort(key=lambda r: r.date)
        return records

    def fetch_security_info(
        self,
        code: str,
        sec_type: SecType,
        name_hint: str | None = None,
    ) -> SecurityInfoRecord | None:
        if sec_type == SecType.REPO:
            return SecurityInfoRecord(code=code, name=name_hint, industry="逆回购")
        if sec_type == SecType.ETF:
            return SecurityInfoRecord(code=code, name=name_hint, industry=_infer_etf_industry(name_hint))
        if sec_type == SecType.HK_CONNECT:
            return SecurityInfoRecord(code=code, name=name_hint, industry="港股")

        ak = self._get_ak()
        fn = self._resolve_ak_fn(ak, "stock_individual_info_em")
        df = self._call_with_retry(lambda: fn(symbol=code), f"info:{code}")
        if df is None or df.empty:
            return None

        cols = list(df.columns)
        c_item = _pick_col(cols, "item", "项目") or cols[0]
        c_val = _pick_col(cols, "value", "值") or cols[1]
        info_map = {str(r[c_item]).strip(): str(r[c_val]).strip() for _, r in df.iterrows()}
        industry = info_map.get("行业") or None
        name = info_map.get("股票简称") or name_hint
        return SecurityInfoRecord(code=code, name=name, industry=industry)

    def fetch_fx_rates(
        self,
        pair: str,
        start: dt.date,
        end: dt.date,
    ) -> list[FxRecord]:
        if pair.upper() != "HKDCNY" or start > end:
            return []

        ak = self._get_ak()

        # Primary: SAFE central parity (fast, full history, authoritative for HK Connect)
        fn_safe = getattr(ak, "fx_central_parity_safe", None)
        if fn_safe is not None:
            try:
                df = self._call_with_retry(fn_safe, "fx:safe")
                if df is not None and not df.empty:
                    parsed = self._parse_fx_df(df, pair="HKDCNY", start=start, end=end, col_hints=("港元", "港币", "HKD"))
                    if parsed:
                        return parsed
            except Exception as exc:  # noqa: BLE001
                logger.warning("fx_central_parity_safe failed, trying BOC fallback: %s", exc)

        # Fallback: BOC rate via Sina
        fn_boc = getattr(ak, "fx_boc_rate_sina", None)
        if fn_boc is not None:
            try:
                df = self._call_with_retry(
                    lambda: fn_boc(
                        symbol="港币",
                        start_date=start.strftime("%Y%m%d"),
                        end_date=end.strftime("%Y%m%d"),
                    ),
                    "fx:boc_sina",
                )
                if df is not None and not df.empty:
                    parsed = self._parse_fx_df(
                        df,
                        pair="HKDCNY",
                        start=start,
                        end=end,
                        col_hints=("央行中间价", "中行折算价", "现汇买入价", "收盘"),
                    )
                    if parsed:
                        return parsed
            except Exception as exc:  # noqa: BLE001
                logger.warning("fx_boc_rate_sina failed: %s", exc)

        return []

    def _parse_fx_df(
        self,
        df: Any,
        *,
        pair: str,
        start: dt.date,
        end: dt.date,
        col_hints: tuple[str, ...],
    ) -> list[FxRecord]:
        cols = list(df.columns)
        c_date = _pick_col(cols, "日期", "date")
        c_rate = _pick_col(cols, *col_hints)
        if not c_date or not c_rate:
            return []
        records: list[FxRecord] = []
        for _, row in df.iterrows():
            d = _to_date(row[c_date])
            if d is None or d < start or d > end:
                continue
            raw_rate = _to_decimal(row[c_rate])
            if raw_rate <= 0:
                continue
            # SAFE / BOC quote HKD per 100 units (~92.00) -> normalize to per 1 HKD (~0.9200)
            rate = raw_rate / Decimal("100") if raw_rate > Decimal("10") else raw_rate
            records.append(FxRecord(pair=pair, date=d, rate=rate.quantize(Decimal("0.00001"))))
        records.sort(key=lambda r: r.date)
        return records
