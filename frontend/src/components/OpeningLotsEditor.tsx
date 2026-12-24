import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  deleteOpeningLot,
  fetchOpeningLots,
  recomputeOpeningLots,
  upsertOpeningLot,
  type OpeningLotItem,
} from '../api/client';
import { useAccountScope } from '../state/accountScope';
import { formatMoney, formatNumber } from '../utils/format';

interface FormState {
  id?: number;
  account_id: number;
  code: string;
  name: string;
  market: string;
  qty: string;
  cost_price: string;
  as_of: string;
}

export function OpeningLotsEditor() {
  const { accounts, selectedIds, accountsParam, isCombined, formatAccountShort } = useAccountScope();
  const queryClient = useQueryClient();

  const defaultAccountId = selectedIds[0] ?? accounts[0]?.id ?? 0;

  const [editing, setEditing] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const lotsQuery = useQuery({
    queryKey: ['opening-lots', accountsParam],
    queryFn: () => fetchOpeningLots(accountsParam),
    enabled: accounts.length > 0,
  });

  const invalidateAnalytics = () => {
    void queryClient.invalidateQueries({ queryKey: ['opening-lots'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics-summary'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics-roundtrips'] });
    void queryClient.invalidateQueries({ queryKey: ['analytics-by-security'] });
  };

  const saveMutation = useMutation({
    mutationFn: upsertOpeningLot,
    onSuccess: () => {
      setEditing(null);
      setFormError(null);
      invalidateAnalytics();
    },
    onError: (err: Error) => {
      setFormError(err.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteOpeningLot,
    onSuccess: invalidateAnalytics,
  });

  const recomputeMutation = useMutation({
    mutationFn: () => recomputeOpeningLots(accountsParam, false),
    onSuccess: invalidateAnalytics,
  });

  const openNewForm = () => {
    setFormError(null);
    setEditing({
      account_id: defaultAccountId,
      code: '',
      name: '',
      market: 'SZ',
      qty: '',
      cost_price: '',
      as_of: '2026-01-01',
    });
  };

  const openEditForm = (lot: OpeningLotItem) => {
    setFormError(null);
    setEditing({
      id: lot.id,
      account_id: lot.account_id,
      code: lot.code,
      name: lot.name,
      market: lot.market,
      qty: lot.qty,
      cost_price: lot.cost_price,
      as_of: lot.as_of,
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (!editing.code.trim() || !editing.qty.trim() || !editing.cost_price.trim() || !editing.as_of.trim()) {
      setFormError('Please fill in code, quantity, cost price, and as-of date.');
      return;
    }
    saveMutation.mutate({
      id: editing.id,
      account_id: editing.account_id,
      code: editing.code.trim(),
      name: editing.name.trim() || null,
      market: editing.market.trim() || null,
      qty: editing.qty.trim(),
      cost_price: editing.cost_price.trim(),
      as_of: editing.as_of.trim(),
    });
  };

  const lots = lotsQuery.data ?? [];

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Opening Lots (FIFO Cost Basis)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Positions held prior to the earliest imported statement. Edit implied lots to refine historical P&L.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => recomputeMutation.mutate()}
            disabled={recomputeMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Recompute Implied</span>
          </button>
          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Lot</span>
          </button>
        </div>
      </div>

      {editing && (
        <form
          onSubmit={handleSubmit}
          className="p-4 bg-slate-50/80 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {editing.id ? `Edit Opening Lot (${editing.code})` : 'New Manual Opening Lot'}
            </span>
            <button
              type="button"
              aria-label="Close editor"
              onClick={() => setEditing(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {formError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            {accounts.length > 1 && (
              <label className="block text-xs">
                <span className="text-slate-500 dark:text-slate-400">Account</span>
                <select
                  value={editing.account_id}
                  onChange={e => setEditing({ ...editing, account_id: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {formatAccountShort(a)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block text-xs">
              <span className="text-slate-500 dark:text-slate-400">Code</span>
              <input
                type="text"
                value={editing.code}
                onChange={e => setEditing({ ...editing, code: e.target.value })}
                placeholder="002851"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-500 dark:text-slate-400">Name</span>
              <input
                type="text"
                value={editing.name}
                onChange={e => setEditing({ ...editing, name: e.target.value })}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-500 dark:text-slate-400">Quantity</span>
              <input
                type="number"
                step="any"
                value={editing.qty}
                onChange={e => setEditing({ ...editing, qty: e.target.value })}
                placeholder="1000"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-500 dark:text-slate-400">Cost Price</span>
              <input
                type="number"
                step="any"
                value={editing.cost_price}
                onChange={e => setEditing({ ...editing, cost_price: e.target.value })}
                placeholder="70.00"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <label className="block text-xs">
              <span className="text-slate-500 dark:text-slate-400">As Of Date</span>
              <input
                type="date"
                value={editing.as_of}
                onChange={e => setEditing({ ...editing, as_of: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer disabled:opacity-50"
            >
              Save Lot
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs sm:text-sm text-left">
          <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200 dark:bg-slate-950/90 dark:text-slate-400 dark:border-slate-800">
            <tr>
              {isCombined && <th className="px-4 py-2.5 font-medium">Account</th>}
              <th className="px-4 py-2.5 font-medium">Security</th>
              <th className="px-4 py-2.5 font-medium">Source</th>
              <th className="px-4 py-2.5 font-medium text-right">Quantity</th>
              <th className="px-4 py-2.5 font-medium text-right">Cost Price</th>
              <th className="px-4 py-2.5 font-medium text-right">Cost Value</th>
              <th className="px-4 py-2.5 font-medium">As Of</th>
              <th className="px-4 py-2.5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/60">
            {lotsQuery.isLoading ? (
              <tr>
                <td colSpan={isCombined ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                  Loading opening lots…
                </td>
              </tr>
            ) : lots.length === 0 ? (
              <tr>
                <td colSpan={isCombined ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                  No opening lots required (all sells are covered by imported buys).
                </td>
              </tr>
            ) : (
              lots.map(lot => (
                <tr key={lot.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                  {isCombined && (
                    <td className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatAccountShort(lot)}
                    </td>
                  )}
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 mr-1.5">{lot.code}</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{lot.name}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                        lot.source === 'manual'
                          ? 'bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-500/15 dark:border-sky-500/30 dark:text-sky-300'
                          : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300'
                      }`}
                    >
                      {lot.source}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                    {formatNumber(lot.qty)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                    {formatNumber(lot.cost_price, 3)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                    ¥{formatMoney(lot.cost_value)}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-xs text-slate-500 dark:text-slate-400">{lot.as_of}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      aria-label={`Edit ${lot.code}`}
                      onClick={() => openEditForm(lot)}
                      className="inline-flex items-center justify-center rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer mr-1"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${lot.code}`}
                      onClick={() => deleteMutation.mutate(lot.id)}
                      className="inline-flex items-center justify-center rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
