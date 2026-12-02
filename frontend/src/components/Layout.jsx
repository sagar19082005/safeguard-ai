/**
 * Layout component — sidebar navigation, top bar, theme toggle, and content area.
 */

import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Moon, Sun, LogOut, Menu, X, ShieldCheck } from "lucide-react";
import { NAV } from "../lib/nav";
import { useAuth } from "../hooks/useAuth";
import ErrorBoundary from "./ErrorBoundary";

export default function Layout() {
  const { user, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dark, setDark] = useState(
    () => localStorage.getItem("sg_theme") === "dark"
  );

  // Sync theme with DOM and localStorage
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("sg_theme", dark ? "dark" : "light");
  }, [dark]);

  // Close sidebar on Escape key
  useEffect(() => {
    const handler = (e) => {
      if (e.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const linkClass = ({ isActive }) =>
    `flex items-center gap-3 rounded px-3 py-2 text-sm border-l-2 transition-colors duration-150 ${
      isActive
        ? "border-accent bg-accent/10 font-medium text-ink"
        : "border-transparent text-muted hover:bg-line/50 hover:text-ink"
    }`;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      {/* ── Mobile overlay ── */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-10 bg-ink/20 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Sidebar ── */}
      <aside
        className={`${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        } fixed inset-y-0 z-20 w-64 overflow-y-auto border-r border-line bg-surface p-4 transition-transform duration-200 lg:static lg:block lg:w-auto lg:translate-x-0`}
      >
        {/* Logo */}
        <div className="mb-6 flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <ShieldCheck
              className="h-6 w-6 text-accent"
              strokeWidth={1.75}
            />
            <span className="text-[15px] font-semibold tracking-tight">
              SafeGuard AI
            </span>
          </div>
          <button
            className="rounded p-1 text-muted hover:bg-line/60 lg:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation groups */}
        <nav className="space-y-5" onClick={() => setSidebarOpen(false)}>
          {NAV.map((group) => (
            <div key={group.group}>
              <p className="mb-1 px-3 text-xs font-medium uppercase tracking-wider text-muted">
                {group.group}
              </p>
              {group.items.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === "/"}
                  className={linkClass}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {/* Status footer */}
        <div className="mt-8 px-3">
          <span className="inline-flex items-center gap-1.5 rounded bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
            PPE Monitor Active
          </span>
        </div>
      </aside>

      {/* ── Main content area ── */}
      <div className="min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur lg:px-8">
          <button
            className="rounded p-2 text-muted hover:bg-line/60 lg:hidden"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <Menu className="h-5 w-5" />
          </button>

          <div className="hidden text-sm text-muted lg:block">
            Safety monitoring console
          </div>

          <div className="flex items-center gap-3">
            {/* Theme toggle */}
            <button
              className="rounded p-2 text-muted hover:bg-line/60 transition-colors"
              aria-label="Toggle theme"
              onClick={() => setDark(!dark)}
            >
              {dark ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {/* User info */}
            <div className="text-right leading-tight">
              <p className="text-sm font-medium">{user?.full_name || "User"}</p>
              <p className="text-xs capitalize text-muted">
                {user?.role?.replace("_", " ") || "Member"}
              </p>
            </div>

            {/* Logout */}
            <button
              className="rounded p-2 text-muted hover:bg-line/60 transition-colors"
              aria-label="Sign out"
              onClick={logout}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Page content */}
        <main className="mx-auto max-w-[1280px] p-4 lg:p-8">
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
