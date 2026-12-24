import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Layout } from './Layout';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('Layout', () => {
  it('renders navigation, upcoming items, theme toggle and outlet content', async () => {
    mockApi({ 'GET /api/accounts': [makeAccount()] });
    renderWithProviders(<Layout />, {
      route: '/ledger?accounts=1',
      children: [{ path: '*', element: <p>page body</p> }],
    });
    expect(screen.getByText('page body')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Dashboard/ })).toHaveAttribute('href', '/dashboard?accounts=1');
    expect(screen.getByRole('link', { name: /Ledger/ })).toHaveAttribute('href', '/ledger?accounts=1');
    expect(screen.getByRole('link', { name: /Positions/ })).toHaveAttribute('href', '/positions?accounts=1');
    expect(screen.getByRole('link', { name: /Trades/ })).toHaveAttribute('href', '/trades?accounts=1');
    expect(screen.getByRole('link', { name: /Securities/ })).toHaveAttribute('href', '/securities?accounts=1');
    expect(screen.getByRole('link', { name: /Costs/ })).toHaveAttribute('href', '/costs?accounts=1');
    expect(screen.getByRole('link', { name: /Cash Mgmt/ })).toHaveAttribute('href', '/cash?accounts=1');
    expect(screen.getByRole('link', { name: /Import/ })).toBeInTheDocument();
    expect(screen.getByTitle('Planned for Milestone 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /theme/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Cannot reach/)).not.toBeInTheDocument());
  });

  it('shows a backend error banner with a working Retry button', async () => {
    let fail = true;
    const fetchMock = mockApi({
      'GET /api/accounts': () => (fail ? apiError(500, 'backend down') : [makeAccount()]),
    });
    renderWithProviders(<Layout />, {
      children: [{ path: '*', element: <span>x</span> }],
    });
    expect(await screen.findByText('backend down')).toBeInTheDocument();
    const calls = fetchMock.mock.calls.length;
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(calls));
    await waitFor(() => expect(screen.queryByText('backend down')).not.toBeInTheDocument());
  });
});
