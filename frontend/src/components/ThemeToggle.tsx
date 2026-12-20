import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../state/theme'

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()
  const isDark = theme === 'dark'

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Dark theme active (click for Light theme)' : 'Light theme active (click for Dark theme)'}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800 transition-colors cursor-pointer"
    >
      {isDark ? (
        <Moon className="h-3.5 w-3.5 text-sky-400" />
      ) : (
        <Sun className="h-3.5 w-3.5 text-amber-500" />
      )}
      <span className="hidden sm:inline">{isDark ? 'Dark' : 'Light'}</span>
    </button>
  )
}
