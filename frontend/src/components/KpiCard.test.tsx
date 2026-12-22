import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { KpiCard } from './KpiCard';

describe('KpiCard', () => {
  it('renders label, value and optional subtitle', () => {
    render(<KpiCard label="Net P&L" value="¥1.00" subtitle="since start" />);
    expect(screen.getByText('Net P&L')).toBeInTheDocument();
    expect(screen.getByText('¥1.00')).toBeInTheDocument();
    expect(screen.getByText('since start')).toBeInTheDocument();
  });

  it('omits the subtitle when not provided and applies value classes', () => {
    render(<KpiCard label="L" value="V" valueClassName="text-rose-600" />);
    expect(screen.getByText('V')).toHaveClass('text-rose-600');
    expect(screen.queryByText('since start')).not.toBeInTheDocument();
  });
});
