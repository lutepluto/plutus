/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { fetchAccounts, type AccountInfo } from '../api/client';

const STORAGE_ACCOUNTS_KEY = 'plutus.selectedAccounts';
const STORAGE_MASKED_KEY = 'plutus.privacyMasked';

function parseIds(raw: string | null): number[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export interface AccountScopeValue {
  accounts: AccountInfo[];
  isLoadingAccounts: boolean;
  accountsError: string | null;
  refetchAccounts: () => void;
  selectedIds: number[];
  accountsParam: string | undefined;
  isCombined: boolean;
  masked: boolean;
  setMasked: (masked: boolean) => void;
  toggleAccount: (id: number) => void;
  selectOnlyAccount: (id: number) => void;
  selectAllAccounts: () => void;
  formatAccountShort: (acct: {
    account_label?: string | null;
    label?: string | null;
    holder_name: string;
    masked_name?: string;
    masked_holder_name?: string;
    account_no: string;
    masked_account_no?: string | null;
  }) => string;
}

const AccountScopeContext = createContext<AccountScopeValue | null>(null);

export function AccountScopeProvider({ children }: { children: ReactNode }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    data: accounts = [],
    isLoading: isLoadingAccounts,
    error: rawAccountsError,
    refetch: refetchAccountsQuery,
  } = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
  });

  const accountsError = rawAccountsError instanceof Error ? rawAccountsError.message : null;
  const refetchAccounts = useCallback(() => {
    void refetchAccountsQuery();
  }, [refetchAccountsQuery]);

  const [masked, setMaskedState] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_MASKED_KEY);
    return saved === null ? true : saved !== 'false';
  });

  const setMasked = useCallback((next: boolean) => {
    setMaskedState(next);
    localStorage.setItem(STORAGE_MASKED_KEY, String(next));
  }, []);

  const urlIds = useMemo(() => parseIds(searchParams.get('accounts')), [searchParams]);

  const selectedIds = useMemo(() => {
    if (accounts.length === 0) return [];
    const validSet = new Set(accounts.map((a) => a.id));
    const fromUrl = urlIds.filter((id) => validSet.has(id));
    if (fromUrl.length > 0) return fromUrl;

    const fromStorage = parseIds(localStorage.getItem(STORAGE_ACCOUNTS_KEY)).filter((id) => validSet.has(id));
    if (fromStorage.length > 0) return fromStorage;

    // Default to a single account (the first one)
    return [accounts[0].id];
  }, [accounts, urlIds]);

  const writeSelection = useCallback(
    (ids: number[]) => {
      const unique = Array.from(new Set(ids));
      if (unique.length > 0) {
        localStorage.setItem(STORAGE_ACCOUNTS_KEY, unique.join(','));
      }
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (unique.length > 0) {
            next.set('accounts', unique.join(','));
          } else {
            next.delete('accounts');
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  // Keep URL & localStorage synchronized once accounts load
  useEffect(() => {
    if (accounts.length === 0 || selectedIds.length === 0) return;
    const currentParam = searchParams.get('accounts');
    const targetParam = selectedIds.join(',');
    localStorage.setItem(STORAGE_ACCOUNTS_KEY, targetParam);
    if (currentParam !== targetParam) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('accounts', targetParam);
          return next;
        },
        { replace: true }
      );
    }
  }, [accounts.length, selectedIds, searchParams, setSearchParams]);

  const toggleAccount = useCallback(
    (id: number) => {
      if (selectedIds.includes(id)) {
        if (selectedIds.length === 1) return; // Keep at least 1 selected
        writeSelection(selectedIds.filter((x) => x !== id));
      } else {
        writeSelection([...selectedIds, id]);
      }
    },
    [selectedIds, writeSelection]
  );

  const selectOnlyAccount = useCallback(
    (id: number) => {
      writeSelection([id]);
    },
    [writeSelection]
  );

  const selectAllAccounts = useCallback(() => {
    writeSelection(accounts.map((a) => a.id));
  }, [accounts, writeSelection]);

  const formatAccountShort = useCallback(
    (acct: {
      account_label?: string | null;
      label?: string | null;
      holder_name: string;
      masked_name?: string;
      masked_holder_name?: string;
      account_no: string;
      masked_account_no?: string | null;
    }) => {
      const customLabel = acct.label ?? acct.account_label;
      const namePart = customLabel
        ? customLabel
        : masked
          ? (acct.masked_name ?? acct.masked_holder_name ?? '**')
          : acct.holder_name;
      const numPart = masked ? (acct.masked_account_no ?? acct.account_no) : acct.account_no;
      return `${namePart} (${numPart})`;
    },
    [masked]
  );

  const value = useMemo<AccountScopeValue>(
    () => ({
      accounts,
      isLoadingAccounts,
      accountsError,
      refetchAccounts,
      selectedIds,
      accountsParam: selectedIds.length > 0 ? selectedIds.join(',') : undefined,
      isCombined: selectedIds.length > 1,
      masked,
      setMasked,
      toggleAccount,
      selectOnlyAccount,
      selectAllAccounts,
      formatAccountShort,
    }),
    [
      accounts,
      isLoadingAccounts,
      accountsError,
      refetchAccounts,
      selectedIds,
      masked,
      setMasked,
      toggleAccount,
      selectOnlyAccount,
      selectAllAccounts,
      formatAccountShort,
    ]
  );

  return <AccountScopeContext.Provider value={value}>{children}</AccountScopeContext.Provider>;
}

export function useAccountScope(): AccountScopeValue {
  const ctx = useContext(AccountScopeContext);
  if (!ctx) throw new Error('useAccountScope must be used within AccountScopeProvider');
  return ctx;
}
