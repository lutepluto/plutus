import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BatchSnapshotOption, HoldingItem, PositionsResponse } from '../api/client';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';
import { PositionsPage } from './PositionsPage';

function makeItem(overrides: Partial<HoldingItem> = {}): HoldingItem {
  return {
    id: 1,
    account_id: 1,
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    account_label: null,
    batch_id: 7,
    source_file: 'jan.pdf',
    as_of: '2026-01-31',
    market: 'SH',
    code: '600519',
    name: 'Moutai',
    qty: '100',
    price: '1500.000',
    cost_price: '1400.000',
    market_value: '150000.00',
    unrealized_pnl: '10000.00',
    unrealized_pct: '7.14',
    is_repo: false,
    ...overrides,
  };
}

function makeBatch(overrides: Partial<BatchSnapshotOption> = {}): BatchSnapshotOption {
  return {
    id: 7,
    account_id: 1,
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    account_label: null,
    source_file: 'jan.pdf',
    period_start: '2026-01-01',
    period_end: '2026-01-31',
    printed_at: null,
    total_assets_rmb: '200000.00',
    cash_balance_rmb: '50000.00',
    ...overrides,
  };
}

function makePositions(overrides: Partial<PositionsResponse> = {}): PositionsResponse {
  return {
    active_batch_ids: [7],
    batches: [makeBatch()],
    summary: { holding_count: 3, total_market_value: '150000.00', total_unrealized_pnl: '10000.00' },
    items: [
      makeItem(),
      makeItem({
        id: 2,
        code: '000001',
        market: 'SZ',
        name: 'Ping An',
        price: '0',
        unrealized_pnl: '-500.00',
        unrealized_pct: '-2.5',
      }),
      makeItem({
        id: 3,
        code: '204001',
        name: 'GC001',
        is_repo: true,
        unrealized_pnl: '0',
        unrealized_pct: '0',
      }),
    ],
    ...overrides,
  };
}

describe('PositionsPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the empty-accounts state with an import link', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<PositionsPage />);
    expect(await screen.findByText('No Holdings Snapshots Yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Import' })).toHaveAttribute('href', '/import');
  });

  it('shows loading state while positions are pending', async () => {
    const base = mockApi({ 'GET /api/accounts': [makeAccount()], 'GET /api/opening-lots': [] });
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith('/api/positions') ? new Promise<Response>(() => {}) : base(input, init)
    );
    renderWithProviders(<PositionsPage />);
    expect(await screen.findByText('Loading holdings snapshot…')).toBeInTheDocument();
    expect(screen.getByText('Positions Count').parentElement).toHaveTextContent('—');
  });

  it('renders holdings, totals, P&L colors and repo badge', async () => {
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/positions': makePositions(),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />);

    expect(await screen.findByText('Moutai')).toBeInTheDocument();
    expect(screen.getByText('Ping An')).toBeInTheDocument();
    expect(screen.getByText('GC001')).toBeInTheDocument();
    expect(screen.getByText('REPO')).toBeInTheDocument();
    expect(screen.queryByText('Account')).not.toBeInTheDocument();

    // price 0 renders a dash; formatted price otherwise
    expect(screen.getAllByText('1,500')).toHaveLength(2);

    // KPIs
    expect(screen.getByText('From jan.pdf')).toBeInTheDocument();
    expect(screen.getByText('¥200,000.00')).toBeInTheDocument();
    expect(screen.getByText('Header Cash Balance: ¥50,000.00')).toBeInTheDocument();
    expect(screen.getAllByText('¥150,000.00').length).toBeGreaterThan(1);

    // P&L colors
    const gain = screen.getByText(/\+¥10,000\.00/, { selector: 'div.text-right' });
    expect(gain.className).toContain('text-rose-600');
    expect(gain).toHaveTextContent('(+7.14%)');
    const loss = screen.getByText(/-¥500\.00/, { selector: 'div.text-right' });
    expect(loss.className).toContain('text-emerald-600');
    expect(loss).toHaveTextContent('(-2.5%)');

    const url = String(fetchMock.mock.calls.find(c => String(c[0]).startsWith('/api/positions'))?.[0]);
    expect(url).toBe('/api/positions?accounts=1');
  });

  it('shows the zero-positions message and zero totals when there are no items or batch totals', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/positions': makePositions({
        active_batch_ids: [],
        items: [],
        summary: { holding_count: 0, total_market_value: '0', total_unrealized_pnl: '0' },
      }),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />);
    expect(await screen.findByText(/0 positions held in the selected statement snapshot/)).toBeInTheDocument();
    expect(screen.getAllByText('¥0.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Header Cash Balance: ¥0.00')).toBeInTheDocument();
  });

  it('handles batches without total assets / cash', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/positions': makePositions({
        batches: [makeBatch({ total_assets_rmb: undefined, cash_balance_rmb: undefined })],
      }),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />);
    expect(await screen.findByText('Moutai')).toBeInTheDocument();
    expect(screen.getByText('Header Cash Balance: ¥0.00')).toBeInTheDocument();
  });

  it('falls back to dashes when positions request fails', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/positions': apiError(500, 'boom'),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />);
    expect(await screen.findByText(/0 positions held/)).toBeInTheDocument();
    expect(screen.getByText('Positions Count').parentElement).toHaveTextContent('—');
  });

  it('shows an account column when multiple accounts are selected', async () => {
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/positions': makePositions({ items: [makeItem()] }),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />, { route: '/?accounts=1,2' });
    expect(await screen.findByText('Moutai')).toBeInTheDocument();
    expect(screen.getAllByText('Account').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('A** (12****90)')).toBeInTheDocument();
    const url = String(fetchMock.mock.calls.find(c => String(c[0]).startsWith('/api/positions'))?.[0]);
    expect(url).toContain('accounts=1%2C2');
  });

  it('refetches when a specific batch is selected and when reset to latest', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/positions': makePositions(),
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<PositionsPage />);
    await screen.findByText('Moutai');

    const select = screen.getByRole('combobox');
    expect(screen.getByRole('option', { name: /Batch #7 · jan\.pdf \(2026-01-31\)/ })).toBeInTheDocument();

    await user.selectOptions(select, '7');
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(c => String(c[0]) === '/api/positions?accounts=1&batch_id=7')).toBe(true)
    );
    expect(select).toHaveValue('7');

    await user.selectOptions(select, '');
    await waitFor(() => expect(select).toHaveValue(''));
  });
});
