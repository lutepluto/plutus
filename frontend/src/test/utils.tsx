import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { vi } from 'vitest';
import type { AccountInfo } from '../api/client';
import { AccountScopeProvider } from '../state/accountScope';
import { ThemeProvider } from '../state/theme';

export function makeAccount(overrides: Partial<AccountInfo> = {}): AccountInfo {
  return {
    id: 1,
    broker: 'eastmoney',
    account_no: '1234567890',
    masked_account_no: '12****90',
    holder_name: 'Alice Wong',
    masked_name: 'A**',
    sh_holder_id: null,
    masked_sh_holder_id: null,
    sz_holder_id: null,
    masked_sz_holder_id: null,
    label: null,
    batch_count: 1,
    cash_flow_count: 10,
    latest_period_end: '2026-01-31',
    ...overrides,
  };
}

export type Route = { method?: string; match: string | RegExp; body?: unknown; status?: number; plutus?: boolean };
export type Responder = unknown | ((url: string, init?: RequestInit) => unknown);

/**
 * Install a fetch mock routing by "METHOD /path-prefix". Handlers can return a JSON body or a
 * `{ __status, body }` wrapper to control the status code.
 */
export function mockApi(routes: Record<string, Responder>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.split('?')[0];
    for (const [key, responder] of Object.entries(routes)) {
      const [m, p] = key.split(' ');
      if (m !== method) continue;
      if (path === p || path.startsWith(p + '/') || (p.endsWith('*') && path.startsWith(p.slice(0, -1)))) {
        const out =
          typeof responder === 'function'
            ? (responder as (u: string, i?: RequestInit) => unknown)(url, init)
            : responder;
        if (out && typeof out === 'object' && '__status' in out) {
          const { __status, body } = out as { __status: number; body: unknown };
          return new Response(JSON.stringify(body), { status: __status, headers: { 'x-plutus-api': '1' } });
        }
        return new Response(JSON.stringify(out), { status: 200, headers: { 'x-plutus-api': '1' } });
      }
    }
    return new Response(JSON.stringify({ detail: `no mock for ${method} ${url}` }), {
      status: 500,
      headers: { 'x-plutus-api': '1' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

export function apiError(status: number, detail: string) {
  return { __status: status, body: { detail } };
}

export function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
}

export function mockMatchMedia(prefersDark = false) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: prefersDark,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** Render with Theme + QueryClient + Data Router + AccountScope providers. */
export function renderWithProviders(
  ui: ReactElement,
  { route = '/', path, children }: { route?: string; path?: string; children?: RouteObject[] } = {}
) {
  mockMatchMedia(false);
  const router = createMemoryRouter(
    path
      ? [
          {
            element: <AccountScopeProvider>{ui}</AccountScopeProvider>,
            path,
          },
        ]
      : [
          {
            element: <AccountScopeProvider>{ui}</AccountScopeProvider>,
            children: children ?? [{ path: '*', element: null }],
          },
        ],
    { initialEntries: [route] }
  );
  return render(
    <ThemeProvider>
      <QueryClientProvider client={makeQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
