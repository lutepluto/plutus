import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CostsResponse } from '../api/client';
import { makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/EChart', async () => {
  const actual = await vi.importActual<typeof import('../components/EChart')>('../components/EChart');
  return { ...actual, EChart: () => <div data-testid="echart-mock" /> };
});

import { CostsPage } from './CostsPage';

const DATA: CostsResponse = {
  summary: {
    total_fees: '27.90',
    commission: '12.50',
    stamp_tax: '15.00',
    transfer_fee: '0.40',
    turnover: '40000.00',
    trade_fill_count: 2,
    fee_pct_of_turnover: '0.0698',
    fee_bps_of_turnover: '6.98',
    effective_comm_rate_bps: '3.13',
    gross_pnl: '2000.00',
    fee_pct_of_gross_pnl: '1.40',
    min_commission_hits: 1,
    min_commission_hit_rate: '50.00',
    min_commission_total_fee: '5.00',
    min_commission_avg_trade: '10000.00',
    repo_fees: '1.00',
    repo_fee_count: 1,
  },
  by_month: [
    {
      period: '2026-01',
      commission: '12.50',
      stamp_tax: '15.00',
      transfer_fee: '0.40',
      total_fees: '27.90',
      turnover: '40000.00',
      fill_count: 2,
    },
  ],
  by_security: [
    {
      code: '600519',
      name: '贵州茅台',
      market: 'SH',
      fill_count: 2,
      commission: '12.50',
      stamp_tax: '15.00',
      transfer_fee: '0.40',
      total_fees: '27.90',
      turnover: '40000.00',
      fee_bps: '6.98',
      min_comm_hits: 1,
    },
    {
      code: '000001',
      name: '平安银行',
      market: 'SZ',
      fill_count: 1,
      commission: '8.00',
      stamp_tax: '0.00',
      transfer_fee: '0.00',
      total_fees: '8.00',
      turnover: '30000.00',
      fee_bps: '2.67',
      min_comm_hits: 0,
    },
  ],
};

describe('CostsPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('shows empty accounts state', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<CostsPage />);
    expect(await screen.findByText('No Fee Data Yet')).toBeInTheDocument();
  });

  it('renders cost KPIs, monthly chart, and per-security table', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/costs': DATA,
    });
    renderWithProviders(<CostsPage />);
    expect(await screen.findByText('贵州茅台')).toBeInTheDocument();
    expect(screen.getAllByText('6.98 bps').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1.40%')).toBeInTheDocument();
    expect(screen.getByTestId('echart-mock')).toBeInTheDocument();
  });

  it('shows empty table message when no fills exist', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/costs': {
        ...DATA,
        summary: { ...DATA.summary, fee_pct_of_gross_pnl: null },
        by_security: [],
      },
    });
    renderWithProviders(<CostsPage />);
    expect(await screen.findByText('No trading fills recorded.')).toBeInTheDocument();
  });
});
