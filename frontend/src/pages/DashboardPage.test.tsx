import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/EChart', () => ({
  EChart: ({ option }: { option: Record<string, unknown> }) => {
    // Exercise heatmap label formatter if present
    const series = option.series as Array<{ label?: { formatter?: (p: { value?: number[] }) => string } }> | undefined;
    const fmt = series?.[0]?.label?.formatter;
    const sample = fmt ? `${fmt({ value: [0, 0, 2500] })}/${fmt({ value: [0, 0, -400] })}/${fmt({})}` : '';
    return (
      <div data-testid="echart">
        {JSON.stringify(option).slice(0, 60)}
        {sample}
      </div>
    );
  },
}));

import { DashboardPage } from './DashboardPage';

const SUMMARY_DATA = {
  kpis: {
    trade_count: 10,
    win_count: 6,
    loss_count: 4,
    breakeven_count: 0,
    win_rate: '60.00',
    gross_pnl: '12500.00',
    total_fees: '320.00',
    net_pnl: '12180.00',
    avg_win: '3000.00',
    avg_loss: '-1455.00',
    payoff_ratio: '2.06',
    profit_factor: '3.09',
    expectancy: '1218.00',
    largest_win: '5000.00',
    largest_loss: '-2000.00',
    max_losing_streak: 2,
    max_winning_streak: 3,
    avg_holding_days: 4.5,
    median_holding_days: 3,
    avg_win_holding_days: 5,
    avg_loss_holding_days: 3.5,
    estimated_basis_count: 0,
  },
  pnl_histogram: [],
  holding_distribution: [],
  hold_vs_return: [],
  by_month: [],
  by_year: [],
};

const EQUITY_DATA = {
  summary: {
    start_date: '2025-01-02',
    end_date: '2025-01-09',
    latest_equity: '205000.00',
    latest_cash: '205000.00',
    latest_market_value: '0.00',
    total_deposits: '200000.00',
    total_withdrawals: '0.00',
    net_deposited: '200000.00',
    total_pnl: '5000.00',
    twr_pct: 6.85,
    max_drawdown_pct: -5.71,
    max_drawdown_peak_date: '2025-01-06',
    max_drawdown_trough_date: '2025-01-08',
    valuation_coverage_pct: 95.0,
    unpriced_codes: ['00981'],
  },
  series: [
    {
      date: '2025-01-02',
      equity: '100000.00',
      cash: '100000.00',
      market_value: '0.00',
      external_flow: '100000.00',
      net_deposits: '100000.00',
      daily_pnl: '0.00',
      daily_return_pct: 0,
      cumulative_return_pct: 0,
      drawdown_pct: 0,
    },
    {
      date: '2025-01-09',
      equity: '205000.00',
      cash: '205000.00',
      market_value: '0.00',
      external_flow: '0.00',
      net_deposits: '200000.00',
      daily_pnl: '5000.00',
      daily_return_pct: 2.5,
      cumulative_return_pct: 6.85,
      drawdown_pct: -5.71,
    },
  ],
  monthly_pnl: [{ period: '2025-01', year: 2025, month: 1, pnl: '5000.00', return_pct: 6.85 }],
};

const SECTOR_DATA = {
  summary: {
    sector_count: 2,
    profitable_count: 1,
    losing_count: 1,
    total_net_pnl: '4200.00',
    total_open_market_value: '33120.00',
  },
  items: [
    {
      sector: '电力设备',
      security_count: 2,
      trade_count: 6,
      win_count: 4,
      loss_count: 2,
      win_rate: '66.67',
      gross_pnl: '5200.00',
      fees: '200.00',
      net_pnl: '5000.00',
      dividends: '0.00',
      total_pnl: '5000.00',
      open_market_value: '0.00',
      exposure_pct: '0.00',
      codes: ['002851'],
    },
    {
      sector: '港股',
      security_count: 1,
      trade_count: 2,
      win_count: 0,
      loss_count: 2,
      win_rate: '0.00',
      gross_pnl: '-700.00',
      fees: '100.00',
      net_pnl: '-800.00',
      dividends: '0.00',
      total_pnl: '-800.00',
      open_market_value: '33120.00',
      exposure_pct: '100.00',
      codes: ['00700'],
    },
  ],
};

const REPO_DATA = {
  summary: {
    trade_count: 5,
    gross_interest: '450.00',
    total_fees: '10.00',
    net_income: '440.00',
    interest_income: '12.00',
    total_cash_mgmt_income: '452.00',
    total_principal: '500000.00',
    capital_days: '1000000.00',
    annualized_yield: '1.85',
    avg_rate_pct: '1.90',
    avg_idle_cash: '50000.00',
    avg_repo_deployed: '100000.00',
    cash_utilization_pct: '66.67',
  },
  by_month: [],
  idle_cash_timeline: [],
  pairs: [],
};

const STATUS_DATA = {
  security_count: 3,
  cached_security_count: 2,
  total_bars: 500,
  latest_bar_date: '2025-12-12',
  fx_rate_count: 250,
  latest_fx_date: '2025-12-12',
  missing_codes: ['00981'],
  stale_codes: ['00981'],
  latest_job: null,
};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('DashboardPage', () => {
  it('shows empty welcome state when no accounts exist', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<DashboardPage />, { route: '/dashboard' });
    expect(await screen.findByText('Welcome to Plutus')).toBeInTheDocument();
  });

  it('renders KPIs, equity/TWR toggle, heatmap, sector scorecard, and refresh prices action', async () => {
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/summary': SUMMARY_DATA,
      'GET /api/analytics/equity': EQUITY_DATA,
      'GET /api/analytics/by-sector': SECTOR_DATA,
      'GET /api/analytics/repo': REPO_DATA,
      'GET /api/market/status': STATUS_DATA,
      'POST /api/market/refresh': {
        job_id: 'j1',
        status: 'completed',
        started_at: null,
        finished_at: null,
        total_codes: 3,
        completed_codes: 3,
        bars_upserted: 120,
        fx_upserted: 10,
        hk_prices_recovered: 1,
        errors: {},
      },
    });

    renderWithProviders(<DashboardPage />, { route: '/dashboard?accounts=1' });

    expect(await screen.findByText('+¥12,180.00')).toBeInTheDocument();
    expect(screen.getByText('-5.71%')).toBeInTheDocument();
    expect(screen.getByText('电力设备')).toBeInTheDocument();
    expect(screen.getByText(/Missing market bars for 1 code/)).toBeInTheDocument();
    expect(screen.getAllByTestId('echart')).toHaveLength(3);

    // Toggle Equity -> TWR -> Equity
    await userEvent.click(screen.getByRole('button', { name: 'TWR (%)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Equity (¥)' }));

    // Trigger Refresh Prices
    await userEvent.click(screen.getByRole('button', { name: /Refresh Prices/ }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(c => String(c[0]).includes('/api/market/refresh'))).toBe(true)
    );
  });

  it('renders dark mode empty chart states and truncated unpriced codes list', async () => {
    localStorage.setItem('plutus.theme', 'dark');
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/summary': SUMMARY_DATA,
      'GET /api/analytics/equity': {
        ...EQUITY_DATA,
        summary: {
          ...EQUITY_DATA.summary,
          twr_pct: -2.5,
          max_drawdown_pct: 0,
          unpriced_codes: ['000001', '000002', '000003', '000004', '000005', '000006'],
        },
        series: [],
        monthly_pnl: [],
      },
      'GET /api/analytics/by-sector': {
        summary: {
          sector_count: 0,
          profitable_count: 0,
          losing_count: 0,
          total_net_pnl: '0.00',
          total_open_market_value: '0.00',
        },
        items: [],
      },
      'GET /api/analytics/repo': REPO_DATA,
      'GET /api/market/status': { ...STATUS_DATA, latest_bar_date: null },
    });

    renderWithProviders(<DashboardPage />, { route: '/dashboard?accounts=1' });
    expect(await screen.findByText(/Missing market bars for 6 code/)).toBeInTheDocument();
    expect(screen.getByText('No equity history available yet.')).toBeInTheDocument();
    expect(screen.getByText('No monthly P&L data yet.')).toBeInTheDocument();
    expect(screen.getByText('No sector breakdown available yet.')).toBeInTheDocument();
  });
});
