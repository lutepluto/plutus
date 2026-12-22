import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./App', () => ({ default: () => <div>app-root</div> }));
vi.mock('./index.css', () => ({}));

afterEach(() => {
  document.body.innerHTML = '';
  vi.resetModules();
});

describe('main entry', () => {
  it('mounts the app into #root', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await import('./main');
    expect(await screen.findByText('app-root')).toBeInTheDocument();
  });
});
