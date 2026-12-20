import type { ReactNode } from 'react';

interface KpiCardProps {
  label: string;
  value: ReactNode;
  subtitle?: ReactNode;
  valueClassName?: string;
}

export function KpiCard({
  label,
  value,
  subtitle,
  valueClassName = 'text-slate-900 dark:text-slate-100',
}: KpiCardProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800/90 dark:bg-slate-900/70 px-4 py-3.5">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`mt-1 text-lg sm:text-xl font-semibold tabular-nums tracking-tight ${valueClassName}`}>
        {value}
      </div>
      {subtitle && <div className="mt-0.5 text-[11px] text-slate-500">{subtitle}</div>}
    </div>
  );
}
