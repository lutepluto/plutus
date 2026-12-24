import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import type { AvgCostPoint, HoldingPeriodBand, PriceBarItem, TradeMarkerItem } from '../api/client';
import { useTheme } from '../state/theme';
import { computeMovingAverage, getChartThemeColors } from '../utils/chartTheme';
import { formatMoney, formatNumber, formatSignedMoney, pnlColorClass } from '../utils/format';

export interface KLineMaConfig {
  ma5: boolean;
  ma10: boolean;
  ma20: boolean;
}

export interface KLineChartProps {
  bars: PriceBarItem[];
  markers: TradeMarkerItem[];
  avgCostSeries: AvgCostPoint[];
  holdingPeriods: HoldingPeriodBand[];
  currency: string;
  showMa: KLineMaConfig;
  isCombined?: boolean;
  zoomRange?: { from: string; to: string } | null;
  height?: number;
}

const ACCOUNT_BUY_COLORS = ['#e11d48', '#db2777', '#ea580c', '#9333ea'];
const ACCOUNT_SELL_COLORS = ['#059669', '#0d9488', '#0284c7', '#4f46e5'];

export function KLineChart({
  bars,
  markers,
  avgCostSeries,
  holdingPeriods,
  currency,
  showMa,
  isCombined = false,
  zoomRange = null,
  height = 460,
}: KLineChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const barByDate = useMemo(() => {
    const map = new Map<string, PriceBarItem>();
    for (const b of bars) map.set(b.date, b);
    return map;
  }, [bars]);

  const markersByDate = useMemo(() => {
    const map = new Map<string, TradeMarkerItem[]>();
    for (const m of markers) {
      const list = map.get(m.date) ?? [];
      list.push(m);
      map.set(m.date, list);
    }
    return map;
  }, [markers]);

  const accountColorIndex = useMemo(() => {
    const ids = Array.from(new Set(markers.map(m => m.account_id))).sort((a, b) => a - b);
    const map = new Map<number, number>();
    ids.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [markers]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

    const colors = getChartThemeColors(isDark);
    const chart = createChart(el, {
      width: el.clientWidth || 800,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: colors.gridLine },
        horzLines: { color: colors.gridLine },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: colors.axisLine,
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      timeScale: {
        borderColor: colors.axisLine,
        timeVisible: false,
      },
    });
    chartRef.current = chart;

    // 1. Holding-period background shading on a dedicated hidden overlay scale
    if (holdingPeriods.length > 0) {
      const bandData: Array<{ time: Time; value: number; color: string }> = [];
      for (const b of bars) {
        const match = holdingPeriods.find(hp => b.date >= hp.start_date && b.date <= hp.end_date);
        if (match) {
          bandData.push({
            time: b.date as Time,
            value: 1,
            color: match.is_win
              ? isDark
                ? 'rgba(251, 113, 133, 0.10)'
                : 'rgba(225, 29, 72, 0.07)'
              : isDark
                ? 'rgba(52, 211, 153, 0.10)'
                : 'rgba(5, 150, 105, 0.07)',
          });
        }
      }
      if (bandData.length > 0) {
        const bandSeries = chart.addSeries(HistogramSeries, {
          priceScaleId: 'holding-bands',
          priceLineVisible: false,
          lastValueVisible: false,
        });
        chart.priceScale('holding-bands').applyOptions({
          scaleMargins: { top: 0, bottom: 0.22 },
          visible: false,
        });
        bandSeries.setData(bandData);
      }
    }

    // 2. Main candlestick series (A-share convention: rose = up, emerald = down)
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: colors.gain,
      downColor: colors.loss,
      borderVisible: false,
      wickUpColor: colors.gain,
      wickDownColor: colors.loss,
    });
    candleSeries.setData(
      bars.map(b => ({
        time: b.date as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );

    // 3. Trade markers (`B ¥40,115`, `B HK$70,300`)
    if (markers.length > 0) {
      const seriesMarkers: SeriesMarker<Time>[] = markers
        .filter(m => barByDate.has(m.date))
        .map(m => {
          const idx = isCombined ? (accountColorIndex.get(m.account_id) ?? 0) : 0;
          const color =
            m.side === 'B'
              ? isCombined
                ? ACCOUNT_BUY_COLORS[idx % ACCOUNT_BUY_COLORS.length]
                : colors.gain
              : isCombined
                ? ACCOUNT_SELL_COLORS[idx % ACCOUNT_SELL_COLORS.length]
                : colors.loss;
          return {
            time: m.date as Time,
            position: m.side === 'B' ? 'belowBar' : 'aboveBar',
            shape: m.side === 'B' ? 'arrowUp' : 'arrowDown',
            color,
            text: m.label,
          };
        });
      createSeriesMarkers(candleSeries, seriesMarkers);
    }

    // 4. Moving averages (MA5 / MA10 / MA20)
    const maDefs: Array<{ enabled: boolean; period: number; color: string }> = [
      { enabled: showMa.ma5, period: 5, color: colors.amber },
      { enabled: showMa.ma10, period: 10, color: colors.accent },
      { enabled: showMa.ma20, period: 20, color: colors.purple },
    ];
    for (const def of maDefs) {
      if (!def.enabled) continue;
      const maData = computeMovingAverage(bars, def.period);
      if (maData.length > 0) {
        const line = chart.addSeries(LineSeries, {
          color: def.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        line.setData(maData.map(pt => ({ time: pt.time as Time, value: pt.value })));
      }
    }

    // 5. FIFO Avg-cost dashed line while position is open
    if (avgCostSeries.length > 0) {
      const costLine = chart.addSeries(LineSeries, {
        color: isDark ? '#f8fafc' : '#334155',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: true,
        title: 'Avg Cost',
      });
      costLine.setData(
        avgCostSeries.map(pt => ({
          time: pt.date as Time,
          value: pt.avg_cost_plot,
        }))
      );
    }

    // 6. Volume histogram at bottom
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });
    volSeries.setData(
      bars.map(b => ({
        time: b.date as Time,
        value: b.volume,
        color:
          b.close >= b.open
            ? isDark
              ? 'rgba(251, 113, 133, 0.45)'
              : 'rgba(225, 29, 72, 0.38)'
            : isDark
              ? 'rgba(52, 211, 153, 0.45)'
              : 'rgba(5, 150, 105, 0.38)',
      }))
    );

    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove(param => {
      if (!param.time || typeof param.time !== 'string') {
        setHoveredDate(null);
        return;
      }
      setHoveredDate(param.time);
    });

    const handleResize = () => {
      if (el.clientWidth > 0) {
        chart.applyOptions({ width: el.clientWidth });
      }
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    ro?.observe(el);

    return () => {
      ro?.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [bars, markers, avgCostSeries, holdingPeriods, showMa, isDark, isCombined, height, barByDate, accountColorIndex]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || bars.length === 0) return;
    if (zoomRange) {
      const firstDate = bars[0].date;
      const lastDate = bars[bars.length - 1].date;
      const clampedFrom = zoomRange.from < firstDate ? firstDate : zoomRange.from;
      const clampedTo = zoomRange.to > lastDate ? lastDate : zoomRange.to;
      if (clampedFrom <= clampedTo) {
        chart.timeScale().setVisibleRange({
          from: clampedFrom as Time,
          to: clampedTo as Time,
        });
      }
    } else {
      chart.timeScale().fitContent();
    }
  }, [zoomRange, bars]);

  const activeBar = hoveredDate ? barByDate.get(hoveredDate) : bars[bars.length - 1];
  const activeMarkers = hoveredDate ? (markersByDate.get(hoveredDate) ?? []) : [];
  const currSymbol = currency === 'HKD' ? 'HK$' : '¥';

  return (
    <div className="space-y-2">
      {/* Live OHLCV + hovered fill header */}
      {activeBar && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 px-1">
          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{activeBar.date}</span>
          <span>
            O <strong className="tabular-nums">{currSymbol + formatNumber(activeBar.open, 3)}</strong>
          </span>
          <span>
            H <strong className="tabular-nums">{currSymbol + formatNumber(activeBar.high, 3)}</strong>
          </span>
          <span>
            L <strong className="tabular-nums">{currSymbol + formatNumber(activeBar.low, 3)}</strong>
          </span>
          <span>
            C{' '}
            <strong
              className={`tabular-nums ${activeBar.close >= activeBar.open ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}
            >
              {currSymbol + formatNumber(activeBar.close, 3)}
            </strong>
          </span>
          <span>
            Vol <strong className="tabular-nums">{formatNumber(activeBar.volume, 0)}</strong>
          </span>
        </div>
      )}

      <div ref={containerRef} data-testid="kline-chart-container" className="w-full" style={{ height }} />

      {/* Detailed fill hover card when hovering a day with fills */}
      {activeMarkers.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/90 dark:border-slate-800 dark:bg-slate-900/90 px-3 py-2 text-xs space-y-1.5">
          {activeMarkers.map(m => (
            <div key={`${m.date}-${m.side}-${m.account_id}`} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-medium">
                <span
                  className={
                    m.side === 'B' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  {m.label}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  ({m.account_label || m.masked_holder_name} · {m.fill_count} fill{m.fill_count > 1 ? 's' : ''})
                </span>
              </div>
              {m.fills.map(f => (
                <div
                  key={f.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-400 pl-2 border-l-2 border-slate-300 dark:border-slate-700"
                >
                  <span>
                    {f.side} {formatNumber(f.qty, 0)} @ {currSymbol}
                    {formatNumber(f.price_exec, 3)}
                  </span>
                  <span>
                    Exec: {currSymbol}
                    {formatMoney(f.exec_value)}
                  </span>
                  <span>Cash: ¥{formatMoney(f.amount_cny)}</span>
                  <span>
                    Fees: ¥{formatMoney(f.total_fee)} (Comm ¥{formatMoney(f.fee)}, Tax ¥{formatMoney(f.stamp_tax)}, Xfer
                    ¥{formatMoney(f.transfer_fee)})
                  </span>
                  {f.realized_pnl !== null && (
                    <span className={`font-medium ${pnlColorClass(f.realized_pnl)}`}>
                      Realized: {formatSignedMoney(f.realized_pnl)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
