import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ImportPage } from './pages/ImportPage';
import { LedgerPage } from './pages/LedgerPage';
import { PositionsPage } from './pages/PositionsPage';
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
  const target = accounts.length === 0 ? '/import' : '/ledger';
  return <Navigate to={`${target}${location.search}`} replace />;
}

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AccountScopeProvider>
            <Layout>
              <Routes>
                <Route path="/" element={<HomeRedirect />} />
                <Route path="/import" element={<ImportPage />} />
                <Route path="/ledger" element={<LedgerPage />} />
                <Route path="/positions" element={<PositionsPage />} />
                <Route path="*" element={<HomeRedirect />} />
              </Routes>
            </Layout>
          </AccountScopeProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
