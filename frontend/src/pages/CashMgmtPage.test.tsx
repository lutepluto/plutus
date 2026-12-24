import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepoAnalyticsResponse } from '../api/client';
import { makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/EChart', async () => {
  const actual = await vi.importActual<typeof import('../components/EChart')>('../components/EChart');
  return { ...actual, EChart: () => <div data-testid="echart-mock" /> };
});

import { CashMgmtPage } from './CashMgmtPage';

const DATA: RepoAnalyticsResponse = {
  summary: {
    trade_count: 1,
    gross_interest: '5.48',
    total_fees: '1.00',
    net_income: '4.48',
    interest_income: '12.30',
    total_cash_mgmt_income: '16.78',
    total_principal: '100000.00',
    capital_days: '100000.00',
    annualized_yield: '1.64',
    avg_rate_pct: '2.00',
    avg_idle_cash: '5000.00',
    avg_repo_deployed: '100000.00',
    cash_utilization_pct: '95.24',
  },
  by_month: [
    {
      period: '2026-01',
      trade_count: 1,
      principal: '100000.00',
      gross_interest: '5.48',
      fees: '1.00',
      net_income: '4.48',
      annualized_yield: '1.64',
    },
  ],
  idle_cash_timeline: [
    { date: '2026-01-05', idle_cash: '5000.00', repo_deployed: '100000.00', total_liquid: '105000.00' },
  ],
  pairs: [
    {
      account_id: 1,
      account_no: '1234567890',
      masked_account_no: '12****90',
      holder_name: 'Alice Wong',
      masked_holder_name: 'A**',
      account_label: null,
      code: '204001',
      name: 'GC001',
      lend_date: '2026-01-05',
      return_date: '2026-01-06',
      principal: '100000.00',
      rate_pct: '2.0000',
      days: 1,
      gross_interest: '5.48',
      fee: '1.00',
      net_income: '4.48',
      unpaired: false,
    },
  ],
};

describe('CashMgmtPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('shows empty accounts state', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<CashMgmtPage />);
    expect(await screen.findByText('No Cash Management Data Yet')).toBeInTheDocument();
  });

  it('renders repo KPIs, charts, and pairs table in combined mode', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/analytics/repo': DATA,
    });
    renderWithProviders(<CashMgmtPage />, { route: '/?accounts=1,2' });
    expect(await screen.findByText('GC001')).toBeInTheDocument();
    expect(screen.getByText('1.64%')).toBeInTheDocument();
    expect(screen.getByText('95.24%')).toBeInTheDocument();
    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.getAllByTestId('echart-mock')).toHaveLength(2);
  });

  it('shows empty message when there are no repo pairs', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/repo': { ...DATA, pairs: [] },
    });
    renderWithProviders(<CashMgmtPage />);
    expect(await screen.findByText(/No reverse-repo transactions found/)).toBeInTheDocument();
  });
});
