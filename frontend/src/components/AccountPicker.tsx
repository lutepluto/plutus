import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Eye, EyeOff, Pencil, Users, X } from 'lucide-react';
import { patchAccountLabel, type AccountInfo } from '../api/client';
import { useAccountScope } from '../state/accountScope';

export function AccountPicker() {
  const {
    accounts,
    selectedIds,
    masked,
    setMasked,
    toggleAccount,
    selectOnlyAccount,
    selectAllAccounts,
    formatAccountShort,
  } = useAccountScope();

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  const labelMutation = useMutation({
    mutationFn: ({ id, label }: { id: number; label: string | null }) => patchAccountLabel(id, label),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['accounts'] });
      void queryClient.invalidateQueries({ queryKey: ['imports'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
      void queryClient.invalidateQueries({ queryKey: ['positions'] });
      setEditingId(null);
    },
  });

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setEditingId(null);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const selectedAccounts = accounts.filter((a) => selectedIds.includes(a.id));

  let triggerText = 'No accounts yet';
  if (selectedAccounts.length === 1) {
    triggerText = formatAccountShort(selectedAccounts[0]);
  } else if (selectedAccounts.length > 1) {
    triggerText = `Combined (${selectedAccounts.length} accounts)`;
  }

  function startEdit(acct: AccountInfo) {
    setEditingId(acct.id);
    setDraftLabel(acct.label ?? '');
  }

  function saveEdit(acctId: number) {
    labelMutation.mutate({ id: acctId, label: draftLabel.trim() || null });
  }

  return (
    <div className="flex items-center gap-2" ref={containerRef}>
      <button
        type="button"
        onClick={() => setMasked(!masked)}
        title={
          masked
            ? 'Privacy masking ON (click to unmask names & account numbers)'
            : 'Privacy masking OFF (click to mask)'
        }
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800 transition-colors cursor-pointer"
      >
        {masked ? (
          <EyeOff className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <Eye className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
        )}
        <span className="hidden sm:inline">{masked ? 'Masked' : 'Unmasked'}</span>
      </button>

      <div className="relative">
        <button
          type="button"
          disabled={accounts.length === 0}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-600 dark:hover:bg-slate-800/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Users className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <span className="truncate max-w-[220px]">{triggerText}</span>
          <ChevronDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
        </button>

        {open && accounts.length > 0 && (
          <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-300/50 dark:border-slate-700/90 dark:bg-slate-900 dark:shadow-2xl dark:shadow-black/60 p-2">
            <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800 mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Account Scope
              </span>
              {accounts.length > 1 && (
                <button
                  type="button"
                  onClick={selectAllAccounts}
                  className="text-xs font-medium text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300 cursor-pointer"
                >
                  Select all ({accounts.length})
                </button>
              )}
            </div>

            <div className="space-y-1 max-h-72 overflow-y-auto">
              {accounts.map((acct) => {
                const checked = selectedIds.includes(acct.id);
                const isEditing = editingId === acct.id;

                return (
                  <div
                    key={acct.id}
                    className={`rounded-lg px-2.5 py-2 transition-colors ${
                      checked
                        ? 'bg-sky-50 border border-sky-200 dark:bg-sky-500/10 dark:border-sky-500/25'
                        : 'hover:bg-slate-100 border border-transparent dark:hover:bg-slate-800/70'
                    }`}
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={draftLabel}
                          onChange={(e) => setDraftLabel(e.target.value)}
                          placeholder="Custom label (e.g. Liu)"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveEdit(acct.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="flex-1 rounded bg-white border border-slate-300 px-2 py-1 text-xs text-slate-900 dark:bg-slate-950 dark:border-slate-700 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => saveEdit(acct.id)}
                          className="rounded bg-sky-600 px-2 py-1 text-xs font-medium text-white hover:bg-sky-500 cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="p-1 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => toggleAccount(acct.id)}
                            title="Toggle multi-account combine"
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer ${
                              checked
                                ? 'border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500 dark:text-slate-950'
                                : 'border-slate-300 bg-white hover:border-slate-500 dark:border-slate-600 dark:bg-slate-950 dark:hover:border-slate-400'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3 stroke-[3]" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              selectOnlyAccount(acct.id);
                              setOpen(false);
                            }}
                            className="text-left min-w-0 flex-1 cursor-pointer"
                          >
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {formatAccountShort(acct)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {acct.cash_flow_count.toLocaleString()} rows · {acct.batch_count} batch
                              {acct.batch_count === 1 ? '' : 'es'}
                            </div>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => startEdit(acct)}
                          title="Set custom label"
                          className="p-1 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 px-2 text-[11px] text-slate-500">
              Click name for single-account view · tick boxes to combine
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
