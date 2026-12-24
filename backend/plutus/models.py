from __future__ import annotations

import datetime as dt
from decimal import Decimal
from enum import StrEnum
from typing import Any

from sqlalchemy import Column, String, TypeDecorator
from sqlmodel import Field, SQLModel


class ExactDecimal(TypeDecorator[Decimal]):
    """Store Decimal values as exact base-10 strings in SQLite to prevent float drift."""

    impl = String
    cache_ok = True

    def process_bind_param(self, value: Decimal | str | int | float | None, dialect: Any) -> str | None:
        if value is None:
            return None
        if isinstance(value, Decimal):
            return format(value, "f")
        return format(Decimal(str(value)), "f")

    def process_result_value(self, value: str | None, dialect: Any) -> Decimal | None:
        if value is None:
            return None
        return Decimal(value)


def decimal_field(*, nullable: bool = False, default: Any = ...) -> Any:
    if nullable:
        return Field(default=None, sa_column=Column(ExactDecimal(), nullable=True))
    if default is ...:
        return Field(sa_column=Column(ExactDecimal(), nullable=False))
    return Field(default=default, sa_column=Column(ExactDecimal(), nullable=False))


class CashFlowKind(StrEnum):
    BUY = "BUY"
    SELL = "SELL"
    REPO_LEND = "REPO_LEND"
    REPO_RETURN = "REPO_RETURN"
    INTEREST = "INTEREST"
    BANK_IN = "BANK_IN"
    BANK_OUT = "BANK_OUT"
    DIVIDEND = "DIVIDEND"
    TAX = "TAX"
    OTHER = "OTHER"


class Account(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    broker: str = Field(index=True)  # e.g. "eastmoney"
    account_no: str = Field(unique=True, index=True)  # 资金账号
    holder_name: str  # masked in UI by default
    sh_holder_id: str | None = Field(default=None)
    sz_holder_id: str | None = Field(default=None)
    label: str | None = Field(default=None)  # user-editable, e.g. "Liu"


class ImportBatch(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    account_id: int = Field(foreign_key="account.id", index=True)
    source_file: str
    file_sha256: str = Field(unique=True, index=True)
    period_start: dt.date
    period_end: dt.date
    printed_at: dt.datetime | None = Field(default=None)
    parser: str
    parser_version: str
    imported_at: dt.datetime = Field(default_factory=lambda: dt.datetime.now(dt.timezone.utc))
    header_json: str = Field(default="{}")


class CashFlow(SQLModel, table=True):
    """One row per 资金流水明细 line — normalized source of truth."""

    id: int | None = Field(default=None, primary_key=True)
    account_id: int = Field(foreign_key="account.id", index=True)
    batch_id: int = Field(foreign_key="importbatch.id", index=True)
    date: dt.date = Field(index=True)
    seq: int
    kind: str = Field(index=True)
    raw_kind: str
    code: str | None = Field(default=None, index=True)
    name: str | None = Field(default=None)
    market: str | None = Field(default=None)  # SH / SZ / HK
    qty: Decimal = decimal_field()
    price: Decimal = decimal_field()
    amount: Decimal = decimal_field()
    price_exec: Decimal | None = decimal_field(nullable=True)
    currency_exec: str | None = Field(default=None)
    fee: Decimal = decimal_field()
    stamp_tax: Decimal = decimal_field()
    transfer_fee: Decimal = decimal_field()
    balance: Decimal = decimal_field()
    fingerprint: str = Field(unique=True, index=True)


class HoldingSnapshot(SQLModel, table=True):
    """汇总股票资料 snapshot at period_end."""

    id: int | None = Field(default=None, primary_key=True)
    account_id: int = Field(foreign_key="account.id", index=True)
    batch_id: int = Field(foreign_key="importbatch.id", index=True)
    as_of: dt.date = Field(index=True)
    market: str
    code: str = Field(index=True)
    name: str
    qty: Decimal = decimal_field()
    price: Decimal = decimal_field()
    cost_price: Decimal = decimal_field()
    market_value: Decimal = decimal_field()


class OpeningLot(SQLModel, table=True):
    """Opening position lot prior to the earliest imported statement period."""

    id: int | None = Field(default=None, primary_key=True)
    account_id: int = Field(foreign_key="account.id", index=True)
    code: str = Field(index=True)
    name: str | None = Field(default=None)
    market: str | None = Field(default=None)
    qty: Decimal = decimal_field()
    cost_price: Decimal = decimal_field()
    as_of: dt.date = Field(index=True)
    source: str = Field(default="implied", index=True)  # "implied" | "manual"


class Security(SQLModel, table=True):
    """Security master metadata (market, type, industry)."""

    code: str = Field(primary_key=True)
    name: str
    market: str = Field(index=True)  # SH / SZ / HK
    type: str = Field(index=True)  # STOCK, ETF, REPO, HK_CONNECT
    industry: str | None = Field(default=None)
    info_updated_at: dt.datetime | None = Field(default=None)


class PriceBar(SQLModel, table=True):
    """Daily OHLCV cache (unadjusted / 不复权)."""

    code: str = Field(primary_key=True, index=True)
    date: dt.date = Field(primary_key=True, index=True)
    open: Decimal = decimal_field()
    high: Decimal = decimal_field()
    low: Decimal = decimal_field()
    close: Decimal = decimal_field()
    volume: Decimal = decimal_field(default=Decimal("0"))
    amount: Decimal = decimal_field(default=Decimal("0"))
    currency: str = Field(default="CNY")  # CNY | HKD


class AdjFactor(SQLModel, table=True):
    """Forward adjustment factor (qfq_close / raw_close) for the 前复权 toggle."""

    code: str = Field(primary_key=True, index=True)
    date: dt.date = Field(primary_key=True, index=True)
    factor: float


class FxRate(SQLModel, table=True):
    """Daily FX rates (e.g. HKDCNY)."""

    pair: str = Field(primary_key=True)
    date: dt.date = Field(primary_key=True, index=True)
    rate: Decimal = decimal_field()
