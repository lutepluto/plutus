import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, makeAccount, mockApi, apiError } from '../test/utils';
import { useAccountScope } from './accountScope';

const A1 = makeAccount({ id: 1 });
const A2 = makeAccount({ id: 2, account_no: '999', masked_account_no: null, label: 'Mine', holder_name: 'Bob' });

function Probe() {
  const s = useAccountScope();
  const loc = useLocation();
  return (
    <div>
      <div data-testid="selected">{s.selectedIds.join(',')}</div>
      <div data-testid="param">{s.accountsParam ?? 'none'}</div>
      <div data-testid="combined">{String(s.isCombined)}</div>
      <div data-testid="masked">{String(s.masked)}</div>
      <div data-testid="loading">{String(s.isLoadingAccounts)}</div>
      <div data-testid="error">{s.accountsError ?? ''}</div>
      <div data-testid="search">{loc.search}</div>
      <div data-testid="fmt1">{s.formatAccountShort(A1)}</div>
      <div data-testid="fmt2">{s.formatAccountShort(A2)}</div>
      <div data-testid="fmt3">
        {s.formatAccountShort({ holder_name: 'Zed', account_no: '555', account_label: 'Alias' })}
      </div>
      <div data-testid="fmt4">{s.formatAccountShort({ holder_name: 'Zed', account_no: '555' })}</div>
      <div data-testid="fmt5">
        {s.formatAccountShort({ holder_name: 'Zed', account_no: '555', masked_holder_name: 'Z*' })}
      </div>
      <button onClick={() => s.toggleAccount(1)}>t1</button>
      <button onClick={() => s.toggleAccount(2)}>t2</button>
      <button onClick={() => s.selectOnlyAccount(2)}>only2</button>
      <button onClick={s.selectAllAccounts}>all</button>
      <button onClick={() => s.setMasked(!s.masked)}>mask</button>
      <button onClick={s.refetchAccounts}>refetch</button>
    </div>
  );
}

describe('AccountScopeProvider', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to the first account and syncs URL + storage', async () => {
    mockApi({ 'GET /api/accounts': [A1, A2] });
    renderWithProviders(<Probe />);
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1'));
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?accounts=1'));
    expect(localStorage.getItem('plutus.selectedAccounts')).toBe('1');
    expect(screen.getByTestId('combined')).toHaveTextContent('false');
    expect(screen.getByTestId('param')).toHaveTextContent('1');
  });

  it('prefers valid URL ids, then storage', async () => {
    mockApi({ 'GET /api/accounts': [A1, A2] });
    renderWithProviders(<Probe />, { route: '/?accounts=2,99,x' });
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('2'));
  });

  it('falls back to stored selection', async () => {
    localStorage.setItem('plutus.selectedAccounts', '2,1');
    mockApi({ 'GET /api/accounts': [A1, A2] });
    renderWithProviders(<Probe />);
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('2,1'));
    expect(screen.getByTestId('combined')).toHaveTextContent('true');
  });

  it('toggles, selects one and selects all; keeps at least one selected', async () => {
    mockApi({ 'GET /api/accounts': [A1, A2] });
    renderWithProviders(<Probe />);
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1'));
    const user = userEvent.setup();
    await user.click(screen.getByText('t2'));
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1,2'));
    await user.click(screen.getByText('t1'));
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent(/^2$/));
    await user.click(screen.getByText('t2')); // last one: ignored
    expect(screen.getByTestId('selected')).toHaveTextContent(/^2$/);
    await user.click(screen.getByText('all'));
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1,2'));
    await user.click(screen.getByText('only2'));
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent(/^2$/));
  });

  it('masks by default, persists the toggle, and formats account names', async () => {
    mockApi({ 'GET /api/accounts': [A1, A2] });
    renderWithProviders(<Probe />);
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1'));
    expect(screen.getByTestId('masked')).toHaveTextContent('true');
    expect(screen.getByTestId('fmt1')).toHaveTextContent('A** (12****90)');
    expect(screen.getByTestId('fmt2')).toHaveTextContent('Mine (999)');
    expect(screen.getByTestId('fmt3')).toHaveTextContent('Alias (555)');
    expect(screen.getByTestId('fmt4')).toHaveTextContent('** (555)');
    expect(screen.getByTestId('fmt5')).toHaveTextContent('Z* (555)');
    await userEvent.click(screen.getByText('mask'));
    expect(localStorage.getItem('plutus.privacyMasked')).toBe('false');
    expect(screen.getByTestId('fmt1')).toHaveTextContent('Alice Wong (1234567890)');
  });

  it('restores an unmasked preference', async () => {
    localStorage.setItem('plutus.privacyMasked', 'false');
    mockApi({ 'GET /api/accounts': [] });
    renderWithProviders(<Probe />);
    expect(screen.getByTestId('masked')).toHaveTextContent('false');
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('selected')).toHaveTextContent('');
    expect(screen.getByTestId('param')).toHaveTextContent('none');
  });

  it('exposes errors and refetches', async () => {
    let fail = true;
    mockApi({ 'GET /api/accounts': () => (fail ? apiError(500, 'boom') : [A1]) });
    renderWithProviders(<Probe />);
    await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('boom'));
    fail = false;
    await userEvent.click(screen.getByText('refetch'));
    await waitFor(() => expect(screen.getByTestId('selected')).toHaveTextContent('1'));
  });

  it('throws outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderWithProvidersBare()).toThrow(/AccountScopeProvider/);
    spy.mockRestore();
  });
});

import { render } from '@testing-library/react';
function renderWithProvidersBare() {
  return render(<Probe />);
}
