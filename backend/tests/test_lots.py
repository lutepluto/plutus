from __future__ import annotations

import datetime as dt
from decimal import Decimal

from plutus.analytics.lots import (
    compute_implied_opening_lots,
    match_account_lots,
    sync_implied_opening_lots,
)
from plutus.db import build_sqlite_engine, init_db
from plutus.models import Account, CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch, OpeningLot
from sqlmodel import Session


def _cf(
    *,
    account_id: int = 1,
    date: dt.date,
    seq: int,
    kind: CashFlowKind,
    code: str | None = "002851",
    name: str | None = "麦格米特",
    market: str | None = "SZ",
    qty: str = "0",
    price: str = "0",
    amount: str = "0",
    fee: str = "0",
    stamp_tax: str = "0",
    transfer_fee: str = "0",
    balance: str = "100000",
    raw_kind: str = "",
) -> CashFlow:
    return CashFlow(
        id=seq,
        account_id=account_id,
        batch_id=1,
        date=date,
        seq=seq,
        kind=kind.value,
        raw_kind=raw_kind or kind.value,
        code=code,
        name=name,
        market=market,
        qty=Decimal(qty),
        price=Decimal(price),
        amount=Decimal(amount),
        fee=Decimal(fee),
        stamp_tax=Decimal(stamp_tax),
        transfer_fee=Decimal(transfer_fee),
        balance=Decimal(balance),
        fingerprint=f"fp-{account_id}-{date}-{seq}",
    )


def test_fifo_partial_close_and_scale_in() -> None:
    """FIFO matches partial sells across multiple buy lots with pro-rated fee allocation."""
    flows = [
        # Buy 100 @ 10.00, fee 5.00 -> gross 1000, net -1005
        _cf(
            date=dt.date(2025, 12, 1),
            seq=1,
            kind=CashFlowKind.BUY,
            qty="100",
            price="10.00",
            amount="-1005.00",
            fee="5.00",
        ),
        # Scale-in: Buy 200 @ 12.00, fee 6.00 -> gross 2400, net -2406
        _cf(
            date=dt.date(2025, 12, 3),
            seq=2,
            kind=CashFlowKind.BUY,
            qty="200",
            price="12.00",
            amount="-2406.00",
            fee="6.00",
        ),
        # Sell 150 @ 15.00, fee 5.00, stamp 2.25 -> gross 2250, net +2242.75
        # Consumes 100 from lot 1 (cost 1000, buy_fee 5.00, hold 9d)
        # + 50 from lot 2 (cost 600, buy_fee 1.50, hold 7d)
        _cf(
            date=dt.date(2025, 12, 10),
            seq=3,
            kind=CashFlowKind.SELL,
            qty="150",
            price="15.00",
            amount="2242.75",
            fee="5.00",
            stamp_tax="2.25",
        ),
    ]

    res = match_account_lots(account_id=1, cash_flows=flows, opening_lots=[])
    assert len(res.round_trips) == 1
    rt = res.round_trips[0]
    assert rt.qty == Decimal("150")
    assert rt.entry_date == dt.date(2025, 12, 1)
    assert rt.exit_date == dt.date(2025, 12, 10)
    assert rt.buy_value == Decimal("1600.00")
    assert rt.sell_value == Decimal("2250.00")
    assert rt.gross_pnl == Decimal("650.00")
    # fees = 5.00 (lot1) + 1.50 (1/4 of lot2) + 5.00 + 2.25 = 13.75
    assert rt.fees == Decimal("13.75")
    assert rt.net_pnl == Decimal("636.25")
    assert rt.lot_count == 2
    assert rt.basis_estimated is False
    # Weighted holding days: (100*9 + 50*7)/150 = 1250/150 = 8.33 -> 8
    assert rt.holding_days == 8

    # Remaining open lot: 150 shares of lot 2
    assert len(res.open_lots) == 1
    assert res.open_lots[0].qty == Decimal("150")
    assert res.open_lots[0].unit_cost == Decimal("12.00")


def test_implied_opening_lots_and_manual_override() -> None:
    """Implied opening lots are inferred from holdings and sell shortfalls; manual lots take precedence."""
    flows = [
        # Sell 200 shares held before period start (no prior buy)
        _cf(
            date=dt.date(2026, 1, 10),
            seq=1,
            kind=CashFlowKind.SELL,
            code="000001",
            name="平安银行",
            qty="200",
            price="12.00",
            amount="2394.00",
            fee="5.00",
            stamp_tax="1.00",
        ),
    ]
    holdings = [
        HoldingSnapshot(
            account_id=1,
            batch_id=1,
            as_of=dt.date(2026, 1, 31),
            market="SZ",
            code="000001",
            name="平安银行",
            qty=Decimal("300"),
            price=Decimal("13.00"),
            cost_price=Decimal("10.00"),
            market_value=Decimal("3900.00"),
        )
    ]

    implied = compute_implied_opening_lots(
        account_id=1,
        cash_flows=flows,
        latest_holdings=holdings,
        earliest_date=dt.date(2026, 1, 1),
    )
    assert len(implied) == 1
    assert implied[0].code == "000001"
    # End holding 300 - net (-200) = 500 opening qty
    assert implied[0].qty == Decimal("500")
    assert implied[0].cost_price == Decimal("10.00")
    assert implied[0].source == "implied"

    # Match with implied lot -> basis_estimated = True
    res_implied = match_account_lots(account_id=1, cash_flows=flows, opening_lots=implied)
    assert len(res_implied.round_trips) == 1
    assert res_implied.round_trips[0].basis_estimated is True
    assert res_implied.round_trips[0].gross_pnl == Decimal("400.00")
    assert res_implied.round_trips[0].net_pnl == Decimal("394.00")
    assert res_implied.open_lots[0].qty == Decimal("300")

    # Match with manual override -> basis_estimated = False
    manual = OpeningLot(
        account_id=1,
        code="000001",
        name="平安银行",
        market="SZ",
        qty=Decimal("500"),
        cost_price=Decimal("9.50"),
        as_of=dt.date(2026, 1, 1),
        source="manual",
    )
    res_manual = match_account_lots(account_id=1, cash_flows=flows, opening_lots=[manual])
    assert res_manual.round_trips[0].basis_estimated is False
    assert res_manual.round_trips[0].gross_pnl == Decimal("500.00")


def test_sync_implied_opening_lots_preserves_manual() -> None:
    engine = build_sqlite_engine(":memory:")
    init_db(engine)
    with Session(engine) as session:
        acct = Account(broker="eastmoney", account_no="1001", holder_name="Test")
        session.add(acct)
        session.flush()
        assert acct.id is not None

        batch = ImportBatch(
            account_id=acct.id,
            source_file="test.pdf",
            file_sha256="sha1",
            period_start=dt.date(2026, 1, 1),
            period_end=dt.date(2026, 1, 31),
            parser="eastmoney_pdf",
            parser_version="1.0.0",
        )
        session.add(batch)
        session.flush()
        assert batch.id is not None

        session.add(
            HoldingSnapshot(
                account_id=acct.id,
                batch_id=batch.id,
                as_of=dt.date(2026, 1, 31),
                market="SZ",
                code="002851",
                name="麦格米特",
                qty=Decimal("100"),
                price=Decimal("80"),
                cost_price=Decimal("70"),
                market_value=Decimal("8000"),
            )
        )
        # Add a manual lot for 002851
        session.add(
            OpeningLot(
                account_id=acct.id,
                code="002851",
                name="麦格米特",
                market="SZ",
                qty=Decimal("100"),
                cost_price=Decimal("65"),
                as_of=dt.date(2026, 1, 1),
                source="manual",
            )
        )
        session.commit()

        lots = sync_implied_opening_lots(session, acct.id, overwrite_manual=False)
        assert len(lots) == 1
        assert lots[0].source == "manual"
        assert lots[0].cost_price == Decimal("65")

        # Overwrite manual resets to implied
        lots_reset = sync_implied_opening_lots(session, acct.id, overwrite_manual=True)
        assert len(lots_reset) == 1
        assert lots_reset[0].source == "implied"
        assert lots_reset[0].cost_price == Decimal("70")
