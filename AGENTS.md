# AGENTS.md

Guidance for AI agents working on **Plutus**, a local, privacy-first personal trading data platform. The roadmap lives in [implementation_plan.md](implementation_plan.md) (Milestones 1–4; M1 is done).

## Layout

- `backend/` — Python 3.13, `uv`, FastAPI, SQLModel (SQLite, WAL). Package: `backend/plutus/`
  - `config.py` settings/paths, `db.py` engine, `models.py` tables
  - `parsers/` East Money PDF parser (Apple Vision OCR + CID glyph voting)
  - `importer.py` dedup, validation, preview/commit/rollback
  - `api/` routers, `main.py` app (SPA serving, `X-Plutus-Api: 1` header), `cli.py` (`plutus serve|free-port|import|prices`)
  - `analytics/`, `marketdata/` — for Milestones 2–3
  - `tests/` pytest
- `frontend/` — Vite + React 19 + TypeScript 6 + Tailwind v4, TanStack Query/Table v9, **pnpm**
- `bills/`, `data/` — private, gitignored. **Never commit them** or any personal account/ID data.

## Commands

| Task | Command |
| --- | --- |
| Install all | `make setup` |
| Dev (backend + frontend) | `make dev` (auto-picks a free backend port, writes `data/.backend.json`; Vite proxy reads it) |
| Production-like run | `make start` |
| All checks | `make test` (pytest + prettier check + eslint + vitest coverage + tsc/build) |
| Frontend tests | `pnpm --dir frontend run test` / `coverage` (HTML report in `frontend/coverage/`) |
| Import PDFs | `make import FILES='bills/*.pdf'` |

Ports are configurable via `BACKEND_HOST`, `BACKEND_PORT` (default 8000), `FRONTEND_PORT` (default 5173).

## Conventions

- **Frontend**: use `pnpm` only. Keep `typescript@^6`. Use TanStack Table v9 API (`tableFeatures`, `createColumnHelper<features, Row>()`, `useTable`, `table.FlexRender`).
- **Theming**: every UI element/chart must support Light and Dark (`dark:` classes; `.dark` on `<html>`). Charts should react to `useTheme()`.
- **Colors**: A-share convention — gains `text-rose-600 dark:text-rose-400`, losses `text-emerald-600 dark:text-emerald-400`.
- **Formatting**: Prettier config in `frontend/.prettierrc` (semi, single quotes, es5 trailing commas, width 120). Run `pnpm --dir frontend run format` after edits.
- **Money**: use `Decimal` / `ExactDecimal` columns; never floats for amounts.
- **Backend**: all API routes under `/api`; keep `/api/health` returning `{"status":"ok","service":"plutus"}`.
- **Frontend tests**: Vitest + Testing Library; every file under `frontend/src` must keep >=90% statements/branches/functions/lines coverage (enforced per file). Add tests with every frontend change; use helpers in `src/test/utils.tsx`.
- **Tests**: add/extend pytest tests with every backend change; tests run offline using cached OCR in `data/ocr_cache/`.

## Git

- Commit automatically in small, independent, reasonable commits (Conventional Commits: `feat(scope): ...`, `fix`, `chore`, `test`, `docs`).
- Each commit should leave `make test` passing.

## Gotchas

- Sandboxed environments may block `.git/index.lock` and pnpm store hardlinks; run `git add/commit` and `pnpm install/add` outside the sandbox if so.
- East Money PDFs have a bogus font ToUnicode map; decode via `parsers/glyphmap.py` + OCR, not text extraction.
- Port 8000 may be occupied on the host; never assume it, use the runtime file / `plutus free-port`.
