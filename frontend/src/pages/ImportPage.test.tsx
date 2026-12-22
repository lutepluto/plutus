import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitResult, ImportBatchInfo, ImportPreview, PreviewRow } from '../api/client';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';
import { ImportPage } from './ImportPage';

function makeBatch(overrides: Partial<ImportBatchInfo> = {}): ImportBatchInfo {
  return {
    id: 7,
    account_id: 1,
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    account_label: null,
    source_file: 'jan.pdf',
    file_sha256: 'abcdef0123456789abcdef',
    period_start: '2026-01-01',
    period_end: '2026-01-31',
    printed_at: null,
    parser: 'eastmoney',
    parser_version: '1',
    imported_at: '2026-02-01T00:00:00',
    cash_flow_count: 1234,
    holding_count: 3,
    header: {},
    ...overrides,
  };
}

function makeRow(overrides: Partial<PreviewRow> = {}): PreviewRow {
  return {
    row_index: 0,
    date: '2026-01-05',
    seq: 1,
    kind: 'buy',
    raw_kind: '证券买入',
    code: '600000',
    name: 'PFBank',
    market: 'SH',
    qty: '100',
    price: '10',
    amount: '-1000',
    price_exec: null,
    currency_exec: null,
    fee: '5',
    stamp_tax: '0',
    transfer_fee: '0.1',
    balance: '9000',
    page: 1,
    fingerprint: 'fp0',
    status: 'new',
    errors: [],
    ...overrides,
  };
}

function makePreview(overrides: Partial<ImportPreview> = {}): ImportPreview {
  return {
    token: 'tok1',
    source_file: 'a.pdf',
    file_sha256: 'sha',
    duplicate_file: false,
    existing_batch_id: null,
    broker: 'eastmoney',
    parser: 'eastmoney',
    parser_version: '2',
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    sh_holder_id: null,
    sz_holder_id: null,
    period_start: '2026-01-01',
    period_end: '2026-01-31',
    printed_at: null,
    header: {},
    counts: {
      total_rows: 1,
      new_rows: 1,
      duplicate_rows: 0,
      invalid_rows: 0,
      holdings: 0,
      errors: 0,
      warnings: 0,
      clearing_adjustments: 0,
    },
    issues: [],
    holdings: [],
    rows: [makeRow()],
    ...overrides,
  };
}

function makeCommit(overrides: Partial<CommitResult> = {}): CommitResult {
  return {
    batch_id: 9,
    account_id: 1,
    account_no: '1234567890',
    source_file: 'a.pdf',
    inserted_rows: 1200,
    duplicate_rows: 3,
    holdings_saved: 2,
    already_imported: false,
    ...overrides,
  };
}

function pdf(name: string) {
  return new File(['x'], name, { type: 'application/pdf' });
}

function fileInput(container: HTMLElement) {
  return container.querySelector('input[type="file"]') as HTMLInputElement;
}

function upload(container: HTMLElement, files: File[]) {
  fireEvent.change(fileInput(container), { target: { files } });
}

const baseRoutes = () => ({
  'GET /api/accounts': [makeAccount()],
  'GET /api/imports': [],
});

describe('ImportPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows loading then empty history', async () => {
    mockApi(baseRoutes());
    renderWithProviders(<ImportPage />);
    expect(screen.getByText('Loading import batches…')).toBeInTheDocument();
    expect(await screen.findByText(/No statements imported yet/)).toBeInTheDocument();
    expect(screen.getByText('Import History (0)')).toBeInTheDocument();
  });

  it('lists batches with masked and unmasked account labels', async () => {
    mockApi({ ...baseRoutes(), 'GET /api/imports': [makeBatch(), makeBatch({ id: 8, account_label: 'Main' })] });
    const first = renderWithProviders(<ImportPage />);
    expect(await screen.findByText('#7')).toBeInTheDocument();
    expect(screen.getByText('A** (12****90)')).toBeInTheDocument();
    expect(screen.getByText('Main (12****90)')).toBeInTheDocument();
    expect(screen.getAllByText('1,234').length).toBe(2);
    expect(screen.getAllByText('abcdef0123…').length).toBe(2);
    first.unmount();

    localStorage.setItem('plutus.privacyMasked', 'false');
    renderWithProviders(<ImportPage />);
    expect(await screen.findByText('Alice Wong (1234567890)')).toBeInTheDocument();
  });

  it('rolls back a batch after confirmation and skips when cancelled', async () => {
    const fetchMock = mockApi({
      ...baseRoutes(),
      'GET /api/imports': [makeBatch()],
      'DELETE /api/imports/7': { batch_id: 7, source_file: 'jan.pdf', deleted_cash_flows: 1, deleted_holdings: 1 },
    });
    renderWithProviders(<ImportPage />);
    const btn = await screen.findByRole('button', { name: /Rollback/ });

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(btn);
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('Roll back Batch #7 (jan.pdf)'));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    confirmSpy.mockReturnValueOnce(true);
    fireEvent.click(btn);
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true));
  });

  it('shows an error when rollback fails', async () => {
    mockApi({
      ...baseRoutes(),
      'GET /api/imports': [makeBatch()],
      'DELETE /api/imports/7': apiError(404, 'Batch gone'),
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderWithProviders(<ImportPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Rollback/ }));
    expect(await screen.findByText('Batch gone')).toBeInTheDocument();
    // dismiss
    const alertBox = screen.getByText('Batch gone').closest('div')!.parentElement!;
    fireEvent.click(within(alertBox).getByRole('button'));
    expect(screen.queryByText('Batch gone')).not.toBeInTheDocument();
  });

  it('rejects non-PDF files', async () => {
    mockApi(baseRoutes());
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [new File(['x'], 'notes.txt', { type: 'text/plain' })]);
    expect(await screen.findByText(/Please drop or select one or more PDF/)).toBeInTheDocument();
  });

  it('ignores an empty file selection and opens picker on click', async () => {
    mockApi(baseRoutes());
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, []);
    expect(screen.queryByText(/Please drop/)).not.toBeInTheDocument();
    const clickSpy = vi.spyOn(fileInput(container), 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByText(/Drag & drop statement PDF/));
    expect(clickSpy).toHaveBeenCalled();
  });

  it('handles drag and drop with files and empty drops', async () => {
    mockApi({ ...baseRoutes(), 'POST /api/imports': makePreview() });
    renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    const zone = screen.getByText(/Drag & drop statement PDF/).closest('div[class*="border-dashed"]')!;
    fireEvent.dragOver(zone);
    expect(zone.className).toContain('border-sky-500');
    fireEvent.dragLeave(zone);
    expect(zone.className).not.toContain('border-sky-500');

    fireEvent.drop(zone, { dataTransfer: { files: [] } });
    expect(screen.queryByText('Preview: a.pdf')).not.toBeInTheDocument();

    fireEvent.drop(zone, { dataTransfer: { files: [pdf('a.pdf')] } });
    expect(await screen.findByText('Preview: a.pdf')).toBeInTheDocument();
  });

  it('renders a clean preview and commits it', async () => {
    const preview = makePreview({
      header: { '总资产(RMB)': '1000.5', '证券市值(RMB)': '500', '资金余额(RMB)': '500.5' },
      counts: { ...makePreview().counts, holdings: 2 },
      holdings: [
        {
          market: 'SH',
          code: '600000',
          name: 'PFBank',
          qty: '100',
          price: '10',
          cost_price: '9.5',
          market_value: '1000',
          net_in_period_qty: '100',
          implied_opening_qty: '0',
        },
        {
          market: 'SZ',
          code: '000001',
          name: 'PingAn',
          qty: '0',
          price: '0',
          cost_price: '0',
          market_value: '0',
          net_in_period_qty: '0',
          implied_opening_qty: '0',
        },
      ],
      rows: [
        makeRow(),
        makeRow({
          row_index: 1,
          status: 'duplicate',
          code: null,
          name: null,
          qty: '0',
          price: '0',
          fee: '0',
          stamp_tax: '0',
          transfer_fee: '0',
          amount: '100',
        }),
      ],
    });
    let committed = false;
    const fetchMock = mockApi({
      ...baseRoutes(),
      'POST /api/imports/tok1/commit': () => {
        committed = true;
        return makeCommit();
      },
      'POST /api/imports': preview,
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);

    expect(await screen.findByText('Preview: a.pdf')).toBeInTheDocument();
    expect(screen.getByText('A** · 12****90')).toBeInTheDocument();
    expect(screen.getByText(/Header Total Assets: ¥1,000.50/)).toBeInTheDocument();
    expect(screen.getByText(/Header Market Value/)).toBeInTheDocument();
    expect(screen.getByText(/Header Cash/)).toBeInTheDocument();
    expect(screen.getByText(/Validation passed/)).toBeInTheDocument();
    expect(screen.getByText(/Holdings Snapshot \(汇总股票资料 · 2\)/)).toBeInTheDocument();
    expect(screen.getByText('NEW')).toBeInTheDocument();
    expect(screen.getByText('DUP')).toBeInTheDocument();

    // filters
    fireEvent.click(screen.getByRole('button', { name: 'Duplicates (0)' }));
    expect(screen.queryByText('NEW')).not.toBeInTheDocument();
    expect(screen.getByText('DUP')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^New \(/ }));
    expect(screen.getByText('NEW')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^All \(/ }));

    fireEvent.click(screen.getByRole('button', { name: /Commit Import \(1 rows\)/ }));
    expect(await screen.findByText(/as Batch #9: inserted/)).toBeInTheDocument();
    expect(screen.getByText('1,200')).toBeInTheDocument();
    expect(committed).toBe(true);
    await waitFor(() => expect(screen.queryByText('Preview: a.pdf')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalled();
  });

  it('shows unmasked holder in preview', async () => {
    localStorage.setItem('plutus.privacyMasked', 'false');
    mockApi({ ...baseRoutes(), 'POST /api/imports': makePreview() });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    expect(await screen.findByText('Alice Wong · 1234567890')).toBeInTheDocument();
  });

  it('falls back to account_no when masked number is absent', async () => {
    mockApi({ ...baseRoutes(), 'POST /api/imports': makePreview({ masked_account_no: null }) });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    expect(await screen.findByText('A** · 1234567890')).toBeInTheDocument();
  });

  it('shows invalid rows, issues, and blocks commit when errors exist; discards', async () => {
    const preview = makePreview({
      counts: { ...makePreview().counts, errors: 1, warnings: 1, invalid_rows: 1, total_rows: 2 },
      issues: [
        { severity: 'error', code: 'x', message: 'Balance break', row_index: 1 },
        { severity: 'warning', code: 'y', message: 'General warning', row_index: null },
      ],
      rows: [makeRow(), makeRow({ row_index: 1, status: 'invalid', errors: ['bad', 'worse'] })],
    });
    mockApi({ ...baseRoutes(), 'POST /api/imports': preview });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);

    expect(await screen.findByText('Validation Issues (2)')).toBeInTheDocument();
    expect(screen.getByText('Row #2: Balance break')).toBeInTheDocument();
    expect(screen.getByText('General warning')).toBeInTheDocument();
    // default filter is invalid
    expect(screen.getByText('ERROR')).toHaveAttribute('title', 'bad; worse');
    expect(screen.queryByText('NEW')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Commit Import/ })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Discard Preview' }));
    expect(screen.queryByText('Preview: a.pdf')).not.toBeInTheDocument();
  });

  it('confirms a duplicate file and reports already imported', async () => {
    mockApi({
      ...baseRoutes(),
      'POST /api/imports/tok1/commit': makeCommit({ already_imported: true, batch_id: 4, duplicate_rows: 1500 }),
      'POST /api/imports': makePreview({ duplicate_file: true, existing_batch_id: 4 }),
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    expect(await screen.findByText(/already imported in Batch #4\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirm \(0 New Rows\)/ }));
    expect(await screen.findByText(/was already imported in Batch #4 \(0 new rows,/)).toBeInTheDocument();
  });

  it('surfaces commit errors', async () => {
    mockApi({
      ...baseRoutes(),
      'POST /api/imports/tok1/commit': apiError(409, 'Commit conflict'),
      'POST /api/imports': makePreview(),
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    fireEvent.click(await screen.findByRole('button', { name: /Commit Import/ }));
    expect(await screen.findByText('Commit conflict')).toBeInTheDocument();
    expect(screen.getByText('Preview: a.pdf')).toBeInTheDocument();
  });

  it('handles multiple files: partial failure, tabs, commit all ready', async () => {
    let n = 0;
    mockApi({
      ...baseRoutes(),
      'POST /api/imports/tok1/commit': makeCommit({ source_file: 'a.pdf', batch_id: 1 }),
      'POST /api/imports/tok2/commit': makeCommit({ source_file: 'b.pdf', batch_id: 2 }),
      'POST /api/imports/tok3/commit': makeCommit({ source_file: 'c.pdf', batch_id: 3 }),
      'POST /api/imports': () => {
        n += 1;
        if (n === 1) return makePreview({ token: 'tok1', source_file: 'a.pdf' });
        if (n === 2) return apiError(400, 'Unparseable');
        if (n === 3) return makePreview({ token: 'tok2', source_file: 'b.pdf' });
        return makePreview({
          token: 'tok3',
          source_file: 'c.pdf',
          counts: { ...makePreview().counts, errors: 2 },
        });
      },
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf'), pdf('bad.pdf'), pdf('b.pdf'), pdf('c.pdf')]);

    expect(await screen.findByText('Preview: a.pdf')).toBeInTheDocument();
    expect(screen.getByText('Failed to parse bad.pdf: Unparseable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /c\.pdf/ }));
    expect(screen.getByText('Preview: c.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /a\.pdf/ }));
    expect(screen.getByText('Preview: a.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Commit All Ready \(2\)/ }));
    await waitFor(() => expect(screen.getAllByText(/Committed/).length).toBe(2));
    await waitFor(() => expect(screen.getByText('Preview: c.pdf')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Commit All Ready/ })).not.toBeInTheDocument();
    expect(screen.getAllByText(/as Batch #/).length).toBe(2);
  });

  it('truncates previews over 500 rows', async () => {
    const rows = Array.from({ length: 502 }, (_, i) => makeRow({ row_index: i, seq: i }));
    mockApi({
      ...baseRoutes(),
      'POST /api/imports': makePreview({ rows, counts: { ...makePreview().counts, total_rows: 502, new_rows: 502 } }),
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    expect(await screen.findByText(/Showing first 500 of 502 rows/)).toBeInTheDocument();
  });

  it('handles non-Error rejections when uploading', async () => {
    mockApi(baseRoutes());
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') throw 'boom';
      return new Response(String(input).includes('accounts') ? '[]' : '[]', {
        status: 200,
        headers: { 'x-plutus-api': '1' },
      });
    });
    const { container } = renderWithProviders(<ImportPage />);
    await screen.findByText(/No statements imported yet/);
    upload(container, [pdf('a.pdf')]);
    expect(await screen.findByText('Failed to parse a.pdf: boom')).toBeInTheDocument();
  });
});
