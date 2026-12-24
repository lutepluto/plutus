import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { EChartsCoreOption } from 'echarts';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { fetchAnalyticsRoundTrips, fetchAnalyticsSummary, type RoundTripItem } from '../api/client';
import { EChart } from '../components/EChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { useTheme } from '../state/theme';
import { getChartThemeColors } from '../utils/chartTheme';
import { formatMoney, formatNumber, formatSignedMoney, pnlColorClass } from '../utils/format';

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, RoundTripItem>();
const EMPTY_ROWS: RoundTripItem[] = [];

export function TradesPage() {
  const { accounts, accountsParam, isCombined, formatAccountShort } = useAccountScope();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [sortBy, setSortBy] = useState<'exit_date' | 'net_pnl' | 'return_pct' | 'holding_days'>('exit_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const summaryQuery = useQuery({
    queryKey: ['analytics-summary', accountsParam, fromDate, toDate],
    queryFn: () =>
      fetchAnalyticsSummary({
        accounts: accountsParam,
        from: fromDate || undefined,
        to: toDate || undefined,
      }),
    enabled: accounts.length > 0,
  });

  const roundTripsQuery = useQuery({
    queryKey: ['analytics-roundtrips', accountsParam, fromDate, toDate, codeFilter, sortBy, sortDir],
    queryFn: () =>
      fetchAnalyticsRoundTrips({
        accounts: accountsParam,
        from: fromDate || undefined,
        to: toDate || undefined,
        code: codeFilter || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
        limit: 200,
      }),
    enabled: accounts.length > 0,
  });

  const toggleSort = (col: 'exit_date' | 'net_pnl' | 'return_pct' | 'holding_days') => {
    if (sortBy === col) {
      setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const histogramOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const buckets = summaryQuery.data?.pnl_histogram ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      grid: { left: 48, right: 16, top: 20, bottom: 52 },
      xAxis: {
        type: 'category',
        data: buckets.map(b => b.label),
        axisLabel: { color: colors.text, fontSize: 10, rotate: 28 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      yAxis: {
        type: 'value',
        name: 'Trades',
        nameTextStyle: { color: colors.text, fontSize: 11 },
        axisLabel: { color: colors.text, fontSize: 11 },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      series: [
        {
          name: 'Round-Trips',
          type: 'bar',
          data: buckets.map(b => ({
            value: b.count,
            itemStyle: { color: b.is_positive ? colors.gain : colors.loss, borderRadius: [4, 4, 0, 0] },
          })),
        },
      ],
    };
  }, [summaryQuery.data?.pnl_histogram, isDark]);

  const scatterOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const pts = summaryQuery.data?.hold_vs_return ?? [];
    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      grid: { left: 52, right: 18, top: 20, bottom: 38 },
      xAxis: {
        type: 'value',
        name: 'Hold Days',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: colors.text, fontSize: 11 },
        axisLabel: { color: colors.text, fontSize: 11 },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      yAxis: {
        type: 'value',
        name: 'Return %',
        nameTextStyle: { color: colors.text, fontSize: 11 },
        axisLabel: { color: colors.text, fontSize: 11, formatter: '{value}%' },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      series: [
        {
          name: 'Trades',
          type: 'scatter',
          symbolSize: 8,
          data: pts.map(p => ({
            value: [p.holding_days, p.return_pct],
            name: `${p.code} ${p.name} (${p.exit_date})`,
            itemStyle: { color: p.net_pnl >= 0 ? colors.gain : colors.loss, opacity: 0.78 },
          })),
        },
      ],
    };
  }, [summaryQuery.data?.hold_vs_return, isDark]);

  const columns = useMemo(() => {
    return colHelper.columns([
      ...(isCombined
        ? [
            colHelper.display({
              id: 'account',
              header: 'Account',
              cell: info => (
                <span className="text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  {formatAccountShort(info.row.original)}
                </span>
              ),
            }),
          ]
        : []),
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
              <span
                title="Opening cost basis estimated from statement snapshot"
                className="rounded bg-amber-50 border border-amber-200 px-1 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300"
              >
                Est.
              </span>
            )}
          </div>
        ),
      }),
      colHelper.accessor('entry_date', {
        header: 'Entry → Exit',
        cell: info => (
          <span className="tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
            {info.getValue()} → {info.row.original.exit_date}
          </span>
        ),
      }),
      colHelper.accessor('holding_days', {
        header: () => <div className="text-right">Hold</div>,
        cell: info => (
          <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">{info.getValue()}d</div>
        ),
      }),
      colHelper.accessor('qty', {
        header: () => <div className="text-right">Qty</div>,
        cell: info => (
          <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
            {formatNumber(info.getValue())}
          </div>
        ),
      }),
      colHelper.accessor('avg_buy_price', {
        header: () => <div className="text-right">Avg Buy / Sell</div>,
        cell: info => (
          <div className="text-right tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
            {formatNumber(info.getValue(), 3)} / {formatNumber(info.row.original.avg_sell_price, 3)}
          </div>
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
      colHelper.accessor('net_pnl', {
        header: () => <div className="text-right">Net P&L</div>,
        cell: info => (
          <div className={`text-right tabular-nums font-medium ${pnlColorClass(info.getValue())}`}>
            {formatSignedMoney(info.getValue())}
          </div>
        ),
      }),
      colHelper.accessor('return_pct', {
        header: () => <div className="text-right">Return</div>,
        cell: info => {
          const v = Number(info.getValue());
          return (
            <div className={`text-right tabular-nums font-medium ${pnlColorClass(v)}`}>
              {v > 0 ? '+' : ''}
              {info.getValue()}%
            </div>
          );
        },
      }),
    ]);
  }, [isCombined, formatAccountShort]);

  const items = roundTripsQuery.data?.items ?? EMPTY_ROWS;
  const table = useTable({ features, data: items, columns });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Trades Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import broker statements to analyze FIFO round-trips and trading performance.
        </p>
        <Link
          to="/import"
          className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
        >
          Go to Import
        </Link>
      </div>
    );
  }

  const kpis = summaryQuery.data?.kpis;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            FIFO Round-Trips & Performance
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Per-account FIFO matched trades (excluding reverse-repo cash management).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={e => setFromDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={e => setToDate(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          />
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <KpiCard
          label="Net Realized P&L"
          value={kpis ? formatSignedMoney(kpis.net_pnl) : '—'}
          valueClassName={pnlColorClass(kpis?.net_pnl)}
          subtitle={
            kpis ? `Gross ${formatSignedMoney(kpis.gross_pnl)} · Fees ¥${formatMoney(kpis.total_fees)}` : undefined
          }
        />
        <KpiCard
          label="Win Rate"
          value={kpis ? `${kpis.win_rate}%` : '—'}
          subtitle={kpis ? `${kpis.win_count}W / ${kpis.loss_count}L (${kpis.trade_count} trades)` : undefined}
        />
        <KpiCard
          label="Profit Factor"
          value={kpis ? (kpis.profit_factor ?? '∞') : '—'}
          subtitle={kpis ? `Payoff ${kpis.payoff_ratio ?? '—'}x` : undefined}
        />
        <KpiCard
          label="Expectancy / Trade"
          value={kpis ? formatSignedMoney(kpis.expectancy) : '—'}
          valueClassName={pnlColorClass(kpis?.expectancy)}
          subtitle={kpis ? `Avg W ${formatSignedMoney(kpis.avg_win)}` : undefined}
        />
        <KpiCard
          label="Avg Hold Days"
          value={kpis ? `${kpis.avg_holding_days}d` : '—'}
          subtitle={kpis ? `Win ${kpis.avg_win_holding_days}d · Loss ${kpis.avg_loss_holding_days}d` : undefined}
        />
        <KpiCard
          label="Max Losing Streak"
          value={kpis ? `${kpis.max_losing_streak}` : '—'}
          subtitle={kpis ? `Best win streak: ${kpis.max_winning_streak}` : undefined}
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Net P&L Distribution</h2>
          <EChart option={histogramOption} height={260} />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Holding Days vs Return %</h2>
          <EChart option={scatterOption} height={260} />
        </div>
      </div>

      {/* Filter + Sort bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Filter by code or name…"
            value={codeFilter}
            onChange={e => setCodeFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs sm:text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-500 dark:text-slate-400 mr-1">Sort:</span>
          {(
            [
              ['exit_date', 'Exit Date'],
              ['net_pnl', 'Net P&L'],
              ['return_pct', 'Return %'],
              ['holding_days', 'Hold Days'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleSort(key)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium cursor-pointer transition-colors ${
                sortBy === key
                  ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
              }`}
            >
              <span>{label}</span>
              {sortBy === key &&
                (sortDir === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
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
              {roundTripsQuery.isLoading ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    Computing FIFO round-trips…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    No closed round-trips match the current filter.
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
