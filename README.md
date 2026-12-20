# Plutus — Personal Trading Data Platform

Plutus is a local, privacy-first personal portal for importing, storing, validating, and analyzing broker statements (starting with East Money / 东方财富 `股票明细对账单` PDFs).

## Privacy First

- All broker PDFs (`bills/`), local SQLite database (`data/plutus.db`), uploads, and OCR caches (`data/`) stay strictly on your machine and are excluded via `.gitignore`.
- Account holder names and ID numbers are masked in the UI by default, with a quick toggle when you want to verify account details.

## Quick Start

### Prerequisites
- macOS (with Xcode Command Line Tools / `swiftc` for offline Apple Vision OCR fallback)
- [`uv`](https://docs.astral.sh/uv/) (Python package & environment manager)
- Node.js 20+ and [`pnpm`](https://pnpm.io/)

### 1. Setup

```bash
make setup
```

### 2. Development Mode (Hot Reload)

Starts FastAPI (`http://127.0.0.1:8000` by default) and Vite (`http://localhost:5173`). Both servers automatically fall back to the next free port on conflict, and Vite automatically proxies `/api` to the active Plutus backend port:

```bash
make dev
# Or run in two separate terminals (Vite auto-discovers the backend port via data/.backend.json):
make backend
make frontend
```

### 3. Single-Server Mode

Builds the frontend bundle and serves both API and SPA from FastAPI (`BACKEND_PORT=8000` by default):

```bash
make start
# Or on a custom port:
make start BACKEND_PORT=8080
```

## Importing Broker Statements

### Via Web UI
1. Open the **Import** tab in the portal.
2. Drag-and-drop one or more East Money `股票明细对账单` PDFs.
3. Inspect the parsed summary, holdings snapshot, running-balance chain validation, and row-level deduplication preview.
4. Click **Commit Import** to persist to SQLite. Any batch can be rolled back from the Import History table.

### Via CLI
```bash
make import FILES="bills/*.pdf"
# or directly:
cd backend && uv run plutus import ../bills/*.pdf
```

## Market Data Refresh (Milestone 3+)

```bash
cd backend && uv run plutus prices refresh
```

## Adding a New Broker Parser

Plutus uses a pluggable `StatementParser` protocol in `backend/plutus/parsers/base.py`:
1. Implement `sniff(path: Path) -> float` (returning confidence `0.0..1.0`) and `parse(path: Path) -> ParsedStatement`.
2. Register your parser instance in `REGISTRY` in `backend/plutus/parsers/__init__.py`.
3. Every downstream step—balance-chain validation, fingerprint deduplication, preview/commit/rollback, ledger exploration, and analytics—works automatically.

## Testing & Verification

```bash
make test
```
