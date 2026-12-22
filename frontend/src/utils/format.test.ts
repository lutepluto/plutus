import { describe, expect, it } from 'vitest';
import { formatMoney, formatNumber, formatSignedMoney, kindBadgeClass, pnlColorClass } from './format';

describe('formatMoney', () => {
  it('formats with thousands separators and 2 digits', () => {
    expect(formatMoney('1234567.5')).toBe('1,234,567.50');
    expect(formatMoney(0)).toBe('0.00');
  });
  it('respects digits', () => {
    expect(formatMoney(1.23456, 4)).toBe('1.2346');
  });
  it('handles empty and invalid values', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney(undefined)).toBe('—');
    expect(formatMoney('')).toBe('—');
    expect(formatMoney('abc')).toBe('abc');
  });
});

describe('formatNumber', () => {
  it('trims trailing zeros up to max digits', () => {
    expect(formatNumber('1000')).toBe('1,000');
    expect(formatNumber('1.23456789')).toBe('1.2346');
    expect(formatNumber('1.23456789', 2)).toBe('1.23');
  });
  it('handles empty and invalid values', () => {
    expect(formatNumber(null)).toBe('—');
    expect(formatNumber('x')).toBe('x');
  });
});

describe('formatSignedMoney', () => {
  it('adds sign and yuan symbol', () => {
    expect(formatSignedMoney('1234.5')).toBe('+¥1,234.50');
    expect(formatSignedMoney(-5)).toBe('-¥5.00');
    expect(formatSignedMoney(0)).toBe('¥0.00');
  });
  it('handles empty and invalid values', () => {
    expect(formatSignedMoney(undefined)).toBe('—');
    expect(formatSignedMoney('nope')).toBe('nope');
  });
});

describe('pnlColorClass', () => {
  it('uses A-share colors: gains rose, losses emerald', () => {
    expect(pnlColorClass(1)).toContain('text-rose-600');
    expect(pnlColorClass('-0.01')).toContain('text-emerald-600');
    expect(pnlColorClass(0)).toContain('text-slate-700');
    expect(pnlColorClass(null)).toContain('text-slate-700');
  });
  it('always includes a dark variant', () => {
    for (const v of [1, -1, 0]) expect(pnlColorClass(v)).toContain('dark:');
  });
});

describe('kindBadgeClass', () => {
  it('returns distinct classes per kind with dark variants', () => {
    expect(kindBadgeClass('BUY')).toContain('rose');
    expect(kindBadgeClass('SELL')).toContain('emerald');
    expect(kindBadgeClass('REPO_LEND')).toContain('amber');
    expect(kindBadgeClass('REPO_RETURN')).toContain('sky');
    expect(kindBadgeClass('DIVIDEND')).toBe(kindBadgeClass('INTEREST'));
    expect(kindBadgeClass('BANK_IN')).toBe(kindBadgeClass('BANK_OUT'));
    expect(kindBadgeClass('TAX')).toContain('orange');
    expect(kindBadgeClass('OTHER')).toContain('slate');
    expect(kindBadgeClass('BUY')).toContain('dark:');
  });
});
