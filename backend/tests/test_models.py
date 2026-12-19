from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from plutus.db import build_sqlite_engine, init_db
from plutus.models import Account, CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch


def test_models_roundtrip_and_uniqueness(tmp_path) -> None:
    engine = build_sqlite_engine(tmp_path / "test.db")
    init_db(engine)

    with Session(engine) as session:
        acct = Account(
            broker="eastmoney",
            account_no="541100223207",
            holder_name="刘测试",
            sh_holder_id="A123456789",
            sz_holder_id="0123456789",
        )
        session.add(acct)
        session.commit()
        session.refresh(acct)
        assert acct.id is not None

        batch = ImportBatch(
            account_id=acct.id,
            source_file="sample.pdf",
            file_sha256="a" * 64,
            period_start=date(2025, 1, 1),
            period_end=date(2025, 12, 31),
            printed_at=datetime(2026, 11, 11, 10, 0, tzinfo=timezone.utc),
            parser="eastmoney_pdf",
            parser_version="1.0.0",
        )
        session.add(batch)
        session.commit()
        session.refresh(batch)
        assert batch.id is not None

        cf = CashFlow(
            account_id=acct.id,
            batch_id=batch.id,
            date=date(2025, 12, 31),
            seq=1,
            kind=CashFlowKind.REPO_LEND,
            raw_kind="融券回购",
            code="204001",
            name="GC001",
            market="SH",
            qty=Decimal("1490"),
            price=Decimal("2.1100"),
            amount=Decimal("-149001.49"),
            price_exec=Decimal("2.1100"),
            currency_exec="CNY",
            fee=Decimal("1.49"),
            stamp_tax=Decimal("0.00"),
            transfer_fee=Decimal("0.00"),
            balance=Decimal("42.25"),
            fingerprint="fp-001",
        )
        snap = HoldingSnapshot(
            account_id=acct.id,
            batch_id=batch.id,
            as_of=date(2025, 12, 31),
            market="HK",
            code="00700",
            name="腾讯控股",
            qty=Decimal("200"),
            price=Decimal("378.400"),
            cost_price=Decimal("351.538"),
            market_value=Decimal("75680.00"),
        )
        session.add(cf)
        session.add(snap)
        session.commit()

    with Session(engine) as session:
        loaded_cf = session.exec(select(CashFlow)).one()
        assert loaded_cf.amount == Decimal("-149001.49")
        assert loaded_cf.price == Decimal("2.1100")
        assert loaded_cf.balance == Decimal("42.25")

        loaded_snap = session.exec(select(HoldingSnapshot)).one()
        assert loaded_snap.cost_price == Decimal("351.538")

        dup = CashFlow(
            account_id=loaded_cf.account_id,
            batch_id=loaded_cf.batch_id,
            date=loaded_cf.date,
            seq=2,
            kind=loaded_cf.kind,
            raw_kind=loaded_cf.raw_kind,
            code=loaded_cf.code,
            name=loaded_cf.name,
            market=loaded_cf.market,
            qty=loaded_cf.qty,
            price=loaded_cf.price,
            amount=loaded_cf.amount,
            fee=loaded_cf.fee,
            stamp_tax=loaded_cf.stamp_tax,
            transfer_fee=loaded_cf.transfer_fee,
            balance=loaded_cf.balance,
            fingerprint="fp-001",
        )
        session.add(dup)
        with pytest.raises(IntegrityError):
            session.commit()
