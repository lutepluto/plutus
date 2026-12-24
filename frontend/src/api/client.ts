export interface AccountInfo {
  id: number;
  broker: string;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_name: string;
  sh_holder_id: string | null;
  masked_sh_holder_id: string | null;
  sz_holder_id: string | null;
  masked_sz_holder_id: string | null;
  label: string | null;
  batch_count: number;
  cash_flow_count: number;
  latest_period_end: string | null;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  row_index: number | null;
}

export interface PreviewRow {
  row_index: number;
  date: string;
  seq: number;
  kind: string;
  raw_kind: string;
  code: string | null;
  name: string | null;
  market: string | null;
  qty: string;
  price: string;
  amount: string;
  price_exec: string | null;
  currency_exec: string | null;
  fee: string;
  stamp_tax: string;
  transfer_fee: string;
  balance: string;
  page: number;
  fingerprint: string;
  status: 'new' | 'duplicate' | 'invalid';
  errors: string[];
}

export interface PreviewHolding {
  market: string;
  code: string;
  name: string;
  qty: string;
  price: string;
  cost_price: string;
  market_value: string;
  net_in_period_qty: string;
  implied_opening_qty: string;
}

export interface ImportPreview {
  token: string;
  source_file: string;
  file_sha256: string;
  duplicate_file: boolean;
  existing_batch_id: number | null;
  broker: string;
  parser: string;
  parser_version: string;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  sh_holder_id: string | null;
  sz_holder_id: string | null;
  period_start: string;
  period_end: string;
  printed_at: string | null;
  header: Record<string, unknown>;
  counts: {
    total_rows: number;
    new_rows: number;
    duplicate_rows: number;
    invalid_rows: number;
    holdings: number;
    errors: number;
    warnings: number;
    clearing_adjustments: number;
  };
  issues: ValidationIssue[];
  holdings: PreviewHolding[];
  rows: PreviewRow[];
}

export interface CommitResult {
  batch_id: number;
  account_id: number;
  account_no: string;
  source_file: string;
  inserted_rows: number;
  duplicate_rows: number;
  holdings_saved: number;
  already_imported: boolean;
}

export interface ImportBatchInfo {
  id: number;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  source_file: string;
  file_sha256: string;
  period_start: string;
  period_end: string;
  printed_at: string | null;
  parser: string;
  parser_version: string;
  imported_at: string;
  cash_flow_count: number;
  holding_count: number;
  header: Record<string, unknown>;
}

export interface LedgerItem {
  id: number;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  batch_id: number;
  date: string;
  seq: number;
  kind: string;
  raw_kind: string;
  code: string | null;
  name: string | null;
  market: string | null;
  qty: string;
  price: string;
  amount: string;
  price_exec: string | null;
  currency_exec: string | null;
  fee: string;
  stamp_tax: string;
  transfer_fee: string;
  total_fee: string;
  balance: string;
}

export interface LedgerResponse {
  total: number;
  offset: number;
  limit: number;
  summary: {
    inflow: string;
    outflow: string;
    net_flow: string;
    total_fees: string;
  };
  items: LedgerItem[];
}

export interface LedgerFilterParams {
  accounts?: string;
  from?: string;
  to?: string;
  kind?: string;
  code?: string;
  q?: string;
  batch_id?: number;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface HoldingItem {
  id: number;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  batch_id: number;
  source_file: string;
  as_of: string;
  market: string;
  code: string;
  name: string;
  qty: string;
  price: string;
  cost_price: string;
  market_value: string;
  unrealized_pnl: string;
  unrealized_pct: string;
  is_repo: boolean;
}

export interface BatchSnapshotOption {
  id: number;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  source_file: string;
  period_start: string;
  period_end: string;
  printed_at: string | null;
  total_assets_rmb?: string;
  market_value_rmb?: string;
  cash_balance_rmb?: string;
}

export interface PositionsResponse {
  active_batch_ids: number[];
  batches: BatchSnapshotOption[];
  summary: {
    holding_count: number;
    total_market_value: string;
    total_unrealized_pnl: string;
  };
  items: HoldingItem[];
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const isPlutusApi = res.headers.get('x-plutus-api') === '1';
    let detail = `HTTP ${res.status}`;
    try {
      const err = (await res.json()) as { detail?: string };
      if (err.detail) detail = err.detail;
    } catch {
      // ignore JSON parse error
    }
    if (!isPlutusApi && (res.status === 404 || res.status === 502 || res.status === 503 || res.status === 504)) {
      throw new Error(
        `Cannot reach Plutus backend API (HTTP ${res.status}). Another service may be occupying port 8000, or the backend server is not running. Run "make dev" to start both servers.`
      );
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchAccounts(): Promise<AccountInfo[]> {
  const res = await fetch('/api/accounts');
  return handleResponse<AccountInfo[]>(res);
}

export async function patchAccountLabel(accountId: number, label: string | null): Promise<AccountInfo> {
  const res = await fetch(`/api/accounts/${accountId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  });
  return handleResponse<AccountInfo>(res);
}

export async function uploadImportPreview(file: File): Promise<ImportPreview> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/imports', {
    method: 'POST',
    body: form,
  });
  return handleResponse<ImportPreview>(res);
}

export async function commitImport(token: string, allowErrors = false): Promise<CommitResult> {
  const res = await fetch(`/api/imports/${encodeURIComponent(token)}/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allow_errors: allowErrors }),
  });
  return handleResponse<CommitResult>(res);
}

export async function fetchImportBatches(accounts?: string): Promise<ImportBatchInfo[]> {
  const qs = accounts ? `?accounts=${encodeURIComponent(accounts)}` : '';
  const res = await fetch(`/api/imports${qs}`);
  return handleResponse<ImportBatchInfo[]>(res);
}

export async function deleteImportBatch(batchId: number): Promise<{
  batch_id: number;
  source_file: string;
  deleted_cash_flows: number;
  deleted_holdings: number;
}> {
  const res = await fetch(`/api/imports/${batchId}`, { method: 'DELETE' });
  return handleResponse(res);
}

function buildLedgerQuery(params: LedgerFilterParams): string {
  const sp = new URLSearchParams();
  if (params.accounts) sp.set('accounts', params.accounts);
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  if (params.kind) sp.set('kind', params.kind);
  if (params.code) sp.set('code', params.code);
  if (params.q) sp.set('q', params.q);
  if (params.batch_id !== undefined) sp.set('batch_id', String(params.batch_id));
  if (params.sort_by) sp.set('sort_by', params.sort_by);
  if (params.sort_dir) sp.set('sort_dir', params.sort_dir);
  if (params.limit !== undefined) sp.set('limit', String(params.limit));
  if (params.offset !== undefined) sp.set('offset', String(params.offset));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export async function fetchLedger(params: LedgerFilterParams): Promise<LedgerResponse> {
  const res = await fetch(`/api/ledger${buildLedgerQuery(params)}`);
  return handleResponse<LedgerResponse>(res);
}

export function getLedgerCsvUrl(params: LedgerFilterParams): string {
  const { limit: _l, offset: _o, ...exportParams } = params;
  void _l;
  void _o;
  return `/api/ledger/export.csv${buildLedgerQuery(exportParams)}`;
}

export async function fetchPositions(accounts?: string, batchId?: number): Promise<PositionsResponse> {
  const sp = new URLSearchParams();
  if (accounts) sp.set('accounts', accounts);
  if (batchId !== undefined) sp.set('batch_id', String(batchId));
  const qs = sp.toString();
  const res = await fetch(`/api/positions${qs ? `?${qs}` : ''}`);
  return handleResponse<PositionsResponse>(res);
}

// --- Milestone 2: Opening Lots & Core Analytics ---

export interface OpeningLotItem {
  id: number;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  code: string;
  name: string;
  market: string;
  qty: string;
  cost_price: string;
  cost_value: string;
  as_of: string;
  source: 'implied' | 'manual';
}

export interface OpeningLotUpsertPayload {
  id?: number;
  account_id: number;
  code: string;
  name?: string | null;
  market?: string | null;
  qty: string;
  cost_price: string;
  as_of: string;
}

export interface AnalyticsFilterParams {
  accounts?: string;
  from?: string;
  to?: string;
  code?: string;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface AnalyticsSummaryKpis {
  trade_count: number;
  win_count: number;
  loss_count: number;
  breakeven_count: number;
  win_rate: string;
  gross_pnl: string;
  total_fees: string;
  net_pnl: string;
  avg_win: string;
  avg_loss: string;
  payoff_ratio: string | null;
  profit_factor: string | null;
  expectancy: string;
  largest_win: string;
  largest_loss: string;
  max_losing_streak: number;
  max_winning_streak: number;
  avg_holding_days: number;
  median_holding_days: number;
  avg_win_holding_days: number;
  avg_loss_holding_days: number;
  estimated_basis_count: number;
}

export interface PnlHistogramBucket {
  label: string;
  min: number;
  max: number;
  count: number;
  is_positive: boolean;
}

export interface HoldingDistributionBucket {
  bucket: string;
  count: number;
  net_pnl: string;
  win_rate: string;
}

export interface HoldVsReturnPoint {
  id: string;
  account_id: number;
  code: string;
  name: string;
  entry_date: string;
  exit_date: string;
  holding_days: number;
  return_pct: number;
  net_pnl: number;
  qty: number;
}

export interface PeriodPnlItem {
  period: string;
  trade_count: number;
  win_count: number;
  loss_count: number;
  win_rate: string;
  gross_pnl: string;
  fees: string;
  net_pnl: string;
}

export interface AnalyticsSummaryResponse {
  kpis: AnalyticsSummaryKpis;
  pnl_histogram: PnlHistogramBucket[];
  holding_distribution: HoldingDistributionBucket[];
  hold_vs_return: HoldVsReturnPoint[];
  by_month: PeriodPnlItem[];
  by_year: PeriodPnlItem[];
}

export interface RoundTripItem {
  id: string;
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  code: string;
  name: string;
  market: string;
  entry_date: string;
  exit_date: string;
  qty: string;
  avg_buy_price: string;
  avg_sell_price: string;
  buy_value: string;
  sell_value: string;
  gross_pnl: string;
  fees: string;
  net_pnl: string;
  return_pct: string;
  holding_days: number;
  basis_estimated: boolean;
  lot_count: number;
}

export interface RoundTripsResponse {
  total: number;
  offset: number;
  limit: number;
  items: RoundTripItem[];
}

export interface SecurityScorecardItem {
  code: string;
  name: string;
  market: string;
  trade_count: number;
  win_count: number;
  loss_count: number;
  win_rate: string;
  gross_pnl: string;
  fees: string;
  net_pnl: string;
  dividends: string;
  taxes: string;
  total_pnl: string;
  buy_value: string;
  sell_value: string;
  avg_holding_days: number;
  largest_win: string;
  largest_loss: string;
  open_qty: string;
  basis_estimated: boolean;
}

export interface BySecurityResponse {
  summary: {
    security_count: number;
    profitable_count: number;
    losing_count: number;
    total_net_pnl: string;
    total_dividends: string;
  };
  items: SecurityScorecardItem[];
}

export interface CostsResponse {
  summary: {
    total_fees: string;
    commission: string;
    stamp_tax: string;
    transfer_fee: string;
    turnover: string;
    trade_fill_count: number;
    fee_pct_of_turnover: string;
    fee_bps_of_turnover: string;
    effective_comm_rate_bps: string;
    gross_pnl: string;
    fee_pct_of_gross_pnl: string | null;
    min_commission_hits: number;
    min_commission_hit_rate: string;
    min_commission_total_fee: string;
    min_commission_avg_trade: string;
    repo_fees: string;
    repo_fee_count: number;
  };
  by_month: Array<{
    period: string;
    commission: string;
    stamp_tax: string;
    transfer_fee: string;
    total_fees: string;
    turnover: string;
    fill_count: number;
  }>;
  by_security: Array<{
    code: string;
    name: string;
    market: string;
    fill_count: number;
    commission: string;
    stamp_tax: string;
    transfer_fee: string;
    total_fees: string;
    turnover: string;
    fee_bps: string;
    min_comm_hits: number;
  }>;
}

export interface RepoPairItem {
  account_id: number;
  account_no: string;
  masked_account_no: string | null;
  holder_name: string;
  masked_holder_name: string;
  account_label: string | null;
  code: string;
  name: string;
  lend_date: string;
  return_date: string;
  principal: string;
  rate_pct: string;
  days: number;
  gross_interest: string;
  fee: string;
  net_income: string;
  unpaired: boolean;
}

export interface RepoAnalyticsResponse {
  summary: {
    trade_count: number;
    gross_interest: string;
    total_fees: string;
    net_income: string;
    interest_income: string;
    total_cash_mgmt_income: string;
    total_principal: string;
    capital_days: string;
    annualized_yield: string;
    avg_rate_pct: string;
    avg_idle_cash: string;
    avg_repo_deployed: string;
    cash_utilization_pct: string;
  };
  by_month: Array<{
    period: string;
    trade_count: number;
    principal: string;
    gross_interest: string;
    fees: string;
    net_income: string;
    annualized_yield: string;
  }>;
  idle_cash_timeline: Array<{
    date: string;
    idle_cash: string;
    repo_deployed: string;
    total_liquid: string;
  }>;
  pairs: RepoPairItem[];
}

function buildAnalyticsQuery(params: AnalyticsFilterParams): string {
  const sp = new URLSearchParams();
  if (params.accounts) sp.set('accounts', params.accounts);
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  if (params.code) sp.set('code', params.code);
  if (params.sort_by) sp.set('sort_by', params.sort_by);
  if (params.sort_dir) sp.set('sort_dir', params.sort_dir);
  if (params.limit !== undefined) sp.set('limit', String(params.limit));
  if (params.offset !== undefined) sp.set('offset', String(params.offset));
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export async function fetchOpeningLots(accounts?: string): Promise<OpeningLotItem[]> {
  const qs = accounts ? `?accounts=${encodeURIComponent(accounts)}` : '';
  const res = await fetch(`/api/opening-lots${qs}`);
  return handleResponse<OpeningLotItem[]>(res);
}

export async function upsertOpeningLot(payload: OpeningLotUpsertPayload): Promise<OpeningLotItem> {
  const res = await fetch('/api/opening-lots', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<OpeningLotItem>(res);
}

export async function deleteOpeningLot(lotId: number): Promise<{ deleted_id: number }> {
  const res = await fetch(`/api/opening-lots/${lotId}`, { method: 'DELETE' });
  return handleResponse<{ deleted_id: number }>(res);
}

export async function recomputeOpeningLots(accounts?: string, overwriteManual = false): Promise<OpeningLotItem[]> {
  const sp = new URLSearchParams();
  if (accounts) sp.set('accounts', accounts);
  if (overwriteManual) sp.set('overwrite_manual', 'true');
  const qs = sp.toString();
  const res = await fetch(`/api/opening-lots/recompute${qs ? `?${qs}` : ''}`, { method: 'POST' });
  return handleResponse<OpeningLotItem[]>(res);
}

export async function fetchAnalyticsSummary(params: AnalyticsFilterParams): Promise<AnalyticsSummaryResponse> {
  const res = await fetch(`/api/analytics/summary${buildAnalyticsQuery(params)}`);
  return handleResponse<AnalyticsSummaryResponse>(res);
}

export async function fetchAnalyticsRoundTrips(params: AnalyticsFilterParams): Promise<RoundTripsResponse> {
  const res = await fetch(`/api/analytics/roundtrips${buildAnalyticsQuery(params)}`);
  return handleResponse<RoundTripsResponse>(res);
}

export async function fetchAnalyticsBySecurity(params: AnalyticsFilterParams): Promise<BySecurityResponse> {
  const res = await fetch(`/api/analytics/by-security${buildAnalyticsQuery(params)}`);
  return handleResponse<BySecurityResponse>(res);
}

export async function fetchAnalyticsCosts(params: AnalyticsFilterParams): Promise<CostsResponse> {
  const res = await fetch(`/api/analytics/costs${buildAnalyticsQuery(params)}`);
  return handleResponse<CostsResponse>(res);
}

export async function fetchAnalyticsRepo(params: AnalyticsFilterParams): Promise<RepoAnalyticsResponse> {
  const res = await fetch(`/api/analytics/repo${buildAnalyticsQuery(params)}`);
  return handleResponse<RepoAnalyticsResponse>(res);
}
