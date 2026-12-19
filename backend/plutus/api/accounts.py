from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlmodel import Session, select

from plutus.api.deps import mask_name, mask_number
from plutus.db import get_session
from plutus.models import Account, CashFlow, ImportBatch

router = APIRouter(prefix="/api/accounts", tags=["accounts"])


class AccountPatch(BaseModel):
    label: str | None = None


def _serialize_account(
    acct: Account,
    *,
    batch_count: int = 0,
    cash_flow_count: int = 0,
    latest_period_end: str | None = None,
) -> dict[str, Any]:
    return {
        "id": acct.id,
        "broker": acct.broker,
        "account_no": acct.account_no,
        "masked_account_no": mask_number(acct.account_no),
        "holder_name": acct.holder_name,
        "masked_name": mask_name(acct.holder_name),
        "sh_holder_id": acct.sh_holder_id,
        "masked_sh_holder_id": mask_number(acct.sh_holder_id),
        "sz_holder_id": acct.sz_holder_id,
        "masked_sz_holder_id": mask_number(acct.sz_holder_id),
        "label": acct.label,
        "batch_count": batch_count,
        "cash_flow_count": cash_flow_count,
        "latest_period_end": latest_period_end,
    }


@router.get("")
def list_accounts(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    accounts = session.exec(select(Account).order_by(Account.id)).all()
    if not accounts:
        return []

    batch_stats = session.exec(
        select(
            ImportBatch.account_id,
            func.count(ImportBatch.id),
            func.max(ImportBatch.period_end),
        ).group_by(ImportBatch.account_id)
    ).all()
    batch_map = {aid: (int(cnt), str(max_end) if max_end else None) for aid, cnt, max_end in batch_stats}

    flow_stats = session.exec(
        select(CashFlow.account_id, func.count(CashFlow.id)).group_by(CashFlow.account_id)
    ).all()
    flow_map = {aid: int(cnt) for aid, cnt in flow_stats}

    result: list[dict[str, Any]] = []
    for acct in accounts:
        assert acct.id is not None
        b_cnt, max_end = batch_map.get(acct.id, (0, None))
        f_cnt = flow_map.get(acct.id, 0)
        result.append(
            _serialize_account(
                acct,
                batch_count=b_cnt,
                cash_flow_count=f_cnt,
                latest_period_end=max_end,
            )
        )
    return result


@router.patch("/{account_id}")
def update_account(
    account_id: int,
    payload: AccountPatch,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    acct = session.get(Account, account_id)
    if acct is None:
        raise HTTPException(status_code=404, detail=f"Account {account_id} not found")
    label = payload.label.strip() if payload.label else None
    acct.label = label or None
    session.add(acct)
    session.commit()
    session.refresh(acct)
    return _serialize_account(acct)
