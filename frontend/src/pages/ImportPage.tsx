import { useRef, useState, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileText, Loader2, RotateCcw, ShieldCheck, UploadCloud, X } from 'lucide-react';
import {
  commitImport,
  deleteImportBatch,
  fetchImportBatches,
  uploadImportPreview,
  type CommitResult,
  type ImportPreview,
} from '../api/client';
import { KpiCard } from '../components/KpiCard';
import { useAccountScope } from '../state/accountScope';
import { formatMoney, formatNumber, formatSignedMoney, kindBadgeClass, pnlColorClass } from '../utils/format';

type RowStatusFilter = 'all' | 'new' | 'duplicate' | 'invalid';

export function ImportPage() {
  const { masked, formatAccountShort } = useAccountScope();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [dragActive, setDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number; fileName: string } | null>(
    null
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previews, setPreviews] = useState<ImportPreview[]>([]);
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [rowFilter, setRowFilter] = useState<RowStatusFilter>('all');
  const [lastCommits, setLastCommits] = useState<CommitResult[]>([]);
  const [committingToken, setCommittingToken] = useState<string | null>(null);

  const { data: batches = [], isLoading: isLoadingBatches } = useQuery({
    queryKey: ['imports'],
    queryFn: () => fetchImportBatches(),
  });

  async function handleFiles(fileList: FileList | File[]) {
    const pdfs = Array.from(fileList).filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (pdfs.length === 0) {
      setUploadError('Please drop or select one or more PDF statement files.');
      return;
    }
    setUploadError(null);
    setLastCommits([]);

    const newPreviews: ImportPreview[] = [];
    for (let i = 0; i < pdfs.length; i++) {
      const f = pdfs[i];
      setUploadProgress({ current: i + 1, total: pdfs.length, fileName: f.name });
      try {
        const prev = await uploadImportPreview(f);
        newPreviews.push(prev);
      } catch (err) {
        setUploadError(`Failed to parse ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setUploadProgress(null);

    if (newPreviews.length > 0) {
      setPreviews((existing) => [...newPreviews, ...existing]);
      setActiveToken(newPreviews[0].token);
      setRowFilter(newPreviews[0].counts.invalid_rows > 0 ? 'invalid' : 'all');
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  }

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['accounts'] }),
      queryClient.invalidateQueries({ queryKey: ['imports'] }),
      queryClient.invalidateQueries({ queryKey: ['ledger'] }),
      queryClient.invalidateQueries({ queryKey: ['positions'] }),
    ]);
  }

  async function handleCommitSingle(preview: ImportPreview, allowErrors = false) {
    setCommittingToken(preview.token);
    setUploadError(null);
    try {
      const res = await commitImport(preview.token, allowErrors);
      setLastCommits((prev) => [res, ...prev]);
      setPreviews((prev) => {
        const next = prev.filter((p) => p.token !== preview.token);
        if (activeToken === preview.token) {
          setActiveToken(next[0]?.token ?? null);
        }
        return next;
      });
      await invalidateAll();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommittingToken(null);
    }
  }

  async function handleCommitAllReady() {
    const ready = previews.filter((p) => p.counts.errors === 0);
    for (const p of ready) {
      await handleCommitSingle(p, false);
    }
  }

  const rollbackMutation = useMutation({
    mutationFn: (batchId: number) => deleteImportBatch(batchId),
    onSuccess: async () => {
      await invalidateAll();
    },
    onError: (err) => {
      setUploadError(err instanceof Error ? err.message : String(err));
    },
  });

  const activePreview = previews.find((p) => p.token === activeToken) ?? previews[0] ?? null;
  const filteredPreviewRows = activePreview
    ? activePreview.rows.filter((r) => (rowFilter === 'all' ? true : r.status === rowFilter))
    : [];

  const readyPreviewsCount = previews.filter((p) => p.counts.errors === 0).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Import Broker Statements
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Upload East Money (<code className="text-slate-700 dark:text-slate-300">股票明细对账单</code>) PDFs for
            hybrid glyph + Vision OCR decoding, validation, and deduplication.
          </p>
        </div>

        {readyPreviewsCount > 1 && (
          <button
            type="button"
            disabled={committingToken !== null}
            onClick={() => void handleCommitAllReady()}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Commit All Ready ({readyPreviewsCount})</span>
          </button>
        )}
      </div>

      {/* Drag and drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={onDrop}
        onClick={() => !uploadProgress && fileInputRef.current?.click()}
        className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
          dragActive
            ? 'border-sky-500 bg-sky-50 dark:border-sky-400 dark:bg-sky-500/10'
            : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-slate-700 dark:hover:bg-slate-900/80'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {uploadProgress ? (
          <div className="flex flex-col items-center gap-3 py-2">
            <Loader2 className="h-8 w-8 animate-spin text-sky-600 dark:text-sky-400" />
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Parsing & validating ({uploadProgress.current}/{uploadProgress.total}):{' '}
              <span className="text-sky-600 dark:text-sky-300">{uploadProgress.fileName}</span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              First-time OCR uses Apple Vision offline and caches per page for instant re-runs
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 border border-sky-200 text-sky-600 dark:bg-sky-500/10 dark:border-sky-500/25 dark:text-sky-400">
              <UploadCloud className="h-6 w-6" />
            </div>
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              Drag & drop statement PDF(s) here, or{' '}
              <span className="text-sky-600 dark:text-sky-400 underline">browse files</span>
            </div>
            <div className="text-xs text-slate-500">
              Supports single or batch PDF uploads · Private files stay strictly local in SQLite
            </div>
          </div>
        )}
      </div>

      {uploadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 px-4 py-3 text-sm dark:text-rose-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="text-rose-500 hover:text-rose-800 dark:text-rose-300 dark:hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {lastCommits.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/10 px-4 py-3 text-sm dark:text-emerald-200 space-y-1">
          {lastCommits.map((c, idx) => (
            <div key={`${c.batch_id}-${idx}`} className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                {c.already_imported ? (
                  <>
                    <strong>{c.source_file}</strong> was already imported in Batch #{c.batch_id} (0 new rows,{' '}
                    {c.duplicate_rows.toLocaleString()} duplicates skipped).
                  </>
                ) : (
                  <>
                    Committed <strong>{c.source_file}</strong> as Batch #{c.batch_id}: inserted{' '}
                    <strong>{c.inserted_rows.toLocaleString()}</strong> new rows, skipped{' '}
                    {c.duplicate_rows.toLocaleString()} duplicates, saved {c.holdings_saved} holdings.
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Active Preview Inspector */}
      {activePreview && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/60 overflow-hidden">
          {previews.length > 1 && (
            <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 px-4 pt-3 overflow-x-auto">
              {previews.map((p) => {
                const isSelected = p.token === activePreview.token;
                return (
                  <button
                    key={p.token}
                    type="button"
                    onClick={() => setActiveToken(p.token)}
                    className={`inline-flex items-center gap-2 rounded-t-lg px-3.5 py-2 text-xs font-medium border-t border-x transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-slate-200 bg-white text-sky-700 dark:border-slate-700 dark:bg-slate-900 dark:text-sky-300'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{p.source_file}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                        p.counts.errors > 0
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      }`}
                    >
                      {p.counts.new_rows} new
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <div className="p-5 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Preview: {activePreview.source_file}
                  </h2>
                  <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs text-slate-700 dark:border-transparent dark:bg-slate-800 dark:text-slate-300">
                    {masked
                      ? `${activePreview.masked_holder_name} · ${activePreview.masked_account_no ?? activePreview.account_no}`
                      : `${activePreview.holder_name} · ${activePreview.account_no}`}
                  </span>
                  <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs text-slate-700 dark:border-transparent dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                    {activePreview.period_start} → {activePreview.period_end}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    Parser: {activePreview.parser} v{activePreview.parser_version}
                  </span>
                  {Boolean(activePreview.header['总资产(RMB)']) && (
                    <span>Header Total Assets: ¥{formatMoney(String(activePreview.header['总资产(RMB)']))}</span>
                  )}
                  {Boolean(activePreview.header['证券市值(RMB)']) && (
                    <span>Header Market Value: ¥{formatMoney(String(activePreview.header['证券市值(RMB)']))}</span>
                  )}
                  {Boolean(activePreview.header['资金余额(RMB)']) && (
                    <span>Header Cash: ¥{formatMoney(String(activePreview.header['资金余额(RMB)']))}</span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setPreviews((prev) => {
                      const next = prev.filter((p) => p.token !== activePreview.token);
                      setActiveToken(next[0]?.token ?? null);
                      return next;
                    });
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-transparent dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Discard Preview
                </button>

                <button
                  type="button"
                  disabled={committingToken === activePreview.token || activePreview.counts.errors > 0}
                  onClick={() => void handleCommitSingle(activePreview, false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {committingToken === activePreview.token ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  <span>
                    {activePreview.duplicate_file
                      ? 'Confirm (0 New Rows)'
                      : `Commit Import (${activePreview.counts.new_rows.toLocaleString()} rows)`}
                  </span>
                </button>
              </div>
            </div>

            {activePreview.duplicate_file && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/10 px-4 py-2.5 text-xs dark:text-amber-200">
                This exact file (matching SHA-256) was already imported in Batch #{activePreview.existing_batch_id}.
                Committing is idempotent and will insert 0 duplicate rows.
              </div>
            )}

            {/* KPI Counts */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <KpiCard label="Total Parsed Rows" value={activePreview.counts.total_rows.toLocaleString()} />
              <KpiCard
                label="New Rows"
                value={activePreview.counts.new_rows.toLocaleString()}
                valueClassName="text-sky-600 dark:text-sky-400"
              />
              <KpiCard
                label="Duplicate Rows"
                value={activePreview.counts.duplicate_rows.toLocaleString()}
                valueClassName="text-slate-700 dark:text-slate-300"
              />
              <KpiCard label="Holdings Snapshot" value={activePreview.counts.holdings.toLocaleString()} />
              <KpiCard
                label="Validation Errors"
                value={activePreview.counts.errors}
                valueClassName={
                  activePreview.counts.errors === 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }
              />
              <KpiCard
                label="Warnings"
                value={activePreview.counts.warnings}
                valueClassName={
                  activePreview.counts.warnings === 0
                    ? 'text-slate-700 dark:text-slate-300'
                    : 'text-amber-600 dark:text-amber-400'
                }
              />
            </div>

            {/* Validation Status Banner */}
            {activePreview.issues.length === 0 ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm dark:text-emerald-200 flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  Validation passed: <strong>0 balance-chain breaks</strong>, <strong>0 fee-math errors</strong>, and{' '}
                  <strong>holdings snapshot reconciled</strong>.
                </span>
              </div>
            ) : (
              <div className="rounded-xl border border-rose-200 bg-rose-50 dark:border-rose-500/35 dark:bg-rose-500/10 p-4 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                  Validation Issues ({activePreview.issues.length})
                </div>
                <ul className="space-y-1 text-xs text-rose-800 dark:text-rose-200 max-h-40 overflow-y-auto">
                  {activePreview.issues.map((iss, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="rounded bg-rose-200 text-rose-800 dark:bg-rose-500/25 dark:text-rose-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                        {iss.severity}
                      </span>
                      <span>
                        {iss.row_index !== null ? `Row #${iss.row_index + 1}: ` : ''}
                        {iss.message}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Holdings Snapshot Preview */}
            {activePreview.holdings.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Holdings Snapshot (汇总股票资料 · {activePreview.holdings.length})
                </h3>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-950/80 dark:text-slate-400 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2">Market</th>
                        <th className="px-3 py-2">Code</th>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2 text-right">Holding Qty</th>
                        <th className="px-3 py-2 text-right">In-Period Net</th>
                        <th className="px-3 py-2 text-right">Implied Open</th>
                        <th className="px-3 py-2 text-right">Price</th>
                        <th className="px-3 py-2 text-right">Cost Price</th>
                        <th className="px-3 py-2 text-right">Market Value (RMB)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                      {activePreview.holdings.map((h) => (
                        <tr key={`${h.market}-${h.code}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400">{h.market}</td>
                          <td className="px-3 py-2 font-mono text-slate-800 dark:text-slate-200">{h.code}</td>
                          <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{h.name}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-800 dark:text-slate-100">
                            {formatNumber(h.qty)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {formatNumber(h.net_in_period_qty)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {formatNumber(h.implied_opening_qty)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            {Number(h.price) === 0 ? '—' : formatNumber(h.price, 3)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            {formatNumber(h.cost_price, 3)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium text-slate-900 dark:text-slate-100">
                            ¥{formatMoney(h.market_value)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Parsed Cash Flows Preview Table */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Cash Flow Preview ({filteredPreviewRows.length.toLocaleString()} shown)
                </h3>
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 border border-slate-200 dark:bg-slate-950 dark:border-slate-800">
                  {(
                    [
                      ['all', `All (${activePreview.counts.total_rows})`],
                      ['new', `New (${activePreview.counts.new_rows})`],
                      ['duplicate', `Duplicates (${activePreview.counts.duplicate_rows})`],
                      ['invalid', `Invalid (${activePreview.counts.invalid_rows})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setRowFilter(key)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        rowFilter === key
                          ? 'bg-white text-sky-700 shadow-xs dark:shadow-none dark:bg-slate-800 dark:text-sky-300'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600 border-b border-slate-200 dark:bg-slate-950 dark:text-slate-400 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Security</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Net Amount</th>
                      <th className="px-3 py-2 text-right">Fees</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                      <th className="px-3 py-2 text-right">Page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/60">
                    {filteredPreviewRows.slice(0, 500).map((r) => {
                      const totalFee = Number(r.fee) + Number(r.stamp_tax) + Number(r.transfer_fee);
                      const isInvalid = r.status === 'invalid';
                      return (
                        <tr
                          key={r.row_index}
                          className={
                            isInvalid
                              ? 'bg-rose-50 hover:bg-rose-100/70 dark:bg-rose-500/15 dark:hover:bg-rose-500/20'
                              : r.status === 'duplicate'
                                ? 'opacity-60 hover:opacity-90'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }
                        >
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            {r.status === 'new' && (
                              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                                NEW
                              </span>
                            )}
                            {r.status === 'duplicate' && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700/60 dark:text-slate-300">
                                DUP
                              </span>
                            )}
                            {r.status === 'invalid' && (
                              <span
                                title={r.errors.join('; ')}
                                className="rounded bg-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-500/30 dark:text-rose-200"
                              >
                                ERROR
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap tabular-nums text-slate-700 dark:text-slate-300">
                            {r.date} <span className="text-slate-400 dark:text-slate-500">#{r.seq}</span>
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 text-[11px] ${kindBadgeClass(r.kind)}`}
                            >
                              {r.raw_kind}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 whitespace-nowrap">
                            {r.code ? (
                              <span>
                                <span className="font-mono text-slate-800 dark:text-slate-200">{r.code}</span>{' '}
                                <span className="text-slate-500 dark:text-slate-400">{r.name}</span>
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-600">—</span>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            {Number(r.qty) === 0 ? '—' : formatNumber(r.qty)}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            {Number(r.price) === 0 ? '—' : formatNumber(r.price, 4)}
                          </td>
                          <td className={`px-3 py-1.5 text-right tabular-nums font-medium ${pnlColorClass(r.amount)}`}>
                            {formatSignedMoney(r.amount)}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {totalFee === 0 ? '—' : `¥${formatMoney(totalFee)}`}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                            ¥{formatMoney(r.balance)}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums text-slate-400 dark:text-slate-500">
                            p.{r.page}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filteredPreviewRows.length > 500 && (
                  <div className="bg-slate-50 dark:bg-slate-950/80 px-3 py-2 text-center text-xs text-slate-500 border-t border-slate-200 dark:border-slate-800">
                    Showing first 500 of {filteredPreviewRows.length.toLocaleString()} rows in preview. Commit to browse
                    & export all rows in Ledger.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Import Batch History */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Import History ({batches.length})
          </h2>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs dark:shadow-none dark:border-slate-800 dark:bg-slate-900/50">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200 dark:bg-slate-950/80 dark:text-slate-400 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5">Batch</th>
                <th className="px-4 py-2.5">Source File</th>
                <th className="px-4 py-2.5">Account</th>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5 text-right">Cash Flows</th>
                <th className="px-4 py-2.5 text-right">Holdings</th>
                <th className="px-4 py-2.5">SHA-256</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
              {isLoadingBatches ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Loading import batches…
                  </td>
                </tr>
              ) : batches.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No statements imported yet. Drop your East Money PDFs above to begin.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400">#{b.id}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">{b.source_file}</td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{formatAccountShort(b)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      {b.period_start} → {b.period_end}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                      {b.cash_flow_count.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700 dark:text-slate-300">
                      {b.holding_count}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{b.file_sha256.slice(0, 10)}…</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={rollbackMutation.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Roll back Batch #${b.id} (${b.source_file})? This will remove its ${b.cash_flow_count} cash flows and ${b.holding_count} holding snapshots.`
                            )
                          ) {
                            rollbackMutation.mutate(b.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Rollback</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
