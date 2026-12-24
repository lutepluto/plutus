import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
import {
  fetchSecurityBars,
  fetchSecurityDetail,
  fetchSecurityTrades,
  triggerMarketRefresh,
  type RoundTripItem,
  type SecurityFillItem,
} from '../api/client';
import { KLineChart, type KLineMaConfig } from '../components/KLineChart';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { formatMoney, formatNumber, formatSignedMoney, kindBadgeClass, pnlColorClass } from '../utils/format';

type RangePreset = '1M' | '3M' | '6M' | '1Y' | 'ALL';

const rtFeatures = tableFeatures({});
const rtColHelper = createColumnHelper<typeof rtFeatures, RoundTripItem>();
const fillFeatures = tableFeatures({});
const fillColHelper = createColumnHelper<typeof fillFeatures, SecurityFillItem>();

const EMPTY_RTS: RoundTripItem[] = [];
const EMPTY_FILLS: SecurityFillItem[] = [];

function shiftIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function SecurityDetailPage() {
  const { code = '' } = useParams<{ code: string }>();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { accountsParam, isCombined, isLoadingAccounts, formatAccountShort } = useAccountScope();

  const [adjust, setAdjust] = useState<'none' | 'qfq'>('none');
  const [rangePreset, setRangePreset] = useState<RangePreset>('ALL');
  const [customZoom, setCustomZoom] = useState<{ from: string; to: string } | null>(null);
  const [activeRtId, setActiveRtId] = useState<string | null>(null);
  const [showMa, setShowMa] = useState<KLineMaConfig>({ ma5: true, ma10: true, ma20: true });

  const detailQuery = useQuery({
    queryKey: ['security-detail', code, accountsParam],
    queryFn: () => fetchSecurityDetail(code, accountsParam),
    enabled: Boolean(code) && !isLoadingAccounts,
  });

  const barsQuery = useQuery({
    queryKey: ['security-bars', code, adjust],
    queryFn: () => fetchSecurityBars(code, { adjust }),
    enabled: Boolean(code) && !isLoadingAccounts,
  });

  const tradesQuery = useQuery({
    queryKey: ['security-trades', code, accountsParam, adjust],
    queryFn: () => fetchSecurityTrades(code, { accounts: accountsParam, adjust }),
    enabled: Boolean(code) && !isLoadingAccounts,
  });

  const refreshMutation = useMutation({
    mutationFn: () => triggerMarketRefresh({ codes: [code], sync: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['security-detail', code] });
      void queryClient.invalidateQueries({ queryKey: ['security-bars', code] });
      void queryClient.invalidateQueries({ queryKey: ['security-trades', code] });
      void queryClient.invalidateQueries({ queryKey: ['market-status'] });
    },
  });

  const bars = barsQuery.data?.bars;
  const effectiveZoom = useMemo(() => {
    if (customZoom) return customZoom;
    if (!bars || bars.length === 0 || rangePreset === 'ALL') return null;
    const lastDate = bars[bars.length - 1].date;
    const daysMap: Record<Exclude<RangePreset, 'ALL'>, number> = {
      '1M': 31,
      '3M': 92,
      '6M': 183,
      '1Y': 365,
    };
    return { from: shiftIsoDate(lastDate, -daysMap[rangePreset]), to: lastDate };
  }, [bars, rangePreset, customZoom]);

  const handleSelectPreset = (preset: RangePreset) => {
    setRangePreset(preset);
    setCustomZoom(null);
    setActiveRtId(null);
  };

  const handleZoomToRoundTrip = (rt: RoundTripItem) => {
    setActiveRtId(rt.id);
    setCustomZoom({
      from: shiftIsoDate(rt.entry_date, -14),
      to: shiftIsoDate(rt.exit_date, 14),
    });
  };

  const sec = detailQuery.data?.security;
  const stats = detailQuery.data?.stats;
  const currency = sec?.currency ?? barsQuery.data?.currency ?? 'CNY';
  const currSymbol = currency === 'HKD' ? 'HK$' : '¥';

  const rtColumns = useMemo(
    () =>
      rtColHelper.columns([
        ...(isCombined
          ? [
              rtColHelper.display({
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
        rtColHelper.accessor('entry_date', {
          header: 'Entry',
          cell: info => <span className="tabular-nums text-xs">{info.getValue()}</span>,
        }),
        rtColHelper.accessor('exit_date', {
          header: 'Exit',
          cell: info => <span className="tabular-nums text-xs">{info.getValue()}</span>,
        }),
        rtColHelper.accessor('holding_days', {
          header: () => <div className="text-right">Hold</div>,
          cell: info => <div className="text-right tabular-nums text-xs">{info.getValue()}d</div>,
        }),
        rtColHelper.accessor('qty', {
          header: () => <div className="text-right">Qty</div>,
          cell: info => <div className="text-right tabular-nums text-xs">{formatNumber(info.getValue(), 0)}</div>,
        }),
        rtColHelper.accessor('avg_buy_price', {
          header: () => <div className="text-right">Avg Buy</div>,
          cell: info => <div className="text-right tabular-nums text-xs">{formatNumber(info.getValue(), 3)}</div>,
        }),
        rtColHelper.accessor('avg_sell_price', {
          header: () => <div className="text-right">Avg Sell</div>,
          cell: info => <div className="text-right tabular-nums text-xs">{formatNumber(info.getValue(), 3)}</div>,
        }),
        rtColHelper.accessor('net_pnl', {
          header: () => <div className="text-right">Net P&L</div>,
          cell: info => (
            <div className={`text-right tabular-nums text-xs font-medium ${pnlColorClass(info.getValue())}`}>
              {formatSignedMoney(info.getValue())}
            </div>
          ),
        }),
        rtColHelper.accessor('return_pct', {
          header: () => <div className="text-right">Return</div>,
          cell: info => (
            <div className={`text-right tabular-nums text-xs font-medium ${pnlColorClass(info.getValue())}`}>
              {Number(info.getValue()) > 0 ? '+' : ''}
              {info.getValue()}%
            </div>
          ),
        }),
      ]),
    [isCombined, formatAccountShort]
  );

  const fillColumns = useMemo(
    () =>
      fillColHelper.columns([
        ...(isCombined
          ? [
              fillColHelper.display({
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
        fillColHelper.accessor('date', {
          header: 'Date',
          cell: info => <span className="tabular-nums text-xs">{info.getValue()}</span>,
        }),
        fillColHelper.accessor('side', {
          header: 'Side',
          cell: info => (
            <span
              className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${kindBadgeClass(info.getValue())}`}
            >
              {info.getValue()}
            </span>
          ),
        }),
        fillColHelper.accessor('qty', {
          header: () => <div className="text-right">Qty</div>,
          cell: info => <div className="text-right tabular-nums text-xs">{formatNumber(info.getValue(), 0)}</div>,
        }),
        fillColHelper.accessor('price_exec', {
          header: () => <div className="text-right">Exec Price</div>,
          cell: info => {
            const sym = info.row.original.currency_exec === 'HKD' ? 'HK$' : '¥';
            return (
              <div className="text-right tabular-nums text-xs">
                {sym}
                {formatNumber(info.getValue(), 3)}
              </div>
            );
          },
        }),
        fillColHelper.accessor('exec_value', {
          header: () => <div className="text-right">Exec Value</div>,
          cell: info => {
            const sym = info.row.original.currency_exec === 'HKD' ? 'HK$' : '¥';
            return (
              <div className="text-right tabular-nums text-xs font-medium">
                {sym}
                {formatMoney(info.getValue())}
              </div>
            );
          },
        }),
        fillColHelper.accessor('total_fee', {
          header: () => <div className="text-right">Fees</div>,
          cell: info => (
            <div className="text-right tabular-nums text-xs text-slate-600 dark:text-slate-400">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
        fillColHelper.accessor('day_range_pct', {
          header: () => <div className="text-right">Day Range %</div>,
          cell: info => {
            const v = info.getValue();
            if (v === null) return <div className="text-right text-xs text-slate-400">—</div>;
            return (
              <div className="flex items-center justify-end gap-2">
                <div className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-sky-500" style={{ width: `${v}%` }} />
                </div>
                <span className="tabular-nums text-xs text-slate-700 dark:text-slate-300 w-10 text-right">
                  {v.toFixed(0)}%
                </span>
              </div>
            );
          },
        }),
      ]),
    [isCombined, formatAccountShort]
  );

  const rtTable = useTable({
    features: rtFeatures,
    data: tradesQuery.data?.round_trips ?? EMPTY_RTS,
    columns: rtColumns,
  });

  const fillTable = useTable({
    features: fillFeatures,
    data: tradesQuery.data?.fills ?? EMPTY_FILLS,
    columns: fillColumns,
  });

  if (detailQuery.isError) {
    return (
      <div className="space-y-4">
        <Link
          to={`/securities${location.search}`}
          className="inline-flex items-center gap-1.5 text-sm text-sky-600 dark:text-sky-400 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Securities
        </Link>
        <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10 p-6 text-sm text-rose-700 dark:text-rose-300">
          Security {code} not found or could not be loaded.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to={`/securities${location.search}`}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Securities
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              <span className="font-mono mr-2">{code}</span>
              {sec?.name ?? ''}
            </h1>
            {sec?.industry && (
              <span className="rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-xs font-medium text-sky-700 dark:bg-sky-500/15 dark:border-sky-500/30 dark:text-sky-300">
                {sec.industry}
              </span>
            )}
            {sec?.market && (
              <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300">
                {sec.market} · {sec.type}
              </span>
            )}
          </div>
        </div>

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

      {/* Staleness notice */}
      {sec?.is_stale && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {sec.bar_count === 0
                ? `No cached K-line bars for ${code}. Click Refresh Prices to fetch from AKShare.`
                : `Cached prices for ${code} may be stale (last bar: ${sec.last_bar_date}).`}
            </span>
          </div>
        </div>
      )}

      {/* K-Line Chart Card */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Adjust toggle */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900 text-xs">
            <button
              type="button"
              onClick={() => setAdjust('none')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                adjust === 'none'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              不复权
            </button>
            <button
              type="button"
              onClick={() => setAdjust('qfq')}
              className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                adjust === 'qfq'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
              }`}
            >
              前复权
            </button>
          </div>

          {/* Range presets */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900 text-xs">
            {(['1M', '3M', '6M', '1Y', 'ALL'] as const).map(p => (
              <button
                key={p}
                type="button"
                onClick={() => handleSelectPreset(p)}
                className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                  rangePreset === p && !customZoom
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          {/* MA toggles */}
          <div className="flex items-center gap-1.5 text-xs">
            {(['ma5', 'ma10', 'ma20'] as const).map(key => (
              <button
                key={key}
                type="button"
                onClick={() => setShowMa(prev => ({ ...prev, [key]: !prev[key] }))}
                className={`rounded-md border px-2 py-1 font-mono text-[11px] cursor-pointer ${
                  showMa[key]
                    ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'border-slate-200 text-slate-400 dark:border-slate-700 dark:text-slate-500'
                }`}
              >
                {key.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {barsQuery.isLoading ? (
          <div className="py-24 text-center text-sm text-slate-500">Loading K-line bars…</div>
        ) : !bars || bars.length === 0 ? (
          <div className="py-20 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">No daily price bars cached for {code} yet.</p>
            <button
              type="button"
              onClick={() => refreshMutation.mutate()}
              disabled={refreshMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshMutation.isPending ? 'animate-spin' : ''}`} />
              <span>Fetch K-Line Data</span>
            </button>
          </div>
        ) : (
          <KLineChart
            bars={bars}
            markers={tradesQuery.data?.markers ?? []}
            avgCostSeries={tradesQuery.data?.avg_cost_series ?? []}
            holdingPeriods={tradesQuery.data?.holding_periods ?? []}
            currency={currency}
            showMa={showMa}
            isCombined={isCombined}
            zoomRange={effectiveZoom}
          />
        )}
      </div>

      {/* Stats Summary */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiCard
            label="Round-Trips"
            value={`${stats.trade_count}`}
            subtitle={`${stats.win_count}W / ${stats.loss_count}L`}
          />
          <KpiCard label="Win Rate" value={`${stats.win_rate}%`} />
          <KpiCard
            label="Net P&L"
            value={formatSignedMoney(stats.net_pnl)}
            valueClassName={pnlColorClass(stats.net_pnl)}
          />
          <KpiCard label="Total Fees" value={`¥${formatMoney(stats.fees)}`} />
          <KpiCard label="Avg Hold" value={`${stats.avg_holding_days}d`} />
          <KpiCard
            label="Open Position"
            value={Number(stats.open_qty) > 0 ? formatNumber(stats.open_qty, 0) : 'Flat'}
            subtitle={stats.avg_open_cost ? `Avg ${currSymbol}${formatNumber(stats.avg_open_cost, 3)}` : undefined}
          />
        </div>
      )}

      {/* Round-Trips Table (click row to zoom chart) */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Round-Trips ({tradesQuery.data?.round_trips.length ?? 0})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">Click a row to zoom chart to trade</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              {rtTable.getHeaderGroups().map(hg => (
                <tr
                  key={hg.id}
                  className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900 text-xs text-slate-500 dark:text-slate-400"
                >
                  {hg.headers.map(h => (
                    <th key={h.id} className="px-3 py-2.5 font-medium">
                      <rtTable.FlexRender header={h} />
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rtTable.getRowModel().rows.length === 0 ? (
                <tr>
                  <td colSpan={rtColumns.length} className="px-4 py-6 text-center text-xs text-slate-500">
                    No closed round-trips for {code} in selected accounts.
                  </td>
                </tr>
              ) : (
                rtTable.getRowModel().rows.map(row => (
                  <tr
                    key={row.id}
                    onClick={() => handleZoomToRoundTrip(row.original)}
                    className={`cursor-pointer transition-colors ${
                      activeRtId === row.original.id
                        ? 'bg-sky-50 dark:bg-sky-500/10'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {row.getAllCells().map(cell => (
                      <td key={cell.id} className="px-3 py-2">
                        <rtTable.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fills Table */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/60 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Fills ({tradesQuery.data?.fills.length ?? 0})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              {fillTable.getHeaderGroups().map(hg => (
                <tr
                  key={hg.id}
                  className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900 text-xs text-slate-500 dark:text-slate-400"
                >
                  {hg.headers.map(h => (
                    <th key={h.id} className="px-3 py-2.5 font-medium">
                      <fillTable.FlexRender header={h} />
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {fillTable.getRowModel().rows.length === 0 ? (
                <tr>
                  <td colSpan={fillColumns.length} className="px-4 py-6 text-center text-xs text-slate-500">
                    No buy/sell fills for {code} in selected accounts.
                  </td>
                </tr>
              ) : (
                fillTable.getRowModel().rows.map(row => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {row.getAllCells().map(cell => (
                      <td key={cell.id} className="px-3 py-2">
                        <fillTable.FlexRender cell={cell} />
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
