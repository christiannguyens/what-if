import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { BookOpen, Cloud, HardDrive, LayoutGrid, LineChart, Menu as MenuIcon, Plus, Settings, X } from "lucide-react";
import { Wordmark } from "../components/Logo";
import { useSimulations } from "../state/SimulationsProvider";
import { useAuth } from "../state/AuthProvider";
import { aiLabelOf, useAiStatus } from "../state/useAiStatus";
import { cn } from "../lib/cn";
import { scenarioLetter } from "../engine/defaults";
import { SaveProblems } from "../components/SaveProblems";
import { RouteErrorBoundary } from "../components/RouteErrorBoundary";

const NAV = [
  { to: "/app", label: "Simulations", icon: LayoutGrid, end: true },
  { to: "/app/analytics", label: "Predictive analytics", icon: LineChart, end: false },
  { to: "/app/glossary", label: "Glossary", icon: BookOpen, end: false },
  { to: "/app/settings", label: "Settings", icon: Settings, end: false },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { simulations, storage } = useSimulations();
  const { user } = useAuth();
  const { status } = useAiStatus();
  const recent = simulations.slice(0, 6);

  const aiLabel =
    status.state === "checking" ? "Checking AI…" : status.available ? `${aiLabelOf(status)} connected` : "Template mode";
  const aiColor = status.state === "checking" ? "bg-subtle" : status.available ? "bg-good" : "bg-warn";

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center px-4">
        <Link to="/" onClick={onNavigate} aria-label="WHAT IF? home">
          <Wordmark />
        </Link>
      </div>

      <div className="px-3">
        <Link
          to="/app/new"
          onClick={onNavigate}
          className="flex h-8 items-center justify-center gap-2 rounded-md bg-accent text-[13px] font-semibold text-accent-fg transition-colors hover:bg-accent-strong"
        >
          <Plus className="size-4" aria-hidden /> New simulation
        </Link>
      </div>

      <nav className="mt-4 flex flex-col gap-0.5 px-2" aria-label="Main">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
                isActive ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
              )
            }
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>

      {recent.length > 0 && (
        <div className="mt-6 min-h-0 flex-1 overflow-y-auto px-2">
          <p className="eyebrow px-2.5 pb-1.5">Recent</p>
          <ul className="flex flex-col gap-0.5">
            {recent.map((s) => (
              <li key={s.id}>
                <NavLink
                  to={`/app/sim/${s.id}`}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      "group flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
                      isActive ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
                    )
                  }
                >
                  <span className="flex shrink-0 -space-x-1" aria-hidden>
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="size-2 rounded-full ring-2 ring-bg" style={{ background: `var(--color-s${i + 1})` }} title={scenarioLetter(i)} />
                    ))}
                  </span>
                  <span className="truncate">{s.title || "Untitled decision"}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-auto border-t border-line px-4 py-3 text-xs text-muted">
        <div className="flex items-center gap-2" title={status.state === "ready" && !status.available ? status.reason : undefined}>
          <span className={cn("size-1.5 rounded-full", aiColor)} aria-hidden />
          {aiLabel}
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          {storage === "supabase" ? <Cloud className="size-3.5" aria-hidden /> : <HardDrive className="size-3.5" aria-hidden />}
          <span className="truncate">{storage === "supabase" ? `Synced · ${user?.email ?? "account"}` : "Saved in this browser"}</span>
        </div>
      </div>
    </div>
  );
}

export function AppShell() {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-bg">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-line bg-[#0d1218] lg:block">
        <Sidebar />
      </aside>

      {/* Mobile header + drawer */}
      <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-bg/90 px-3 backdrop-blur lg:hidden">
        <button type="button" onClick={() => setOpen(true)} aria-label="Open navigation" className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          <MenuIcon className="size-5" />
        </button>
        <Link to="/app" aria-label="Dashboard">
          <Wordmark />
        </Link>
        <Link to="/app/new" aria-label="New simulation" className="inline-flex size-8 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Plus className="size-4" />
        </Link>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 animate-rise border-r border-line bg-[#0d1218]">
            <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="absolute right-3 top-3 inline-flex size-8 items-center justify-center rounded-md text-muted hover:text-fg">
              <X className="size-4" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main className="lg:pl-60">
        <div className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <SaveProblems />
          <RouteErrorBoundary resetKey={location.pathname}>
            <Outlet />
          </RouteErrorBoundary>
        </div>
      </main>
    </div>
  );
}
