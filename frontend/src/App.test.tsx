import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAccount, mockApi, mockMatchMedia } from './test/utils';

vi.mock('./pages/DashboardPage', () => ({ DashboardPage: () => <div>dashboard-page</div> }));
vi.mock('./pages/ImportPage', () => ({ ImportPage: () => <div>import-page</div> }));
vi.mock('./pages/LedgerPage', () => ({ LedgerPage: () => <div>ledger-page</div> }));
vi.mock('./pages/PositionsPage', () => ({ PositionsPage: () => <div>positions-page</div> }));
vi.mock('./pages/SecurityDetailPage', () => ({ SecurityDetailPage: () => <div>security-detail-page</div> }));

async function loadApp() {
  vi.resetModules();
  return (await import('./App')).default;
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

describe('App routing', () => {
  it('redirects to /import when there are no accounts', async () => {
    mockMatchMedia(false);
    mockApi({ 'GET /api/accounts': [] });
    const App = await loadApp();
    render(<App />);
    expect(screen.getByText('Loading Plutus…')).toBeInTheDocument();
    expect(await screen.findByText('import-page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/import');
  });

  it('redirects to /dashboard when accounts exist, preserving the query', async () => {
    mockMatchMedia(false);
    mockApi({ 'GET /api/accounts': [makeAccount()] });
    window.history.pushState({}, '', '/unknown');
    const App = await loadApp();
    render(<App />);
    expect(await screen.findByText('dashboard-page')).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toContain('accounts=1'));
  });

  it('renders the positions route and navigates via data router links', async () => {
    mockMatchMedia(false);
    mockApi({ 'GET /api/accounts': [makeAccount()] });
    window.history.pushState({}, '', '/positions');
    const App = await loadApp();
    render(<App />);
    expect(await screen.findByText('positions-page')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Import/ }));
    expect(await screen.findByText('import-page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/import');
  });
});
