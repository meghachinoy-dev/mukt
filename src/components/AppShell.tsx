"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertCircle,
  Calendar,
  IndianRupee,
  LogOut,
  Search,
  Settings,
  Users,
  WifiOff,
} from "lucide-react";
import { APP_CONFIG } from "@/lib/config/app";
import { CommandPalette } from "./CommandPalette";

export interface AppShellUser {
  memberId: string;
  memberName: string;
  orgName: string;
  role: "owner" | "office" | "technician";
  isDemo: boolean;
}

const NAV_TABS = [
  { href: "/today", label: "Today", icon: AlertCircle },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/schedule", label: "Schedule", icon: Calendar },
  { href: "/money", label: "Money", icon: IndianRupee },
] as const;

export function AppShell({
  user,
  children,
}: {
  user: AppShellUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }

  const initials = user.memberName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] ?? "")
    .join("")
    .toUpperCase();

  return (
    <div className="min-h-screen bg-[var(--bg)] flex flex-col">
      {offline && (
        <div
          role="status"
          className="bg-[var(--warn-tint)] border-b border-[#F2D19D] text-[var(--warn)] text-sm font-medium px-4 py-2 flex items-center gap-2 justify-center"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Some changes need a signal before saving.</span>
        </div>
      )}

      {/* Top header */}
      <header className="sticky top-0 z-30 bg-[var(--surface)] border-b border-[var(--rule)]">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-6 min-w-0">
            <Link
              href="/today"
              className="flex items-center gap-2.5 shrink-0 touch-target pr-2"
            >
              <span className="w-7 h-7 rounded bg-[var(--brand)] text-white flex items-center justify-center font-bold text-sm tracking-tight">
                M
              </span>
              <span className="font-semibold text-[18px] tracking-tight text-[var(--ink)]">
                {APP_CONFIG.name}
              </span>
            </Link>

            {/* Desktop 4 tabs ONLY */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-1"
            >
              {NAV_TABS.map((tab) => {
                const active =
                  pathname === tab.href || pathname.startsWith(`${tab.href}/`);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className={`px-3.5 h-12 flex items-center text-[15px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                      active
                        ? "border-[var(--brand)] text-[var(--brand)]"
                        : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              aria-label="Search or run action"
              className="hidden md:flex items-center gap-2 h-10 px-3 rounded-md border border-[var(--rule)] bg-[var(--bg)] text-[var(--ink-muted)] text-sm hover:border-[#CBD5E1] cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span>Find or run</span>
              <kbd className="text-xs px-1.5 py-0.5 bg-white border border-[var(--rule)] rounded text-[var(--ink-subtle)]">
                Ctrl K
              </kbd>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Account and settings menu"
                aria-expanded={menuOpen}
                className="touch-target flex items-center justify-center rounded-full focus-visible:outline-[var(--brand)] cursor-pointer"
              >
                <span className="w-9 h-9 rounded-full bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] font-semibold text-sm flex items-center justify-center">
                  {initials || "U"}
                </span>
              </button>

              {menuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close menu"
                    className="fixed inset-0 z-40 cursor-default"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-1 w-64 bg-[var(--surface)] border border-[var(--rule)] rounded-md shadow-sm z-50 py-1">
                    <div className="px-4 py-3 border-b border-[var(--rule)]">
                      <div className="font-semibold text-[15px] text-[var(--ink)] truncate">
                        {user.memberName}
                      </div>
                      <div className="text-sm text-[var(--ink-muted)] truncate">
                        {user.orgName}
                        {user.isDemo ? " · Demo" : ""}
                      </div>
                    </div>
                    <Link
                      href="/settings"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 px-4 min-h-[48px] text-[15px] text-[var(--ink)] hover:bg-[#F2F5F7]"
                    >
                      <Settings className="w-4 h-4 text-[var(--ink-muted)]" />
                      <span>Settings</span>
                    </Link>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-3 px-4 min-h-[48px] text-[15px] text-[var(--risk)] hover:bg-[var(--risk-tint)] cursor-pointer text-left"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign out</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 pt-5 pb-24 md:pb-12">
        {children}
      </main>

      {/* Mobile bottom bar: 4 tabs ONLY, >= 48px touch targets */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[var(--surface)] border-t border-[var(--rule)] grid grid-cols-4"
      >
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active =
            pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`min-h-[58px] flex flex-col items-center justify-center gap-0.5 text-[12px] font-medium transition-colors ${
                active ? "text-[var(--brand)]" : "text-[var(--ink-muted)]"
              }`}
            >
              <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.75} />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
