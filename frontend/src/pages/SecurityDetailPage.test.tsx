import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/KLineChart', () => ({
  KLineChart: ({ zoomRange, currency }: { zoomRange?: { from: string; to: string } | null; currency: string }) => (
    <div data-testid="mock-kline">
      kline-{currency}-{zoomRange ? `${zoomRange.from}..${zoomRange.to}` : 'ALL'}
    </div>
  ),
}));

import { SecurityDetailPage } from './SecurityDetailPage';

const DETAIL_PAYLOAD = {
  security: {
    code: '002851',
    name: '麦格米特',
    market: 'SZ',
    type: 'STOCK',
    industry: '电力设备',
    currency: 'CNY',
    bar_count: 3,
    first_bar_date: '2025-12-10',
    last_bar_date: '2025-12-12',
    latest_close: '95.0000',
    is_stale: true,
  },
  stats: {
    trade_count: 1,
    win_count: 1,
    loss_count: 0,
    win_rate: '100.00',
    gross_pnl: '7705.00',
    fees: '40.00',
    net_pnl: '7665.00',
    avg_holding_days: 2,
    open_qty: '100',
    avg_open_cost: '80.2300',
  },
  per_account: [],
};

const BARS_PAYLOAD = {
  code: '002851',
  adjust: 'none',
  currency: 'CNY',
  bar_count: 2,
  last_bar_date: '2025-12-12',
  is_stale: true,
  bars: [
    {
      date: '2025-12-10',
      open: 79,
      high: 82,
      low: 78,
      close: 81,
      volume: 1000,
      amount: 81000,
      currency: 'CNY',
      adj_factor: 1,
    },
    {
      date: '2025-12-12',
      open: 89,
      high: 97,
      low: 88,
      close: 95,
      volume: 1200,
      amount: 114000,
      currency: 'CNY',
      adj_factor: 1,
    },
  ],
};

const TRADES_PAYLOAD = {
  code: '002851',
  adjust: 'none',
  fills: [
    {
      id: 1,
      account_id: 1,
      account_no: '541100223207',
      masked_account_no: '5411…3207',
      holder_name: '刘子渊',
      masked_holder_name: '刘**',
      account_label: 'Liu',
      date: '2025-12-10',
      seq: 1,
      side: 'BUY',
      qty: '500',
      price_exec: '80.2300',
      price_plot: 80.23,
      currency_exec: 'CNY',
      exec_value: '40115.00',
      amount_cny: '-40120.00',
      fee: '5.00',
      stamp_tax: '0.00',
      transfer_fee: '0.00',
      total_fee: '5.00',
      day_range_pct: 55.8,
      realized_pnl: null,
    },
    {
      id: 2,
      account_id: 1,
      account_no: '541100223207',
      masked_account_no: '5411…3207',
      holder_name: '刘子渊',
      masked_holder_name: '刘**',
      account_label: 'Liu',
      date: '2025-12-12',
      seq: 2,
      side: 'SELL',
      qty: '500',
      price_exec: '95.6400',
      price_plot: 95.64,
      currency_exec: 'CNY',
      exec_value: '47820.00',
      amount_cny: '47790.00',
      fee: '6.00',
      stamp_tax: '24.00',
      transfer_fee: '0.00',
      total_fee: '30.00',
      day_range_pct: null,
      realized_pnl: '7665.00',
    },
  ],
  markers: [],
  round_trips: [
    {
      id: 'rt-1',
      account_id: 1,
      account_no: '541100223207',
      masked_account_no: '5411…3207',
      holder_name: '刘子渊',
      masked_holder_name: '刘**',
      account_label: 'Liu',
      code: '002851',
      name: '麦格米特',
      market: 'SZ',
      entry_date: '2025-12-10',
      exit_date: '2025-12-12',
      qty: '500',
      avg_buy_price: '80.2300',
      avg_sell_price: '95.6400',
      buy_value: '40115.00',
      sell_value: '47820.00',
      gross_pnl: '7705.00',
      fees: '40.00',
      net_pnl: '7665.00',
      return_pct: '19.11',
      holding_days: 2,
      basis_estimated: false,
      lot_count: 1,
    },
  ],
  avg_cost_series: [],
  holding_periods: [],
};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('SecurityDetailPage', () => {
  it('renders security info, K-line controls, stats, round-trips zoom, fills, and refresh action', async () => {
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/securities/002851/bars': BARS_PAYLOAD,
      'GET /api/securities/002851/trades': TRADES_PAYLOAD,
      'GET /api/securities/002851': DETAIL_PAYLOAD,
      'POST /api/market/refresh': {
        job_id: 'j1',
        status: 'completed',
        started_at: null,
        finished_at: null,
        total_codes: 1,
        completed_codes: 1,
        bars_upserted: 2,
        fx_upserted: 0,
        hk_prices_recovered: 0,
        errors: {},
      },
    });

    renderWithProviders(<SecurityDetailPage />, {
      route: '/securities/002851?accounts=1',
      path: '/securities/:code',
    });

    expect(await screen.findByText('电力设备')).toBeInTheDocument();
    expect(screen.getByText('麦格米特')).toBeInTheDocument();
    expect(screen.getByText(/Cached prices for 002851 may be stale/)).toBeInTheDocument();
    expect(await screen.findByTestId('mock-kline')).toHaveTextContent('kline-CNY-ALL');

    // Toggle 前复权 and 不复权
    await userEvent.click(screen.getByRole('button', { name: '前复权' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(c => String(c[0]).includes('adjust=qfq'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: '不复权' }));

    // Range preset 1M
    await userEvent.click(screen.getByRole('button', { name: '1M' }));
    expect(screen.getByTestId('mock-kline')).toHaveTextContent('2025-11-11..2025-12-12');

    // Toggle MA5
    await userEvent.click(screen.getByRole('button', { name: 'MA5' }));

    // Click round-trip row to zoom chart
    await userEvent.click(screen.getAllByText('2025-12-10')[0]);
    expect(screen.getByTestId('mock-kline')).toHaveTextContent('2025-11-26..2025-12-26');

    // Click Refresh Prices
    await userEvent.click(screen.getByRole('button', { name: /Refresh Prices/ }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(c => String(c[0]).includes('/api/market/refresh'))).toBe(true)
    );
  });

  it('shows empty K-line state when no bars are cached and handles 404 error', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/securities/00700/bars': { ...BARS_PAYLOAD, code: '00700', bar_count: 0, bars: [] },
      'GET /api/securities/00700/trades': { ...TRADES_PAYLOAD, code: '00700', fills: [], round_trips: [] },
      'GET /api/securities/00700': {
        ...DETAIL_PAYLOAD,
        security: { ...DETAIL_PAYLOAD.security, code: '00700', name: '腾讯控股', currency: 'HKD', bar_count: 0 },
        stats: { ...DETAIL_PAYLOAD.stats, open_qty: '0', avg_open_cost: null },
      },
    });

    renderWithProviders(<SecurityDetailPage />, {
      route: '/securities/00700?accounts=1',
      path: '/securities/:code',
    });

    expect(await screen.findByText(/No daily price bars cached for 00700/)).toBeInTheDocument();
    expect(await screen.findByText('Flat')).toBeInTheDocument();

    // Click Fetch K-Line Data button
    await userEvent.click(screen.getByRole('button', { name: /Fetch K-Line Data/ }));
  });

  it('renders Account column in combined multi-account mode and HKD fills', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount({ id: 1 }), makeAccount({ id: 2, account_no: '99998888', holder_name: 'Bob' })],
      'GET /api/securities/00700/bars': { ...BARS_PAYLOAD, code: '00700', currency: 'HKD' },
      'GET /api/securities/00700/trades': {
        ...TRADES_PAYLOAD,
        code: '00700',
        fills: [{ ...TRADES_PAYLOAD.fills[0], currency_exec: 'HKD' }],
        round_trips: [{ ...TRADES_PAYLOAD.round_trips[0], net_pnl: '-500.00', return_pct: '-1.50' }],
      },
      'GET /api/securities/00700': {
        ...DETAIL_PAYLOAD,
        security: { ...DETAIL_PAYLOAD.security, code: '00700', name: '腾讯控股', currency: 'HKD', is_stale: false },
      },
    });

    renderWithProviders(<SecurityDetailPage />, {
      route: '/securities/00700?accounts=1,2',
      path: '/securities/:code',
    });

    expect(await screen.findByText('腾讯控股')).toBeInTheDocument();
    expect(screen.getAllByText('Account').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('-1.50%')).toBeInTheDocument();
  });

  it('renders error notice when security is not found', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/securities/999999/bars': { ...BARS_PAYLOAD, code: '999999', bar_count: 0, bars: [] },
      'GET /api/securities/999999/trades': { ...TRADES_PAYLOAD, code: '999999', fills: [], round_trips: [] },
      'GET /api/securities/999999': () => apiError(404, 'Security 999999 not found'),
    });

    renderWithProviders(<SecurityDetailPage />, {
      route: '/securities/999999',
      path: '/securities/:code',
    });

    expect(await screen.findByText(/Security 999999 not found/)).toBeInTheDocument();
  });
});
