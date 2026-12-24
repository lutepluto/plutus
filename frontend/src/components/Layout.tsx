import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Briefcase,
  Coins,
  FileUp,
  LayoutDashboard,
  ListOrdered,
  Receipt,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { useAccountScope } from '../state/accountScope';
import { AccountPicker } from './AccountPicker';
import { ThemeToggle } from './ThemeToggle';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/import', label: 'Import', icon: FileUp },
  { to: '/ledger', label: 'Ledger', icon: ListOrdered },
  { to: '/trades', label: 'Trades', icon: ArrowLeftRight },
  { to: '/positions', label: 'Positions', icon: Briefcase },
  { to: '/securities', label: 'Securities', icon: BarChart3 },
  { to: '/costs', label: 'Costs', icon: Receipt },
  { to: '/cash', label: 'Cash Mgmt', icon: Coins },
];

const UPCOMING_ITEMS = [{ label: 'Behavior', milestone: 'M4' }];

export function Layout() {
  const location = useLocation();
  const search = location.search;
  const { accountsError, refetchAccounts } = useAccountScope();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col transition-colors">
      <header className="sticky top-0 z-40 border-b border-slate-200/90 bg-white/90 dark:border-slate-800/90 dark:bg-slate-950/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <NavLink
              to={`/dashboard${search}`}
              className="flex items-center gap-2 font-semibold tracking-tight text-slate-900 dark:text-slate-100"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-600 dark:bg-sky-500/15 dark:border-sky-500/30 dark:text-sky-400">
                <TrendingUp className="h-4 w-4" />
              </div>
              <span>Plutus</span>
              <span className="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:border-transparent dark:text-slate-400">
                M3
              </span>
            </NavLink>

            <nav className="flex items-center gap-1">
              {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={`${to}${search}`}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-sky-50 text-sky-700 dark:bg-slate-800 dark:text-sky-300'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-900 dark:hover:text-slate-200'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>

            <div className="hidden xl:flex items-center gap-2 border-l border-slate-200 dark:border-slate-800 pl-4">
              {UPCOMING_ITEMS.map(item => (
                <span
                  key={item.label}
                  title={`Planned for Milestone ${item.milestone.slice(1)}`}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-400 dark:text-slate-600 select-none"
                >
                  <span>{item.label}</span>
                  <span className="rounded bg-slate-100 border border-slate-200 px-1 text-[10px] text-slate-500 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-500">
                    {item.milestone}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <AccountPicker />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-6">
        {accountsError && (
          <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{accountsError}</span>
            </div>
            <button
              type="button"
              onClick={refetchAccounts}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry</span>
            </button>
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
