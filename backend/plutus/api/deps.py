from __future__ import annotations

from fastapi import HTTPException


def parse_account_ids(accounts: str | None) -> list[int] | None:
    if accounts is None or not accounts.strip():
        return None
    ids: list[int] = []
    for part in accounts.split(","):
        s = part.strip()
        if not s:
            continue
        try:
            ids.append(int(s))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid account id: {s!r}") from exc
    return ids or None


def mask_name(name: str) -> str:
    s = name.strip()
    if not s:
        return "**"
    if len(s) == 1:
        return f"{s}*"
    return f"{s[0]}{'*' * max(2, len(s) - 1)}"


def mask_number(num: str | None) -> str | None:
    if not num:
        return None
    s = num.strip()
    if len(s) <= 6:
        return f"{s[:2]}…{s[-2:]}" if len(s) >= 4 else "***"
    return f"{s[:4]}…{s[-4:]}"
