import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpeningLotItem } from '../api/client';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';
import { OpeningLotsEditor } from './OpeningLotsEditor';

function makeLot(overrides: Partial<OpeningLotItem> = {}): OpeningLotItem {
  return {
    id: 11,
    account_id: 1,
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_holder_name: 'A**',
    account_label: null,
    code: '002851',
    name: '麦格米特',
    market: 'SZ',
    qty: '100',
    cost_price: '70.0000',
    cost_value: '7000.00',
    as_of: '2026-01-01',
    source: 'implied',
    ...overrides,
  };
}

describe('OpeningLotsEditor', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('renders empty state when no opening lots exist', async () => {
    mockApi({
      'GET /api/accounts': [makeAccount()],
      'GET /api/opening-lots': [],
    });
    renderWithProviders(<OpeningLotsEditor />);
    expect(await screen.findByText(/No opening lots required/)).toBeInTheDocument();
  });

  it('renders opening lots, edits, deletes, and recomputes', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/opening-lots': [makeLot(), makeLot({ id: 12, code: '600519', name: 'Moutai', source: 'manual' })],
      'PUT /api/opening-lots': makeLot({ source: 'manual', cost_price: '68.0000' }),
      'DELETE /api/opening-lots': { deleted_id: 11 },
      'POST /api/opening-lots/recompute': [makeLot()],
    });

    renderWithProviders(<OpeningLotsEditor />, { route: '/?accounts=1,2' });
    expect(await screen.findByText('麦格米特')).toBeInTheDocument();
    expect(screen.getByText('implied')).toBeInTheDocument();
    expect(screen.getByText('manual')).toBeInTheDocument();

    // Edit existing lot
    await user.click(screen.getByRole('button', { name: 'Edit 002851' }));
    expect(screen.getByText('Edit Opening Lot (002851)')).toBeInTheDocument();
    const costInput = screen.getByLabelText('Cost Price');
    await user.clear(costInput);
    await user.type(costInput, '68');
    await user.click(screen.getByRole('button', { name: 'Save Lot' }));

    await waitFor(() => expect(fetchMock.mock.calls.some(c => (c[1] as RequestInit)?.method === 'PUT')).toBe(true));

    // Recompute
    await user.click(screen.getByRole('button', { name: /Recompute Implied/ }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(c => String(c[0]).startsWith('/api/opening-lots/recompute'))).toBe(true)
    );

    // Delete
    await user.click(screen.getByRole('button', { name: 'Delete 002851' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(c => String(c[0]) === '/api/opening-lots/11')).toBe(true));
  });

  it('validates new lot form and surfaces server errors', async () => {
    const user = userEvent.setup();
    mockApi({
      'GET /api/accounts': [makeAccount(), makeAccount({ id: 2, account_no: '999', masked_account_no: '99*' })],
      'GET /api/opening-lots': [],
      'PUT /api/opening-lots': apiError(400, 'invalid lot'),
    });

    renderWithProviders(<OpeningLotsEditor />);
    await screen.findByText(/No opening lots required/);

    await user.click(screen.getByRole('button', { name: /Add Lot/ }));
    // Submit empty -> validation message
    await user.click(screen.getByRole('button', { name: 'Save Lot' }));
    expect(screen.getByText(/Please fill in code/)).toBeInTheDocument();

    // Fill fields and trigger API error
    await user.selectOptions(screen.getByLabelText('Account'), '2');
    await user.type(screen.getByLabelText('Code'), '000001');
    await user.type(screen.getByLabelText('Name'), 'Ping An');
    await user.type(screen.getByLabelText('Quantity'), '100');
    await user.type(screen.getByLabelText('Cost Price'), '10');
    await user.click(screen.getByRole('button', { name: 'Save Lot' }));
    expect(await screen.findByText('invalid lot')).toBeInTheDocument();

    // Close editor
    await user.click(screen.getByRole('button', { name: 'Close editor' }));
    expect(screen.queryByText('New Manual Opening Lot')).not.toBeInTheDocument();
  });
});
