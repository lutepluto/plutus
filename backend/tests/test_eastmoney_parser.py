from __future__ import annotations

import datetime as dt
from decimal import Decimal
from pathlib import Path

import pytest

from plutus.config import REPO_ROOT
from plutus.models import CashFlowKind
from plutus.parsers import detect_parser, parse_statement
from plutus.parsers.eastmoney_pdf import EastMoneyPdfParser, infer_market, snap_raw_kind

BILLS_DIR = REPO_ROOT / "bills"
HAS_BILLS = (
    (BILLS_DIR / "liu_bill_2025.pdf").is_file()
    and (BILLS_DIR / "liu_bill_2026.pdf").is_file()
    and (BILLS_DIR / "shu_bill_2026.pdf").is_file()
)


def test_snap_raw_kind_and_market_inference() -> None:
    assert snap_raw_kind("证券买入") == ("证券买入", CashFlowKind.BUY.value, True)
    # 1-char OCR typo snapping
    assert snap_raw_kind("证券头入") == ("证券买入", CashFlowKind.BUY.value, True)
    assert snap_raw_kind("融劵回购") == ("融券回购", CashFlowKind.REPO_LEND.value, True)
    assert snap_raw_kind("完全未知类别")[1:] == (CashFlowKind.OTHER.value, False)

    assert infer_market("00700") == "HK"
    assert infer_market("601899") == "SH"
    assert infer_market("513010") == "SH"
    assert infer_market("204001") == "SH"
    assert infer_market("002851") == "SZ"
    assert infer_market("300136") == "SZ"
    assert infer_market("159325") == "SZ"
    assert infer_market("00700", "沪港通") == "HK"


@pytest.mark.skipif(not HAS_BILLS, reason="Private broker PDFs in bills/ not present")
def test_parse_all_three_eastmoney_statements() -> None:
    liu_2025_path = BILLS_DIR / "liu_bill_2025.pdf"
    liu_2026_path = BILLS_DIR / "liu_bill_2026.pdf"
    shu_2026_path = BILLS_DIR / "shu_bill_2026.pdf"

    assert isinstance(detect_parser(liu_2025_path), EastMoneyPdfParser)

    liu_2025 = parse_statement(liu_2025_path)
    assert liu_2025.account_no == "541100223207"
    assert liu_2025.holder_name == "刘子渊"
    assert liu_2025.period_start == dt.date(2025, 1, 1)
    assert liu_2025.period_end == dt.date(2025, 12, 31)
    assert liu_2025.warnings == []
    assert len(liu_2025.cash_flows) == 1276

    # Known last row of 2025 from implementation_plan.md
    last_2025 = liu_2025.cash_flows[-1]
    assert last_2025.date == dt.date(2025, 12, 31)
    assert last_2025.raw_kind == "融券回购"
    assert last_2025.kind == CashFlowKind.REPO_LEND.value
    assert last_2025.code == "204001"
    assert last_2025.name == "GC001"
    assert last_2025.qty == Decimal("1490")
    assert last_2025.price == Decimal("2.1100")
    assert last_2025.amount == Decimal("-149001.49")
    assert last_2025.fee == Decimal("1.49")
    assert last_2025.balance == Decimal("42.25")

    liu_2026 = parse_statement(liu_2026_path)
    assert liu_2026.account_no == "541100223207"
    assert liu_2026.period_start == dt.date(2026, 1, 1)
    assert liu_2026.period_end == dt.date(2026, 11, 11)
    assert liu_2026.warnings == []
    assert len(liu_2026.cash_flows) == 245
    assert liu_2026.cash_flows[-1].balance == Decimal("0.13")

    shu_2026 = parse_statement(shu_2026_path)
    assert shu_2026.account_no == "541070253662"
    assert shu_2026.holder_name == "舒玉秋"
    assert shu_2026.period_start == dt.date(2026, 1, 1)
    assert shu_2026.period_end == dt.date(2026, 11, 11)
    assert shu_2026.warnings == []
    assert len(shu_2026.cash_flows) == 1606
    assert len(shu_2026.holdings) == 10
    assert shu_2026.header["总资产(RMB)"] == "1102491.02"
    assert sum(h.market_value for h in shu_2026.holdings) == Decimal("863528.10")

    expected_codes = {
        "000703",
        "002156",
        "002463",
        "159325",
        "513010",
        "588200",
        "601899",
        "00700",
        "00981",
        "204001",
    }
    assert {h.code for h in shu_2026.holdings} == expected_codes
