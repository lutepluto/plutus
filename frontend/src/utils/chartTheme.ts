export function getChartThemeColors(isDark: boolean) {
  return {
    text: isDark ? '#94a3b8' : '#475569',
    textStrong: isDark ? '#e2e8f0' : '#0f172a',
    gridLine: isDark ? '#1e293b' : '#e2e8f0',
    axisLine: isDark ? '#334155' : '#cbd5e1',
    tooltipBg: isDark ? 'rgba(15, 23, 42, 0.95)' : 'rgba(255, 255, 255, 0.96)',
    tooltipBorder: isDark ? '#334155' : '#cbd5e1',
    // A-share convention: gain = rose/red, loss = emerald/green
    gain: isDark ? '#fb7185' : '#e11d48',
    loss: isDark ? '#34d399' : '#059669',
    accent: isDark ? '#38bdf8' : '#0284c7',
    amber: isDark ? '#fbbf24' : '#d97706',
    purple: isDark ? '#a78bfa' : '#7c3aed',
    slate: isDark ? '#64748b' : '#94a3b8',
  };
}
