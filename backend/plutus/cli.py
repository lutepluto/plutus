from __future__ import annotations

import argparse
import sys
from pathlib import Path

from sqlmodel import Session

from plutus.config import get_settings
from plutus.db import get_engine, init_db
from plutus.importer import commit_import, preview_import


def _cmd_import(args: argparse.Namespace) -> int:
    settings = get_settings()
    engine = get_engine()
    init_db(engine)

    exit_code = 0
    with Session(engine) as session:
        for raw_path in args.files:
            path = Path(raw_path).expanduser().resolve()
            if not path.is_file():
                print(f"[ERROR] File not found: {raw_path}", file=sys.stderr)
                exit_code = 1
                continue

            print(f"Parsing {path.name} ...", flush=True)
            preview = preview_import(session, path, source_filename=path.name, settings=settings)
            c = preview.counts
            print(
                f"  Account: {preview.account_no} | Period: {preview.period_start} -> {preview.period_end} | "
                f"Rows: {c['total_rows']} (new={c['new_rows']}, dup={c['duplicate_rows']}, invalid={c['invalid_rows']}) | "
                f"Holdings: {c['holdings']} | Errors: {c['errors']}"
            )
            for issue in preview.issues:
                tag = issue.severity.upper()
                print(f"  [{tag}] {issue.code}: {issue.message}")

            if args.dry_run:
                continue

            if c["errors"] > 0 and not args.force:
                print(f"  [SKIPPED] {path.name} has {c['errors']} validation error(s). Use --force to override.", file=sys.stderr)
                exit_code = 1
                continue

            res = commit_import(session, preview.token, allow_errors=args.force, settings=settings)
            if res.already_imported:
                print(f"  [ALREADY IMPORTED] Batch #{res.batch_id} (0 new rows, {res.duplicate_rows} duplicates)")
            else:
                print(
                    f"  [COMMITTED] Batch #{res.batch_id} -> inserted {res.inserted_rows} rows, "
                    f"skipped {res.duplicate_rows} duplicates, saved {res.holdings_saved} holdings"
                )

    return exit_code


def _cmd_prices(args: argparse.Namespace) -> int:
    if args.prices_action == "refresh":
        print("Market data refresh (AKShare) will be activated in Milestone 3.")
        return 0
    return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="plutus", description="Plutus — Personal Trading Data Platform CLI")
    parser.add_argument("--version", action="version", version="plutus 0.1.0")
    sub = parser.add_subparsers(dest="command")

    p_imp = sub.add_parser("import", help="Parse, validate, and import broker statement PDFs")
    p_imp.add_argument("files", nargs="+", help="Path(s) to statement PDF files")
    p_imp.add_argument("--dry-run", action="store_true", help="Validate and preview without committing to SQLite")
    p_imp.add_argument("--force", action="store_true", help="Commit even if validation errors are present")
    p_imp.set_defaults(func=_cmd_import)

    p_prices = sub.add_parser("prices", help="Market data cache utilities")
    p_prices_sub = p_prices.add_subparsers(dest="prices_action", required=True)
    p_refresh = p_prices_sub.add_parser("refresh", help="Refresh daily OHLCV market data cache")
    p_refresh.set_defaults(func=_cmd_prices)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not hasattr(args, "func"):
        parser.print_help()
        return 0
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
