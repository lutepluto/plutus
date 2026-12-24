import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  commitImport,
  deleteImportBatch,
  deleteOpeningLot,
  fetchAccounts,
  fetchAnalyticsBySector,
  fetchAnalyticsBySecurity,
  fetchAnalyticsCosts,
  fetchAnalyticsEquity,
  fetchAnalyticsRepo,
  fetchAnalyticsRoundTrips,
  fetchAnalyticsSummary,
  fetchImportBatches,
  fetchLedger,
  fetchMarketStatus,
  fetchOpeningLots,
  fetchPositions,
  fetchSecurityBars,
  fetchSecurityDetail,
  fetchSecurityTrades,
  getLedgerCsvUrl,
  patchAccountLabel,
  recomputeOpeningLots,
  triggerMarketRefresh,
  uploadImportPreview,
  upsertOpeningLot,
} from './client';

function mockFetch(body: unknown, init: { status?: number; plutus?: boolean } = {}) {
  const { status = 200, plutus = true } = init;
  const fn = vi.fn().mockImplementation(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: plutus ? { 'x-plutus-api': '1' } : {},
      })
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('API client', () => {
  it('returns parsed JSON on success', async () => {
    const fn = mockFetch([{ id: 1 }]);
    await expect(fetchAccounts()).resolves.toEqual([{ id: 1 }]);
    expect(fn).toHaveBeenCalledWith('/api/accounts');
  });

  it('surfaces the backend detail message on errors', async () => {
    mockFetch({ detail: 'bad file' }, { status: 400 });
    await expect(fetchAccounts()).rejects.toThrow('bad file');
  });

  it('falls back to HTTP status when no detail is provided', async () => {
    mockFetch({}, { status: 500 });
    await expect(fetchAccounts()).rejects.toThrow('HTTP 500');
  });

  it('reports an unreachable backend when a foreign server answers 404', async () => {
    mockFetch({ detail: 'Not Found' }, { status: 404, plutus: false });
    await expect(fetchAccounts()).rejects.toThrow(/Cannot reach Plutus backend/);
  });

  it('keeps genuine 404s from the Plutus API', async () => {
    mockFetch({ detail: 'Account not found' }, { status: 404, plutus: true });
    await expect(fetchAccounts()).rejects.toThrow('Account not found');
  });

  it('builds ledger query strings, skipping empty params', async () => {
    const fn = mockFetch({ items: [] });
    await fetchLedger({ accounts: '1,2', kind: 'BUY', limit: 0, offset: 50 });
    const url = fn.mock.calls[0][0] as string;
    expect(url.startsWith('/api/ledger?')).toBe(true);
    const sp = new URLSearchParams(url.split('?')[1]);
    expect(sp.get('accounts')).toBe('1,2');
    expect(sp.get('kind')).toBe('BUY');
    expect(sp.get('limit')).toBe('0');
    expect(sp.get('offset')).toBe('50');
    expect(sp.has('code')).toBe(false);
  });

  it('builds the CSV export URL without pagination', () => {
    const url = getLedgerCsvUrl({ code: '600000', limit: 10, offset: 20 });
    expect(url).toBe('/api/ledger/export.csv?code=600000');
    expect(getLedgerCsvUrl({})).toBe('/api/ledger/export.csv');
  });

  it('uploads the PDF as multipart form data', async () => {
    const fn = mockFetch({ token: 't' });
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    await uploadImportPreview(file);
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/imports');
    expect(init.method).toBe('POST');
    expect((init.body as FormData).get('file')).toBeInstanceOf(File);
  });

  it('patches account labels', async () => {
    const fn = mockFetch({ id: 3 });
    await patchAccountLabel(3, 'x');
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/accounts/3');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ label: 'x' });
  });

  it('lists and deletes import batches', async () => {
    const fn = mockFetch([]);
    await fetchImportBatches();
    await fetchImportBatches('1,2');
    expect(fn.mock.calls[0][0]).toBe('/api/imports');
    expect(fn.mock.calls[1][0]).toBe('/api/imports?accounts=1%2C2');
    await deleteImportBatch(7);
    expect(fn.mock.calls[2]).toEqual(['/api/imports/7', { method: 'DELETE' }]);
  });

  it('fetches positions with optional filters', async () => {
    const fn = mockFetch({});
    await fetchPositions();
    await fetchPositions('1', 4);
    expect(fn.mock.calls[0][0]).toBe('/api/positions');
    expect(fn.mock.calls[1][0]).toBe('/api/positions?accounts=1&batch_id=4');
  });

  it('builds every ledger filter and an empty query', async () => {
    const fn = mockFetch({});
    await fetchLedger({});
    expect(fn.mock.calls[0][0]).toBe('/api/ledger');
    await fetchLedger({
      accounts: '1',
      from: '2026-01-01',
      to: '2026-02-01',
      kind: 'BUY',
      code: '600000',
      q: 'x',
      batch_id: 2,
      sort_by: 'date',
      sort_dir: 'asc',
      limit: 5,
      offset: 10,
    });
    const sp = new URLSearchParams((fn.mock.calls[1][0] as string).split('?')[1]);
    expect(Object.fromEntries(sp)).toEqual({
      accounts: '1',
      from: '2026-01-01',
      to: '2026-02-01',
      kind: 'BUY',
      code: '600000',
      q: 'x',
      batch_id: '2',
      sort_by: 'date',
      sort_dir: 'asc',
      limit: '5',
      offset: '10',
    });
  });

  it('encodes the token and sends allow_errors on commit', async () => {
    const fn = mockFetch({ batch_id: 1 });
    await commitImport('a/b', true);
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/imports/a%2Fb/commit');
    expect(JSON.parse(init.body as string)).toEqual({ allow_errors: true });
  });

  it('calls opening-lots CRUD endpoints', async () => {
    const fn = mockFetch([]);
    await fetchOpeningLots();
    await fetchOpeningLots('1,2');
    expect(fn.mock.calls[0][0]).toBe('/api/opening-lots');
    expect(fn.mock.calls[1][0]).toBe('/api/opening-lots?accounts=1%2C2');

    await upsertOpeningLot({
      account_id: 1,
      code: '002851',
      qty: '100',
      cost_price: '70',
      as_of: '2026-01-01',
    });
    expect(fn.mock.calls[2][0]).toBe('/api/opening-lots');
    expect((fn.mock.calls[2][1] as RequestInit).method).toBe('PUT');

    await deleteOpeningLot(9);
    expect(fn.mock.calls[3]).toEqual(['/api/opening-lots/9', { method: 'DELETE' }]);

    await recomputeOpeningLots();
    await recomputeOpeningLots('1', true);
    expect(fn.mock.calls[4]).toEqual(['/api/opening-lots/recompute', { method: 'POST' }]);
    expect(fn.mock.calls[5]).toEqual([
      '/api/opening-lots/recompute?accounts=1&overwrite_manual=true',
      { method: 'POST' },
    ]);
  });

  it('calls Milestone 2 analytics endpoints with filters', async () => {
    const fn = mockFetch({});
    await fetchAnalyticsSummary({});
    await fetchAnalyticsSummary({ accounts: '1', from: '2026-01-01', to: '2026-06-01' });
    await fetchAnalyticsRoundTrips({
      accounts: '1',
      code: '002851',
      sort_by: 'net_pnl',
      sort_dir: 'desc',
      limit: 50,
      offset: 0,
    });
    await fetchAnalyticsBySecurity({ accounts: '1' });
    await fetchAnalyticsCosts({ accounts: '1' });
    await fetchAnalyticsRepo({ accounts: '1' });

    expect(fn.mock.calls[0][0]).toBe('/api/analytics/summary');
    expect(fn.mock.calls[1][0]).toBe('/api/analytics/summary?accounts=1&from=2026-01-01&to=2026-06-01');
    expect(fn.mock.calls[2][0]).toBe(
      '/api/analytics/roundtrips?accounts=1&code=002851&sort_by=net_pnl&sort_dir=desc&limit=50&offset=0'
    );
    expect(fn.mock.calls[3][0]).toBe('/api/analytics/by-security?accounts=1');
    expect(fn.mock.calls[4][0]).toBe('/api/analytics/costs?accounts=1');
    expect(fn.mock.calls[5][0]).toBe('/api/analytics/repo?accounts=1');
  });

  it('calls Milestone 3 equity, sector, security, and market endpoints', async () => {
    const fn = mockFetch({});
    await fetchAnalyticsEquity({ accounts: '1' });
    await fetchAnalyticsBySector({ accounts: '1' });
    await fetchSecurityDetail('002851');
    await fetchSecurityDetail('002851', '1,2');
    await fetchSecurityBars('002851');
    await fetchSecurityBars('002851', { adjust: 'qfq', from: '2025-01-01', to: '2025-12-31' });
    await fetchSecurityTrades('002851');
    await fetchSecurityTrades('002851', { accounts: '1', adjust: 'qfq' });
    await triggerMarketRefresh();
    await triggerMarketRefresh({ codes: ['002851'], sync: true });
    await fetchMarketStatus();

    expect(fn.mock.calls[0][0]).toBe('/api/analytics/equity?accounts=1');
    expect(fn.mock.calls[1][0]).toBe('/api/analytics/by-sector?accounts=1');
    expect(fn.mock.calls[2][0]).toBe('/api/securities/002851');
    expect(fn.mock.calls[3][0]).toBe('/api/securities/002851?accounts=1%2C2');
    expect(fn.mock.calls[4][0]).toBe('/api/securities/002851/bars');
    expect(fn.mock.calls[5][0]).toBe('/api/securities/002851/bars?adjust=qfq&from=2025-01-01&to=2025-12-31');
    expect(fn.mock.calls[6][0]).toBe('/api/securities/002851/trades');
    expect(fn.mock.calls[7][0]).toBe('/api/securities/002851/trades?accounts=1&adjust=qfq');
    expect(fn.mock.calls[8][0]).toBe('/api/market/refresh');
    expect((fn.mock.calls[9][1] as RequestInit).method).toBe('POST');
    expect(fn.mock.calls[10][0]).toBe('/api/market/status');
  });
});
