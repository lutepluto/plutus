export function formatMoney(val: string | number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = typeof val === 'number' ? val : Number(val);
  if (Number.isNaN(n)) return String(val);
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatNumber(val: string | number | null | undefined, maxDigits = 4): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = typeof val === 'number' ? val : Number(val);
  if (Number.isNaN(n)) return String(val);
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  });
}

export function formatSignedMoney(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = typeof val === 'number' ? val : Number(val);
  if (Number.isNaN(n)) return String(val);
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n > 0) return `+¥${absFormatted}`;
  if (n < 0) return `-¥${absFormatted}`;
  return `¥${absFormatted}`;
}

/** A-share color convention: positive = red (rose), negative = green (emerald) */
export function pnlColorClass(val: string | number | null | undefined): string {
  const n = typeof val === 'number' ? val : Number(val ?? 0);
  if (n > 0) return 'text-rose-600 dark:text-rose-400';
  if (n < 0) return 'text-emerald-600 dark:text-emerald-400';
  return 'text-slate-700 dark:text-slate-300';
}

export function kindBadgeClass(kind: string): string {
  switch (kind) {
    case 'BUY':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
    case 'SELL':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'REPO_LEND':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
    case 'REPO_RETURN':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
    case 'DIVIDEND':
    case 'INTEREST':
      return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/30';
    case 'BANK_IN':
    case 'BANK_OUT':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30';
    case 'TAX':
      return 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/40 dark:text-slate-300 dark:border-slate-600/50';
  }
}
