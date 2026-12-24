import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { EChartsCoreOption } from 'echarts';
import { Search } from 'lucide-react';
import { fetchAnalyticsBySecurity, type SecurityScorecardItem } from '../api/client';
import { EChart } from '../components/EChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { useTheme } from '../state/theme';
import { getChartThemeColors } from '../utils/chartTheme';
import { formatMoney, formatNumber, formatSignedMoney, pnlColorClass } from '../utils/format';

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, SecurityScorecardItem>();
const EMPTY_ITEMS: SecurityScorecardItem[] = [];

export function SecuritiesPage() {
  const { accounts, accountsParam } = useAccountScope();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-by-security', accountsParam],
    queryFn: () => fetchAnalyticsBySecurity({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const filteredItems = useMemo(() => {
    const items = data?.items ?? EMPTY_ITEMS;
    const term = search.trim().toLowerCase();
    if (!term) return items;
    return items.filter(i => i.code.toLowerCase().includes(term) || i.name.toLowerCase().includes(term));
  }, [data?.items, search]);

  const topChartOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const items = data?.items ?? EMPTY_ITEMS;
    const winners = items.filter(i => Number(i.net_pnl) > 0).slice(0, 8);
    const losers = items
      .filter(i => Number(i.net_pnl) < 0)
      .slice(-8)
      .reverse();
    const combined = [...winners, ...losers].sort((a, b) => Number(a.net_pnl) - Number(b.net_pnl));

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      grid: { left: 100, right: 24, top: 16, bottom: 24 },
      xAxis: {
        type: 'value',
        axisLabel: { color: colors.text, fontSize: 11 },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      yAxis: {
        type: 'category',
        data: combined.map(i => `${i.name} (${i.code})`),
        axisLabel: { color: colors.text, fontSize: 11 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      series: [
        {
          name: 'Net P&L',
          type: 'bar',
          data: combined.map(i => ({
            value: Number(i.net_pnl),
            itemStyle: {
              color: Number(i.net_pnl) >= 0 ? colors.gain : colors.loss,
              borderRadius: 3,
            },
          })),
        },
      ],
    };
  }, [data?.items, isDark]);

  const columns = useMemo(
    () =>
      colHelper.columns([
        colHelper.accessor('code', {
          header: 'Security',
          cell: info => (
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <Link
                to={`/securities/${encodeURIComponent(info.getValue())}`}
                className="inline-flex items-center gap-1.5 hover:underline text-sky-700 dark:text-sky-400"
              >
                <span className="font-mono text-xs">{info.getValue()}</span>
                <span className="font-medium">{info.row.original.name}</span>
              </Link>
              {info.row.original.basis_estimated && (
                <span className="rounded bg-amber-50 border border-amber-200 px-1 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300">
                  Est.
                </span>
              )}
            </div>
          ),
        }),
        colHelper.accessor('trade_count', {
          header: () => <div className="text-right">Trades</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              {info.getValue()}{' '}
              <span className="text-xs text-slate-400">
                ({info.row.original.win_count}W/{info.row.original.loss_count}L)
              </span>
            </div>
          ),
        }),
        colHelper.accessor('win_rate', {
          header: () => <div className="text-right">Win Rate</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">{info.getValue()}%</div>
          ),
        }),
        colHelper.accessor('avg_holding_days', {
          header: () => <div className="text-right">Avg Hold</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">{info.getValue()}d</div>
          ),
        }),
        colHelper.accessor('fees', {
          header: () => <div className="text-right">Fees</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-slate-500 dark:text-slate-400">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('dividends', {
          header: () => <div className="text-right">Dividends</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-slate-600 dark:text-slate-300">
              {Number(info.getValue()) === 0 ? '—' : `¥${formatMoney(info.getValue())}`}
            </div>
          ),
        }),
        colHelper.accessor('net_pnl', {
          header: () => <div className="text-right">Net Trade P&L</div>,
          cell: info => (
            <div className={`text-right tabular-nums font-medium ${pnlColorClass(info.getValue())}`}>
              {formatSignedMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('open_qty', {
          header: () => <div className="text-right">Open Qty</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              {Number(info.getValue()) === 0 ? '—' : formatNumber(info.getValue())}
            </div>
          ),
        }),
      ]),
    []
  );

  const table = useTable({ features, data: filteredItems, columns });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Securities Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Import statements to view per-stock scorecards.</p>
        <Link
          to="/import"
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
        >
          Go to Import
        </Link>
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Securities Scorecard
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Realized P&L, win rate, fees, and dividends aggregated per security.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard label="Securities Traded" value={summary ? summary.security_count : '—'} />
        <KpiCard
          label="Profitable / Losing"
          value={summary ? `${summary.profitable_count} / ${summary.losing_count}` : '—'}
        />
        <KpiCard
          label="Total Realized P&L"
          value={summary ? formatSignedMoney(summary.total_net_pnl) : '—'}
          valueClassName={pnlColorClass(summary?.total_net_pnl)}
        />
        <KpiCard label="Total Dividends" value={summary ? `¥${formatMoney(summary.total_dividends)}` : '—'} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
        <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">
          Top Winners & Losers (Net P&L)
        </h2>
        <EChart option={topChartOption} height={300} />
      </div>

      <div className="relative w-full sm:w-72">
        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search security code or name…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs sm:text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200 dark:bg-slate-950/90 dark:text-slate-400 dark:border-slate-800">
              {table.getHeaderGroups().map(hg => (
                <tr key={hg.id}>
                  {hg.headers.map(header => (
                    <th key={header.id} className="px-4 py-2.5 font-medium">
                      {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/60">
              {isLoading ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    Loading securities scorecard…
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    No matching securities found.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map(row => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    {row.getAllCells().map(cell => (
                      <td key={cell.id} className="px-4 py-2.5">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
