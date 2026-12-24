from __future__ import annotations

import datetime as dt
from decimal import Decimal
from pathlib import Path

from fastapi.testclient import TestClient

from plutus.main import app
from plutus.models import CashFlowKind
from plutus.parsers.base import ParsedCashFlow, ParsedHolding, ParsedStatement


def _stmt_with_trades() -> ParsedStatement:
    return ParsedStatement(
        broker="eastmoney",
        parser_name="eastmoney_pdf",
        parser_version="1.0.0",
        account_no="541100223207",
        holder_name="测试用户",
        sh_holder_id="A100",
        sz_holder_id="0100",
        period_start=dt.date(2026, 1, 1),
        period_end=dt.date(2026, 3, 31),
        printed_at=dt.datetime(2026, 3, 31, 16, 0, tzinfo=dt.timezone.utc),
        header={"证券市值(RMB)": "8000.00"},
        holdings=[
            ParsedHolding(
                market="SZ",
                code="002851",
                name="麦格米特",
                qty=Decimal("100"),
                price=Decimal("80.00"),
                cost_price=Decimal("70.00"),
                market_value=Decimal("8000.00"),
            )
        ],
        cash_flows=[
            ParsedCashFlow(
                date=dt.date(2026, 1, 5),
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
                date=dt.date(2026, 1, 6),
                seq=2,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("200"),
                price=Decimal("70.00"),
                amount=Decimal("-14005.00"),
                price_exec=Decimal("70.00"),
                currency_exec="CNY",
                fee=Decimal("5.00"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("185995.00"),
                page=1,
            ),
            ParsedCashFlow(
                date=dt.date(2026, 1, 12),
                seq=3,
                kind=CashFlowKind.SELL.value,
                raw_kind="证券卖出",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                price=Decimal("80.00"),
                amount=Decimal("7991.00"),
                price_exec=Decimal("80.00"),
                currency_exec="CNY",
                fee=Decimal("5.00"),
                stamp_tax=Decimal("4.00"),
                transfer_fee=Decimal("0"),
                balance=Decimal("193986.00"),
                page=1,
            ),
            ParsedCashFlow(
                date=dt.date(2026, 1, 12),
                seq=4,
                kind=CashFlowKind.REPO_LEND.value,
                raw_kind="融券回购",
                code="204001",
                name="GC001",
                market="SH",
                qty=Decimal("1000"),
                price=Decimal("2.0000"),
                amount=Decimal("-100001.00"),
                price_exec=None,
                currency_exec=None,
                fee=Decimal("1.00"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("93985.00"),
                page=1,
            ),
            ParsedCashFlow(
                date=dt.date(2026, 1, 13),
                seq=5,
                kind=CashFlowKind.REPO_RETURN.value,
                raw_kind="融券购回",
                code="204001",
                name="GC001",
                market="SH",
                qty=Decimal("1000"),
                price=Decimal("2.0000"),
                amount=Decimal("100005.48"),
                price_exec=None,
                currency_exec=None,
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("193990.48"),
                page=1,
            ),
        ],
        warnings=[],
    )


def test_milestone2_analytics_and_opening_lots_api(tmp_path: Path, monkeypatch) -> None:
    data_dir = tmp_path / "m2_api"
    monkeypatch.setenv("PLUTUS_DATA_DIR", str(data_dir))
    monkeypatch.setenv("PLUTUS_DB_PATH", str(data_dir / "plutus.db"))
    monkeypatch.setattr("plutus.db._engine", None)
    monkeypatch.setattr("plutus.db._engine_url", None)

    stmt = _stmt_with_trades()
    monkeypatch.setattr("plutus.importer.parse_statement", lambda _p: stmt)

    with TestClient(app) as client:
        # Import statement
        prev = client.post(
            "/api/imports",
            files={"file": ("m2.pdf", b"%PDF-1.4 m2", "application/pdf")},
        )
        assert prev.status_code == 200
        commit = client.post(f"/api/imports/{prev.json()['token']}/commit", json={"allow_errors": False})
        assert commit.status_code == 200
        aid = commit.json()["account_id"]

        # Summary
        res_sum = client.get(f"/api/analytics/summary?accounts={aid}")
        assert res_sum.status_code == 200
        k = res_sum.json()["kpis"]
        assert k["trade_count"] == 1
        assert k["win_count"] == 1
        assert k["gross_pnl"] == "1000.00"
        # buy fee pro-rated 2.50 + sell fee 5.00 + stamp 4.00 = 11.50
        assert k["total_fees"] == "11.50"
        assert k["net_pnl"] == "988.50"

        # Roundtrips
        res_rt = client.get(f"/api/analytics/roundtrips?accounts={aid}&sort_by=net_pnl&sort_dir=desc")
        assert res_rt.status_code == 200
        assert res_rt.json()["total"] == 1
        assert res_rt.json()["items"][0]["code"] == "002851"

        # By security
        res_sec = client.get(f"/api/analytics/by-security?accounts={aid}")
        assert res_sec.status_code == 200
        assert res_sec.json()["summary"]["security_count"] == 1
        assert res_sec.json()["items"][0]["open_qty"] == "100"

        # Costs
        res_cost = client.get(f"/api/analytics/costs?accounts={aid}")
        assert res_cost.status_code == 200
        assert res_cost.json()["summary"]["min_commission_hits"] == 2
        assert res_cost.json()["summary"]["repo_fees"] == "1.00"

        # Repo
        res_repo = client.get(f"/api/analytics/repo?accounts={aid}")
        assert res_repo.status_code == 200
        assert res_repo.json()["summary"]["trade_count"] == 1
        assert res_repo.json()["summary"]["net_income"] == "4.48"

        # Opening lots CRUD
        res_ol = client.get(f"/api/opening-lots?accounts={aid}")
        assert res_ol.status_code == 200
        assert res_ol.json() == []

        res_put = client.put(
            "/api/opening-lots",
            json={
                "account_id": aid,
                "code": "600519",
                "name": "贵州茅台",
                "market": "SH",
                "qty": "50",
                "cost_price": "1500.00",
                "as_of": "2026-01-01",
            },
        )
        assert res_put.status_code == 200
        lot_id = res_put.json()["id"]
        assert res_put.json()["source"] == "manual"

        res_recomp = client.post(f"/api/opening-lots/recompute?accounts={aid}")
        assert res_recomp.status_code == 200
        # Manual lot preserved
        assert len(res_recomp.json()) == 1

        res_del = client.delete(f"/api/opening-lots/{lot_id}")
        assert res_del.status_code == 200
        assert res_del.json()["deleted_id"] == lot_id
