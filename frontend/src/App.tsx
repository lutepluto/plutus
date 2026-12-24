import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider, useLocation, type RouteObject } from 'react-router-dom';
import { Layout } from './components/Layout';
import { CashMgmtPage } from './pages/CashMgmtPage';
import { CostsPage } from './pages/CostsPage';
import { DashboardPage } from './pages/DashboardPage';
import { ImportPage } from './pages/ImportPage';
import { LedgerPage } from './pages/LedgerPage';
import { PositionsPage } from './pages/PositionsPage';
import { SecuritiesPage } from './pages/SecuritiesPage';
import { SecurityDetailPage } from './pages/SecurityDetailPage';
import { TradesPage } from './pages/TradesPage';
import { AccountScopeProvider, useAccountScope } from './state/accountScope';
import { ThemeProvider } from './state/theme';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function HomeRedirect() {
  const { accounts, isLoadingAccounts } = useAccountScope();
  const location = useLocation();
  if (isLoadingAccounts) {
    return <div className="py-16 text-center text-sm text-slate-500">Loading Plutus…</div>;
  }
  const target = accounts.length === 0 ? '/import' : '/dashboard';
  return <Navigate to={`${target}${location.search}`} replace />;
}

function RootLayout() {
  return (
    <AccountScopeProvider>
      <Layout />
    </AccountScopeProvider>
  );
}

const routes: RouteObject[] = [
  {
    Component: RootLayout,
    children: [
      { index: true, Component: HomeRedirect },
      { path: 'dashboard', Component: DashboardPage },
      { path: 'import', Component: ImportPage },
      { path: 'ledger', Component: LedgerPage },
      { path: 'trades', Component: TradesPage },
      { path: 'positions', Component: PositionsPage },
      { path: 'securities', Component: SecuritiesPage },
      { path: 'securities/:code', Component: SecurityDetailPage },
      { path: 'costs', Component: CostsPage },
      { path: 'cash', Component: CashMgmtPage },
      { path: '*', Component: HomeRedirect },
    ],
  },
];

const router = createBrowserRouter(routes);

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
