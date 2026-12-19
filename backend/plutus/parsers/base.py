from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any, Protocol


@dataclass
class ParsedHolding:
    market: str  # SH / SZ / HK
    code: str
    name: str
    qty: Decimal
    price: Decimal
    cost_price: Decimal
    market_value: Decimal


@dataclass
class ParsedCashFlow:
    date: dt.date
    seq: int
    kind: str  # BUY, SELL, REPO_LEND, REPO_RETURN, INTEREST, BANK_IN, BANK_OUT, DIVIDEND, TAX, OTHER
    raw_kind: str
    code: str | None
    name: str | None
    market: str | None  # SH / SZ / HK
    qty: Decimal
    price: Decimal
    amount: Decimal
    price_exec: Decimal | None
    currency_exec: str | None
    fee: Decimal
    stamp_tax: Decimal
    transfer_fee: Decimal
    balance: Decimal
    page: int = 1


@dataclass
class ParsedStatement:
    broker: str
    parser_name: str
    parser_version: str
    account_no: str
    holder_name: str
    sh_holder_id: str | None
    sz_holder_id: str | None
    period_start: dt.date
    period_end: dt.date
    printed_at: dt.datetime | None
    header: dict[str, Any] = field(default_factory=dict)
    holdings: list[ParsedHolding] = field(default_factory=list)
    cash_flows: list[ParsedCashFlow] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


class StatementParser(Protocol):
    name: str
    version: str

    def sniff(self, path: Path) -> float:
        """Return confidence in [0.0, 1.0] that this parser handles `path`."""
        ...

    def parse(self, path: Path) -> ParsedStatement:
        """Parse `path` into a normalized ParsedStatement."""
        ...
