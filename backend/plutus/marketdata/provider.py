from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from typing import Protocol


class SecType(StrEnum):
    STOCK = "STOCK"
    ETF = "ETF"
    REPO = "REPO"
    HK_CONNECT = "HK_CONNECT"


def classify(code: str, market_hint: str | None = None) -> SecType:
    """Classify a security code into STOCK, ETF, REPO, or HK_CONNECT."""
    c = code.strip()
    mh = (market_hint or "").strip().upper()
    if len(c) == 5 or mh == "HK":
        return SecType.HK_CONNECT
    if c.startswith(("204", "1318")):
        return SecType.REPO
    if c.startswith(("51", "56", "58", "15", "16")):
        return SecType.ETF
    return SecType.STOCK


def infer_market(code: str, market_hint: str | None = None) -> str:
    """Infer exchange market (SH / SZ / HK) from security code and optional hint."""
    mh = (market_hint or "").strip().upper()
    if mh in ("SH", "SZ", "HK"):
        return mh
    c = code.strip()
    if len(c) == 5:
        return "HK"
    if c.startswith(("6", "5", "204")):
        return "SH"
    return "SZ"


def infer_currency(sec_type: SecType) -> str:
    return "HKD" if sec_type == SecType.HK_CONNECT else "CNY"


@dataclass(frozen=True)
class BarRecord:
    date: dt.date
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: Decimal
    amount: Decimal
    currency: str


@dataclass(frozen=True)
class SecurityInfoRecord:
    code: str
    name: str | None
    industry: str | None


@dataclass(frozen=True)
class FxRecord:
    pair: str
    date: dt.date
    rate: Decimal


class MarketDataProvider(Protocol):
    """Pluggable provider for daily OHLCV bars, security metadata, and FX rates."""

    def fetch_bars(
        self,
        code: str,
        sec_type: SecType,
        start: dt.date,
        end: dt.date,
        adjust: str = "",
    ) -> list[BarRecord]: ...

    def fetch_security_info(
        self,
        code: str,
        sec_type: SecType,
        name_hint: str | None = None,
    ) -> SecurityInfoRecord | None: ...

    def fetch_fx_rates(
        self,
        pair: str,
        start: dt.date,
        end: dt.date,
    ) -> list[FxRecord]: ...
