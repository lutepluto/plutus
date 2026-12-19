export function formatMoney(val: string | number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || val === '') return '—'
  const n = typeof val === 'number' ? val : Number(val)
  if (Number.isNaN(n)) return String(val)
  return n.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function formatNumber(val: string | number | null | undefined, maxDigits = 4): string {
  if (val === null || val === undefined || val === '') return '—'
  const n = typeof val === 'number' ? val : Number(val)
  if (Number.isNaN(n)) return String(val)
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  })
}

export function formatSignedMoney(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—'
  const n = typeof val === 'number' ? val : Number(val)
  if (Number.isNaN(n)) return String(val)
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  if (n > 0) return `+¥${absFormatted}`
  if (n < 0) return `-¥${absFormatted}`
  return `¥${absFormatted}`
}

/** A-share color convention: positive = red (rose-400), negative = green (emerald-400) */
export function pnlColorClass(val: string | number | null | undefined): string {
  const n = typeof val === 'number' ? val : Number(val ?? 0)
  if (n > 0) return 'text-rose-400'
  if (n < 0) return 'text-emerald-400'
  return 'text-slate-300'
}

export function kindBadgeClass(kind: string): string {
  switch (kind) {
    case 'BUY':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30'
    case 'SELL':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    case 'REPO_LEND':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30'
    case 'REPO_RETURN':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30'
    case 'DIVIDEND':
    case 'INTEREST':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30'
    case 'BANK_IN':
    case 'BANK_OUT':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
    case 'TAX':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/30'
    default:
      return 'bg-slate-700/40 text-slate-300 border-slate-600/50'
  }
}
