import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EChartsCoreOption } from 'echarts';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  fetchAnalyticsBySector,
  fetchAnalyticsEquity,
  fetchAnalyticsRepo,
  fetchAnalyticsSummary,
  fetchMarketStatus,
  triggerMarketRefresh,
} from '../api/client';
import { EChart } from '../components/EChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { useTheme } from '../state/theme';
import { getChartThemeColors } from '../utils/chartTheme';
import { formatMoney, formatSignedMoney, pnlColorClass } from '../utils/format';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function DashboardPage() {
  const { accounts, accountsParam } = useAccountScope();
  const { theme } = useTheme();
  const location = useLocation();
  const queryClient = useQueryClient();
  const isDark = theme === 'dark';

  const [equityMode, setEquityMode] = useState<'equity' | 'twr'>('equity');

  const summaryQuery = useQuery({
    queryKey: ['analytics-summary', accountsParam],
    queryFn: () => fetchAnalyticsSummary({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const equityQuery = useQuery({
    queryKey: ['analytics-equity', accountsParam],
    queryFn: () => fetchAnalyticsEquity({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const sectorQuery = useQuery({
    queryKey: ['analytics-by-sector', accountsParam],
    queryFn: () => fetchAnalyticsBySector({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const repoQuery = useQuery({
    queryKey: ['analytics-repo', accountsParam],
    queryFn: () => fetchAnalyticsRepo({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const statusQuery = useQuery({
    queryKey: ['market-status'],
    queryFn: fetchMarketStatus,
    enabled: accounts.length > 0,
  });

  const refreshMutation = useMutation({
    mutationFn: () => triggerMarketRefresh({ sync: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['analytics-equity'] });
      void queryClient.invalidateQueries({ queryKey: ['analytics-by-sector'] });
      void queryClient.invalidateQueries({ queryKey: ['market-status'] });
    },
  });

  const equityOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const series = equityQuery.data?.series ?? [];
    const dates = series.map(s => s.date);
    const mainValues = series.map(s => (equityMode === 'equity' ? Number(s.equity) : s.cumulative_return_pct));
    const ddValues = series.map(s => s.drawdown_pct);

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { left: 68, right: 20, top: 18, height: '54%' },
        { left: 68, right: 20, top: '76%', height: '18%' },
      ],
      xAxis: [
        {
          type: 'category',
          data: dates,
          axisLabel: { show: false },
          axisLine: { lineStyle: { color: colors.axisLine } },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: dates,
          axisLabel: { color: colors.text, fontSize: 10 },
          axisLine: { lineStyle: { color: colors.axisLine } },
        },
      ],
      yAxis: [
        {
          type: 'value',
          scale: true,
          axisLabel: {
            color: colors.text,
            fontSize: 11,
            formatter: equityMode === 'equity' ? '¥{value}' : '{value}%',
          },
          splitLine: { lineStyle: { color: colors.gridLine } },
        },
        {
          type: 'value',
          gridIndex: 1,
          max: 0,
          axisLabel: { color: colors.text, fontSize: 10, formatter: '{value}%' },
          splitLine: { lineStyle: { color: colors.gridLine } },
        },
      ],
      series: [
        {
          name: equityMode === 'equity' ? 'Equity (¥)' : 'TWR (%)',
          type: 'line',
          showSymbol: false,
          smooth: false,
          data: mainValues,
          lineStyle: { color: colors.accent, width: 2 },
          areaStyle: {
            color: isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(2, 132, 199, 0.10)',
          },
        },
        {
          name: 'Drawdown (%)',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          showSymbol: false,
          data: ddValues,
          lineStyle: { color: colors.loss, width: 1.5 },
          areaStyle: {
            color: isDark ? 'rgba(52, 211, 153, 0.22)' : 'rgba(5, 150, 105, 0.18)',
          },
        },
      ],
    };
  }, [equityQuery.data?.series, equityMode, isDark]);

  const heatmapOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const items = equityQuery.data?.monthly_pnl ?? [];
    const years = Array.from(new Set(items.map(i => String(i.year)))).sort();
    const maxAbs = Math.max(1000, ...items.map(i => Math.abs(Number(i.pnl))));
    const data = items.map(i => [i.month - 1, years.indexOf(String(i.year)), Number(i.pnl)]);

    return {
      tooltip: {
        position: 'top',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      grid: { left: 52, right: 20, top: 14, bottom: 36 },
      xAxis: {
        type: 'category',
        data: MONTH_LABELS,
        splitArea: { show: true },
        axisLabel: { color: colors.text, fontSize: 11 },
      },
      yAxis: {
        type: 'category',
        data: years,
        splitArea: { show: true },
        axisLabel: { color: colors.text, fontSize: 11 },
      },
      visualMap: {
        min: -maxAbs,
        max: maxAbs,
        show: false,
        inRange: {
          color: [colors.loss, isDark ? '#1e293b' : '#f1f5f9', colors.gain],
        },
      },
      series: [
        {
          name: 'Monthly P&L',
          type: 'heatmap',
          data,
          label: {
            show: true,
            fontSize: 10,
            color: colors.textStrong,
            formatter: (params: { value?: number[] }) => {
              const v = params.value?.[2] ?? 0;
              if (Math.abs(v) >= 1000) return `${v >= 0 ? '+' : ''}${(v / 1000).toFixed(1)}k`;
              return `${v >= 0 ? '+' : ''}${Math.round(v)}`;
            },
          },
          itemStyle: {
            borderColor: isDark ? '#0f172a' : '#ffffff',
            borderWidth: 2,
            borderRadius: 4,
          },
        },
      ],
    };
  }, [equityQuery.data?.monthly_pnl, isDark]);

  const sectorChartOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const items = [...(sectorQuery.data?.items ?? [])]
      .slice(0, 12)
      .sort((a, b) => Number(a.net_pnl) - Number(b.net_pnl));

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      grid: { left: 96, right: 24, top: 14, bottom: 24 },
      xAxis: {
        type: 'value',
        axisLabel: { color: colors.text, fontSize: 11 },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      yAxis: {
        type: 'category',
        data: items.map(i => i.sector),
        axisLabel: { color: colors.text, fontSize: 11 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      series: [
        {
          name: 'Net P&L',
          type: 'bar',
          data: items.map(i => ({
            value: Number(i.net_pnl),
            itemStyle: {
              color: Number(i.net_pnl) >= 0 ? colors.gain : colors.loss,
              borderRadius: 3,
            },
          })),
        },
      ],
    };
  }, [sectorQuery.data?.items, isDark]);

  if (accounts.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 p-10 text-center space-y-3">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Welcome to Plutus</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import your broker statement PDFs to view your mark-to-market dashboard and K-line charts.
        </p>
        <Link
          to={`/import${location.search}`}
          className="inline-flex items-center rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
        >
          Go to Import
        </Link>
      </div>
    );
  }

  const kpis = summaryQuery.data?.kpis;
  const eqSum = equityQuery.data?.summary;
  const repoSum = repoQuery.data?.summary;
  const mktStatus = statusQuery.data;

  return (
    <div className="space-y-6">
      {/* Header & Market Data Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Dashboard</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Mark-to-market equity, drawdown, monthly P&amp;L, and sector performance
          </p>
        </div>

        <div className="flex items-center gap-3">
          {mktStatus && (
            <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
              Prices: {mktStatus.cached_security_count}/{mktStatus.security_count} cached
              {mktStatus.latest_bar_date ? ` · ${mktStatus.latest_bar_date}` : ''}
            </span>
          )}
          <button
            type="button"
            onClick={() => refreshMutation.mutate()}
            disabled={refreshMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
            <span>{refreshMutation.isPending ? 'Refreshing…' : 'Refresh Prices'}</span>
          </button>
        </div>
      </div>

      {/* Unpriced codes warning */}
      {eqSum && eqSum.unpriced_codes.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            Missing market bars for {eqSum.unpriced_codes.length} code(s) ({eqSum.unpriced_codes.slice(0, 5).join(', ')}
            {eqSum.unpriced_codes.length > 5 ? '…' : ''}). Valuation falls back to statement prices until you refresh.
          </span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiCard
          label="Realized Net P&L"
          value={kpis ? formatSignedMoney(kpis.net_pnl) : '—'}
          subtitle={eqSum ? `TWR ${eqSum.twr_pct >= 0 ? '+' : ''}${eqSum.twr_pct}%` : undefined}
          valueClassName={kpis ? pnlColorClass(kpis.net_pnl) : undefined}
        />
        <KpiCard
          label="Win Rate"
          value={kpis ? `${kpis.win_rate}%` : '—'}
          subtitle={kpis ? `${kpis.win_count}W / ${kpis.loss_count}L` : undefined}
        />
        <KpiCard
          label="Profit Factor"
          value={kpis?.profit_factor ?? '—'}
          subtitle={kpis ? `Exp ${formatSignedMoney(kpis.expectancy)}` : undefined}
        />
        <KpiCard
          label="Total Fees"
          value={kpis ? `¥${formatMoney(kpis.total_fees)}` : '—'}
          subtitle={kpis ? `${kpis.trade_count} round-trips` : undefined}
        />
        <KpiCard
          label="Repo Income"
          value={repoSum ? formatSignedMoney(repoSum.net_income) : '—'}
          subtitle={repoSum ? `Yield ${repoSum.annualized_yield}%` : undefined}
          valueClassName={repoSum ? pnlColorClass(repoSum.net_income) : undefined}
        />
        <KpiCard
          label="Max Drawdown"
          value={eqSum ? `${eqSum.max_drawdown_pct}%` : '—'}
          subtitle={eqSum?.max_drawdown_trough_date ?? undefined}
          valueClassName={eqSum && eqSum.max_drawdown_pct < 0 ? 'text-emerald-600 dark:text-emerald-400' : undefined}
        />
      </div>

      {/* Mark-to-Market Equity & Drawdown */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Mark-to-Market Equity &amp; Drawdown
            </h2>
            {eqSum && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Latest Equity: <strong className="tabular-nums">¥{formatMoney(eqSum.latest_equity)}</strong> · Net
                Deposits: <strong className="tabular-nums">¥{formatMoney(eqSum.net_deposited)}</strong> · MTM P&amp;L:{' '}
                <strong className={`tabular-nums ${pnlColorClass(eqSum.total_pnl)}`}>
                  {formatSignedMoney(eqSum.total_pnl)}
                </strong>
              </p>
            )}
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900 text-xs">
            <button
              type="button"
              onClick={() => setEquityMode('equity')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                equityMode === 'equity'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              Equity (¥)
            </button>
            <button
              type="button"
              onClick={() => setEquityMode('twr')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                equityMode === 'twr'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              TWR (%)
            </button>
          </div>
        </div>

        {(equityQuery.data?.series.length ?? 0) === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500">No equity history available yet.</div>
        ) : (
          <EChart option={equityOption} height={340} />
        )}
      </div>

      {/* Bottom Grid: Monthly P&L Heatmap + Sector Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Monthly P&amp;L Heatmap</h2>
          {(equityQuery.data?.monthly_pnl.length ?? 0) === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">No monthly P&amp;L data yet.</div>
          ) : (
            <EChart option={heatmapOption} height={260} />
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sector Breakdown</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {sectorQuery.data?.summary.sector_count ?? 0} sectors
            </span>
          </div>
          {(sectorQuery.data?.items.length ?? 0) === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">No sector breakdown available yet.</div>
          ) : (
            <EChart option={sectorChartOption} height={260} />
          )}
        </div>
      </div>

      {/* Sector Table */}
      {(sectorQuery.data?.items.length ?? 0) > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sector Scorecard</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900 text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Sector</th>
                  <th className="px-4 py-2.5 font-medium text-right">Securities</th>
                  <th className="px-4 py-2.5 font-medium text-right">Trades</th>
                  <th className="px-4 py-2.5 font-medium text-right">Win Rate</th>
                  <th className="px-4 py-2.5 font-medium text-right">Net P&amp;L</th>
                  <th className="px-4 py-2.5 font-medium text-right">Open Exposure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {sectorQuery.data!.items.map(s => (
                  <tr key={s.sector} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{s.sector}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {s.security_count}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {s.trade_count}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      {s.win_rate}%
                    </td>
                    <td className={`px-4 py-2.5 text-right tabular-nums font-medium ${pnlColorClass(s.net_pnl)}`}>
                      {formatSignedMoney(s.net_pnl)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-600 dark:text-slate-300">
                      ¥{formatMoney(s.open_market_value)} ({s.exposure_pct}%)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
