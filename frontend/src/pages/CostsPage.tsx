import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { EChartsCoreOption } from 'echarts';
import { fetchAnalyticsCosts, type CostsResponse } from '../api/client';
import { EChart } from '../components/EChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { useTheme } from '../state/theme';
import { getChartThemeColors } from '../utils/chartTheme';
import { formatMoney } from '../utils/format';

type SecurityCostRow = CostsResponse['by_security'][number];

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, SecurityCostRow>();
const EMPTY_ROWS: SecurityCostRow[] = [];

export function CostsPage() {
  const { accounts, accountsParam } = useAccountScope();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-costs', accountsParam],
    queryFn: () => fetchAnalyticsCosts({ accounts: accountsParam }),
    enabled: accounts.length > 0,
  });

  const monthlyChartOption = useMemo<EChartsCoreOption>(() => {
    const colors = getChartThemeColors(isDark);
    const months = data?.by_month ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: colors.tooltipBg,
        borderColor: colors.tooltipBorder,
        textStyle: { color: colors.textStrong, fontSize: 12 },
      },
      legend: {
        top: 0,
        textStyle: { color: colors.text, fontSize: 11 },
      },
      grid: { left: 56, right: 16, top: 34, bottom: 32 },
      xAxis: {
        type: 'category',
        data: months.map(m => m.period),
        axisLabel: { color: colors.text, fontSize: 11 },
        axisLine: { lineStyle: { color: colors.axisLine } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: colors.text, fontSize: 11, formatter: '¥{value}' },
        splitLine: { lineStyle: { color: colors.gridLine } },
      },
      series: [
        {
          name: 'Commission',
          type: 'bar',
          stack: 'fees',
          itemStyle: { color: colors.accent },
          data: months.map(m => Number(m.commission)),
        },
        {
          name: 'Stamp Tax',
          type: 'bar',
          stack: 'fees',
          itemStyle: { color: colors.amber },
          data: months.map(m => Number(m.stamp_tax)),
        },
        {
          name: 'Transfer Fee',
          type: 'bar',
          stack: 'fees',
          itemStyle: { color: colors.purple },
          data: months.map(m => Number(m.transfer_fee)),
        },
      ],
    };
  }, [data?.by_month, isDark]);

  const columns = useMemo(
    () =>
      colHelper.columns([
        colHelper.accessor('code', {
          header: 'Security',
          cell: info => (
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{info.getValue()}</span>
              <span className="font-medium text-slate-900 dark:text-slate-100">{info.row.original.name}</span>
            </div>
          ),
        }),
        colHelper.accessor('fill_count', {
          header: () => <div className="text-right">Fills</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">{info.getValue()}</div>
          ),
        }),
        colHelper.accessor('turnover', {
          header: () => <div className="text-right">Turnover</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('commission', {
          header: () => <div className="text-right">Commission</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('stamp_tax', {
          header: () => <div className="text-right">Stamp Tax</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('transfer_fee', {
          header: () => <div className="text-right">Transfer</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-600 dark:text-slate-400">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('total_fees', {
          header: () => <div className="text-right">Total Fees</div>,
          cell: info => (
            <div className="text-right tabular-nums font-medium text-slate-900 dark:text-slate-100">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('fee_bps', {
          header: () => <div className="text-right">Drag (bps)</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-slate-600 dark:text-slate-300">
              {info.getValue()} bps
            </div>
          ),
        }),
        colHelper.accessor('min_comm_hits', {
          header: () => <div className="text-right">¥5 Min Hits</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-amber-700 dark:text-amber-300">
              {info.getValue() > 0 ? info.getValue() : '—'}
            </div>
          ),
        }),
      ]),
    []
  );

  const items = data?.by_security ?? EMPTY_ROWS;
  const table = useTable({ features, data: items, columns });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Fee Data Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">Import statements to analyze trading costs.</p>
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
          Trading Costs & Fee Drag
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
          Breakdown of commissions, stamp tax, transfer fees, and ¥5 minimum-commission floor hits.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          label="Total Trading Fees"
          value={s ? `¥${formatMoney(s.total_fees)}` : '—'}
          subtitle={s ? `${s.trade_fill_count} fills · Repo fees ¥${formatMoney(s.repo_fees)}` : undefined}
        />
        <KpiCard
          label="Commission / Stamp"
          value={s ? `¥${formatMoney(s.commission)}` : '—'}
          subtitle={s ? `Stamp ¥${formatMoney(s.stamp_tax)} · Transfer ¥${formatMoney(s.transfer_fee)}` : undefined}
        />
        <KpiCard
          label="Fee Drag (Turnover)"
          value={s ? `${s.fee_bps_of_turnover} bps` : '—'}
          subtitle={s ? `Turnover ¥${formatMoney(s.turnover, 0)}` : undefined}
        />
        <KpiCard
          label="Fee % of Gross P&L"
          value={s ? (s.fee_pct_of_gross_pnl ? `${s.fee_pct_of_gross_pnl}%` : '—') : '—'}
          subtitle={s ? `Eff. comm ${s.effective_comm_rate_bps} bps` : undefined}
        />
        <KpiCard
          label="¥5 Min-Comm Hits"
          value={s ? `${s.min_commission_hits}` : '—'}
          subtitle={
            s
              ? `${s.min_commission_hit_rate}% of fills · Avg trade ¥${formatMoney(s.min_commission_avg_trade, 0)}`
              : undefined
          }
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
        <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">Monthly Fee Breakdown</h2>
        <EChart option={monthlyChartOption} height={280} />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Fees by Security</h2>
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
                    Loading cost analytics…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    No trading fills recorded.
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
