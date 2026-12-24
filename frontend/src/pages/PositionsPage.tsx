import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { fetchPositions, type HoldingItem } from '../api/client';
import { KpiCard } from '../components/KpiCard';
import { OpeningLotsEditor } from '../components/OpeningLotsEditor';
import { useAccountScope } from '../state/accountScope';
import { formatMoney, formatNumber, formatSignedMoney, pnlColorClass } from '../utils/format';

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, HoldingItem>();
const EMPTY_HOLDINGS: HoldingItem[] = [];

export function PositionsPage() {
  const { accounts, accountsParam, isCombined, formatAccountShort } = useAccountScope();
  const [selectedBatchId, setSelectedBatchId] = useState<number | undefined>(undefined);

  const { data, isLoading } = useQuery({
    queryKey: ['positions', accountsParam, selectedBatchId],
    queryFn: () => fetchPositions(accountsParam, selectedBatchId),
    enabled: accounts.length > 0,
  });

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
      colHelper.accessor('market', {
        header: 'Market',
        cell: info => (
          <span className="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-700 dark:border-transparent dark:bg-slate-800 dark:text-slate-300">
            {info.getValue()}
          </span>
        ),
      }),
      colHelper.accessor('code', {
        header: 'Code',
        cell: info =>
          info.row.original.is_repo ? (
            <span className="font-mono text-slate-800 dark:text-slate-100">{info.getValue()}</span>
          ) : (
            <Link
              to={`/securities/${encodeURIComponent(info.getValue())}`}
              className="font-mono text-sky-700 hover:underline dark:text-sky-400"
            >
              {info.getValue()}
            </Link>
          ),
      }),
      colHelper.accessor('name', {
        header: 'Security Name',
        cell: info => (
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-900 dark:text-slate-100">{info.getValue()}</span>
            {info.row.original.is_repo && (
              <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300">
                REPO
              </span>
            )}
          </div>
        ),
      }),
      colHelper.accessor('qty', {
        header: () => <div className="text-right">Quantity</div>,
        cell: info => (
          <div className="text-right tabular-nums text-slate-800 dark:text-slate-200">
            {formatNumber(info.getValue())}
          </div>
        ),
      }),
      colHelper.accessor('price', {
        header: () => <div className="text-right">Snapshot Price</div>,
        cell: info => (
          <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
            {Number(info.getValue()) === 0 ? '—' : formatNumber(info.getValue(), 3)}
          </div>
        ),
      }),
      colHelper.accessor('cost_price', {
        header: () => <div className="text-right">Cost Price</div>,
        cell: info => (
          <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
            {formatNumber(info.getValue(), 3)}
          </div>
        ),
      }),
      colHelper.accessor('market_value', {
        header: () => <div className="text-right">Market Value (RMB)</div>,
        cell: info => (
          <div className="text-right tabular-nums font-medium text-slate-900 dark:text-slate-100">
            ¥{formatMoney(info.getValue())}
          </div>
        ),
      }),
      colHelper.accessor('unrealized_pnl', {
        header: () => <div className="text-right">Snapshot Unrealized P&L</div>,
        cell: info => {
          const item = info.row.original;
          if (item.is_repo) return <div className="text-right text-slate-400 dark:text-slate-500">—</div>;
          return (
            <div className={`text-right tabular-nums font-medium ${pnlColorClass(info.getValue())}`}>
              {formatSignedMoney(info.getValue())}{' '}
              <span className="text-xs opacity-80">
                ({Number(item.unrealized_pct) > 0 ? '+' : ''}
                {item.unrealized_pct}%)
              </span>
            </div>
          );
        },
      }),
      colHelper.accessor('as_of', {
        header: 'Snapshot Date',
        cell: info => (
          <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400">
            {info.getValue()}{' '}
            <span className="text-slate-400 dark:text-slate-600">(#{info.row.original.batch_id})</span>
          </span>
        ),
      }),
    ]);
  }, [isCombined, formatAccountShort]);

  const items = data?.items ?? EMPTY_HOLDINGS;
  const batches = data?.batches ?? [];

  const table = useTable({
    features,
    data: items,
    columns,
  });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Holdings Snapshots Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import statement PDFs to inspect parsed{' '}
          <code className="text-slate-700 dark:text-slate-300">汇总股票资料</code> snapshots.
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

  const activeBatches = batches.filter(b => data?.active_batch_ids.includes(b.id));
  const combinedTotalAssets = activeBatches.reduce(
    (acc, b) => acc + (b.total_assets_rmb ? Number(b.total_assets_rmb) : 0),
    0
  );
  const combinedCash = activeBatches.reduce((acc, b) => acc + (b.cash_balance_rmb ? Number(b.cash_balance_rmb) : 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Holdings Snapshots (汇总股票资料)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Statement-reported positions reconciled against header market values.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-slate-500 dark:text-slate-400">Snapshot Batch:</label>
          <select
            value={selectedBatchId ?? ''}
            onChange={e => setSelectedBatchId(e.target.value ? Number(e.target.value) : undefined)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            <option value="">Latest per selected account</option>
            {batches.map(b => (
              <option key={b.id} value={b.id}>
                Batch #{b.id} · {b.source_file} ({b.period_end})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Positions Count"
          value={data ? data.summary.holding_count : '—'}
          subtitle={activeBatches.length > 0 ? `From ${activeBatches.map(b => b.source_file).join(', ')}` : undefined}
        />
        <KpiCard
          label="Snapshot Market Value"
          value={data ? `¥${formatMoney(data.summary.total_market_value)}` : '—'}
        />
        <KpiCard
          label="Snapshot Unrealized P&L"
          value={data ? formatSignedMoney(data.summary.total_unrealized_pnl) : '—'}
          valueClassName={pnlColorClass(data?.summary.total_unrealized_pnl)}
          subtitle="Excludes overnight repo principal"
        />
        <KpiCard
          label="Header Total Assets (RMB)"
          value={combinedTotalAssets > 0 ? `¥${formatMoney(combinedTotalAssets)}` : '¥0.00'}
          subtitle={`Header Cash Balance: ¥${formatMoney(combinedCash)}`}
        />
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
              {isLoading ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    Loading holdings snapshot…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    0 positions held in the selected statement snapshot (liquidated / all cash).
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

      <OpeningLotsEditor />
    </div>
  );
}
