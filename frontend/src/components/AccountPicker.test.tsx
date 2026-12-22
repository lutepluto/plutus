import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountPicker } from './AccountPicker';
import { apiError, makeAccount, mockApi, renderWithProviders } from '../test/utils';

const A1 = makeAccount({ id: 1, label: 'Main', batch_count: 2 });
const A2 = makeAccount({ id: 2, account_no: '222', masked_account_no: '22*', holder_name: 'Bob', masked_name: 'B**' });

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function setup(accounts = [A1, A2], extra: Record<string, unknown> = {}) {
  const fetchMock = mockApi({ 'GET /api/accounts': accounts, ...extra });
  renderWithProviders(<AccountPicker />, { route: '/?accounts=1' });
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  return { fetchMock, user: userEvent.setup() };
}

describe('AccountPicker', () => {
  it('is disabled when no accounts exist', async () => {
    await setup([]);
    expect(screen.getByText('No accounts yet').closest('button')).toBeDisabled();
  });

  it('toggles privacy masking', async () => {
    const { user } = await setup();
    expect(screen.getByText('Masked')).toBeInTheDocument();
    await user.click(screen.getByText('Masked'));
    expect(screen.getByText('Unmasked')).toBeInTheDocument();
    await user.click(screen.getByText('Unmasked'));
    expect(screen.getByText('Masked')).toBeInTheDocument();
  });

  it('shows the selected account and lists all accounts in the dropdown', async () => {
    const { user } = await setup();
    const trigger = await screen.findByText('Main (12****90)');
    await user.click(trigger);
    expect(screen.getByText('Account Scope')).toBeInTheDocument();
    expect(screen.getByText('B** (22*)')).toBeInTheDocument();
    expect(screen.getByText('10 rows · 2 batches')).toBeInTheDocument();
    expect(screen.getByText('10 rows · 1 batch')).toBeInTheDocument();
  });

  it('combines accounts via checkbox and select all', async () => {
    const { user } = await setup();
    await user.click(await screen.findByText('Main (12****90)'));
    const toggles = screen.getAllByTitle('Toggle multi-account combine');
    await user.click(toggles[1]);
    expect(await screen.findByText('Combined (2 accounts)')).toBeInTheDocument();
    await user.click(toggles[0]);
    await waitFor(() => expect(screen.getByText('B** (22*)', { selector: 'span' })).toBeInTheDocument());
    await user.click(screen.getByText('Select all (2)'));
    expect(await screen.findByText('Combined (2 accounts)')).toBeInTheDocument();
  });

  it('selects a single account and closes the dropdown', async () => {
    const { user } = await setup();
    await user.click(await screen.findByText('Main (12****90)'));
    await user.click(screen.getByText('B** (22*)'));
    expect(screen.queryByText('Account Scope')).not.toBeInTheDocument();
  });

  it('hides "select all" for a single account', async () => {
    const { user } = await setup([A1]);
    await user.click(await screen.findByText('Main (12****90)'));
    expect(screen.queryByText(/Select all/)).not.toBeInTheDocument();
  });

  it('closes on outside click, ignoring inside clicks', async () => {
    const { user } = await setup();
    await user.click(await screen.findByText('Main (12****90)'));
    await user.click(screen.getByText('Account Scope'));
    expect(screen.getByText('Account Scope')).toBeInTheDocument();
    await user.click(document.body);
    expect(screen.queryByText('Account Scope')).not.toBeInTheDocument();
  });

  it('edits a label and saves it with the button', async () => {
    const patch = vi.fn(() => ({ ...A2, label: 'Work' }));
    const { user, fetchMock } = await setup([A1, A2], { 'PATCH /api/accounts': patch });
    await user.click(await screen.findByText('Main (12****90)'));
    await user.click(screen.getAllByTitle('Set custom label')[1]);
    const input = screen.getByPlaceholderText(/Custom label/);
    await user.type(input, '  Work  ');
    await user.click(screen.getByText('Save'));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(call[0]).toBe('/api/accounts/2');
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ label: 'Work' });
    await waitFor(() => expect(screen.queryByPlaceholderText(/Custom label/)).not.toBeInTheDocument());
  });

  it('saves with Enter (clearing sends null) and cancels with Escape / X', async () => {
    const patch = vi.fn(() => A1);
    const { user, fetchMock } = await setup([A1, A2], { 'PATCH /api/accounts': patch });
    await user.click(await screen.findByText('Main (12****90)'));
    await user.click(screen.getAllByTitle('Set custom label')[0]);
    const input = screen.getByPlaceholderText(/Custom label/);
    expect(input).toHaveValue('Main');
    await user.clear(input);
    await user.type(input, 'x{Escape}');
    expect(screen.queryByPlaceholderText(/Custom label/)).not.toBeInTheDocument();

    await user.click(screen.getAllByTitle('Set custom label')[0]);
    await user.click(screen.getByPlaceholderText(/Custom label/).parentElement!.querySelectorAll('button')[1]);
    expect(screen.queryByPlaceholderText(/Custom label/)).not.toBeInTheDocument();

    await user.click(screen.getAllByTitle('Set custom label')[0]);
    const input2 = screen.getByPlaceholderText(/Custom label/);
    await user.clear(input2);
    await user.type(input2, '{Enter}');
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ label: null });
  });

  it('keeps editing open when the save fails', async () => {
    const { user } = await setup([A1, A2], { 'PATCH /api/accounts': () => apiError(500, 'nope') });
    await user.click(await screen.findByText('Main (12****90)'));
    await user.click(screen.getAllByTitle('Set custom label')[0]);
    await user.click(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByPlaceholderText(/Custom label/)).toBeInTheDocument());
  });
});
