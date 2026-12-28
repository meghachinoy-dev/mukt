"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { addDays, formatDisplayDate, todayIST } from "@/lib/domain/dates";

interface VisitRow {
  id: string;
  customer_name: string;
  site_name: string;
  area: string | null;
  technician_member_id: string | null;
  technician_name: string | null;
  scheduled_date: string;
  scheduled_slot: string | null;
  sequence_number: number;
  sequence_total: number;
  status: string;
  is_warranty_complaint: boolean;
  reassignment_clash: boolean;
  treatment_type: string | null;
}

interface ClashRow {
  id: string;
  customer_name: string;
  site_name: string;
  scheduled_date: string;
  clash_note: string | null;
  assigned_name: string | null;
  completed_by_name: string | null;
}

export function ScheduleClient() {
  const sp = useSearchParams();
  const [date, setDate] = useState(todayIST());
  const [view, setView] = useState<"day" | "week">("day");
  const [techFilter, setTechFilter] = useState("");
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [clashes, setClashes] = useState<ClashRow[]>([]);
  const [techs, setTechs] = useState<{ id: string; name: string }[]>([]);
  const [customers, setCustomers] = useState<{ id: string; name: string; site_id: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newOpen, setNewOpen] = useState(sp.get("new") === "1");
  const [newCust, setNewCust] = useState("");
  const [newDate, setNewDate] = useState(todayIST());
  const [newSlot, setNewSlot] = useState("morning");
  const [newTech, setNewTech] = useState("");
  const [newTreatment, setNewTreatment] = useState("General Pest (Quarterly)");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/schedule?date=${encodeURIComponent(date)}&view=${view}&techId=${encodeURIComponent(techFilter)}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load schedule.");
      setVisits(data.visits ?? []);
      setClashes(data.clashes ?? []);
      setTechs(data.technicians ?? []);
      setCustomers(data.customers ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }, [date, view, techFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function assign(visitId: string, technicianMemberId: string) {
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "assign",
        visitId,
        technicianMemberId: technicianMemberId || null,
      }),
    });
    if (res.ok) {
      setNotice("Assignment saved.");
      await load();
    }
  }

  async function reschedule(visitId: string, scheduledDate: string) {
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reschedule", visitId, scheduledDate }),
    });
    if (res.ok) {
      setNotice(`Moved to ${formatDisplayDate(scheduledDate)}.`);
      await load();
    }
  }

  async function resolveClash(visitId: string) {
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve_clash", visitId, keepCompletedByTech: true }),
    });
    if (res.ok) {
      setNotice("Clash resolved. Completed offline work kept.");
      await load();
    }
  }

  async function createJob(e: React.FormEvent) {
    e.preventDefault();
    const cust = customers.find((c) => c.id === newCust);
    if (!cust) return;
    const res = await fetch("/api/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        customerId: cust.id,
        siteId: cust.site_id,
        scheduledDate: newDate,
        scheduledSlot: newSlot,
        technicianMemberId: newTech || null,
        treatmentType: newTreatment,
      }),
    });
    if (res.ok) {
      setNewOpen(false);
      setNotice("Job booked.");
      await load();
    }
  }

  const step = view === "week" ? 7 : 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold tracking-tight">Schedule</h1>
        <button
          type="button"
          onClick={() => {
            if (!newCust && customers[0]) setNewCust(customers[0].id);
            setNewOpen(true);
          }}
          className="min-h-[48px] px-4 btn-primary rounded-md text-[15px] font-medium flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> New job
        </button>
      </div>

      {/* Offline reassignment clash banner */}
      {clashes.length > 0 && (
        <div className="bg-[var(--warn-tint)] border border-[#F2D19D] rounded-md p-4 space-y-2">
          {clashes.map((cl) => (
            <div key={cl.id} className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2 text-[14px] text-[var(--warn)]">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Offline reassignment clash: {cl.customer_name}
                  </div>
                  <div>
                    {cl.clash_note || `${cl.completed_by_name} completed this offline after reassignment to ${cl.assigned_name}.`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => resolveClash(cl.id)}
                className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium cursor-pointer"
              >
                Keep completed work
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous"
            onClick={() => setDate(addDays(date, -step))}
            className="touch-target btn-secondary rounded-md flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="px-3 text-[15px] font-medium tabular-nums min-w-[130px] text-center">
            {view === "week"
              ? `${formatDisplayDate(date)} – ${formatDisplayDate(addDays(date, 6))}`
              : formatDisplayDate(date)}
          </span>
          <button
            type="button"
            aria-label="Next"
            onClick={() => setDate(addDays(date, step))}
            className="touch-target btn-secondary rounded-md flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setDate(todayIST())}
            className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] cursor-pointer"
          >
            Today
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-[var(--rule)] rounded-md overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => setView("day")}
              className={`min-h-[48px] px-3.5 text-[14px] font-medium cursor-pointer ${
                view === "day" ? "bg-[var(--brand)] text-white" : "text-[var(--ink-muted)]"
              }`}
            >
              Day
            </button>
            <button
              type="button"
              onClick={() => setView("week")}
              className={`min-h-[48px] px-3.5 text-[14px] font-medium cursor-pointer ${
                view === "week" ? "bg-[var(--brand)] text-white" : "text-[var(--ink-muted)]"
              }`}
            >
              Week
            </button>
          </div>
          <select
            aria-label="Filter by technician"
            value={techFilter}
            onChange={(e) => setTechFilter(e.target.value)}
            className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white text-[14px]"
          >
            <option value="">All technicians</option>
            <option value="unassigned">Unassigned only</option>
            {techs.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </div>
      </div>

      {error && <div className="px-4 py-3 bg-[var(--risk-tint)] text-[var(--risk)] rounded-md text-[14px]">{error}</div>}
      {notice && <div className="px-4 py-3 bg-[var(--brand-tint)] text-[var(--brand)] rounded-md text-[14px]">{notice}</div>}

      {loading ? (
        <div className="py-10 text-center text-[var(--ink-muted)]">Loading schedule…</div>
      ) : visits.length === 0 ? (
        <div className="py-12 text-center bg-[var(--surface)] border border-[var(--rule)] rounded-md text-[var(--ink-muted)]">
          No visits scheduled for this view.
        </div>
      ) : (
        <div className="bg-[var(--surface)] border-y border-[var(--rule)] md:border md:rounded-md -mx-4 md:mx-0 divide-y divide-[var(--rule)]">
          {visits.map((v) => (
            <div key={v.id} className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[16px] font-semibold text-[var(--ink)]">{v.customer_name}</span>
                  <span className={`text-[13px] capitalize ${v.status === "missed" ? "text-[var(--risk)] font-medium" : v.status === "completed" ? "text-[var(--brand)] font-medium" : "text-[var(--ink-muted)]"}`}>
                    {v.status}
                  </span>
                  {v.is_warranty_complaint && (
                    <span className="text-[12px] text-[var(--warn)] font-medium">Warranty</span>
                  )}
                </div>
                <div className="text-[14px] text-[var(--ink-muted)] tabular-nums">
                  {formatDisplayDate(v.scheduled_date)} · {v.scheduled_slot || "anytime"} ·{" "}
                  {v.treatment_type || "General Pest"} ({v.sequence_number}/{v.sequence_total})
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  aria-label={`Assign ${v.customer_name}`}
                  value={v.technician_member_id || ""}
                  onChange={(e) => assign(v.id, e.target.value)}
                  className="min-h-[48px] px-2.5 border border-[var(--rule)] rounded-md bg-white text-[14px]"
                >
                  <option value="">Unassigned</option>
                  {techs.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
                {v.status !== "completed" && (
                  <input
                    type="date"
                    aria-label={`Reschedule ${v.customer_name}`}
                    value={v.scheduled_date}
                    onChange={(e) => reschedule(v.id, e.target.value)}
                    className="min-h-[48px] px-2.5 border border-[var(--rule)] rounded-md bg-white text-[14px] tabular-nums"
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {newOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setNewOpen(false)}>
          <div role="dialog" aria-modal="true" className="w-full sm:max-w-md bg-white border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">Book visit</h2>
              <button type="button" onClick={() => setNewOpen(false)} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={createJob} className="space-y-3">
              <select required value={newCust} onChange={(e) => setNewCust(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                <option value="">Select customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" required value={newDate} onChange={(e) => setNewDate(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
                <select value={newSlot} onChange={(e) => setNewSlot(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                  <option value="morning">Morning</option>
                  <option value="afternoon">Afternoon</option>
                  <option value="evening">Evening</option>
                </select>
              </div>
              <input value={newTreatment} onChange={(e) => setNewTreatment(e.target.value)} placeholder="Treatment" className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <select value={newTech} onChange={(e) => setNewTech(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                <option value="">Assign later</option>
                {techs.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-medium cursor-pointer">Save job</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
