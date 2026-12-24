import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { ArrowDownUp, ChevronLeft, ChevronRight, Download, RotateCcw, Search } from 'lucide-react';
import { fetchLedger, getLedgerCsvUrl, type LedgerItem } from '../api/client';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { formatMoney, formatNumber, formatSignedMoney, kindBadgeClass, pnlColorClass } from '../utils/format';

const KIND_OPTIONS = [
  { value: '', label: 'All Categories' },
  { value: 'BUY', label: 'BUY · 证券买入' },
  { value: 'SELL', label: 'SELL · 证券卖出' },
  { value: 'REPO_LEND', label: 'REPO_LEND · 融券回购' },
  { value: 'REPO_RETURN', label: 'REPO_RETURN · 融券购回' },
  { value: 'DIVIDEND', label: 'DIVIDEND · 红利入账' },
  { value: 'TAX', label: 'TAX · 红利税补缴' },
  { value: 'BANK_IN', label: 'BANK_IN · 银行转证券' },
  { value: 'BANK_OUT', label: 'BANK_OUT · 证券转银行' },
  { value: 'INTEREST', label: 'INTEREST · 利息归本' },
  { value: 'OTHER', label: 'OTHER · 其他' },
];

const features = tableFeatures({});
const colHelper = createColumnHelper<typeof features, LedgerItem>();
const EMPTY_LEDGER_ITEMS: LedgerItem[] = [];

export function LedgerPage() {
  const { accounts, accountsParam, isCombined, formatAccountShort } = useAccountScope();

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [kind, setKind] = useState('');
  const [code, setCode] = useState('');
  const [q, setQ] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'amount' | 'balance' | 'code' | 'kind'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [limit, setLimit] = useState(100);
  const [offset, setOffset] = useState(0);

  const filterParams = useMemo(
    () => ({
      accounts: accountsParam,
      from: fromDate || undefined,
      to: toDate || undefined,
      kind: kind || undefined,
      code: code || undefined,
      q: q || undefined,
      sort_by: sortBy,
      sort_dir: sortDir,
      limit,
      offset,
    }),
    [accountsParam, fromDate, toDate, kind, code, q, sortBy, sortDir, limit, offset]
  );

  const { data, isLoading } = useQuery({
    queryKey: ['ledger', filterParams],
    queryFn: () => fetchLedger(filterParams),
    enabled: accounts.length > 0,
  });

  function toggleSort(column: 'date' | 'amount' | 'balance' | 'code' | 'kind') {
    setOffset(0);
    if (sortBy === column) {
      setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(column);
      setSortDir('desc');
    }
  }

  function resetFilters() {
    setFromDate('');
    setToDate('');
    setKind('');
    setCode('');
    setQ('');
    setSortBy('date');
    setSortDir('desc');
    setOffset(0);
  }

  const columns = useMemo(
    () =>
      colHelper.columns([
        colHelper.accessor('date', {
          header: () => (
            <button
              type="button"
              onClick={() => toggleSort('date')}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              <span>Date</span>
              <ArrowDownUp className="h-3 w-3" />
            </button>
          ),
          cell: info => (
            <span className="whitespace-nowrap tabular-nums text-slate-800 dark:text-slate-200">
              {info.getValue()}{' '}
              <span className="text-[11px] text-slate-400 dark:text-slate-500">#{info.row.original.seq}</span>
            </span>
          ),
        }),
        ...(isCombined
          ? [
              colHelper.display({
                id: 'account',
                header: 'Account',
                cell: info => (
                  <span className="whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
                    {formatAccountShort(info.row.original)}
                  </span>
                ),
              }),
            ]
          : []),
        colHelper.accessor('kind', {
          header: () => (
            <button
              type="button"
              onClick={() => toggleSort('kind')}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              <span>Category</span>
              <ArrowDownUp className="h-3 w-3" />
            </button>
          ),
          cell: info => (
            <span
              className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium ${kindBadgeClass(
                info.getValue()
              )}`}
            >
              {info.row.original.raw_kind}
            </span>
          ),
        }),
        colHelper.accessor('code', {
          header: () => (
            <button
              type="button"
              onClick={() => toggleSort('code')}
              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              <span>Security</span>
              <ArrowDownUp className="h-3 w-3" />
            </button>
          ),
          cell: info => {
            const item = info.row.original;
            if (!item.code) return <span className="text-slate-400 dark:text-slate-600">—</span>;
            const isRepo = item.code.startsWith('204') || item.code.startsWith('1318');
            return (
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                {item.market && (
                  <span className="rounded bg-slate-100 border border-slate-200 px-1 py-0.5 text-[10px] font-medium text-slate-600 dark:border-transparent dark:bg-slate-800 dark:text-slate-400">
                    {item.market}
                  </span>
                )}
                {isRepo ? (
                  <>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{item.code}</span>
                    <span className="text-slate-600 dark:text-slate-300">{item.name}</span>
                  </>
                ) : (
                  <Link
                    to={`/securities/${encodeURIComponent(item.code)}`}
                    className="inline-flex items-center gap-1.5 text-sky-700 hover:underline dark:text-sky-400"
                  >
                    <span className="font-mono">{item.code}</span>
                    <span>{item.name}</span>
                  </Link>
                )}
              </div>
            );
          },
        }),
        colHelper.accessor('qty', {
          header: () => <div className="text-right">Qty</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-800 dark:text-slate-200">
              {Number(info.getValue()) === 0 ? '—' : formatNumber(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('price', {
          header: () => <div className="text-right">Price</div>,
          cell: info => (
            <div className="text-right tabular-nums text-slate-700 dark:text-slate-300">
              {Number(info.getValue()) === 0 ? '—' : formatNumber(info.getValue(), 4)}
            </div>
          ),
        }),
        colHelper.accessor('amount', {
          header: () => (
            <div className="text-right">
              <button
                type="button"
                onClick={() => toggleSort('amount')}
                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                <span>Net Amount</span>
                <ArrowDownUp className="h-3 w-3" />
              </button>
            </div>
          ),
          cell: info => (
            <div className={`text-right tabular-nums font-medium whitespace-nowrap ${pnlColorClass(info.getValue())}`}>
              {formatSignedMoney(info.getValue())}
            </div>
          ),
        }),
        colHelper.accessor('total_fee', {
          header: () => <div className="text-right">Fees</div>,
          cell: info => {
            const item = info.row.original;
            const tf = Number(info.getValue());
            if (tf === 0) return <div className="text-right text-slate-400 dark:text-slate-600">—</div>;
            return (
              <div
                title={`Commission: ¥${item.fee} · Stamp Tax: ¥${item.stamp_tax} · Transfer: ¥${item.transfer_fee}`}
                className="text-right tabular-nums text-slate-500 dark:text-slate-400 cursor-help"
              >
                ¥{formatMoney(tf)}
              </div>
            );
          },
        }),
        colHelper.accessor('balance', {
          header: () => (
            <div className="text-right">
              <button
                type="button"
                onClick={() => toggleSort('balance')}
                className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                <span>Balance</span>
                <ArrowDownUp className="h-3 w-3" />
              </button>
            </div>
          ),
          cell: info => (
            <div className="text-right tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
              ¥{formatMoney(info.getValue())}
            </div>
          ),
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isCombined, formatAccountShort, sortBy, sortDir]
  );

  const items = data?.items ?? EMPTY_LEDGER_ITEMS;
  const total = data?.total ?? 0;

  const table = useTable({
    features,
    data: items,
    columns,
  });

  if (accounts.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 p-12 text-center space-y-3">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">No Ledger Data Yet</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import one or more East Money statement PDFs to inspect normalized cash flows.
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

  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Normalized Cash-Flow Ledger
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Source-of-truth <code className="text-slate-700 dark:text-slate-300">资金流水明细</code> rows deduplicated
            across imports.
          </p>
        </div>

        <a
          href={getLedgerCsvUrl(filterParams)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800 transition-colors"
        >
          <Download className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <span>Export CSV ({total.toLocaleString()})</span>
        </a>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/60 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={e => {
              setFromDate(e.target.value);
              setOffset(0);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={e => {
              setToDate(e.target.value);
              setOffset(0);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Category</label>
          <select
            value={kind}
            onChange={e => {
              setKind(e.target.value);
              setOffset(0);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            {KIND_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Security Code / Name
          </label>
          <input
            type="text"
            value={code}
            placeholder="e.g. 002851 or 麦格米特"
            onChange={e => {
              setCode(e.target.value);
              setOffset(0);
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Keyword Search
          </label>
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-2" />
            <input
              type="text"
              value={q}
              placeholder="Search raw category, name…"
              onChange={e => {
                setQ(e.target.value);
                setOffset(0);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Rows / Page</label>
            <select
              value={limit}
              onChange={e => {
                setLimit(Number(e.target.value));
                setOffset(0);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value={100}>100</option>
              <option value={250}>250</option>
              <option value={500}>500</option>
            </select>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            title="Reset all filters"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:border-slate-700 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Matching Rows"
          value={total.toLocaleString()}
          subtitle={`Sorted by ${sortBy} (${sortDir.toUpperCase()})`}
        />
        <KpiCard
          label="Filtered Credits (Inflow)"
          value={data ? `+¥${formatMoney(data.summary.inflow)}` : '—'}
          valueClassName="text-rose-600 dark:text-rose-400"
        />
        <KpiCard
          label="Filtered Debits (Outflow)"
          value={data ? formatSignedMoney(data.summary.outflow) : '—'}
          valueClassName="text-emerald-600 dark:text-emerald-400"
        />
        <KpiCard
          label="Total Fees (Comm + Tax + Xfer)"
          value={data ? `¥${formatMoney(data.summary.total_fees)}` : '—'}
          valueClassName="text-amber-600 dark:text-amber-300"
        />
      </div>

      {/* Data Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200 dark:bg-slate-950/90 dark:text-slate-400 dark:border-slate-800">
              {table.getHeaderGroups().map(hg => (
                <tr key={hg.id}>
                  {hg.headers.map(header => (
                    <th key={header.id} className="px-3.5 py-2.5 font-medium">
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
                    Loading ledger rows…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">
                    No cash flows match the current filter criteria.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map(row => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                    {row.getAllCells().map(cell => (
                      <td key={cell.id} className="px-3.5 py-2">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/60 px-4 py-2.5 text-xs text-slate-500 dark:text-slate-400">
          <div>
            Showing{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {total === 0 ? 0 : offset + 1}–{Math.min(offset + limit, total)}
            </span>{' '}
            of <span className="font-medium text-slate-800 dark:text-slate-200">{total.toLocaleString()}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
            <span className="tabular-nums">
              Page {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={offset + limit >= total}
              onClick={() => setOffset(offset + limit)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
