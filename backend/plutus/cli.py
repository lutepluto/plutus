from __future__ import annotations

import argparse
import os
import socket
import sys
from pathlib import Path

from sqlmodel import Session

from plutus.config import get_settings
from plutus.db import get_engine, init_db
from plutus.importer import commit_import, preview_import


def find_available_port(host: str, preferred_port: int, *, strict: bool = False, max_tries: int = 50) -> int:
    bind_host = "127.0.0.1" if host == "localhost" else host
    for offset in range(1 if strict else max_tries):
        candidate = preferred_port + offset
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind((bind_host, candidate))
                return candidate
            except OSError:
                if strict:
                    raise RuntimeError(f"Port {candidate} on {host} is already in use.") from None
                continue
    raise RuntimeError(f"Could not find an open port starting from {preferred_port} on {host}.")


def _cmd_free_port(args: argparse.Namespace) -> int:
    try:
        port = find_available_port(args.host, args.port, strict=args.strict_port)
    except RuntimeError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1
    print(port)
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    from plutus.main import clear_runtime_backend_info, write_runtime_backend_info

    host: str = args.host
    preferred_port: int = args.port
    try:
        port = find_available_port(host, preferred_port, strict=args.strict_port)
    except RuntimeError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    if port != preferred_port:
        print(
            f"[plutus] Port {preferred_port} is in use, automatically switching backend to http://{host}:{port}",
            flush=True,
        )
    else:
        print(f"[plutus] Starting backend on http://{host}:{port}", flush=True)

    os.environ["PLUTUS_BOUND_HOST"] = host
    os.environ["PLUTUS_BOUND_PORT"] = str(port)
    write_runtime_backend_info(host, port)
    try:
        uvicorn.run(
            "plutus.main:app",
            host=host,
            port=port,
            reload=args.reload,
        )
    finally:
        clear_runtime_backend_info()
    return 0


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
                print(
                    f"  [SKIPPED] {path.name} has {c['errors']} validation error(s). Use --force to override.",
                    file=sys.stderr,
                )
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
        from plutus.marketdata.service import MarketDataService

        engine = get_engine()
        init_db(engine)
        codes = [c.strip() for c in args.codes] if args.codes else None
        service = MarketDataService()
        with Session(engine) as session:
            print("Refreshing market data via AKShare ...", flush=True)
            job = service.refresh_codes(session, codes=codes, force=args.force)
            print(
                f"  Status: {job.status} | Codes: {job.completed_codes}/{job.total_codes} | "
                f"Bars upserted: {job.bars_upserted} | FX upserted: {job.fx_upserted} | "
                f"HK prices recovered: {job.hk_prices_recovered}"
            )
            for key, err in job.errors.items():
                print(f"  [WARN] {key}: {err}", file=sys.stderr)
            return 0 if job.status == "completed" else 1
    return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="plutus", description="Plutus — Personal Trading Data Platform CLI")
    parser.add_argument("--version", action="version", version="plutus 0.1.0")
    sub = parser.add_subparsers(dest="command")

    default_host = os.environ.get("BACKEND_HOST", "127.0.0.1")
    default_port_raw = os.environ.get("BACKEND_PORT", "8000")
    default_port = int(default_port_raw) if default_port_raw.isdigit() else 8000

    p_serve = sub.add_parser("serve", help="Start the Plutus FastAPI server (auto-selects free port on conflict)")
    p_serve.add_argument("--host", default=default_host, help="Bind host (default: BACKEND_HOST or 127.0.0.1)")
    p_serve.add_argument("--port", type=int, default=default_port, help="Preferred port (default: BACKEND_PORT or 8000)")
    p_serve.add_argument("--reload", action="store_true", help="Enable auto-reload for development")
    p_serve.add_argument("--strict-port", action="store_true", help="Fail instead of picking next port if port is busy")
    p_serve.set_defaults(func=_cmd_serve)

    p_port = sub.add_parser("free-port", help="Print an available TCP port starting from --port")
    p_port.add_argument("--host", default=default_host)
    p_port.add_argument("--port", type=int, default=default_port)
    p_port.add_argument("--strict-port", action="store_true")
    p_port.set_defaults(func=_cmd_free_port)

    p_imp = sub.add_parser("import", help="Parse, validate, and import broker statement PDFs")
    p_imp.add_argument("files", nargs="+", help="Path(s) to statement PDF files")
    p_imp.add_argument("--dry-run", action="store_true", help="Validate and preview without committing to SQLite")
    p_imp.add_argument("--force", action="store_true", help="Commit even if validation errors are present")
    p_imp.set_defaults(func=_cmd_import)

    p_prices = sub.add_parser("prices", help="Market data cache utilities")
    p_prices_sub = p_prices.add_subparsers(dest="prices_action", required=True)
    p_refresh = p_prices_sub.add_parser("refresh", help="Refresh daily OHLCV market data cache")
    p_refresh.add_argument("--codes", nargs="*", default=None, help="Optional list of security codes to refresh")
    p_refresh.add_argument("--force", action="store_true", help="Re-fetch full history instead of incremental gaps")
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
