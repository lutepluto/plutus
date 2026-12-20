from __future__ import annotations

import datetime as dt
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from plutus.cli import find_available_port
from plutus.config import REPO_ROOT
from plutus.main import app, clear_runtime_backend_info, write_runtime_backend_info
from plutus.models import CashFlowKind
from plutus.parsers.base import ParsedCashFlow, ParsedHolding, ParsedStatement


def _fake_stmt(account_no: str, holder_name: str, code: str, name: str, price: str) -> ParsedStatement:
    p = Decimal(price)
    qty = Decimal("1000")
    gross = qty * p
    fee = Decimal("5.00")
    amt = -(gross + fee)
    bal = Decimal("200000.00") + amt
    return ParsedStatement(
        broker="eastmoney",
        parser_name="eastmoney_pdf",
        parser_version="1.0.0",
        account_no=account_no,
        holder_name=holder_name,
        sh_holder_id="A111222333",
        sz_holder_id="0111222333",
        period_start=dt.date(2026, 1, 1),
        period_end=dt.date(2026, 11, 11),
        printed_at=dt.datetime(2026, 11, 11, 11, 0, tzinfo=dt.timezone.utc),
        header={"证券市值(RMB)": format(gross, ".2f"), "证件号码": "510322199001011234"},
        holdings=[
            ParsedHolding(
                market="SZ",
                code=code,
                name=name,
                qty=qty,
                price=p,
                cost_price=p,
                market_value=gross,
            )
        ],
        cash_flows=[
            ParsedCashFlow(
                date=dt.date(2026, 5, 10),
                seq=1,
                kind=CashFlowKind.BANK_IN.value,
                raw_kind="银行转证券",
                code=None,
                name=None,
                market=None,
                qty=Decimal("0"),
                price=Decimal("0"),
                amount=Decimal("200000.00"),
                price_exec=None,
                currency_exec=None,
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("200000.00"),
                page=1,
            ),
            ParsedCashFlow(
                date=dt.date(2026, 5, 10),
                seq=2,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code=code,
                name=name,
                market="SZ",
                qty=qty,
                price=p,
                amount=amt,
                price_exec=p,
                currency_exec="CNY",
                fee=fee,
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=bal,
                page=1,
            ),
        ],
        warnings=[],
    )


def test_full_milestone1_api_flow(tmp_path: Path, monkeypatch) -> None:
    data_dir = tmp_path / "api_data"
    monkeypatch.setenv("PLUTUS_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PLUTUS_DB_PATH", str(data_dir / "plutus.db"))
    # Reset cached global engine for isolated test DB
    monkeypatch.setattr("plutus.db._engine", None)
    monkeypatch.setattr("plutus.db._engine_url", None)

    stmt_a = _fake_stmt("541100223207", "刘子渊", "002851", "麦格米特", "80.00")
    stmt_b = _fake_stmt("541070253662", "舒玉秋", "002156", "通富微电", "45.00")

    current_stmt = {"val": stmt_a}
    monkeypatch.setattr("plutus.importer.parse_statement", lambda _p: current_stmt["val"])

    with TestClient(app) as client:
        # 1. Upload & preview account A
        res_prev = client.post(
            "/api/imports",
            files={"file": ("acct_a.pdf", b"%PDF-1.4 content A", "application/pdf")},
        )
        assert res_prev.status_code == 200
        prev_data = res_prev.json()
        assert prev_data["counts"]["new_rows"] == 2
        assert prev_data["counts"]["errors"] == 0
        assert prev_data["masked_holder_name"] == "刘**"
        # ID card number is masked in API payload
        assert prev_data["header"]["证件号码"] == "5103…1234"
        token_a = prev_data["token"]

        # 2. Commit account A
        res_commit_a = client.post(f"/api/imports/{token_a}/commit")
        assert res_commit_a.status_code == 200
        commit_a = res_commit_a.json()
        assert commit_a["inserted_rows"] == 2

        # 3. Upload & commit account B
        current_stmt["val"] = stmt_b
        res_prev_b = client.post(
            "/api/imports",
            files={"file": ("acct_b.pdf", b"%PDF-1.4 content B", "application/pdf")},
        )
        assert res_prev_b.status_code == 200
        res_commit_b = client.post(f"/api/imports/{res_prev_b.json()['token']}/commit")
        assert res_commit_b.status_code == 200
        commit_b = res_commit_b.json()

        # 4. List & patch accounts
        accts = client.get("/api/accounts").json()
        assert len(accts) == 2
        acct_a_id = accts[0]["id"]
        acct_b_id = accts[1]["id"]

        res_patch = client.patch(f"/api/accounts/{acct_a_id}", json={"label": "Liu Main"})
        assert res_patch.status_code == 200
        assert res_patch.json()["label"] == "Liu Main"

        # 5. Ledger filtering: single account vs combined accounts + kind filter + CSV export
        ledger_a = client.get(f"/api/ledger?accounts={acct_a_id}").json()
        assert ledger_a["total"] == 2

        ledger_combined = client.get(f"/api/ledger?accounts={acct_a_id},{acct_b_id}&kind=BUY").json()
        assert ledger_combined["total"] == 2
        assert {item["code"] for item in ledger_combined["items"]} == {"002851", "002156"}

        csv_res = client.get(f"/api/ledger/export.csv?accounts={acct_a_id}")
        assert csv_res.status_code == 200
        assert "002851" in csv_res.text
        assert "麦格米特" in csv_res.text

        # 6. Positions / Holdings snapshots
        pos_combined = client.get(f"/api/positions?accounts={acct_a_id},{acct_b_id}").json()
        assert pos_combined["summary"]["holding_count"] == 2
        assert pos_combined["summary"]["total_market_value"] == "125000.00"
        # Sorted descending by numeric market_value (80,000 > 45,000)
        assert [p["code"] for p in pos_combined["items"]] == ["002851", "002156"]

        # 7. Batch history & Rollback
        batches = client.get("/api/imports").json()
        assert len(batches) == 2

        del_res = client.delete(f"/api/imports/{commit_b['batch_id']}")
        assert del_res.status_code == 200
        assert del_res.json()["deleted_cash_flows"] == 2

        ledger_after = client.get("/api/ledger").json()
        assert ledger_after["total"] == 2


BILLS_DIR = REPO_ROOT / "bills"
HAS_BILLS = (
    (BILLS_DIR / "liu_bill_2025.pdf").is_file()
    and (BILLS_DIR / "liu_bill_2026.pdf").is_file()
    and (BILLS_DIR / "shu_bill_2026.pdf").is_file()
)


@pytest.mark.skipif(not HAS_BILLS, reason="Private broker PDFs in bills/ not present")
def test_real_pdfs_http_upload_commit_browse_and_spa(tmp_path: Path, monkeypatch) -> None:
    data_dir = tmp_path / "e2e_data"
    repo_ocr = REPO_ROOT / "data" / "ocr_cache"
    if repo_ocr.exists():
        (data_dir / "ocr_cache").mkdir(parents=True, exist_ok=True)
        for f in repo_ocr.glob("*.json"):
            (data_dir / "ocr_cache" / f.name).symlink_to(f)

    monkeypatch.setenv("PLUTUS_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PLUTUS_DB_PATH", str(data_dir / "plutus.db"))
    monkeypatch.setattr("plutus.db._engine", None)
    monkeypatch.setattr("plutus.db._engine_url", None)

    with TestClient(app) as client:
        for fname, exp_rows, exp_holdings in [
            ("liu_bill_2025.pdf", 1276, 0),
            ("liu_bill_2026.pdf", 245, 0),
            ("shu_bill_2026.pdf", 1606, 10),
        ]:
            pdf_bytes = (BILLS_DIR / fname).read_bytes()
            prev = client.post(
                "/api/imports",
                files={"file": (fname, pdf_bytes, "application/pdf")},
            )
            assert prev.status_code == 200
            pdata = prev.json()
            assert pdata["counts"]["errors"] == 0
            assert pdata["counts"]["new_rows"] == exp_rows
            assert pdata["counts"]["holdings"] == exp_holdings

            commit = client.post(f"/api/imports/{pdata['token']}/commit")
            assert commit.status_code == 200
            assert commit.json()["inserted_rows"] == exp_rows

        # Re-uploading same PDF via HTTP produces 0 new rows
        re_prev = client.post(
            "/api/imports",
            files={"file": ("shu_bill_2026.pdf", (BILLS_DIR / "shu_bill_2026.pdf").read_bytes(), "application/pdf")},
        ).json()
        assert re_prev["duplicate_file"] is True
        assert re_prev["counts"]["new_rows"] == 0

        # Accounts, combined ledger, and Shu holdings snapshot
        accts = client.get("/api/accounts").json()
        assert len(accts) == 2
        liu_acct = next(a for a in accts if a["account_no"] == "541100223207")
        shu_acct = next(a for a in accts if a["account_no"] == "541070253662")
        assert liu_acct["cash_flow_count"] == 1276 + 245
        assert shu_acct["cash_flow_count"] == 1606

        shu_pos = client.get(f"/api/positions?accounts={shu_acct['id']}").json()
        assert shu_pos["summary"]["holding_count"] == 10
        assert shu_pos["summary"]["total_market_value"] == "863528.10"

        # SPA route serves built frontend/dist/index.html when present
        if (REPO_ROOT / "frontend" / "dist" / "index.html").is_file():
            spa_res = client.get("/ledger")
            assert spa_res.status_code == 200
            assert '<div id="root"></div>' in spa_res.text


def test_port_fallback_and_runtime_backend_metadata(tmp_path: Path, monkeypatch) -> None:
    import json
    import socket

    data_dir = tmp_path / "runtime_data"
    monkeypatch.setenv("PLUTUS_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PLUTUS_DB_PATH", str(data_dir / "plutus.db"))
    monkeypatch.setattr("plutus.db._engine", None)
    monkeypatch.setattr("plutus.db._engine_url", None)

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as occupied:
        occupied.bind(("127.0.0.1", 0))
        busy_port = occupied.getsockname()[1]
        fallback_port = find_available_port("127.0.0.1", busy_port)
        assert fallback_port > busy_port
        with pytest.raises(RuntimeError):
            find_available_port("127.0.0.1", busy_port, strict=True)

    write_runtime_backend_info("127.0.0.1", 8123)
    runtime_file = data_dir / ".backend.json"
    assert runtime_file.is_file()
    meta = json.loads(runtime_file.read_text(encoding="utf-8"))
    assert meta["url"] == "http://127.0.0.1:8123"
    clear_runtime_backend_info()
    assert not runtime_file.exists()

    with TestClient(app) as client:
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        assert health_res.headers.get("x-plutus-api") == "1"
        assert health_res.json()["service"] == "plutus"

