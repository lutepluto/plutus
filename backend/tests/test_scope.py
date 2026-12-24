from __future__ import annotations

import datetime as dt
from decimal import Decimal

from sqlmodel import Session

from plutus.analytics.lots import match_scope_lots
from plutus.analytics.metrics import compute_summary_metrics
from plutus.analytics.scope import load_scope
from plutus.db import build_sqlite_engine, init_db
from plutus.models import Account, CashFlow, CashFlowKind, ImportBatch


def test_combined_scope_never_mixes_lots_across_accounts() -> None:
    """Two accounts trading the same stock keep strictly isolated FIFO queues when combined."""
    engine = build_sqlite_engine(":memory:")
    init_db(engine)

    with Session(engine) as session:
        a1 = Account(broker="eastmoney", account_no="A1", holder_name="User A")
        a2 = Account(broker="eastmoney", account_no="A2", holder_name="User B")
        session.add(a1)
        session.add(a2)
        session.flush()
        assert a1.id is not None and a2.id is not None

        b1 = ImportBatch(
            account_id=a1.id,
            source_file="a1.pdf",
            file_sha256="sha-a1",
            period_start=dt.date(2026, 1, 1),
            period_end=dt.date(2026, 1, 31),
            parser="eastmoney_pdf",
            parser_version="1.0.0",
        )
        b2 = ImportBatch(
            account_id=a2.id,
            source_file="a2.pdf",
            file_sha256="sha-a2",
            period_start=dt.date(2026, 1, 1),
            period_end=dt.date(2026, 1, 31),
            parser="eastmoney_pdf",
            parser_version="1.0.0",
        )
        session.add(b1)
        session.add(b2)
        session.flush()
        assert b1.id is not None and b2.id is not None

        # Account 1: buy 100 @ 10.00 on Jan 1, sell 100 @ 15.00 on Jan 10 -> net +500
        session.add(
            CashFlow(
                account_id=a1.id,
                batch_id=b1.id,
                date=dt.date(2026, 1, 1),
                seq=1,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                price=Decimal("10"),
                amount=Decimal("-1000"),
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("9000"),
                fingerprint="a1-1",
            )
        )
        session.add(
            CashFlow(
                account_id=a1.id,
                batch_id=b1.id,
                date=dt.date(2026, 1, 10),
                seq=2,
                kind=CashFlowKind.SELL.value,
                raw_kind="证券卖出",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                price=Decimal("15"),
                amount=Decimal("1500"),
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("10500"),
                fingerprint="a1-2",
            )
        )

        # Account 2: buy 100 @ 20.00 on Jan 2, sell 100 @ 18.00 on Jan 5 -> net -200
        # If lots crossed accounts, A2's Jan 5 sell would wrongly consume A1's Jan 1 @ 10 lot!
        session.add(
            CashFlow(
                account_id=a2.id,
                batch_id=b2.id,
                date=dt.date(2026, 1, 2),
                seq=1,
                kind=CashFlowKind.BUY.value,
                raw_kind="证券买入",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                price=Decimal("20"),
                amount=Decimal("-2000"),
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("8000"),
                fingerprint="a2-1",
            )
        )
        session.add(
            CashFlow(
                account_id=a2.id,
                batch_id=b2.id,
                date=dt.date(2026, 1, 5),
                seq=2,
                kind=CashFlowKind.SELL.value,
                raw_kind="证券卖出",
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                price=Decimal("18"),
                amount=Decimal("1800"),
                fee=Decimal("0"),
                stamp_tax=Decimal("0"),
                transfer_fee=Decimal("0"),
                balance=Decimal("9800"),
                fingerprint="a2-2",
            )
        )
        session.commit()

        s1 = load_scope(session, [a1.id])
        s2 = load_scope(session, [a2.id])
        s_all = load_scope(session, [a1.id, a2.id])

        m1 = compute_summary_metrics(match_scope_lots(s1).round_trips)
        m2 = compute_summary_metrics(match_scope_lots(s2).round_trips)
        m_all = compute_summary_metrics(match_scope_lots(s_all).round_trips)

        assert m1["kpis"]["net_pnl"] == "500.00"
        assert m2["kpis"]["net_pnl"] == "-200.00"
        assert m_all["kpis"]["net_pnl"] == "300.00"
        assert m_all["kpis"]["win_count"] == 1
        assert m_all["kpis"]["loss_count"] == 1
        assert m_all["kpis"]["trade_count"] == 2
