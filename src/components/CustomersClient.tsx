"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Search, Upload, X, ClipboardPaste } from "lucide-react";
import { formatInr } from "@/lib/domain/money";
import { INDIAN_STATES, SITE_TYPES } from "@/lib/config/app";
import { LeadsBoardClient } from "./LeadsBoardClient";

interface CustomerRow {
  id: string;
  name: string;
  nameHi: string | null;
  phone: string;
  area: string | null;
  siteCount: number;
  overduePaise: number;
  activeContracts: number;
}

export function CustomersClient() {
  const router = useRouter();
  const sp = useSearchParams();
  const initialFilter = sp.get("filter") || "all";
  const [filter, setFilter] = useState(initialFilter);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Add customer form
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [siteType, setSiteType] = useState<(typeof SITE_TYPES)[number]>("home");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("Mumbai");
  const [stateCode, setStateCode] = useState("27");
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadCustomers = useCallback(async () => {
    if (filter === "leads") return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/customers?filter=${encodeURIComponent(filter)}&q=${encodeURIComponent(query)}&limit=80`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load customers.");
      setRows(data.customers ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }, [filter, query]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadCustomers();
    }, 100);
    return () => clearTimeout(t);
  }, [loadCustomers]);

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormErr(null);
    try {
      const st = INDIAN_STATES.find((s) => s.code === stateCode);
      const res = await fetch("/api/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone,
          siteType,
          area,
          city,
          stateCode,
          stateName: st?.name || "Maharashtra",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormErr(data.error || "Could not save customer.");
        return;
      }
      setAddOpen(false);
      router.push(`/customers/${data.id}`);
    } catch {
      setFormErr("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold tracking-tight text-[var(--ink)]">
          Customers
        </h1>
        <div className="flex items-center gap-2">
          <Link
            href="/settings/import"
            className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[15px] font-medium flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>Import</span>
          </Link>
          {filter !== "leads" && (
            <button
              type="button"
              onClick={() => {
                setFormErr(null);
                setAddOpen(true);
              }}
              className="min-h-[48px] px-4 btn-primary rounded-md text-[15px] font-medium flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter pills — simple bottom-rule tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--rule)] overflow-x-auto">
        {[
          { key: "all", label: "All" },
          { key: "leads", label: "Leads" },
          { key: "renewals", label: "Renewals due" },
          { key: "overdue", label: "Overdue" },
        ].map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-3.5 min-h-[48px] text-[15px] font-medium whitespace-nowrap border-b-2 cursor-pointer ${
              filter === f.key
                ? "border-[var(--brand)] text-[var(--brand)]"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filter === "leads" ? (
        <LeadsBoardClient openNewInitially={sp.get("newLead") === "1"} />
      ) : (
        <>
          <div className="relative">
            <Search className="w-5 h-5 text-[var(--ink-subtle)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, Hindi name, or +91 phone"
              className="w-full min-h-[48px] pl-11 pr-4 border border-[var(--rule)] rounded-md bg-[var(--surface)] text-[16px]"
            />
          </div>

          {error && (
            <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[15px]">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-[var(--ink-muted)]">Loading customers…</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center bg-[var(--surface)] border border-[var(--rule)] rounded-md">
              <p className="text-[16px] text-[var(--ink)]">No customers match this view.</p>
              <p className="text-[14px] text-[var(--ink-muted)] mt-1">
                Try clearing the search or importing your Excel sheet.
              </p>
            </div>
          ) : (
            <div className="bg-[var(--surface)] border-y border-[var(--rule)] md:border md:rounded-md -mx-4 md:mx-0 divide-y divide-[var(--rule)]">
              {rows.map((c) => (
                <Link
                  key={c.id}
                  href={`/customers/${c.id}`}
                  className="px-4 py-3.5 flex items-center justify-between gap-3 row-interactive"
                >
                  <div className="min-w-0">
                    <div className="text-[16px] font-semibold text-[var(--ink)] truncate">
                      {c.name}
                    </div>
                    <div className="text-[14px] text-[var(--ink-muted)] tabular-nums truncate">
                      {c.phone}
                      {c.area ? ` · ${c.area}` : ""}
                      {c.siteCount > 1 ? ` · ${c.siteCount} sites` : ""}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {c.overduePaise > 0 ? (
                      <div className="text-[15px] font-semibold tabular-nums text-[var(--risk)]">
                        {formatInr(c.overduePaise)} due
                      </div>
                    ) : (
                      <div className="text-[14px] text-[var(--ink-muted)] tabular-nums">
                        {c.activeContracts} active
                      </div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      {/* Add customer modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setAddOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-md bg-[var(--surface)] border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">Add customer</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setAddOpen(false)}
                className="touch-target -mr-2 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {formErr && (
              <div className="mb-3 px-3 py-2 bg-[var(--risk-tint)] text-[var(--risk)] text-sm rounded">
                {formErr}
              </div>
            )}
            <form onSubmit={onCreate} className="space-y-3">
              <input
                required
                placeholder="Customer or society name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
              />
              <input
                required
                placeholder="Mobile (+91 or 10 digits)"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px] tabular-nums"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={siteType}
                  onChange={(e) => setSiteType(e.target.value as (typeof SITE_TYPES)[number])}
                  className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white text-[15px]"
                >
                  {SITE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t.replace("_", " ")}
                    </option>
                  ))}
                </select>
                <select
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value)}
                  className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white text-[15px]"
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Area / locality"
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
                />
                <input
                  placeholder="City"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[48px] btn-primary rounded-md font-medium text-[16px] cursor-pointer"
              >
                {saving ? "Saving…" : "Save customer"}
              </button>
            </form>
            <div className="mt-3 pt-3 border-t border-[var(--rule)] flex items-center gap-2 text-sm text-[var(--ink-muted)]">
              <ClipboardPaste className="w-4 h-4" />
              <span>Got a WhatsApp enquiry? Switch to the Leads tab to paste it.</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
