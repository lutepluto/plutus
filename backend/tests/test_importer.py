from __future__ import annotations

import datetime as dt
from decimal import Decimal
from pathlib import Path

from sqlmodel import Session, select

import pytest

from plutus.cli import main as cli_main
from plutus.config import REPO_ROOT, Settings
from plutus.db import build_sqlite_engine, init_db
from plutus.importer import (
    commit_import,
    preview_import,
    rollback_import,
    validate_statement,
)
from plutus.models import Account, CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch
from plutus.parsers.base import ParsedCashFlow, ParsedHolding, ParsedStatement


def _make_settings(tmp_path: Path) -> Settings:
    data_dir = tmp_path / "data"
    # Reuse repo's ocr_cache_dir if available so PDF tests run instantaneously offline
    repo_ocr_cache = REPO_ROOT / "data" / "ocr_cache"
    repo_bin = REPO_ROOT / "data" / "bin"
    s = Settings(
        data_dir=data_dir,
        db_path=data_dir / "plutus.db",
        bin_dir=repo_bin if repo_bin.exists() else data_dir / "bin",
        ocr_cache_dir=repo_ocr_cache if repo_ocr_cache.exists() else data_dir / "ocr_cache",
        uploads_dir=data_dir / "uploads",
        previews_dir=data_dir / "previews",
        frontend_dist_dir=REPO_ROOT / "frontend" / "dist",
        runtime_backend_file=data_dir / ".backend.json",
    )
    s.ensure_dirs()
    return s


def _sample_statement(
    *,
    file_period_end: dt.date = dt.date(2025, 12, 31),
    inject_balance_break: bool = False,
    inject_fee_break: bool = False,
) -> ParsedStatement:
    flows = [
        ParsedCashFlow(
            date=dt.date(2025, 12, 10),
            seq=1,
            kind=CashFlowKind.BANK_IN.value,
            raw_kind="银行转证券",
            code=None,
            name=None,
            market=None,
            qty=Decimal("0"),
            price=Decimal("0"),
            amount=Decimal("100000.00"),
            price_exec=None,
            currency_exec=None,
            fee=Decimal("0"),
            stamp_tax=Decimal("0"),
            transfer_fee=Decimal("0"),
            balance=Decimal("100000.00"),
            page=1,
        ),
        ParsedCashFlow(
            date=dt.date(2025, 12, 10),
            seq=2,
            kind=CashFlowKind.BUY.value,
            raw_kind="证券买入",
            code="002851",
            name="麦格米特",
            market="SZ",
            qty=Decimal("500"),
            price=Decimal("80.0000"),
            amount=Decimal("-40050.00") if inject_fee_break else Decimal("-40005.00"),
            price_exec=Decimal("80.0000"),
            currency_exec="CNY",
            fee=Decimal("5.00"),
            stamp_tax=Decimal("0.00"),
            transfer_fee=Decimal("0.00"),
            balance=Decimal("59900.00") if inject_balance_break else Decimal("59995.00"),
            page=1,
        ),
    ]
    holdings = [
        ParsedHolding(
            market="SZ",
            code="002851",
            name="麦格米特",
            qty=Decimal("500"),
            price=Decimal("85.000"),
            cost_price=Decimal("80.010"),
            market_value=Decimal("42500.00"),
        )
    ]
    return ParsedStatement(
        broker="eastmoney",
        parser_name="eastmoney_pdf",
        parser_version="1.0.0",
        account_no="541100223207",
        holder_name="刘测试",
        sh_holder_id="A123456789",
        sz_holder_id="0123456789",
        period_start=dt.date(2025, 1, 1),
        period_end=file_period_end,
        printed_at=dt.datetime(2026, 11, 11, 11, 0),
        header={"证券市值(RMB)": "42500.00"},
        holdings=holdings,
        cash_flows=flows,
        warnings=[],
    )


def test_validators_detect_balance_and_fee_breaks() -> None:
    clean = _sample_statement()
    issues, row_errs, _ = validate_statement(clean)
    assert issues == []
    assert row_errs == {}

    broken_bal = _sample_statement(inject_balance_break=True)
    issues_bal, row_errs_bal, _ = validate_statement(broken_bal)
    assert any(i.code == "balance_break" for i in issues_bal)
    assert 1 in row_errs_bal

    broken_fee = _sample_statement(inject_fee_break=True)
    issues_fee, row_errs_fee, _ = validate_statement(broken_fee)
    assert any(i.code == "fee_math" for i in issues_fee)
    assert 1 in row_errs_fee


def test_preview_commit_dedupe_and_rollback(tmp_path: Path, monkeypatch) -> None:
    settings = _make_settings(tmp_path)
    engine = build_sqlite_engine(settings.db_path)
    init_db(engine)

    fake_pdf_1 = tmp_path / "batch1.pdf"
    fake_pdf_1.write_bytes(b"%PDF-1.4 fake batch 1")
    fake_pdf_2 = tmp_path / "batch2_overlap.pdf"
    fake_pdf_2.write_bytes(b"%PDF-1.4 fake batch 2 overlapping")

    stmt1 = _sample_statement()
    monkeypatch.setattr("plutus.importer.parse_statement", lambda _p: stmt1)

    with Session(engine) as session:
        # 1. First preview + commit
        prev1 = preview_import(session, fake_pdf_1, settings=settings)
        assert prev1.counts["new_rows"] == 2
        assert prev1.counts["duplicate_rows"] == 0
        assert prev1.counts["errors"] == 0
        assert not prev1.duplicate_file

        res1 = commit_import(session, prev1.token, settings=settings)
        assert res1.inserted_rows == 2
        assert res1.duplicate_rows == 0
        assert res1.holdings_saved == 1
        assert not res1.already_imported

        # 2. Re-importing exact same file -> 0 new rows, idempotent commit
        prev_same = preview_import(session, fake_pdf_1, settings=settings)
        assert prev_same.duplicate_file is True
        assert prev_same.counts["new_rows"] == 0
        assert prev_same.counts["duplicate_rows"] == 2

        res_same = commit_import(session, prev_same.token, settings=settings)
        assert res_same.already_imported is True
        assert res_same.inserted_rows == 0
        assert len(session.exec(select(CashFlow)).all()) == 2

        # 3. Importing a different file with 2 overlapping rows + 1 new row -> inserts only the 1 new row
        stmt2 = _sample_statement(file_period_end=dt.date(2025, 12, 31))
        stmt2.cash_flows.append(
            ParsedCashFlow(
                date=dt.date(2025, 12, 12),
                seq=1,
                kind=CashFlowKind.SELL.value,
                raw_kind="证券卖出",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("500"),
                price=Decimal("90.0000"),
                amount=Decimal("44972.50"),
                price_exec=Decimal("90.0000"),
                currency_exec="CNY",
                fee=Decimal("5.00"),
                stamp_tax=Decimal("22.50"),
                transfer_fee=Decimal("0.00"),
                balance=Decimal("104967.50"),
                page=1,
            )
        )
        monkeypatch.setattr("plutus.importer.parse_statement", lambda _p: stmt2)

        prev2 = preview_import(session, fake_pdf_2, settings=settings)
        assert prev2.duplicate_file is False
        assert prev2.counts["new_rows"] == 1
        assert prev2.counts["duplicate_rows"] == 2

        res2 = commit_import(session, prev2.token, settings=settings)
        assert res2.inserted_rows == 1
        assert res2.duplicate_rows == 2
        assert len(session.exec(select(CashFlow)).all()) == 3
        assert len(session.exec(select(Account)).all()) == 1

        # 4. Rollback batch 2 -> removes only batch 2's row & holdings
        rb2 = rollback_import(session, res2.batch_id)
        assert rb2["deleted_cash_flows"] == 1
        assert len(session.exec(select(CashFlow)).all()) == 2
        assert len(session.exec(select(ImportBatch)).all()) == 1
        assert len(session.exec(select(HoldingSnapshot)).all()) == 1


BILLS_DIR = REPO_ROOT / "bills"
HAS_BILLS = (
    (BILLS_DIR / "liu_bill_2025.pdf").is_file()
    and (BILLS_DIR / "liu_bill_2026.pdf").is_file()
    and (BILLS_DIR / "shu_bill_2026.pdf").is_file()
)


@pytest.mark.skipif(not HAS_BILLS, reason="Private broker PDFs in bills/ not present")
def test_real_bills_zero_validation_errors_and_cli_import(tmp_path: Path, monkeypatch) -> None:
    data_dir = tmp_path / "cli_data"
    # Link cached OCR files if present so test runs fast without re-invoking Vision
    repo_ocr = REPO_ROOT / "data" / "ocr_cache"
    if repo_ocr.exists():
        (data_dir / "ocr_cache").mkdir(parents=True, exist_ok=True)
        for f in repo_ocr.glob("*.json"):
            (data_dir / "ocr_cache" / f.name).symlink_to(f)

    monkeypatch.setenv("PLUTUS_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PLUTUS_DB_PATH", str(data_dir / "plutus.db"))

    files = [
        str(BILLS_DIR / "liu_bill_2025.pdf"),
        str(BILLS_DIR / "liu_bill_2026.pdf"),
        str(BILLS_DIR / "shu_bill_2026.pdf"),
    ]
    assert cli_main(["import", *files]) == 0

    engine = build_sqlite_engine(data_dir / "plutus.db")
    with Session(engine) as session:
        accounts = session.exec(select(Account)).all()
        batches = session.exec(select(ImportBatch)).all()
        flows = session.exec(select(CashFlow)).all()
        holdings = session.exec(select(HoldingSnapshot)).all()
        assert len(accounts) == 2
        assert len(batches) == 3
        assert len(flows) == 1276 + 245 + 1606
        assert len(holdings) == 10

    # Re-importing the exact same 3 PDFs via CLI is idempotent and inserts 0 new rows
    assert cli_main(["import", *files]) == 0
    with Session(engine) as session:
        assert len(session.exec(select(CashFlow)).all()) == 1276 + 245 + 1606
        assert len(session.exec(select(ImportBatch)).all()) == 3

