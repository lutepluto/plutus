import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsCoreOption } from 'echarts';
import { useTheme } from '../state/theme';

export interface EChartProps {
  option: EChartsCoreOption;
  height?: number | string;
  className?: string;
}

export function EChart({ option, height = 280, className = '' }: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<ECharts | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    /* v8 ignore next -- ref is always attached after mount */
    if (!el) return;

    const chart = echarts.init(el, theme === 'dark' ? 'dark' : undefined);
    instanceRef.current = chart;

    const handleResize = () => {
      chart.resize();
    };
    window.addEventListener('resize', handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        chart.resize();
      });
      observer.observe(el);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
      chart.dispose();
      instanceRef.current = null;
    };
  }, [theme]);

  useEffect(() => {
    const chart = instanceRef.current;
    /* v8 ignore next -- initialized in preceding effect */
    if (!chart) return;
    chart.setOption(
      {
        backgroundColor: 'transparent',
        ...option,
      },
      { notMerge: true }
    );
  }, [option, theme]);

  const styleHeight = typeof height === 'number' ? `${height}px` : height;

  return <div ref={containerRef} style={{ height: styleHeight, width: '100%' }} className={className} />;
}
