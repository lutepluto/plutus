from __future__ import annotations

import datetime as dt
import hashlib
import json
import shutil
import uuid
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlmodel import Session, delete, select

from plutus.analytics.lots import sync_implied_opening_lots
from plutus.config import Settings, get_settings
from plutus.models import Account, CashFlow, CashFlowKind, HoldingSnapshot, ImportBatch
from plutus.parsers import parse_statement
from plutus.parsers.base import ParsedCashFlow, ParsedHolding, ParsedStatement


def _norm_dec(val: Decimal) -> str:
    normalized = val.normalize()
    # Avoid scientific notation like '1E+2' from Decimal.normalize()
    s = format(normalized, "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s or "0"


def compute_cashflow_fingerprint(account_no: str, cf: ParsedCashFlow) -> str:
    payload = "|".join(
        [
            account_no.strip(),
            cf.date.isoformat(),
            cf.kind,
            cf.raw_kind,
            (cf.code or "").strip(),
            _norm_dec(cf.qty),
            _norm_dec(cf.price),
            _norm_dec(cf.amount),
            _norm_dec(cf.balance),
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@dataclass
class ValidationIssue:
    severity: str  # "error" | "warning"
    code: str  # "balance_break" | "fee_math" | "glyph_decode" | "holdings_reconcile" | "unknown_kind"
    message: str
    row_index: int | None = None


@dataclass
class PreviewRow:
    row_index: int
    date: str
    seq: int
    kind: str
    raw_kind: str
    code: str | None
    name: str | None
    market: str | None
    qty: str
    price: str
    amount: str
    price_exec: str | None
    currency_exec: str | None
    fee: str
    stamp_tax: str
    transfer_fee: str
    balance: str
    page: int
    fingerprint: str
    status: str  # "new" | "duplicate" | "invalid"
    errors: list[str] = field(default_factory=list)


@dataclass
class PreviewHolding:
    market: str
    code: str
    name: str
    qty: str
    price: str
    cost_price: str
    market_value: str
    net_in_period_qty: str
    implied_opening_qty: str


@dataclass
class ImportPreview:
    token: str
    source_file: str
    file_sha256: str
    duplicate_file: bool
    existing_batch_id: int | None
    broker: str
    parser: str
    parser_version: str
    account_no: str
    holder_name: str
    sh_holder_id: str | None
    sz_holder_id: str | None
    period_start: str
    period_end: str
    printed_at: str | None
    header: dict[str, Any]
    counts: dict[str, int]
    issues: list[ValidationIssue]
    holdings: list[PreviewHolding]
    rows: list[PreviewRow]


@dataclass
class CommitResult:
    batch_id: int
    account_id: int
    account_no: str
    source_file: str
    inserted_rows: int
    duplicate_rows: int
    holdings_saved: int
    already_imported: bool = False


def validate_statement(stmt: ParsedStatement) -> tuple[list[ValidationIssue], dict[int, list[str]], int]:
    """
    Run glyph, balance-chain, fee-math, and holdings reconciliation checks.
    Returns (all_issues, row_errors_by_index, overnight_clearing_adjustments_count).
    """
    issues: list[ValidationIssue] = []
    row_errors: dict[int, list[str]] = defaultdict(list)

    for w in stmt.warnings:
        issues.append(ValidationIssue(severity="warning", code="parser_warning", message=w))

    flows = stmt.cash_flows

    # 1. Glyph hygiene & fee-math checks per row
    for idx, cf in enumerate(flows):
        for field_label, val in (("category", cf.raw_kind), ("code", cf.code or ""), ("name", cf.name or "")):
            if "\ufffd" in val:
                msg = f"Unresolved glyph in {field_label}: {val!r}"
                row_errors[idx].append(msg)
                issues.append(ValidationIssue(severity="error", code="glyph_decode", message=msg, row_index=idx))

        if cf.code and len(cf.code) == 6:
            if cf.kind == CashFlowKind.BUY.value:
                expected = -(cf.qty * cf.price + cf.fee + cf.stamp_tax + cf.transfer_fee)
                tol = max(Decimal("0.02"), abs(cf.qty) * Decimal("0.00005") + Decimal("0.01"))
                if abs(cf.amount - expected) > tol:
                    msg = f"Buy fee math mismatch: amount={cf.amount}, expected={expected:.2f}"
                    row_errors[idx].append(msg)
                    issues.append(ValidationIssue(severity="error", code="fee_math", message=msg, row_index=idx))
            elif cf.kind == CashFlowKind.SELL.value:
                expected = cf.qty * cf.price - cf.fee - cf.stamp_tax - cf.transfer_fee
                tol = max(Decimal("0.02"), abs(cf.qty) * Decimal("0.00005") + Decimal("0.01"))
                if abs(cf.amount - expected) > tol:
                    msg = f"Sell fee math mismatch: amount={cf.amount}, expected={expected:.2f}"
                    row_errors[idx].append(msg)
                    issues.append(ValidationIssue(severity="error", code="fee_math", message=msg, row_index=idx))

        if cf.kind == CashFlowKind.REPO_LEND.value:
            expected = -(cf.qty * Decimal("100") + cf.fee)
            if abs(cf.amount - expected) > Decimal("0.02"):
                msg = f"Repo lend math mismatch: amount={cf.amount}, expected={expected:.2f}"
                row_errors[idx].append(msg)
                issues.append(ValidationIssue(severity="error", code="fee_math", message=msg, row_index=idx))

    # 2. Running-balance chain validation
    # Intra-day transitions (excluding morning REPO_RETURN clearing boundary where East Money
    # settles HK Connect T+2 / overnight cash-sweep / clearing fees omitted from Stock Detail PDFs)
    # must satisfy balance[i] == balance[i-1] + amount[i] identically.
    clearing_adjustments = 0
    deltas: list[Decimal] = [Decimal("0")] * len(flows)
    is_clearing_boundary: list[bool] = [False] * len(flows)

    for idx in range(1, len(flows)):
        prev = flows[idx - 1]
        curr = flows[idx]
        delta = curr.balance - (prev.balance + curr.amount)
        deltas[idx] = delta
        boundary = (curr.date != prev.date) or (curr.kind == CashFlowKind.REPO_RETURN.value)
        is_clearing_boundary[idx] = boundary

    for idx in range(1, len(flows)):
        delta = deltas[idx]
        if delta == 0:
            continue
        prev = flows[idx - 1]
        curr = flows[idx]

        if not is_clearing_boundary[idx]:
            # Check if previous row was a misread balance at a clearing boundary that bounced right back
            if idx >= 1 and is_clearing_boundary[idx - 1] and deltas[idx - 1] == -delta:
                msg = (
                    f"Running balance glitch on row {idx - 1}: balance={prev.balance} "
                    f"shifted by {deltas[idx - 1]:+f} then immediately reversed"
                )
                row_errors[idx - 1].append(msg)
                issues.append(
                    ValidationIssue(severity="error", code="balance_break", message=msg, row_index=idx - 1)
                )
            else:
                expected_bal = prev.balance + curr.amount
                msg = (
                    f"Running balance break: {prev.balance} + ({curr.amount}) = {expected_bal}, "
                    f"but statement shows {curr.balance} (diff {delta:+f})"
                )
                row_errors[idx].append(msg)
                issues.append(
                    ValidationIssue(severity="error", code="balance_break", message=msg, row_index=idx)
                )
        else:
            # At an overnight/morning clearing boundary: check if next step immediately reverses it
            if idx + 1 < len(flows) and not is_clearing_boundary[idx + 1] and deltas[idx + 1] == -delta:
                # Handled when loop reaches idx + 1 so we don't double-report
                continue
            clearing_adjustments += 1

    # 3. Holdings snapshot reconciliation
    for h in stmt.holdings:
        if h.code.startswith(("204", "1318")):
            expected_mv = h.qty * Decimal("100")
            if abs(expected_mv - h.market_value) > Decimal("0.05"):
                issues.append(
                    ValidationIssue(
                        severity="error",
                        code="holdings_reconcile",
                        message=(
                            f"Repo holding {h.code} market value mismatch: "
                            f"qty={h.qty} * 100 = {expected_mv}, snapshot={h.market_value}"
                        ),
                    )
                )
        elif h.price > 0:
            expected_mv = h.qty * h.price
            tol = max(Decimal("0.10"), h.qty * Decimal("0.001"))
            if abs(expected_mv - h.market_value) > tol:
                issues.append(
                    ValidationIssue(
                        severity="error",
                        code="holdings_reconcile",
                        message=(
                            f"Holding {h.code} ({h.name}) market value mismatch: "
                            f"{h.qty} * {h.price} = {expected_mv:.2f}, snapshot={h.market_value}"
                        ),
                    )
                )

    raw_header_mv = stmt.header.get("证券市值(RMB)")
    if raw_header_mv is not None:
        try:
            header_mv = Decimal(str(raw_header_mv).replace(",", "").strip())
            sum_holdings_mv = sum((h.market_value for h in stmt.holdings), Decimal("0"))
            if abs(sum_holdings_mv - header_mv) > Decimal("0.05"):
                issues.append(
                    ValidationIssue(
                        severity="error",
                        code="holdings_reconcile",
                        message=(
                            f"Holdings total market value ({sum_holdings_mv:.2f}) does not match "
                            f"header 证券市值(RMB) ({header_mv:.2f})"
                        ),
                    )
                )
        except Exception:
            pass

    return issues, row_errors, clearing_adjustments


def _compute_net_in_period_qty(flows: list[ParsedCashFlow]) -> dict[str, Decimal]:
    net: dict[str, Decimal] = defaultdict(Decimal)
    for cf in flows:
        if not cf.code:
            continue
        if cf.kind == CashFlowKind.BUY.value or cf.raw_kind in {"新股入账", "股份转入", "红股入账", "托管转入"}:
            net[cf.code] += cf.qty
        elif cf.kind == CashFlowKind.SELL.value or cf.raw_kind in {"股份转出", "托管转出"}:
            net[cf.code] -= cf.qty
        elif cf.kind == CashFlowKind.REPO_LEND.value:
            net[cf.code] += cf.qty
        elif cf.kind == CashFlowKind.REPO_RETURN.value:
            net[cf.code] -= cf.qty
    return net


def preview_import(
    session: Session,
    pdf_path: Path,
    source_filename: str | None = None,
    settings: Settings | None = None,
) -> ImportPreview:
    cfg = settings or get_settings()
    cfg.ensure_dirs()

    file_bytes = pdf_path.read_bytes()
    file_sha256 = hashlib.sha256(file_bytes).hexdigest()
    source_name = source_filename or pdf_path.name

    # Stage uploaded copy by sha256
    staged_pdf = cfg.uploads_dir / f"{file_sha256}.pdf"
    if not staged_pdf.exists():
        shutil.copy2(pdf_path, staged_pdf)

    stmt = parse_statement(pdf_path)
    issues, row_errors, clearing_adjustments = validate_statement(stmt)

    existing_batch = session.exec(
        select(ImportBatch).where(ImportBatch.file_sha256 == file_sha256)
    ).first()
    duplicate_file = existing_batch is not None

    # Check existing fingerprints in SQLite
    fingerprints = [compute_cashflow_fingerprint(stmt.account_no, cf) for cf in stmt.cash_flows]
    existing_fps: set[str] = set()
    if fingerprints:
        # Query in chunks of 500 to stay well under SQLite bind parameter limits
        for start in range(0, len(fingerprints), 500):
            chunk = fingerprints[start : start + 500]
            found = session.exec(select(CashFlow.fingerprint).where(CashFlow.fingerprint.in_(chunk))).all()
            existing_fps.update(found)

    preview_rows: list[PreviewRow] = []
    new_count = 0
    dup_count = 0
    invalid_count = 0

    for idx, (cf, fp) in enumerate(zip(stmt.cash_flows, fingerprints, strict=True)):
        errs = row_errors.get(idx, [])
        is_dup = duplicate_file or (fp in existing_fps)
        if errs:
            status = "invalid"
            invalid_count += 1
        elif is_dup:
            status = "duplicate"
            dup_count += 1
        else:
            status = "new"
            new_count += 1

        preview_rows.append(
            PreviewRow(
                row_index=idx,
                date=cf.date.isoformat(),
                seq=cf.seq,
                kind=cf.kind,
                raw_kind=cf.raw_kind,
                code=cf.code,
                name=cf.name,
                market=cf.market,
                qty=format(cf.qty, "f"),
                price=format(cf.price, "f"),
                amount=format(cf.amount, "f"),
                price_exec=format(cf.price_exec, "f") if cf.price_exec is not None else None,
                currency_exec=cf.currency_exec,
                fee=format(cf.fee, "f"),
                stamp_tax=format(cf.stamp_tax, "f"),
                transfer_fee=format(cf.transfer_fee, "f"),
                balance=format(cf.balance, "f"),
                page=cf.page,
                fingerprint=fp,
                status=status,
                errors=errs,
            )
        )

    net_qty = _compute_net_in_period_qty(stmt.cash_flows)
    preview_holdings: list[PreviewHolding] = []
    for h in stmt.holdings:
        in_period = net_qty.get(h.code, Decimal("0"))
        implied_open = h.qty - in_period
        preview_holdings.append(
            PreviewHolding(
                market=h.market,
                code=h.code,
                name=h.name,
                qty=format(h.qty, "f"),
                price=format(h.price, "f"),
                cost_price=format(h.cost_price, "f"),
                market_value=format(h.market_value, "f"),
                net_in_period_qty=format(in_period, "f"),
                implied_opening_qty=format(implied_open, "f"),
            )
        )

    error_issues_count = sum(1 for i in issues if i.severity == "error")
    warning_issues_count = sum(1 for i in issues if i.severity == "warning")

    token = uuid.uuid4().hex
    preview = ImportPreview(
        token=token,
        source_file=source_name,
        file_sha256=file_sha256,
        duplicate_file=duplicate_file,
        existing_batch_id=existing_batch.id if existing_batch else None,
        broker=stmt.broker,
        parser=stmt.parser_name,
        parser_version=stmt.parser_version,
        account_no=stmt.account_no,
        holder_name=stmt.holder_name,
        sh_holder_id=stmt.sh_holder_id,
        sz_holder_id=stmt.sz_holder_id,
        period_start=stmt.period_start.isoformat(),
        period_end=stmt.period_end.isoformat(),
        printed_at=stmt.printed_at.isoformat() if stmt.printed_at else None,
        header=stmt.header,
        counts={
            "total_rows": len(preview_rows),
            "new_rows": new_count,
            "duplicate_rows": dup_count,
            "invalid_rows": invalid_count,
            "holdings": len(preview_holdings),
            "errors": error_issues_count,
            "warnings": warning_issues_count,
            "clearing_adjustments": clearing_adjustments,
        },
        issues=issues,
        holdings=preview_holdings,
        rows=preview_rows,
    )

    preview_file = cfg.previews_dir / f"{token}.json"
    preview_file.write_text(json.dumps(asdict(preview), ensure_ascii=False), encoding="utf-8")
    return preview


def load_preview(token: str, settings: Settings | None = None) -> ImportPreview:
    cfg = settings or get_settings()
    if not token or "/" in token or "\\" in token or ".." in token:
        raise KeyError(f"Invalid preview token: {token!r}")
    preview_file = cfg.previews_dir / f"{token}.json"
    if not preview_file.is_file():
        raise KeyError(f"Import preview not found or expired: {token}")
    raw = json.loads(preview_file.read_text(encoding="utf-8"))
    raw["issues"] = [ValidationIssue(**i) for i in raw.get("issues", [])]
    raw["holdings"] = [PreviewHolding(**h) for h in raw.get("holdings", [])]
    raw["rows"] = [PreviewRow(**r) for r in raw.get("rows", [])]
    return ImportPreview(**raw)


def commit_import(
    session: Session,
    token: str,
    allow_errors: bool = False,
    settings: Settings | None = None,
) -> CommitResult:
    cfg = settings or get_settings()
    preview = load_preview(token, cfg)

    if preview.counts["errors"] > 0 and not allow_errors:
        raise ValueError(
            f"Cannot commit import with {preview.counts['errors']} validation error(s). "
            "Resolve issues or pass allow_errors=True."
        )

    # Idempotent check if exact file_sha256 was already committed
    existing_batch = session.exec(
        select(ImportBatch).where(ImportBatch.file_sha256 == preview.file_sha256)
    ).first()
    if existing_batch is not None and existing_batch.id is not None:
        return CommitResult(
            batch_id=existing_batch.id,
            account_id=existing_batch.account_id,
            account_no=preview.account_no,
            source_file=existing_batch.source_file,
            inserted_rows=0,
            duplicate_rows=len(preview.rows),
            holdings_saved=0,
            already_imported=True,
        )

    # Upsert Account
    account = session.exec(select(Account).where(Account.account_no == preview.account_no)).first()
    if account is None:
        account = Account(
            broker=preview.broker,
            account_no=preview.account_no,
            holder_name=preview.holder_name,
            sh_holder_id=preview.sh_holder_id,
            sz_holder_id=preview.sz_holder_id,
        )
        session.add(account)
        session.flush()
    else:
        if preview.sh_holder_id and not account.sh_holder_id:
            account.sh_holder_id = preview.sh_holder_id
        if preview.sz_holder_id and not account.sz_holder_id:
            account.sz_holder_id = preview.sz_holder_id

    assert account.id is not None

    printed_at = dt.datetime.fromisoformat(preview.printed_at) if preview.printed_at else None
    if printed_at is not None and printed_at.tzinfo is None:
        printed_at = printed_at.replace(tzinfo=dt.timezone.utc)
    period_start = dt.date.fromisoformat(preview.period_start)
    period_end = dt.date.fromisoformat(preview.period_end)

    batch = ImportBatch(
        account_id=account.id,
        source_file=preview.source_file,
        file_sha256=preview.file_sha256,
        period_start=period_start,
        period_end=period_end,
        printed_at=printed_at,
        parser=preview.parser,
        parser_version=preview.parser_version,
        header_json=json.dumps(preview.header, ensure_ascii=False),
    )
    session.add(batch)
    session.flush()
    assert batch.id is not None

    # Re-verify existing fingerprints inside transaction for concurrency safety
    all_fps = [r.fingerprint for r in preview.rows]
    existing_fps: set[str] = set()
    for start in range(0, len(all_fps), 500):
        chunk = all_fps[start : start + 500]
        found = session.exec(select(CashFlow.fingerprint).where(CashFlow.fingerprint.in_(chunk))).all()
        existing_fps.update(found)

    inserted = 0
    duplicates = 0
    for r in preview.rows:
        if r.fingerprint in existing_fps:
            duplicates += 1
            continue
        existing_fps.add(r.fingerprint)
        session.add(
            CashFlow(
                account_id=account.id,
                batch_id=batch.id,
                date=dt.date.fromisoformat(r.date),
                seq=r.seq,
                kind=r.kind,
                raw_kind=r.raw_kind,
                code=r.code,
                name=r.name,
                market=r.market,
                qty=Decimal(r.qty),
                price=Decimal(r.price),
                amount=Decimal(r.amount),
                price_exec=Decimal(r.price_exec) if r.price_exec is not None else None,
                currency_exec=r.currency_exec,
                fee=Decimal(r.fee),
                stamp_tax=Decimal(r.stamp_tax),
                transfer_fee=Decimal(r.transfer_fee),
                balance=Decimal(r.balance),
                fingerprint=r.fingerprint,
            )
        )
        inserted += 1

    # Snapshot date: printed_at.date() if statement header reflects print-date holdings, else period_end
    snapshot_as_of = period_end
    for h in preview.holdings:
        session.add(
            HoldingSnapshot(
                account_id=account.id,
                batch_id=batch.id,
                as_of=snapshot_as_of,
                market=h.market,
                code=h.code,
                name=h.name,
                qty=Decimal(h.qty),
                price=Decimal(h.price),
                cost_price=Decimal(h.cost_price),
                market_value=Decimal(h.market_value),
            )
        )

    session.flush()
    sync_implied_opening_lots(session, account.id)
    from plutus.marketdata.service import MarketDataService

    MarketDataService().sync_securities_from_ledger(session)
    session.commit()

    # Clean up consumed preview file
    preview_file = cfg.previews_dir / f"{token}.json"
    preview_file.unlink(missing_ok=True)

    return CommitResult(
        batch_id=batch.id,
        account_id=account.id,
        account_no=account.account_no,
        source_file=batch.source_file,
        inserted_rows=inserted,
        duplicate_rows=duplicates,
        holdings_saved=len(preview.holdings),
        already_imported=False,
    )


def rollback_import(session: Session, batch_id: int) -> dict[str, Any]:
    batch = session.get(ImportBatch, batch_id)
    if batch is None:
        raise KeyError(f"ImportBatch {batch_id} not found")

    cf_result = session.exec(delete(CashFlow).where(CashFlow.batch_id == batch_id))
    hs_result = session.exec(delete(HoldingSnapshot).where(HoldingSnapshot.batch_id == batch_id))
    deleted_flows = cf_result.rowcount or 0
    deleted_holdings = hs_result.rowcount or 0
    source_file = batch.source_file
    account_id = batch.account_id
    session.delete(batch)
    session.flush()
    sync_implied_opening_lots(session, account_id)
    session.commit()

    return {
        "batch_id": batch_id,
        "source_file": source_file,
        "deleted_cash_flows": deleted_flows,
        "deleted_holdings": deleted_holdings,
    }
