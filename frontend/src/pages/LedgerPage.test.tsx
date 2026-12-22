import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerItem, LedgerResponse } from '../api/client';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';
import { LedgerPage } from './LedgerPage';

function makeItem(overrides: Partial<LedgerItem> = {}): LedgerItem {
  return {
    id: 1,
    account_id: 1,
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    account_label: null,
    batch_id: 1,
    date: '2026-01-05',
    seq: 3,
    kind: 'BUY',
    raw_kind: '证券买入',
    code: '002851',
    name: 'Maige',
    market: 'SZ',
    qty: '100',
    price: '12.3456',
    amount: '-1234.56',
    price_exec: null,
    currency_exec: null,
    fee: '5.00',
    stamp_tax: '1.00',
    transfer_fee: '0.50',
    total_fee: '6.50',
    balance: '9999.00',
    ...overrides,
  };
}

function makeLedger(items: LedgerItem[], total = items.length): LedgerResponse {
  return {
    total,
    offset: 0,
    limit: 100,
    summary: { inflow: '5000.00', outflow: '-1234.56', net_flow: '3765.44', total_fees: '6.50' },
    items,
  };
}

const richItems = [
  makeItem(),
  makeItem({
    id: 2,
    seq: 4,
    kind: 'BANK_IN',
    raw_kind: '银行转证券',
    code: null,
    name: null,
    market: null,
    qty: '0',
    price: '0',
    amount: '5000.00',
    total_fee: '0',
  }),
  makeItem({ id: 3, seq: 5, market: null, code: '600000', name: 'PF', account_label: null }),
];

function lastLedgerUrl(fetchMock: ReturnType<typeof mockApi>): URL {
  const urls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith('/api/ledger'));
  return new URL(urls[urls.length - 1], 'http://x');
}

describe('LedgerPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows empty state when there are no accounts', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<LedgerPage />);
    expect(await screen.findByText('No Ledger Data Yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Import' })).toHaveAttribute('href', '/import');
  });

  it('renders rows, KPIs, CSV link and loading state', async () => {
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/ledger': makeLedger(richItems, 3),
    });
    const realImpl = fetchMock.getMockImplementation()!;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).startsWith('/api/ledger')) await gate;
      return realImpl(input, init);
    });
    renderWithProviders(<LedgerPage />);
    expect(await screen.findByText('Loading ledger rows…')).toBeInTheDocument();
    release();
    expect(await screen.findAllByText('证券买入')).not.toHaveLength(0);
    expect(screen.getByText('银行转证券')).toBeInTheDocument();
    expect(screen.getByText('002851')).toBeInTheDocument();
    expect(screen.getByText('SZ')).toBeInTheDocument();
    expect(screen.getAllByText('+¥5,000.00')).toHaveLength(2);
    expect(screen.getAllByText('¥6.50', { selector: 'div[title]' })[0]).toHaveAttribute(
      'title',
      expect.stringContaining('Stamp Tax')
    );
    const csv = screen.getByRole('link', { name: /Export CSV \(3\)/ });
    expect(csv.getAttribute('href')).toMatch(/^\/api\/ledger\/export\.csv\?/);
    expect(csv.getAttribute('href')).not.toContain('limit=');
    expect(screen.getByText('Page 1 / 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Prev/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
  });

  it('shows no-match state and dashes on error', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/ledger': apiError(500, 'boom'),
    });
    renderWithProviders(<LedgerPage />);
    expect(await screen.findByText('No cash flows match the current filter criteria.')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('Showing', { exact: false })).toHaveTextContent('0–0');
  });

  it('applies filters, resets pagination and reset button', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/ledger': makeLedger(richItems, 300),
    });
    renderWithProviders(<LedgerPage />);
    await screen.findAllByText('证券买入');

    await user.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('offset')).toBe('100'));
    expect(screen.getByText('Page 2 / 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Prev/ }));
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('offset')).toBe('0'));

    await user.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('offset')).toBe('100'));
    const [from, to] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'));
    await user.type(from, '2026-01-01');
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('from')).toBe('2026-01-01'));
    expect(lastLedgerUrl(fetchMock).searchParams.get('offset')).toBe('0');
    await user.type(to, '2026-01-31');
    await user.selectOptions(screen.getByDisplayValue('All Categories'), 'SELL');
    await user.type(screen.getByPlaceholderText(/e\.g\. 002851/), '600');
    await user.type(screen.getByPlaceholderText(/Search raw/), 'abc');
    await user.selectOptions(screen.getByDisplayValue('100'), '250');
    await waitFor(() => {
      const p = lastLedgerUrl(fetchMock).searchParams;
      expect(p.get('to')).toBe('2026-01-31');
      expect(p.get('kind')).toBe('SELL');
      expect(p.get('code')).toBe('600');
      expect(p.get('q')).toBe('abc');
      expect(p.get('limit')).toBe('250');
    });
    expect(screen.getByRole('link', { name: /Export CSV/ }).getAttribute('href')).toContain('kind=SELL');

    await user.click(screen.getByRole('button', { name: /Reset/ }));
    await waitFor(() => {
      const p = lastLedgerUrl(fetchMock).searchParams;
      expect(p.get('kind')).toBeNull();
      expect(p.get('q')).toBeNull();
      expect(p.get('from')).toBeNull();
    });
  });

  it('toggles sorting by each column', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/ledger': makeLedger(richItems, 3),
    });
    renderWithProviders(<LedgerPage />);
    await screen.findAllByText('证券买入');
    const head = within(screen.getAllByRole('row')[0]);

    await user.click(head.getByRole('button', { name: 'Date' }));
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('sort_dir')).toBe('asc'));
    await user.click(head.getByRole('button', { name: 'Date' }));
    await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('sort_dir')).toBe('desc'));

    for (const [label, key] of [
      ['Category', 'kind'],
      ['Security', 'code'],
      ['Net Amount', 'amount'],
      ['Balance', 'balance'],
    ] as const) {
      await user.click(head.getByRole('button', { name: label }));
      await waitFor(() => expect(lastLedgerUrl(fetchMock).searchParams.get('sort_by')).toBe(key));
      expect(lastLedgerUrl(fetchMock).searchParams.get('sort_dir')).toBe('desc');
    }
    expect(screen.getByText('Sorted by balance (DESC)')).toBeInTheDocument();
  });

  it('shows account column when multiple accounts are selected', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/ledger': makeLedger([makeItem({ account_label: 'Main' })], 1),
    });
    renderWithProviders(<LedgerPage />, { route: '/?accounts=1,2' });
    expect(await screen.findAllByText('证券买入')).not.toHaveLength(0);
    expect(screen.getByRole('columnheader', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByText(/Main \(/)).toBeInTheDocument();
  });
});
