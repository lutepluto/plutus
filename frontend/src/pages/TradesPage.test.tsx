import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsSummaryResponse, RoundTripsResponse } from '../api/client';
import { makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/EChart', async () => {
  const actual = await vi.importActual<typeof import('../components/EChart')>('../components/EChart');
  return {
    ...actual,
    EChart: () => <div data-testid="echart-mock" />,
  };
});

import { TradesPage } from './TradesPage';

const SUMMARY: AnalyticsSummaryResponse = {
  kpis: {
    trade_count: 2,
    win_count: 1,
    loss_count: 1,
    breakeven_count: 0,
    win_rate: '50.00',
    gross_pnl: '400.00',
    total_fees: '20.00',
    net_pnl: '380.00',
    avg_win: '590.00',
    avg_loss: '-210.00',
    payoff_ratio: '2.81',
    profit_factor: '2.81',
    expectancy: '190.00',
    largest_win: '590.00',
    largest_loss: '-210.00',
    max_losing_streak: 1,
    max_winning_streak: 1,
    avg_holding_days: 5,
    median_holding_days: 5,
    avg_win_holding_days: 6,
    avg_loss_holding_days: 4,
    estimated_basis_count: 1,
  },
  pnl_histogram: [
    { label: '-500 to 0', min: -500, max: 0, count: 1, is_positive: false },
    { label: '0 to 1000', min: 0, max: 1000, count: 1, is_positive: true },
  ],
  holding_distribution: [{ bucket: '2-5d', count: 2, net_pnl: '380.00', win_rate: '50.00' }],
  hold_vs_return: [
    {
      id: '1',
      account_id: 1,
      code: '002851',
      name: '麦格米特',
      entry_date: '2026-01-01',
      exit_date: '2026-01-07',
      holding_days: 6,
      return_pct: 5.9,
      net_pnl: 590,
      qty: 100,
    },
  ],
  by_month: [],
  by_year: [],
};

const ROUND_TRIPS: RoundTripsResponse = {
  total: 2,
  offset: 0,
  limit: 200,
  items: [
    {
      id: '1:002851:2026-01-07:2',
      account_id: 1,
      account_no: '1234567890',
      masked_account_no: '12****90',
      holder_name: 'Alice Wong',
      masked_holder_name: 'A**',
      account_label: null,
      code: '002851',
      name: '麦格米特',
      market: 'SZ',
      entry_date: '2026-01-01',
      exit_date: '2026-01-07',
      qty: '100',
      avg_buy_price: '100.0000',
      avg_sell_price: '106.0000',
      buy_value: '10000.00',
      sell_value: '10600.00',
      gross_pnl: '600.00',
      fees: '10.00',
      net_pnl: '590.00',
      return_pct: '5.89',
      holding_days: 6,
      basis_estimated: true,
      lot_count: 1,
    },
    {
      id: '1:002156:2026-01-05:3',
      account_id: 1,
      account_no: '1234567890',
      masked_account_no: '12****90',
      holder_name: 'Alice Wong',
      masked_holder_name: 'A**',
      account_label: null,
      code: '002156',
      name: '通富微电',
      market: 'SZ',
      entry_date: '2026-01-01',
      exit_date: '2026-01-05',
      qty: '100',
      avg_buy_price: '50.0000',
      avg_sell_price: '48.0000',
      buy_value: '5000.00',
      sell_value: '4800.00',
      gross_pnl: '-200.00',
      fees: '10.00',
      net_pnl: '-210.00',
      return_pct: '-4.19',
      holding_days: 4,
      basis_estimated: false,
      lot_count: 1,
    },
  ],
};

describe('TradesPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('shows empty accounts state', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<TradesPage />);
    expect(await screen.findByText('No Trades Yet')).toBeInTheDocument();
  });

  it('renders KPIs, charts, round-trip rows, and supports filtering & sorting', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/analytics/summary': SUMMARY,
      'GET /api/analytics/roundtrips': ROUND_TRIPS,
    });

    renderWithProviders(<TradesPage />, { route: '/?accounts=1,2' });
    expect(await screen.findByText('麦格米特')).toBeInTheDocument();
    expect(screen.getByText('Est.')).toBeInTheDocument();
    expect(screen.getByText('50.00%')).toBeInTheDocument();
    expect(screen.getByText('2.81')).toBeInTheDocument();
    expect(screen.getAllByTestId('echart-mock')).toHaveLength(2);

    // Filter by code and date
    await user.type(screen.getByPlaceholderText(/Filter by code/), '002851');
    await user.type(screen.getByLabelText('From date'), '2026-01-01');
    await user.type(screen.getByLabelText('To date'), '2026-01-31');

    // Toggle sort
    await user.click(screen.getByRole('button', { name: 'Net P&L' }));
    await user.click(screen.getByRole('button', { name: 'Net P&L' }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          c => String(c[0]).includes('sort_by=net_pnl') && String(c[0]).includes('sort_dir=asc')
        )
      ).toBe(true)
    );
  });

  it('shows empty table message when no round-trips match', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/summary': { ...SUMMARY, kpis: { ...SUMMARY.kpis, profit_factor: null, payoff_ratio: null } },
      'GET /api/analytics/roundtrips': { total: 0, offset: 0, limit: 200, items: [] },
    });
    renderWithProviders(<TradesPage />);
    expect(await screen.findByText(/No closed round-trips match/)).toBeInTheDocument();
    expect(screen.getByText('∞')).toBeInTheDocument();
  });
});
