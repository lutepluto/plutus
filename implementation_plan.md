# Plutus — Personal Trading Data Platform (v3 — Progressive Delivery)

> **Delivery approach:** Built in **4 progressive, runnable milestones**. **Milestone 1** delivers the working portal shell with full PDF upload, parsing, validation preview, commit/rollback, account switching, and ledger/holdings browsing—so you can immediately upload your PDFs and inspect parsed data before we layer on analytics, K-line charts, and behavioral insights.
>
> **Confirmed preferences:** Per-account view by default (easy multi-account combine) · Repo (GC001/R-001) as cash management · AKShare market data & K-line charts in scope · Trade markers show `B`/`S` + executed value in execution currency (`B ¥40,115`, `B HK$70,300`).

## Goal

Turn this empty repo into a local, personal portal where you can:
1. **Import** broker statements (starting with East Money / 东方财富 `股票明细对账单` PDFs, with pluggable parsers for other brokers later).
2. **Store** them in a normalized ledger (SQLite) that de-duplicates across overlapping imports and supports multiple accounts.
3. **Browse, calculate and analyze**: round-trip P&L, win rate, holding periods, fees, reverse-repo cash income, behavioral patterns, mark-to-market equity and drawdown, and **K-line charts with your buys/sells plotted**. The goal is to inform your trading policy.

### First batch (research findings)

| File | Account | Period | Pages | Notes |
|---|---|---|---|---|
| `liu_bill_2025.pdf` | 刘子渊 · 541100223207 | 2025-01-01 → 2025-12-31 | 26 | Active A-share trading plus heavy GC001 repo |
| `liu_bill_2026.pdf` | 刘子渊 · 541100223207 | 2026-01-01 → 2026-11-11 | 6 | Liquidated in Mar–Apr 2026, balance ¥0.13 |
| `shu_bill_2026.pdf` | 舒玉秋 · 541070253662 | 2026-01-01 → 2026-11-11 | 33 | ~¥1.10M; A-shares, ETFs, 沪港通 (00700, 00981) |

Each statement has a **header** (account IDs and balances in RMB/HKD/USD), a **汇总股票资料** holdings snapshot, and a **资金流水明细** ledger:
`发生日期 | 买卖类别 | 证券代码 | 证券名称 | 成交数量 | 成交价格 | 总发生金额 | 手续费 | 印花税 | 过户费 | 资金余额` (dated only, newest first).

---

## Decisions (confirmed)

| Topic | Decision |
|---|---|
| Account scope | **Per-account view by default.** A global account picker lets you select one or several accounts (or "All") to combine; your choice is saved in the URL and localStorage. Every API takes `accounts=1,2`. |
| Repo (GC001 / R-001) | Cash management: excluded from trade stats, reported on the Cash Mgmt page as income, annualized yield and idle cash. |
| Market data | **AKShare now**: daily OHLCV for A-shares, ETFs and HK (沪港通) stocks, industry/sector, and the HKD→CNY rate, cached in SQLite. Powers K-line charts, mark-to-market equity and sector analysis. |

## User Review Required

> [!WARNING]
> **The PDFs cannot be read with normal text extraction.** Each file embeds one subset font (`Type0 / Identity-H`) with no Unicode map, so extraction yields `(cid:N)` codes. Rendered pages are clean. Apple Vision OCR reads the numbers correctly but makes some Chinese mistakes (`融劵`, `证券头入`).
>
> **Solution (hybrid glyph decoding):**
> 1. `pdfplumber` gives every glyph's **exact position and CID**, plus the table ruling lines.
> 2. Each page is rendered and OCR'd with Apple Vision through a small Swift helper (offline and free).
> 3. OCR text is aligned with the glyph sequence in each cell, and a **majority vote builds a `CID → char` map per file**, so rare OCR errors get outvoted.
> 4. All text is decoded **deterministically** from the glyph stream, then `买卖类别` is snapped to a known vocabulary.
> 5. **Validation:** running-balance chain `balance[i] = balance[i-1] + amount[i]`, fee math, and holdings reconciliation. Failures appear in the import preview.
>
> The metadata shows the files were re-saved through macOS Preview, which likely removed the font maps. If you get **original PDFs straight from 东方财富**, they may have readable text. The parser tries direct text first and only falls back to OCR decoding.

> [!IMPORTANT]
> **Opening positions:** statements start on Jan 1, so earlier holdings appear as sells without buys. *Implied opening lots* = end holdings − net in-period trades, with cost back-solved from the statement's `成本价`. You can edit them on the Positions page. Affected round-trips are tagged `basis: estimated`. (Importing liu 2025 before liu 2026 solves this automatically for the Liu account, because lots carry across batches.)

> [!NOTE]
> **Market data details:**
> - K-lines use **unadjusted (不复权) prices by default**, so your buy/sell markers sit exactly at your fill prices. A toggle switches to 前复权 (qfq) for long-range trend reading; markers are then rescaled by the adjustment factor.
> - AKShare scrapes public endpoints (mainly East Money `push2his`; I checked it is reachable from your machine and 麦格米特's 2025-12 bars match your fills). Data is cached locally and refreshed incrementally, so the portal still works offline with what is already cached. If an endpoint breaks, `pip install -U akshare` usually fixes it.
> - 沪港通 trades settle in RMB in the ledger. HK closes are in HKD and are converted with the daily HKD/CNY rate for equity valuation.
> - **Execution currency for 沪港通 fills:** the K-line markers need the HKD execution price. The statement's 成交价格 for HK rows may be the HKD price or an RMB equivalent; for example 腾讯's holdings price of `351.538` has three decimals, which suggests an RMB conversion. The parser detects which by checking the price against that day's HKD [low, high] bar. If it's RMB, the HKD price is recovered as `price ÷ HKD/CNY settlement rate`, the result is checked against the bar range, and both values are stored (`price_exec`, `currency_exec`, `price_cny`). This is verified on 舒玉秋's 00700 and 00981 fills.

## Open Questions

None. All design questions are resolved. Trade markers are labeled `B`/`S` plus the executed value in the execution currency (confirmed); see the K-line section.

---

## Architecture

```mermaid
flowchart LR
  PDF["Broker PDF"] --> UP["Upload API"]
  UP --> DET["Parser registry"]
  DET --> EM["EastMoney PDF parser: glyph geometry + Vision OCR voting"]
  EM --> VAL["Validator"]
  VAL --> PREV["Import preview"]
  PREV -->|confirm| DB[("SQLite plutus.db")]
  AK["AKShare: OHLCV, sectors, FX"] --> MD["Market data service (cache + incremental refresh)"]
  MD --> DB
  DB --> ENG["Analytics engine (pandas)"]
  ENG --> API["FastAPI /api/*"]
  API --> WEB["React dashboard + K-line charts"]
```

### Repo layout

```
plutus/
├── .gitignore                 # bills/, data/, *.db, node_modules, .venv, frontend/dist
├── README.md
├── Makefile                   # make setup / dev / start / test / import FILES=...
├── backend/
│   ├── pyproject.toml         # uv: fastapi, uvicorn, sqlmodel, pdfplumber, pypdfium2, pandas, akshare, pytest
│   ├── plutus/
│   │   ├── main.py · config.py · db.py · models.py
│   │   ├── parsers/
│   │   │   ├── base.py              # protocol, ParsedStatement, registry
│   │   │   ├── eastmoney_pdf.py
│   │   │   ├── glyphmap.py          # CID↔OCR alignment & voting
│   │   │   └── ocr/ base.py · vision.py · vision_ocr.swift
│   │   ├── importer.py              # validate, dedupe, preview, commit, rollback
│   │   ├── marketdata/
│   │   │   ├── provider.py          # MarketDataProvider protocol
│   │   │   ├── akshare_provider.py  # routes code → AKShare function
│   │   │   └── service.py           # cache in SQLite, incremental refresh, adjust factors
│   │   ├── analytics/
│   │   │   ├── scope.py             # account selection → filtered frames
│   │   │   ├── lots.py · metrics.py · costs.py · repo.py · equity.py · behavior.py · sectors.py
│   │   ├── api/  accounts.py · imports.py · ledger.py · positions.py · analytics.py · market.py
│   │   └── cli.py                   # plutus import bills/*.pdf · plutus prices refresh
│   └── tests/
└── frontend/                  # Vite + React + TS + Tailwind
    └── src/
        ├── pages/  Dashboard, Import, Ledger, Trades, Positions, Securities, SecurityDetail, Costs, CashMgmt, Behavior
        ├── components/  AccountPicker, KpiCard, EquityChart, KLineChart, DataTable, Filters
        ├── state/accountScope.ts    # URL + localStorage synced selection
        └── api/client.ts
```

---

## Proposed Changes

### Repo hygiene

#### [NEW] .gitignore
Ignores `bills/`, `data/` (DB, OCR cache, uploads), `.venv/`, `node_modules/`, `frontend/dist/`. The PDFs contain ID-card numbers and are never committed.

#### [MODIFY] README.md
Covers setup, `make dev`, the import flow, the privacy note, how to add a parser, and how to refresh market data.

---

### Data model (`backend/plutus/models.py`)

```python
class Account(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    broker: str                              # "eastmoney"
    account_no: str = Field(unique=True)     # 资金账号
    holder_name: str                         # masked in UI by default
    sh_holder_id: str | None; sz_holder_id: str | None
    label: str | None                        # user-editable, e.g. "Liu"

class ImportBatch(SQLModel, table=True):
    id; account_id; source_file; file_sha256 (unique)
    period_start: date; period_end: date; printed_at: datetime
    parser: str; parser_version: str; imported_at: datetime; header_json: str

class CashFlow(SQLModel, table=True):        # one row per 资金流水 line — source of truth
    id; account_id; batch_id; date: date; seq: int
    kind: str      # BUY, SELL, REPO_LEND, REPO_RETURN, INTEREST, BANK_IN, BANK_OUT, DIVIDEND, TAX, OTHER
    raw_kind: str
    code: str | None; name: str | None; market: str | None   # SH / SZ / HK
    qty: Decimal; price: Decimal; amount: Decimal
    price_exec: Decimal | None; currency_exec: str | None   # execution price/currency (HKD for 沪港通, else = price/CNY)
    fee: Decimal; stamp_tax: Decimal; transfer_fee: Decimal; balance: Decimal
    fingerprint: str  # unique: hash(account, date, kind, code, qty, price, amount, balance)

class HoldingSnapshot(SQLModel, table=True): # 汇总股票资料 at period_end
    id; account_id; batch_id; as_of; market; code; name; qty; price; cost_price; market_value

class OpeningLot(SQLModel, table=True):
    id; account_id; code; qty; cost_price; as_of: date; source: str   # implied | manual

class Security(SQLModel, table=True):
    code: str = Field(primary_key=True)
    name; market                             # SH / SZ / HK
    type: str                                # STOCK, ETF, REPO, HK_CONNECT
    industry: str | None                     # from AKShare (e.g. 电力设备)
    info_updated_at: datetime | None

class PriceBar(SQLModel, table=True):        # daily OHLCV cache, unadjusted
    code: str = Field(primary_key=True); date: date = Field(primary_key=True)
    open; high; low; close; volume; amount
    currency: str                            # CNY | HKD

class AdjFactor(SQLModel, table=True):       # for the qfq toggle (qfq_close / raw_close)
    code (pk); date (pk); factor: float

class FxRate(SQLModel, table=True):
    pair: str (pk); date (pk); rate: Decimal # "HKDCNY"
```

**Deduplication:** `fingerprint` includes the running balance, so identical same-day trades stay distinct while re-imports and overlapping periods are idempotent. `file_sha256` blocks importing the exact same file twice.

---

### Parsing (`backend/plutus/parsers/`)

#### [NEW] base.py — pluggable parser contract
```python
class StatementParser(Protocol):
    name: str; version: str
    def sniff(self, path: Path) -> float: ...          # confidence 0..1
    def parse(self, path: Path) -> ParsedStatement: ...

REGISTRY: list[StatementParser] = [EastMoneyPdfParser()]
```

#### [NEW] eastmoney_pdf.py + glyphmap.py
1. **Geometry:** `page.chars` (fontname, CID, x0, top) plus `page.lines/rects` → table cells. Columns are identified by their header text once decoded.
2. **Text-first:** if the text decodes cleanly (an original broker PDF), use it directly.
3. **OCR fallback:** render at 300 DPI (`pypdfium2`) → `vision_ocr` (compiled once into `data/bin/`, results cached per file and page).
4. **Alignment and voting** per cell → `(font, cid) → char` map. Glyphs below a confidence threshold become `�` and raise a warning.
5. **Normalize:** snap `买卖类别` to the vocabulary (`证券买入, 证券卖出, 融券回购, 融券购回, 利息归本, 银行转证券, 证券转银行, 红利入账, 股息红利税补缴…`; unknown → `OTHER` plus a warning). Parse values as `Decimal`, convert to chronological order with `seq`, and infer the market from the code.
6. Decode the header key/values and the holdings table.

#### [NEW] importer.py
Runs the balance-chain, trade-math and holdings-reconciliation checks, then a **preview** (new / duplicate / invalid rows) → **commit** → optional **rollback** per batch. After commit, it queues a market-data refresh for any newly seen codes.

---

### Market data (`backend/plutus/marketdata/`)

#### [NEW] akshare_provider.py — code routing
```python
def classify(code: str, market_hint: str | None) -> SecType:
    if len(code) == 5:                                  return HK_CONNECT   # 00700, 00981
    if code.startswith(("204", "1318")):                return REPO         # GC001, R-001 — no bars
    if code.startswith(("51", "56", "58", "15", "16")): return ETF          # 513010, 159325, 562880…
    return STOCK                                                            # 60/68 SH, 00/30 SZ

FETCH = {
    STOCK:      lambda c, s, e, adj: ak.stock_zh_a_hist(symbol=c, period="daily", start_date=s, end_date=e, adjust=adj),
    ETF:        lambda c, s, e, adj: ak.fund_etf_hist_em(symbol=c, period="daily", start_date=s, end_date=e, adjust=adj),
    HK_CONNECT: lambda c, s, e, adj: ak.stock_hk_hist(symbol=c, period="daily", start_date=s, end_date=e, adjust=adj),
}
# industry: ak.stock_individual_info_em(symbol) → "行业"   (A-shares; ETFs tagged by name/theme; HK → manual/"港股")
# FX: daily HKD/CNY central parity via AKShare's currency/BOC rate functions
```

#### [NEW] service.py
- `ensure_bars(code, start, end)`: fetches only the missing date ranges (from the first trade − 120 days, for chart context and MA warm-up, up to today), stores unadjusted bars, and also fetches qfq closes to compute `AdjFactor`.
- Rate-limited (about 2 requests/s) with retries. Failures are logged and shown in the UI ("prices stale for 00981"), but the portal never crashes.
- Triggers: after an import commit, the "Refresh prices" button, and `plutus prices refresh`. On app start, codes with open positions are refreshed if their data is more than a day old.

---

### Analytics (`backend/plutus/analytics/`, pandas)

`scope.py` resolves `accounts=…` into filtered frames. Every metric is computed for the selected set, so **combining is just selecting more accounts**. Lots are always matched *within* each account, so combining never mixes cost bases.

| Module | Outputs |
|---|---|
| `lots.py` | FIFO round-trips per (account, code): dates, qty, avg buy/sell, gross and net P&L incl. fees, return %, holding days, `basis_estimated` |
| `metrics.py` | Win rate, avg win/loss, payoff ratio, profit factor, expectancy, largest win/loss, max losing streak, holding-period distribution, P&L by stock / month / year |
| `costs.py` | Commission, stamp tax and transfer fee over time and by stock; fee drag (% of turnover and of gross P&L); ¥5 minimum-commission hits |
| `repo.py` | Repo pairing, income, annualized yield, capital-days deployed, idle cash |
| `equity.py` | **Mark-to-market** daily equity = cash + Σ qty × close (HK × FX); returns, cumulative return, max drawdown; deposits and withdrawals separated from P&L (time-weighted return) |
| `sectors.py` | P&L, win rate and exposure by industry |
| `behavior.py` | Overtrading, averaging down, disposition effect, churn, day-of-week P&L, concentration. **New with price data:** *exit efficiency* (where your sell price sat in that day's high–low range), *post-exit drift* (price change 5/20 days after you sold: did you sell too early?), *entry timing* (buy price vs N-day range: chasing highs or buying dips?) |

---

### API (`backend/plutus/api/`)
```
POST   /api/imports                    (multipart) → preview {token, account, period, counts, errors}
POST   /api/imports/{token}/commit  ·  GET /api/imports  ·  DELETE /api/imports/{id}
GET    /api/accounts  ·  PATCH /api/accounts/{id}
GET    /api/ledger?accounts=1,2&from=&to=&kind=&code=
GET    /api/positions?accounts=  ·  PUT /api/opening-lots
GET    /api/analytics/{summary|roundtrips|by-security|by-sector|costs|repo|equity|behavior}?accounts=&from=&to=
GET    /api/securities/{code}                         info + per-account stats
GET    /api/securities/{code}/bars?adjust=none|qfq&from=&to=
GET    /api/securities/{code}/trades?accounts=        fills + round-trips for chart overlay
POST   /api/market/refresh  {codes?: [...]}           → job status
```

---

### Frontend (`frontend/`, Vite + React + TS + Tailwind)

Libraries: **ECharts** for analytics charts, **TradingView `lightweight-charts`** (Apache-2.0, fast, built-in markers) for K-lines, **TanStack Query/Table** for data and tables.

#### Account picker (global, in the header)
```
[ 刘** (5411…3207) ▾ ]   →   ☑ 刘**   ☐ 舒**   ── [Select all]
```
- Defaults to a **single account** (the last used one, or else the first). Ticking more boxes combines them, and an "All" shortcut selects every account.
- The selection lives in the URL (`?accounts=1,2`) so views can be bookmarked, and is mirrored to localStorage.
- In combined mode, tables show an **Account** column, and the K-line markers are colored per account.

#### NEW: Security Detail page (`/securities/:code`), the K-line view
Opened from any stock name in Trades, Ledger, Positions or Securities.

```
┌──────────────────────────────────────────────────────────────────┐
│ 002851 麦格米特 · 电力设备 · [不复权|前复权] [1M 3M 6M 1Y All] [MA5/10/20] │
├──────────────────────────────────────────────────────────────────┤
│  Candlesticks (daily)                                            │
│   ▲B ¥40,115       ▼S ¥50,208        ▲ = buy (red), ▼ = sell (green) │
│   ─ ─ ─ avg-cost line while a position is open                   │
│   shaded bands = holding periods (green = winning RT, red = losing) │
├──────────────────────────────────────────────────────────────────┤
│  Volume histogram                                                │
├──────────────────────────────────────────────────────────────────┤
│ Stats: round-trips 6 · win 67% · net +¥4,812 · fees ¥231 · avg hold 3.2d │
│ Round-trip table (click a row → chart zooms to that trade)       │
│ Fill table (date, side, qty, price, fees, day range position %)  │
└──────────────────────────────────────────────────────────────────┘
```
- Colors follow the A-share convention (**red = up / buy, green = down / sell**). This can be switched in settings.
- **Marker label = `B`/`S` + executed trade value in the execution currency**: `qty × price` as a plain, comma-separated number, with no fees, no 万/亿 units and no P&L.
  - A-shares and ETFs: `B ¥40,115` (500 × 80.23).
  - 沪港通 stocks: `B HK$70,300` (200 × 351.50 HKD).
  - The hover tooltip has the full details: date, account, side, quantity, price, executed value, net cash amount from the statement (`总发生金额`, in CNY), commission, stamp tax, transfer fee, and realized P&L if the sell closed a lot.
- Several same-side fills on the same day are merged into one marker whose label shows the summed executed value; the tooltip lists each fill.
- Holding-period shading and the avg-cost line are computed from the FIFO lots, so they reflect partial exits.

#### Other pages
| Page | Contents |
|---|---|
| **Dashboard** | KPIs (net P&L, win rate, profit factor, fees, repo income, max DD), mark-to-market equity and drawdown, monthly P&L heatmap |
| **Import** | Drag-and-drop → parse progress → preview with highlighted validation failures → Commit; history with rollback |
| **Ledger** | Filterable table of all cash flows; CSV export |
| **Trades** | Round-trip table, P&L histogram, hold-days vs return scatter; each row has a mini sparkline and links to Security Detail |
| **Positions** | Current holdings marked to market (unrealized P&L), opening-lots editor |
| **Securities** | Per-stock scorecard and per-sector breakdown |
| **Costs** | Fee breakdown, fee drag, min-commission hits |
| **Cash Mgmt** | Repo income, yield, idle-cash timeline |
| **Behavior** | Pattern cards with evidence trades and a plain-language policy insight, e.g. *"Exits: on average you sold at 38% of the day's range, and prices rose a further 4.1% within 5 days. Consider staged exits."* |

The UI masks names and ID numbers by default. `make start` serves everything from FastAPI at `http://localhost:8000`. `make dev` runs Vite with hot reload and proxies to the API.

---

## Progressive Delivery Plan

Each milestone ends with a working, tested portal and a checkpoint for your review before moving to the next milestone.

### Milestone 1 — Import, Parse & Ledger Explorer *(Completed)*
**Goal:** You can start the portal (`make dev` or `make start`), drag-and-drop your 3 East Money PDFs, review parsed rows and balance-chain validation, commit them to SQLite, switch/combine accounts, and browse/filter/export the ledger and holdings snapshots.

- **Repo & Infra:** `.gitignore` (ignores `bills/`, `data/`), `README.md`, `Makefile`, `backend/` (`uv` + FastAPI + SQLModel) and `frontend/` (Vite + React + TS + Tailwind) skeletons.
- **Core DB schema:** `Account`, `ImportBatch`, `CashFlow`, `HoldingSnapshot`.
- **Parser & Importer:** Pluggable `StatementParser` registry, `EastMoneyPdfParser` (direct text first, hybrid `pdfplumber` CID geometry + Apple Vision OCR voting fallback), balance-chain + fee-math + holdings validators, dedupe (`fingerprint` + `file_sha256`), preview → commit → rollback APIs, plus CLI (`plutus import`).
- **Portal UI (M1 pages):**
  - App layout + global **Account Picker** (single account default, multi-select combine, name/ID masking).
  - **Import** page (drag-and-drop PDF, parse progress, validation & new/dup preview table with row-level error highlighting, Commit button, batch history with Rollback).
  - **Ledger** page (filter by account/date/kind/code, search, sort, CSV export).
  - **Holdings** snapshot view (inspect parsed `汇总股票资料` per batch/account).
- **M1 Exit Gate:** All 65 pages across the 3 PDFs parse with **0 balance-chain breaks**, 舒玉秋's 10 holdings reconcile, re-importing the same PDF produces 0 new rows, and UI upload → commit → browse works end-to-end.

---

### Milestone 2 — FIFO Round-Trips, Core Analytics, Costs & Cash Mgmt *(Completed)*
**Goal:** Turn raw cash flows into actionable trading performance, fee analysis, and repo yield.
- [x] `OpeningLot` model, implied opening-lot computation & import/rollback sync, CRUD + recompute API (`/api/opening-lots`), and editable UI on **Positions** page.
- [x] `scope.py`, `lots.py` (per-account FIFO matching → round-trips & open lots), `metrics.py`, `costs.py`, `repo.py`, plus `/api/analytics/{summary|roundtrips|by-security|costs|repo}`.
- [x] **Portal UI (M2 pages):** **Trades** (round-trips, P&L histogram, hold-days scatter), **Positions** (holdings + opening-lots editor), **Securities** (per-stock scorecard + top winners/losers), **Costs** (fee breakdown, fee drag, ¥5 min-commission hits), **Cash Mgmt** (GC001/R-001 income, annualized yield, idle cash timeline).
- [x] Automated backend unit/API tests (`test_lots.py`, `test_metrics.py`, `test_costs_repo.py`, `test_scope.py`, `test_analytics_api.py`) and frontend Vitest tests (>=90% per-file coverage).

---

### Milestone 3 — Market Data (AKShare), K-Line Charts & Mark-to-Market Dashboard *(Completed)*
**Goal:** Enrich trades with daily OHLCV, sectors, and FX so you can visually review entries/exits on K-line charts and track true mark-to-market equity.
- [x] `Security`, `PriceBar`, `AdjFactor`, `FxRate` tables + AKShare provider (`marketdata/provider.py`, `akshare_provider.py`, `service.py`) with incremental caching, CLI `plutus prices refresh`, and refresh status/button.
- [x] HKD execution-price recovery for 沪港通 fills (`price_exec`, `currency_exec`).
- [x] Mark-to-market daily equity curve, time-weighted return, drawdown (`analytics/equity.py`), and industry/sector breakdown (`analytics/sectors.py`), plus `/api/analytics/{equity|by-sector}`, `/api/securities/{code}[/bars|/trades]`, and `/api/market/{refresh|status}`.
- [x] **Portal UI (M3 pages):**
  - **Security Detail (`/securities/:code`)**: TradingView `lightweight-charts` K-line with `B ¥40,115` / `B HK$70,300` markers, hover details, avg-cost line, holding-period bands, `不复权`/`前复权` toggle, click-to-zoom from round-trip rows, and clickable stock links across Ledger/Trades/Positions/Securities.
  - **Dashboard (`/dashboard`)**: KPI cards, mark-to-market equity curve & drawdown (deposits/withdrawals separated), monthly P&L heatmap, sector breakdown, and Refresh Prices action.
- [x] Automated backend unit/API tests (`test_marketdata.py`, `test_equity_sectors.py`, `test_market_api.py`) and frontend Vitest tests (>=90% per-file coverage).

---

### Milestone 4 — Behavioral & Trading-Policy Analytics
**Goal:** Surface recurring trading habits to directly improve your trading policy.
- `behavior.py`: overtrading, averaging down, disposition effect, churn, day-of-week effects, position concentration, plus price-aware **exit efficiency** (sell position in daily range), **post-exit drift** (+5d/+20d), and **entry timing**.
- **Portal UI (M4 page):** **Behavior** page with pattern cards, plain-language policy insights, and clickable evidence trades linking straight to the K-line chart.

---

## Verification Plan

### Automated Tests (by milestone)
```bash
cd backend && uv run pytest -q
cd frontend && pnpm run build && pnpm run lint
```
- **M1:**
  - `test_glyphmap.py`: CID↔OCR alignment and majority voting with injected OCR errors.
  - `test_eastmoney_parser.py` (skipped without `bills/`): account numbers and periods; **0 balance-chain breaks** across all 3 PDFs; fee-math checks; known rows match rendered pages (e.g. liu 2025 `20251231 融券回购 204001 GC001 1490 2.1100 −149001.49 1.49 … 42.25`); 舒玉秋 holdings match all 10 `汇总股票资料` rows.
  - `test_importer.py`: preview/commit/rollback flow; importing the same file twice → 0 new rows.
- **M2:**
  - `test_lots.py` / `test_metrics.py` / `test_costs_repo.py`: FIFO with partial closes, scale-ins, opening lots, fee allocation, repo pairing against hand-computed fixtures.
  - `test_scope.py`: combined-account metrics equal the aggregation of per-account round-trips; lots never cross accounts.
- **M3:**
  - `test_marketdata.py`: code classification, incremental-range fetching, adjust factors with a fake provider (offline), plus an opt-in `-m network` test checking 002851 fill prices fall within daily `[low, high]`.
- **M4:**
  - `test_behavior.py`: synthetic scenarios triggering each behavioral detector.

### Manual Verification (progressive)
- **After M1:** Start portal via `make dev`, drag-and-drop all 3 PDFs in the Import page, confirm 0 validation errors in preview, commit, test single-account vs combined view in Ledger & Holdings, and test batch rollback + re-import.
- **After M2:** Spot-check round-trips (e.g. 麦格米特 002851 in Dec 2025), edit an opening lot, verify combined view sums per-account figures.
- **After M3:** Open 麦格米特 (002851) K-line (`S ¥47,820` on 2025-12-12) and 腾讯控股 (00700) K-line (`B HK$…`), toggle `前复权`, and check Dashboard mark-to-market equity against 舒玉秋's statement 总资产 (`¥1,102,491.02` on 2026-11-11).
- **After M4:** Inspect Behavior pattern cards and verify clicking an evidence trade opens the corresponding K-line chart.
- A walkthrough artifact with screenshots will be updated as each milestone completes.
