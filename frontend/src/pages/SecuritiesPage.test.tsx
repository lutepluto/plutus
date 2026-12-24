import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BySecurityResponse } from '../api/client';
import { makeAccount, mockApi, renderWithProviders } from '../test/utils';

vi.mock('../components/EChart', async () => {
  const actual = await vi.importActual<typeof import('../components/EChart')>('../components/EChart');
  return { ...actual, EChart: () => <div data-testid="echart-mock" /> };
});

import { SecuritiesPage } from './SecuritiesPage';

const DATA: BySecurityResponse = {
  summary: {
    security_count: 2,
    profitable_count: 1,
    losing_count: 1,
    total_net_pnl: '400.00',
    total_dividends: '50.00',
  },
  items: [
    {
      code: '002851',
      name: '麦格米特',
      market: 'SZ',
      trade_count: 3,
      win_count: 2,
      loss_count: 1,
      win_rate: '66.67',
      gross_pnl: '620.00',
      fees: '20.00',
      net_pnl: '600.00',
      dividends: '50.00',
      taxes: '0.00',
      total_pnl: '650.00',
      buy_value: '20000.00',
      sell_value: '20620.00',
      avg_holding_days: 4.5,
      largest_win: '500.00',
      largest_loss: '-100.00',
      open_qty: '100',
      basis_estimated: true,
    },
    {
      code: '002156',
      name: '通富微电',
      market: 'SZ',
      trade_count: 1,
      win_count: 0,
      loss_count: 1,
      win_rate: '0.00',
      gross_pnl: '-190.00',
      fees: '10.00',
      net_pnl: '-200.00',
      dividends: '0.00',
      taxes: '0.00',
      total_pnl: '-200.00',
      buy_value: '10000.00',
      sell_value: '9810.00',
      avg_holding_days: 2.0,
      largest_win: '0.00',
      largest_loss: '-200.00',
      open_qty: '0',
      basis_estimated: false,
    },
  ],
};

describe('SecuritiesPage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('shows empty accounts state', async () => {
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<SecuritiesPage />);
    expect(await screen.findByText('No Securities Yet')).toBeInTheDocument();
  });

  it('renders scorecard and filters by search query', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/analytics/by-security': DATA,
    });
    renderWithProviders(<SecuritiesPage />);
    expect(await screen.findByText('麦格米特')).toBeInTheDocument();
    expect(screen.getByText('通富微电')).toBeInTheDocument();
    expect(screen.getByText('Est.')).toBeInTheDocument();
    expect(screen.getByTestId('echart-mock')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/Search security/), '002851');
    expect(screen.getByText('麦格米特')).toBeInTheDocument();
    expect(screen.queryByText('通富微电')).not.toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText(/Search security/));
    await user.type(screen.getByPlaceholderText(/Search security/), 'NONE');
    expect(screen.getByText('No matching securities found.')).toBeInTheDocument();
  });
});
