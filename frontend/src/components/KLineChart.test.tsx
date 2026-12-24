import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvgCostPoint, HoldingPeriodBand, PriceBarItem, TradeMarkerItem } from '../api/client';
import { ThemeProvider } from '../state/theme';
import { mockMatchMedia } from '../test/utils';

const setData = vi.fn();
const applyOptions = vi.fn();
const fitContent = vi.fn();
const setVisibleRange = vi.fn();
const remove = vi.fn();
let crosshairCb: ((param: { time?: unknown }) => void) | null = null;

const createSeriesMarkersMock = vi.fn();
const addSeriesMock = vi.fn(() => ({ setData }));

vi.mock('lightweight-charts', () => ({
  CandlestickSeries: 'CandlestickSeries',
  HistogramSeries: 'HistogramSeries',
  LineSeries: 'LineSeries',
  ColorType: { Solid: 'solid' },
  CrosshairMode: { Normal: 0 },
  LineStyle: { Dashed: 2 },
  createSeriesMarkers: (...args: unknown[]) => createSeriesMarkersMock(...args),
  createChart: vi.fn(() => ({
    addSeries: addSeriesMock,
    priceScale: () => ({ applyOptions }),
    timeScale: () => ({ fitContent, setVisibleRange }),
    subscribeCrosshairMove: (cb: (param: { time?: unknown }) => void) => {
      crosshairCb = cb;
    },
    applyOptions,
    remove,
  })),
}));

import { computeMovingAverage } from '../utils/chartTheme';
import { KLineChart } from './KLineChart';

const SAMPLE_BARS: PriceBarItem[] = [
  {
    date: '2025-12-01',
    open: 78,
    high: 81,
    low: 77,
    close: 80,
    volume: 1000,
    amount: 80000,
    currency: 'CNY',
    adj_factor: 1,
  },
  {
    date: '2025-12-02',
    open: 80,
    high: 83,
    low: 79,
    close: 82,
    volume: 1200,
    amount: 98000,
    currency: 'CNY',
    adj_factor: 1,
  },
  {
    date: '2025-12-03',
    open: 82,
    high: 85,
    low: 81,
    close: 84,
    volume: 1100,
    amount: 92000,
    currency: 'CNY',
    adj_factor: 1,
  },
  {
    date: '2025-12-04',
    open: 84,
    high: 86,
    low: 82,
    close: 83,
    volume: 900,
    amount: 75000,
    currency: 'CNY',
    adj_factor: 1,
  },
  {
    date: '2025-12-05',
    open: 83,
    high: 88,
    low: 82,
    close: 87,
    volume: 1500,
    amount: 130000,
    currency: 'CNY',
    adj_factor: 1,
  },
  {
    date: '2025-12-08',
    open: 87,
    high: 90,
    low: 85,
    close: 86,
    volume: 1300,
    amount: 112000,
    currency: 'CNY',
    adj_factor: 1,
  },
];

const SAMPLE_MARKERS: TradeMarkerItem[] = [
  {
    date: '2025-12-02',
    side: 'B',
    account_id: 1,
    account_label: 'Liu',
    masked_holder_name: '刘**',
    total_qty: '500',
    avg_price_exec: '80.2300',
    price_plot: 80.23,
    currency_exec: 'CNY',
    exec_value: '40115.00',
    label: 'B ¥40,115',
    fill_count: 1,
    fills: [
      {
        id: 1,
        account_id: 1,
        account_no: '541100223207',
        masked_account_no: '5411…3207',
        holder_name: '刘子渊',
        masked_holder_name: '刘**',
        account_label: 'Liu',
        date: '2025-12-02',
        seq: 1,
        side: 'BUY',
        qty: '500',
        price_exec: '80.2300',
        price_plot: 80.23,
        currency_exec: 'CNY',
        exec_value: '40115.00',
        amount_cny: '-40120.00',
        fee: '5.00',
        stamp_tax: '0.00',
        transfer_fee: '0.00',
        total_fee: '5.00',
        day_range_pct: 30.8,
        realized_pnl: null,
      },
    ],
  },
  {
    date: '2025-12-05',
    side: 'S',
    account_id: 2,
    account_label: null,
    masked_holder_name: '舒**',
    total_qty: '500',
    avg_price_exec: '87.0000',
    price_plot: 87,
    currency_exec: 'CNY',
    exec_value: '43500.00',
    label: 'S ¥43,500',
    fill_count: 2,
    fills: [
      {
        id: 2,
        account_id: 2,
        account_no: '541070253662',
        masked_account_no: '5410…3662',
        holder_name: '舒玉秋',
        masked_holder_name: '舒**',
        account_label: null,
        date: '2025-12-05',
        seq: 2,
        side: 'SELL',
        qty: '500',
        price_exec: '87.0000',
        price_plot: 87,
        currency_exec: 'CNY',
        exec_value: '43500.00',
        amount_cny: '43470.00',
        fee: '6.00',
        stamp_tax: '24.00',
        transfer_fee: '0.00',
        total_fee: '30.00',
        day_range_pct: 83.3,
        realized_pnl: '3350.00',
      },
    ],
  },
];

const SAMPLE_AVG_COST: AvgCostPoint[] = [
  { date: '2025-12-02', qty: '500', avg_cost: 80.23, avg_cost_plot: 80.23 },
  { date: '2025-12-03', qty: '500', avg_cost: 80.23, avg_cost_plot: 80.23 },
];

const SAMPLE_PERIODS: HoldingPeriodBand[] = [
  {
    id: 'rt-1',
    account_id: 1,
    start_date: '2025-12-02',
    end_date: '2025-12-03',
    is_win: true,
    net_pnl: '3350.00',
    return_pct: '8.35',
  },
  {
    id: 'rt-2',
    account_id: 2,
    start_date: '2025-12-04',
    end_date: '2025-12-05',
    is_win: false,
    net_pnl: '-120.00',
    return_pct: '-0.50',
  },
];

afterEach(() => {
  vi.clearAllMocks();
  crosshairCb = null;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('KLineChart', () => {
  it('computes simple moving averages accurately', () => {
    const ma5 = computeMovingAverage(SAMPLE_BARS, 5);
    expect(ma5).toHaveLength(2);
    expect(ma5[0].value).toBeCloseTo((80 + 82 + 84 + 83 + 87) / 5, 4);
    expect(ma5[1].value).toBeCloseTo((82 + 84 + 83 + 87 + 86) / 5, 4);
  });

  it('renders candlesticks, markers, MA, avg cost, holding bands, hover card, and zoom range', () => {
    mockMatchMedia(false);
    const observe = vi.fn();
    const disconnect = vi.fn();
    const callbacks: Array<() => void> = [];
    class FakeResizeObserver {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    const { rerender, unmount } = render(
      <ThemeProvider>
        <KLineChart
          bars={SAMPLE_BARS}
          markers={SAMPLE_MARKERS}
          avgCostSeries={SAMPLE_AVG_COST}
          holdingPeriods={SAMPLE_PERIODS}
          currency="CNY"
          showMa={{ ma5: true, ma10: false, ma20: false }}
          isCombined
          zoomRange={{ from: '2025-11-01', to: '2025-12-31' }}
        />
      </ThemeProvider>
    );

    expect(createSeriesMarkersMock).toHaveBeenCalledTimes(1);
    expect(setVisibleRange).toHaveBeenCalledWith({ from: '2025-12-01', to: '2025-12-08' });
    expect(screen.getByText('2025-12-08')).toBeInTheDocument();

    // Hover over a fill day to reveal detailed fill tooltip
    act(() => {
      crosshairCb?.({ time: '2025-12-05' });
    });
    expect(screen.getByText('S ¥43,500')).toBeInTheDocument();
    expect(screen.getByText(/Realized: \+¥3,350\.00/)).toBeInTheDocument();

    // Hover over buy day
    act(() => {
      crosshairCb?.({ time: '2025-12-02' });
    });
    expect(screen.getByText('B ¥40,115')).toBeInTheDocument();

    // Clear hover
    act(() => {
      crosshairCb?.({});
    });

    // Resize callback
    Object.defineProperty(screen.getByTestId('kline-chart-container'), 'clientWidth', { value: 900 });
    callbacks.forEach(cb => cb());
    expect(applyOptions).toHaveBeenCalledWith({ width: 900 });

    // Switch to dark mode + HKD + no zoomRange
    localStorage.setItem('plutus.theme', 'dark');
    rerender(
      <ThemeProvider>
        <KLineChart
          bars={SAMPLE_BARS}
          markers={SAMPLE_MARKERS}
          avgCostSeries={[]}
          holdingPeriods={SAMPLE_PERIODS}
          currency="HKD"
          showMa={{ ma5: false, ma10: false, ma20: false }}
          isCombined={false}
          zoomRange={null}
        />
      </ThemeProvider>
    );
    expect(fitContent).toHaveBeenCalled();

    unmount();
    expect(disconnect).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  it('handles dark mode colors, in-bounds zoomRange, and empty bars gracefully', () => {
    localStorage.setItem('plutus.theme', 'dark');
    mockMatchMedia(true);
    vi.stubGlobal('ResizeObserver', undefined);

    const { rerender } = render(
      <ThemeProvider>
        <KLineChart
          bars={SAMPLE_BARS}
          markers={SAMPLE_MARKERS}
          avgCostSeries={SAMPLE_AVG_COST}
          holdingPeriods={SAMPLE_PERIODS}
          currency="HKD"
          showMa={{ ma5: true, ma10: true, ma20: true }}
          isCombined={false}
          zoomRange={{ from: '2025-12-02', to: '2025-12-05' }}
        />
      </ThemeProvider>
    );
    expect(setVisibleRange).toHaveBeenCalledWith({ from: '2025-12-02', to: '2025-12-05' });

    // Empty bars
    rerender(
      <ThemeProvider>
        <KLineChart
          bars={[]}
          markers={[]}
          avgCostSeries={[]}
          holdingPeriods={[]}
          currency="CNY"
          showMa={{ ma5: false, ma10: false, ma20: false }}
          zoomRange={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('kline-chart-container')).toBeInTheDocument();
  });
});
