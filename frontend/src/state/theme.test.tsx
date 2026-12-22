import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from '../components/ThemeToggle';
import { ThemeProvider, useTheme } from './theme';

function mockMatchMedia(prefersDark: boolean) {
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: prefersDark,
    media: query,
    addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
  }));
  return listeners;
}

const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider>{children}</ThemeProvider>;

describe('ThemeProvider', () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  it('falls back to the OS preference', () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useTheme(), { wrapper });
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('prefers the saved theme over the OS preference', () => {
    mockMatchMedia(true);
    localStorage.setItem('plutus.theme', 'light');
    const { result } = renderHook(() => useTheme(), { wrapper });
    expect(result.current.theme).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('toggles, persists and syncs the html class', () => {
    const { result } = renderHook(() => useTheme(), { wrapper });
    expect(result.current.theme).toBe('light');
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe('dark');
    expect(localStorage.getItem('plutus.theme')).toBe('dark');
    expect(document.documentElement).toHaveClass('dark');
    act(() => result.current.setTheme('light'));
    expect(localStorage.getItem('plutus.theme')).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
  });

  it('follows OS changes only when no explicit choice is saved', () => {
    const listeners = mockMatchMedia(false);
    const { result } = renderHook(() => useTheme(), { wrapper });
    act(() => listeners.forEach((cb) => cb({ matches: true } as MediaQueryListEvent)));
    expect(result.current.theme).toBe('dark');
    act(() => result.current.setTheme('light'));
    act(() => listeners.forEach((cb) => cb({ matches: true } as MediaQueryListEvent)));
    expect(result.current.theme).toBe('light');
  });

  it('toggles back from dark to light', () => {
    localStorage.setItem('plutus.theme', 'dark');
    const { result } = renderHook(() => useTheme(), { wrapper });
    act(() => result.current.toggleTheme());
    expect(result.current.theme).toBe('light');
    expect(localStorage.getItem('plutus.theme')).toBe('light');
  });

  it('follows OS change back to light when nothing is saved', () => {
    const listeners = mockMatchMedia(true);
    const { result } = renderHook(() => useTheme(), { wrapper });
    act(() => listeners.forEach((cb) => cb({ matches: false } as MediaQueryListEvent)));
    expect(result.current.theme).toBe('light');
  });

  it('throws outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useTheme())).toThrow(/ThemeProvider/);
    spy.mockRestore();
  });
});

describe('ThemeToggle', () => {
  it('switches theme on click and updates its label', async () => {
    mockMatchMedia(false);
    render(<ThemeToggle />, { wrapper });
    const btn = screen.getByRole('button', { name: 'Switch to dark theme' });
    await userEvent.click(btn);
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument();
    expect(document.documentElement).toHaveClass('dark');
  });
});
