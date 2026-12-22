import { afterEach, describe, expect, it, vi } from 'vitest';
import { commitImport, fetchAccounts, fetchLedger, getLedgerCsvUrl, uploadImportPreview } from './client';

function mockFetch(body: unknown, init: { status?: number; plutus?: boolean } = {}) {
  const { status = 200, plutus = true } = init;
  const fn = vi.fn().mockResolvedValue(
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

  it('encodes the token and sends allow_errors on commit', async () => {
    const fn = mockFetch({ batch_id: 1 });
    await commitImport('a/b', true);
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/imports/a%2Fb/commit');
    expect(JSON.parse(init.body as string)).toEqual({ allow_errors: true });
  });
});
