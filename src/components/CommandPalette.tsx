"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, IndianRupee, Search, UserPlus, Users, X } from "lucide-react";

interface SearchHit {
  id: string;
  name: string;
  phone: string;
  area?: string | null;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    const t = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/customers?q=${encodeURIComponent(trimmed)}&limit=6`,
          { signal: ctrl.signal }
        );
        if (res.ok) {
          const data = await res.json();
          setHits(data.customers ?? []);
        }
      } catch {
        // aborted
      } finally {
        setLoading(false);
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, open]);

  if (!open) return null;

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick search and actions"
        className="w-full max-w-lg bg-[var(--surface)] border border-[var(--rule)] rounded-md shadow-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 border-b border-[var(--rule)]">
          <Search className="w-5 h-5 text-[var(--ink-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a customer or phone number…"
            className="w-full h-14 bg-transparent text-[16px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-subtle)]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="touch-target flex items-center justify-center text-[var(--ink-muted)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-[var(--rule)]">
          <div className="py-1">
            <div className="px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-[var(--ink-subtle)]">
              Quick actions
            </div>
            <button
              type="button"
              onClick={() => go("/schedule?new=1")}
              className="w-full px-4 min-h-[48px] flex items-center gap-3 text-left text-[15px] hover:bg-[#F2F5F7] cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4 text-[var(--brand)]" />
              <span>New job</span>
            </button>
            <button
              type="button"
              onClick={() => go("/customers?filter=leads&newLead=1")}
              className="w-full px-4 min-h-[48px] flex items-center gap-3 text-left text-[15px] hover:bg-[#F2F5F7] cursor-pointer"
            >
              <UserPlus className="w-4 h-4 text-[var(--brand)]" />
              <span>New lead</span>
            </button>
            <button
              type="button"
              onClick={() => go("/money?filter=overdue")}
              className="w-full px-4 min-h-[48px] flex items-center gap-3 text-left text-[15px] hover:bg-[#F2F5F7] cursor-pointer"
            >
              <IndianRupee className="w-4 h-4 text-[var(--brand)]" />
              <span>Record payment</span>
            </button>
          </div>

          {(hits.length > 0 || loading || query.trim()) && (
            <div className="py-1">
              <div className="px-4 py-1.5 text-xs font-medium uppercase tracking-wide text-[var(--ink-subtle)]">
                Customers
              </div>
              {loading && (
                <div className="px-4 py-3 text-sm text-[var(--ink-muted)]">
                  Searching…
                </div>
              )}
              {!loading && hits.length === 0 && (
                <div className="px-4 py-3 text-sm text-[var(--ink-muted)]">
                  No matching customers found.
                </div>
              )}
              {hits.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => go(`/customers/${h.id}`)}
                  className="w-full px-4 min-h-[52px] flex items-center justify-between gap-3 text-left hover:bg-[#F2F5F7] cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Users className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[15px] font-medium text-[var(--ink)] truncate">
                        {h.name}
                      </div>
                      <div className="text-sm text-[var(--ink-muted)] tabular-nums truncate">
                        {h.phone}
                      </div>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
