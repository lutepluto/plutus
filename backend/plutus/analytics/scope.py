from __future__ import annotations

import datetime as dt
from collections import defaultdict
from dataclasses import dataclass, field

from sqlmodel import Session, select

from plutus.models import Account, CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch, OpeningLot

REPO_CODE_PREFIXES = ("204", "1318")


def is_repo_code(code: str | None) -> bool:
    return bool(code) and code.startswith(REPO_CODE_PREFIXES)


def is_repo_flow(cf: CashFlow) -> bool:
    return cf.kind in (CashFlowKind.REPO_LEND.value, CashFlowKind.REPO_RETURN.value) or is_repo_code(cf.code)


@dataclass
class AccountScopeData:
    """Resolved per-account ledger, opening lots, and latest holdings for analytics."""

    accounts: dict[int, Account] = field(default_factory=dict)
    account_ids: list[int] = field(default_factory=list)
    cash_flows_by_account: dict[int, list[CashFlow]] = field(default_factory=dict)
    opening_lots_by_account: dict[int, list[OpeningLot]] = field(default_factory=dict)
    latest_holdings_by_account: dict[int, list[HoldingSnapshot]] = field(default_factory=dict)
    earliest_date_by_account: dict[int, dt.date | None] = field(default_factory=dict)


def load_scope(session: Session, account_ids: list[int] | None = None) -> AccountScopeData:
    """Load full per-account history for the selected account IDs (or all accounts)."""
    acct_stmt = select(Account).order_by(Account.id)
    if account_ids is not None:
        acct_stmt = acct_stmt.where(Account.id.in_(account_ids))
    accounts_list = list(session.exec(acct_stmt).all())
    accounts = {a.id: a for a in accounts_list if a.id is not None}
    resolved_ids = sorted(accounts.keys())

    if not resolved_ids:
        return AccountScopeData()

    # Load all cash flows chronologically per account
    cf_rows = list(
        session.exec(
            select(CashFlow)
            .where(CashFlow.account_id.in_(resolved_ids))
            .order_by(CashFlow.date.asc(), CashFlow.seq.asc(), CashFlow.id.asc())
        ).all()
    )
    cf_by_acct: dict[int, list[CashFlow]] = {aid: [] for aid in resolved_ids}
    for cf in cf_rows:
        cf_by_acct[cf.account_id].append(cf)

    # Load opening lots per account
    lot_rows = list(
        session.exec(
            select(OpeningLot)
            .where(OpeningLot.account_id.in_(resolved_ids))
            .order_by(OpeningLot.as_of.asc(), OpeningLot.code.asc(), OpeningLot.id.asc())
        ).all()
    )
    lots_by_acct: dict[int, list[OpeningLot]] = {aid: [] for aid in resolved_ids}
    for lot in lot_rows:
        lots_by_acct[lot.account_id].append(lot)

    # Load batches to find latest holdings snapshot and earliest period_start per account
    batches = list(
        session.exec(
            select(ImportBatch)
            .where(ImportBatch.account_id.in_(resolved_ids))
            .order_by(ImportBatch.period_end.desc(), ImportBatch.id.desc())
        ).all()
    )
    latest_batch_id_by_acct: dict[int, int] = {}
    earliest_date_by_acct: dict[int, dt.date | None] = {aid: None for aid in resolved_ids}
    for b in batches:
        assert b.id is not None
        if b.account_id not in latest_batch_id_by_acct:
            latest_batch_id_by_acct[b.account_id] = b.id
        cur_earliest = earliest_date_by_acct[b.account_id]
        if cur_earliest is None or b.period_start < cur_earliest:
            earliest_date_by_acct[b.account_id] = b.period_start

    for aid in resolved_ids:
        if earliest_date_by_acct[aid] is None and cf_by_acct[aid]:
            earliest_date_by_acct[aid] = cf_by_acct[aid][0].date

    holdings_by_acct: dict[int, list[HoldingSnapshot]] = defaultdict(list)
    latest_batch_ids = list(latest_batch_id_by_acct.values())
    if latest_batch_ids:
        h_rows = list(
            session.exec(
                select(HoldingSnapshot).where(HoldingSnapshot.batch_id.in_(latest_batch_ids))
            ).all()
        )
        for h in h_rows:
            holdings_by_acct[h.account_id].append(h)

    return AccountScopeData(
        accounts=accounts,
        account_ids=resolved_ids,
        cash_flows_by_account=cf_by_acct,
        opening_lots_by_account=lots_by_acct,
        latest_holdings_by_account={aid: holdings_by_acct.get(aid, []) for aid in resolved_ids},
        earliest_date_by_account=earliest_date_by_acct,
    )
