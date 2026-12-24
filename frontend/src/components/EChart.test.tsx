import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../state/theme';
import { mockMatchMedia } from '../test/utils';

const setOption = vi.fn();
const resize = vi.fn();
const dispose = vi.fn();

vi.mock('echarts', () => ({
  init: vi.fn(() => ({ setOption, resize, dispose })),
}));

import * as echarts from 'echarts';
import { getChartThemeColors } from '../utils/chartTheme';
import { EChart } from './EChart';

afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('EChart', () => {
  it('initializes echarts, applies options, handles resize, and disposes on unmount', () => {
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

    const { unmount } = render(
      <ThemeProvider>
        <EChart option={{ title: { text: 'Test' } }} height={300} />
      </ThemeProvider>
    );

    expect(echarts.init).toHaveBeenCalledTimes(1);
    expect(setOption).toHaveBeenCalledWith(
      expect.objectContaining({ backgroundColor: 'transparent', title: { text: 'Test' } }),
      { notMerge: true }
    );
    expect(observe).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('resize'));
    callbacks.forEach(cb => cb());
    expect(resize).toHaveBeenCalledTimes(2);

    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('uses dark echarts theme and supports string height', () => {
    localStorage.setItem('plutus.theme', 'dark');
    mockMatchMedia(true);
    vi.stubGlobal('ResizeObserver', undefined);
    const { container } = render(
      <ThemeProvider>
        <EChart option={{}} height="50%" />
      </ThemeProvider>
    );
    expect(echarts.init).toHaveBeenCalledWith(expect.any(HTMLDivElement), 'dark');
    expect((container.firstChild as HTMLElement).style.height).toBe('50%');
    vi.unstubAllGlobals();
  });

  it('returns distinct theme color palettes for light and dark mode', () => {
    const light = getChartThemeColors(false);
    const dark = getChartThemeColors(true);
    expect(light.gain).not.toBe(dark.gain);
    expect(light.text).not.toBe(dark.text);
  });
});
