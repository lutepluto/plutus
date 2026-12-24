from __future__ import annotations

import datetime as dt
from collections import defaultdict, deque
from dataclasses import dataclass
from decimal import Decimal

from sqlmodel import Session, delete, select

from plutus.analytics.scope import AccountScopeData, is_repo_code, is_repo_flow
from plutus.models import CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch, OpeningLot

ZERO = Decimal("0")
HUNDRED = Decimal("100")

# Share-in transfer raw_kinds that add shares to inventory without a BUY cash flow
SHARE_IN_RAW_KINDS = frozenset({"股份转入", "新股入账", "红股入账", "配股入账"})


@dataclass
class OpenLot:
    """Remaining open FIFO inventory lot for an (account, code)."""

    account_id: int
    code: str
    name: str
    market: str | None
    entry_date: dt.date
    qty: Decimal
    unit_cost: Decimal
    unit_fee: Decimal
    basis_estimated: bool = False


@dataclass
class RoundTrip:
    """A closed FIFO trade (one closing SELL matched against one or more FIFO buy lots)."""

    id: str
    account_id: int
    code: str
    name: str
    market: str | None
    entry_date: dt.date
    exit_date: dt.date
    qty: Decimal
    avg_buy_price: Decimal
    avg_sell_price: Decimal
    buy_value: Decimal
    sell_value: Decimal
    gross_pnl: Decimal
    fees: Decimal
    net_pnl: Decimal
    return_pct: Decimal
    holding_days: int
    basis_estimated: bool
    lot_count: int


@dataclass
class LotMatchResult:
    round_trips: list[RoundTrip]
    open_lots: list[OpenLot]


def _buy_gross_and_fees(cf: CashFlow) -> tuple[Decimal, Decimal]:
    fees = cf.fee + cf.stamp_tax + cf.transfer_fee
    if cf.amount < ZERO:
        gross = abs(cf.amount) - fees
        if gross > ZERO:
            return gross, fees
    return cf.qty * cf.price, fees


def _sell_gross_and_fees(cf: CashFlow) -> tuple[Decimal, Decimal]:
    fees = cf.fee + cf.stamp_tax + cf.transfer_fee
    if cf.amount > ZERO:
        gross = cf.amount + fees
        if gross > ZERO:
            return gross, fees
    return cf.qty * cf.price, fees


def compute_implied_opening_lots(
    *,
    account_id: int,
    cash_flows: list[CashFlow],
    latest_holdings: list[HoldingSnapshot],
    earliest_date: dt.date | None,
) -> list[OpeningLot]:
    """Infer opening lots from (1) latest holdings vs net in-period trades and (2) sell shortfalls."""
    non_repo_flows = [cf for cf in cash_flows if cf.code and not is_repo_flow(cf)]
    by_code: dict[str, list[CashFlow]] = defaultdict(list)
    names_by_code: dict[str, str] = {}
    markets_by_code: dict[str, str | None] = {}

    for cf in non_repo_flows:
        assert cf.code is not None
        by_code[cf.code].append(cf)
        if cf.name:
            names_by_code[cf.code] = cf.name
        if cf.market:
            markets_by_code[cf.code] = cf.market

    holdings_by_code: dict[str, HoldingSnapshot] = {}
    for h in latest_holdings:
        if not is_repo_code(h.code) and h.qty > ZERO:
            holdings_by_code[h.code] = h
            names_by_code.setdefault(h.code, h.name)
            markets_by_code.setdefault(h.code, h.market)

    all_codes = sorted(set(by_code.keys()) | set(holdings_by_code.keys()))
    as_of = earliest_date or (non_repo_flows[0].date if non_repo_flows else dt.date.today())

    implied: list[OpeningLot] = []
    for code in all_codes:
        flows = by_code.get(code, [])
        holding = holdings_by_code.get(code)

        # 1. Implied qty from holdings snapshot reconciliation
        implied_from_holding = ZERO
        if holding is not None:
            net_qty = ZERO
            buy_qty = ZERO
            sell_qty = ZERO
            buy_gross_total = ZERO
            for cf in flows:
                if cf.date > holding.as_of:
                    continue
                if cf.kind == CashFlowKind.BUY.value:
                    net_qty += cf.qty
                    buy_qty += cf.qty
                    gross, _ = _buy_gross_and_fees(cf)
                    buy_gross_total += gross
                elif cf.kind == CashFlowKind.SELL.value:
                    net_qty -= cf.qty
                    sell_qty += cf.qty
                elif cf.kind == CashFlowKind.OTHER.value and cf.raw_kind in SHARE_IN_RAW_KINDS and cf.qty > ZERO:
                    net_qty += cf.qty
            if holding.qty - net_qty > ZERO:
                implied_from_holding = holding.qty - net_qty

        # 2. Check chronological running inventory to catch sell shortfalls
        running = implied_from_holding
        min_running = running
        first_sell_price: Decimal | None = None
        for cf in flows:
            if cf.kind == CashFlowKind.BUY.value:
                running += cf.qty
            elif cf.kind == CashFlowKind.SELL.value:
                if first_sell_price is None:
                    gross, _ = _sell_gross_and_fees(cf)
                    first_sell_price = (gross / cf.qty) if cf.qty > ZERO else cf.price
                running -= cf.qty
                if running < min_running:
                    min_running = running
            elif cf.kind == CashFlowKind.OTHER.value and cf.raw_kind in SHARE_IN_RAW_KINDS and cf.qty > ZERO:
                running += cf.qty

        shortfall = -min_running if min_running < ZERO else ZERO
        total_implied_qty = implied_from_holding + shortfall
        if total_implied_qty <= ZERO:
            continue

        # Estimate cost_price: prefer back-solved from holding if possible, else holding.cost_price, else first sell price
        cost_price = ZERO
        if holding is not None:
            cost_price = holding.cost_price if holding.cost_price > ZERO else holding.price
            # If there were buys and no sells, back-solve opening cost from statement diluted cost
            buy_qty_all = sum((cf.qty for cf in flows if cf.kind == CashFlowKind.BUY.value), ZERO)
            sell_qty_all = sum((cf.qty for cf in flows if cf.kind == CashFlowKind.SELL.value), ZERO)
            if sell_qty_all == ZERO and buy_qty_all > ZERO and holding.cost_price > ZERO:
                buy_gross_all = sum(
                    (_buy_gross_and_fees(cf)[0] for cf in flows if cf.kind == CashFlowKind.BUY.value),
                    ZERO,
                )
                back_solved = (holding.qty * holding.cost_price - buy_gross_all) / total_implied_qty
                if back_solved > ZERO:
                    cost_price = back_solved.quantize(Decimal("0.0001"))
        elif first_sell_price is not None and first_sell_price > ZERO:
            cost_price = first_sell_price.quantize(Decimal("0.0001"))

        implied.append(
            OpeningLot(
                account_id=account_id,
                code=code,
                name=names_by_code.get(code),
                market=markets_by_code.get(code),
                qty=total_implied_qty,
                cost_price=cost_price,
                as_of=as_of,
                source="implied",
            )
        )

    return implied


def sync_implied_opening_lots(
    session: Session,
    account_id: int,
    *,
    overwrite_manual: bool = False,
) -> list[OpeningLot]:
    """Recompute and persist implied opening lots for an account, preserving manual lots by default."""
    cf_rows = list(
        session.exec(
            select(CashFlow)
            .where(CashFlow.account_id == account_id)
            .order_by(CashFlow.date.asc(), CashFlow.seq.asc(), CashFlow.id.asc())
        ).all()
    )
    batches = list(
        session.exec(
            select(ImportBatch)
            .where(ImportBatch.account_id == account_id)
            .order_by(ImportBatch.period_end.desc(), ImportBatch.id.desc())
        ).all()
    )
    latest_holdings: list[HoldingSnapshot] = []
    earliest_date: dt.date | None = None
    if batches:
        latest_batch = batches[0]
        assert latest_batch.id is not None
        latest_holdings = list(
            session.exec(
                select(HoldingSnapshot).where(HoldingSnapshot.batch_id == latest_batch.id)
            ).all()
        )
        earliest_date = min(b.period_start for b in batches)
    elif cf_rows:
        earliest_date = cf_rows[0].date

    if overwrite_manual:
        session.exec(delete(OpeningLot).where(OpeningLot.account_id == account_id))
        manual_codes: set[str] = set()
    else:
        session.exec(
            delete(OpeningLot).where(
                OpeningLot.account_id == account_id,
                OpeningLot.source == "implied",
            )
        )
        manual_lots = list(
            session.exec(
                select(OpeningLot).where(
                    OpeningLot.account_id == account_id,
                    OpeningLot.source == "manual",
                )
            ).all()
        )
        manual_codes = {lot.code for lot in manual_lots}

    implied = compute_implied_opening_lots(
        account_id=account_id,
        cash_flows=cf_rows,
        latest_holdings=latest_holdings,
        earliest_date=earliest_date,
    )
    for lot in implied:
        if lot.code not in manual_codes:
            session.add(lot)

    session.flush()
    return list(
        session.exec(
            select(OpeningLot)
            .where(OpeningLot.account_id == account_id)
            .order_by(OpeningLot.code.asc(), OpeningLot.as_of.asc())
        ).all()
    )


def match_account_lots(
    *,
    account_id: int,
    cash_flows: list[CashFlow],
    opening_lots: list[OpeningLot],
    latest_holdings: list[HoldingSnapshot] | None = None,
    earliest_date: dt.date | None = None,
) -> LotMatchResult:
    """Run per-account FIFO lot matching across all non-repo securities."""
    # Seed queues with persisted opening lots, or fall back to implied lots if none saved for a code
    queues: dict[str, deque[OpenLot]] = defaultdict(deque)
    seeded_codes: set[str] = set()

    for ol in sorted(opening_lots, key=lambda x: (x.as_of, x.id or 0)):
        if ol.qty <= ZERO or is_repo_code(ol.code):
            continue
        queues[ol.code].append(
            OpenLot(
                account_id=account_id,
                code=ol.code,
                name=ol.name or ol.code,
                market=ol.market,
                entry_date=ol.as_of,
                qty=ol.qty,
                unit_cost=ol.cost_price,
                unit_fee=ZERO,
                basis_estimated=(ol.source != "manual"),
            )
        )
        seeded_codes.add(ol.code)

    # Auto-seed implied lots in memory for any code not already persisted in OpeningLot
    if latest_holdings is not None:
        implied_fallback = compute_implied_opening_lots(
            account_id=account_id,
            cash_flows=cash_flows,
            latest_holdings=latest_holdings,
            earliest_date=earliest_date,
        )
        for ol in implied_fallback:
            if ol.code not in seeded_codes and ol.qty > ZERO:
                queues[ol.code].append(
                    OpenLot(
                        account_id=account_id,
                        code=ol.code,
                        name=ol.name or ol.code,
                        market=ol.market,
                        entry_date=ol.as_of,
                        qty=ol.qty,
                        unit_cost=ol.cost_price,
                        unit_fee=ZERO,
                        basis_estimated=True,
                    )
                )
                seeded_codes.add(ol.code)

    round_trips: list[RoundTrip] = []
    ordered_flows = sorted(cash_flows, key=lambda c: (c.date, c.seq, c.id or 0))

    for cf in ordered_flows:
        if not cf.code or is_repo_flow(cf):
            continue
        code = cf.code
        name = cf.name or code

        if cf.kind == CashFlowKind.BUY.value and cf.qty > ZERO:
            gross, fees = _buy_gross_and_fees(cf)
            queues[code].append(
                OpenLot(
                    account_id=account_id,
                    code=code,
                    name=name,
                    market=cf.market,
                    entry_date=cf.date,
                    qty=cf.qty,
                    unit_cost=gross / cf.qty,
                    unit_fee=fees / cf.qty,
                    basis_estimated=False,
                )
            )
        elif cf.kind == CashFlowKind.OTHER.value and cf.raw_kind in SHARE_IN_RAW_KINDS and cf.qty > ZERO:
            queues[code].append(
                OpenLot(
                    account_id=account_id,
                    code=code,
                    name=name,
                    market=cf.market,
                    entry_date=cf.date,
                    qty=cf.qty,
                    unit_cost=cf.price if cf.price > ZERO else ZERO,
                    unit_fee=ZERO,
                    basis_estimated=True,
                )
            )
        elif cf.kind == CashFlowKind.SELL.value and cf.qty > ZERO:
            sell_gross, sell_fees = _sell_gross_and_fees(cf)
            unit_sell = sell_gross / cf.qty
            remaining = cf.qty

            matched_buy_value = ZERO
            matched_buy_fees = ZERO
            weighted_days_num = ZERO
            earliest_entry: dt.date | None = None
            basis_estimated = False
            lot_count = 0

            q = queues[code]
            while remaining > ZERO and q:
                lot = q[0]
                take = min(remaining, lot.qty)
                matched_buy_value += take * lot.unit_cost
                matched_buy_fees += take * lot.unit_fee
                hold_d = max(0, (cf.date - lot.entry_date).days)
                weighted_days_num += take * Decimal(hold_d)
                if earliest_entry is None or lot.entry_date < earliest_entry:
                    earliest_entry = lot.entry_date
                if lot.basis_estimated:
                    basis_estimated = True
                lot_count += 1

                lot.qty -= take
                remaining -= take
                if lot.qty <= ZERO:
                    q.popleft()

            # Fallback if sell exceeds all available lots (e.g. manual lot deleted or insufficient)
            if remaining > ZERO:
                matched_buy_value += remaining * unit_sell
                if earliest_entry is None:
                    earliest_entry = earliest_date or cf.date
                basis_estimated = True
                lot_count += 1
                remaining = ZERO

            total_fees = matched_buy_fees + sell_fees
            gross_pnl = sell_gross - matched_buy_value
            net_pnl = gross_pnl - total_fees
            cost_basis_incl_fee = matched_buy_value + matched_buy_fees
            return_pct = (
                (net_pnl / cost_basis_incl_fee * HUNDRED) if cost_basis_incl_fee > ZERO else ZERO
            )
            avg_hold_days = int((weighted_days_num / cf.qty).to_integral_value())

            round_trips.append(
                RoundTrip(
                    id=f"{account_id}:{code}:{cf.date.isoformat()}:{cf.seq}",
                    account_id=account_id,
                    code=code,
                    name=name,
                    market=cf.market,
                    entry_date=earliest_entry or cf.date,
                    exit_date=cf.date,
                    qty=cf.qty,
                    avg_buy_price=matched_buy_value / cf.qty,
                    avg_sell_price=unit_sell,
                    buy_value=matched_buy_value,
                    sell_value=sell_gross,
                    gross_pnl=gross_pnl,
                    fees=total_fees,
                    net_pnl=net_pnl,
                    return_pct=return_pct,
                    holding_days=avg_hold_days,
                    basis_estimated=basis_estimated,
                    lot_count=lot_count,
                )
            )

    open_lots: list[OpenLot] = []
    for code in sorted(queues.keys()):
        for lot in queues[code]:
            if lot.qty > ZERO:
                open_lots.append(lot)

    return LotMatchResult(round_trips=round_trips, open_lots=open_lots)


def match_scope_lots(scope: AccountScopeData) -> LotMatchResult:
    """Match FIFO lots strictly within each account, then combine results."""
    all_rts: list[RoundTrip] = []
    all_open: list[OpenLot] = []
    for aid in scope.account_ids:
        res = match_account_lots(
            account_id=aid,
            cash_flows=scope.cash_flows_by_account.get(aid, []),
            opening_lots=scope.opening_lots_by_account.get(aid, []),
            latest_holdings=scope.latest_holdings_by_account.get(aid, []),
            earliest_date=scope.earliest_date_by_account.get(aid),
        )
        all_rts.extend(res.round_trips)
        all_open.extend(res.open_lots)

    all_rts.sort(key=lambda r: (r.exit_date, r.entry_date, r.id), reverse=True)
    return LotMatchResult(round_trips=all_rts, open_lots=all_open)


def filter_round_trips(
    round_trips: list[RoundTrip],
    *,
    from_date: dt.date | None = None,
    to_date: dt.date | None = None,
    code: str | None = None,
) -> list[RoundTrip]:
    out: list[RoundTrip] = []
    code_term = code.strip().lower() if code and code.strip() else None
    for rt in round_trips:
        if from_date is not None and rt.exit_date < from_date:
            continue
        if to_date is not None and rt.exit_date > to_date:
            continue
        if code_term is not None and code_term not in rt.code.lower() and code_term not in rt.name.lower():
            continue
        out.append(rt)
    return out
