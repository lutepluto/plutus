import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { EChartsCoreOption } from 'echarts';
import { fetchAnalyticsRepo, type RepoPairItem } from '../api/client';
import { EChart } from '../components/EChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { useTheme } from '../state/theme';
import { getChartThemeColors } from '../utils/chartTheme';
import { formatMoney, formatSignedMoney, pnlColorClass } from '../utils/format';

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, RepoPairItem>();
const EMPTY_PAIRS: RepoPairItem[] = [];

export function CashMgmtPage() {
  const { accounts, accountsParam, isCombined, formatAccountShort } = useAccountScope();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-repo', accountsParam],
    queryFn: () => fetchAnalyticsRepo({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const monthlyIncomeOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const months = data?.by_month ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      legend: { top: 0, textStyle: { color: colors.text, fontSize: 11 } },
      grid: { left: 52, right: 48, top: 34, bottom: 32 },
      xAxis: {
        type: 'category',
        data: months.map(m => m.period),
        axisLabel: { color: colors.text, fontSize: 11 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      yAxis: [
        {
          type: 'value',
          name: 'Income (¥)',
          nameTextStyle: { color: colors.text, fontSize: 11 },
          axisLabel: { color: colors.text, fontSize: 11 },
          splitLine: { lineStyle: { color: colors.gridLine } },
        },
        {
          type: 'value',
          name: 'Yield %',
          nameTextStyle: { color: colors.text, fontSize: 11 },
          axisLabel: { color: colors.text, fontSize: 11, formatter: '{value}%' },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Net Repo Income',
          type: 'bar',
          itemStyle: { color: colors.gain, borderRadius: [4, 4, 0, 0] },
          data: months.map(m => Number(m.net_income)),
        },
        {
          name: 'Annualized Yield %',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          itemStyle: { color: colors.accent },
          data: months.map(m => Number(m.annualized_yield)),
        },
      ],
    };
  }, [data?.by_month, isDark]);

  const idleTimelineOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const pts = data?.idle_cash_timeline ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      legend: { top: 0, textStyle: { color: colors.text, fontSize: 11 } },
      grid: { left: 64, right: 16, top: 34, bottom: 32 },
      xAxis: {
        type: 'category',
        data: pts.map(p => p.date),
        axisLabel: { color: colors.text, fontSize: 10 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: colors.text, fontSize: 11 },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      series: [
        {
          name: 'Repo Deployed',
          type: 'line',
          stack: 'cash',
          areaStyle: { opacity: 0.35 },
          showSymbol: false,
          itemStyle: { color: colors.accent },
          data: pts.map(p => Number(p.repo_deployed)),
        },
        {
          name: 'Idle Cash',
          type: 'line',
          stack: 'cash',
          areaStyle: { opacity: 0.25 },
          showSymbol: false,
          itemStyle: { color: colors.amber },
          data: pts.map(p => Number(p.idle_cash)),
        },
      ],
    };
  }, [data?.idle_cash_timeline, isDark]);

  const columns = useMemo(
    () =>
      colHelper.columns([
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
          header: 'Repo',
          cell: info => (
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{info.getValue()}</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{info.row.original.name}</span>
            </div>
          ),
        }),
        colHelper.accessor('lend_date', {
          header: 'Lend → Return',
          cell: info => (
            <span className="tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
              {info.getValue()} → {info.row.original.return_date} ({info.row.original.days}d)
            </span>
          ),
        }),
        colHelper.accessor('principal', {
          header: () => <div className="text-right">Principal</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-800 dark:text-slate-200">
              ¥{formatMoney(info.getValue(), 0)}
            </div>
          ),
        }),
        colHelper.accessor('rate_pct', {
          header: () => <div className="text-right">Rate %</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">{info.getValue()}%</div>
          ),
        }),
        colHelper.accessor('fee', {
          header: () => <div className="text-right">Fee</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-slate-500 dark:text-slate-400">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('net_income', {
          header: () => <div className="text-right">Net Income</div>,
          cell: info => (
            <div className={`text-right tabular-nums font-medium ${pnlColorClass(info.getValue())}`}>
              {formatSignedMoney(info.getValue())}
            </div>
          ),
        }),
      ]),
    [isCombined, formatAccountShort]
  );

  const pairs = data?.pairs ?? EMPTY_PAIRS;
  const table = useTable({ features, data: pairs, columns });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Cash Management Data Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import statements to track reverse-repo (GC001 / R-001) income and idle cash.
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

  const s = data?.summary;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Cash Management (GC001 / R-001)
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Reverse-repo yield, net interest income, and idle cash utilization separated from equity trading.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Net Repo Income"
          value={s ? formatSignedMoney(s.net_income) : '—'}
          valueClassName={pnlColorClass(s?.net_income)}
          subtitle={s ? `Gross ¥${formatMoney(s.gross_interest)} · Fees ¥${formatMoney(s.total_fees)}` : undefined}
        />
        <KpiCard
          label="Annualized Yield"
          value={s ? `${s.annualized_yield}%` : '—'}
          subtitle={s ? `Avg quoted rate ${s.avg_rate_pct}%` : undefined}
        />
        <KpiCard
          label="Total Cash Income"
          value={s ? `¥${formatMoney(s.total_cash_mgmt_income)}` : '—'}
          subtitle={s ? `Incl. bank interest ¥${formatMoney(s.interest_income)}` : undefined}
        />
        <KpiCard
          label="Repo Transactions"
          value={s ? `${s.trade_count}` : '—'}
          subtitle={s ? `Avg deployed ¥${formatMoney(s.avg_repo_deployed, 0)}/d` : undefined}
        />
        <KpiCard
          label="Cash Utilization"
          value={s ? `${s.cash_utilization_pct}%` : '—'}
          subtitle={s ? `Avg idle cash ¥${formatMoney(s.avg_idle_cash, 0)}` : undefined}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Monthly Repo Income & Yield</h2>
          <EChart option={monthlyIncomeOption} height={260} />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Idle Cash vs Repo Deployed</h2>
          <EChart option={idleTimelineOption} height={260} />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Recent Repo Pairs</h2>
        </div>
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
                    Loading repo transactions…
                  </td>
                </tr>
              ) : pairs.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    No reverse-repo transactions found for the selected accounts.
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
