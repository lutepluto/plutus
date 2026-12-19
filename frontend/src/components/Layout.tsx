import type { ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Briefcase, FileUp, ListOrdered, TrendingUp } from 'lucide-react'
import { AccountPicker } from './AccountPicker'

const NAV_ITEMS = [
  { to: '/import', label: 'Import', icon: FileUp },
  { to: '/ledger', label: 'Ledger', icon: ListOrdered },
  { to: '/positions', label: 'Holdings', icon: Briefcase },
]

const UPCOMING_ITEMS = [
  { label: 'Trades', milestone: 'M2' },
  { label: 'Costs & Cash', milestone: 'M2' },
  { label: 'Dashboard & K-Line', milestone: 'M3' },
  { label: 'Behavior', milestone: 'M4' },
]

export function Layout({ children }: { children: ReactNode }) {
  const location = useLocation()
  const search = location.search

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <NavLink to={`/ledger${search}`} className="flex items-center gap-2 font-semibold tracking-tight text-slate-100">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400">
                <TrendingUp className="h-4 w-4" />
              </div>
              <span>Plutus</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                M1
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
                        ? 'bg-slate-800 text-sky-300'
                        : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>

            <div className="hidden xl:flex items-center gap-2 border-l border-slate-800 pl-4">
              {UPCOMING_ITEMS.map((item) => (
                <span
                  key={item.label}
                  title={`Planned for Milestone ${item.milestone.slice(1)}`}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-600 select-none"
                >
                  <span>{item.label}</span>
                  <span className="rounded bg-slate-900 border border-slate-800 px-1 text-[10px] text-slate-500">
                    {item.milestone}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <AccountPicker />
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 py-6">
        {children}
      </main>
    </div>
  )
}
