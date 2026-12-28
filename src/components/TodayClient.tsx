"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Phone, Clock, XCircle, X, ExternalLink } from "lucide-react";
import { formatInr } from "@/lib/domain/money";
import { addDays, formatDisplayDate } from "@/lib/domain/dates";
import type { AtRiskBreakdownItem, QueueRow, RecoveredEventInput } from "@/lib/domain/today";

export interface TodayPayload {
  today: string;
  atRiskPaise: number;
  waitingOnCustomersPaise: number;
  counts: {
    renewals: number;
    overdueInvoices: number;
    missedVisits: number;
    unassignedTomorrow: number;
    leadsFresh: number;
    leadsOlder: number;
  };
  breakdown: AtRiskBreakdownItem[];
  queue: QueueRow[];
  recovered: {
    totalPaise: number;
    viaWaMeOpenedPaise: number;
    viaCloudApiSentPaise: number;
    viaDemoFakePaise: number;
    items: RecoveredEventInput[];
  };
  technicians: { id: string; name: string }[];
  unassignedTomorrowItems: {
    id: string;
    customer_name: string;
    site_name: string;
    scheduled_date: string;
    scheduled_slot: string | null;
  }[];
  pendingClaimsCount: number;
}

function useAnimatedNumber(target: number): number {
  const [display, setDisplay] = useState(target);
  const prevRef = useRef(target);

  useEffect(() => {
    const start = prevRef.current;
    prevRef.current = target;
    if (start === target) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setDisplay(target);
      return;
    }
    const duration = target < start ? 420 : 200;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(start + (target - start) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return display;
}

export function TodayClient({ initialData }: { initialData: TodayPayload }) {
  const [data, setData] = useState<TodayPayload>(initialData);
  const displayedRisk = useAnimatedNumber(data.atRiskPaise);
  const [exitingKeys, setExitingKeys] = useState<Set<string>>(new Set());
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [recoveredOpen, setRecoveredOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; url?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Action drawers
  const [renewRow, setRenewRow] = useState<QueueRow | null>(null);
  const [customPrice, setCustomPrice] = useState("");
  const [assignOpen, setAssignOpen] = useState(false);
  const [rescheduleRow, setRescheduleRow] = useState<QueueRow | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(initialData.today);
  const [rescheduleTech, setRescheduleTech] = useState("");
  const [snoozeRow, setSnoozeRow] = useState<QueueRow | null>(null);
  const [snoozeDate, setSnoozeDate] = useState(addDays(initialData.today, 3));
  const [lostRow, setLostRow] = useState<QueueRow | null>(null);
  const [lostReason, setLostReason] = useState("");

  const showToast = (text: string, url?: string) => {
    setToast({ text, url });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 5500);
  };

  function animateAndUpdate(key: string, nextSummary: TodayPayload) {
    setExitingKeys((s) => new Set(s).add(key));
    setTimeout(() => {
      setData(nextSummary);
      setExitingKeys((s) => {
        const next = new Set(s);
        next.delete(key);
        return next;
      });
    }, 190);
  }

  async function runPrimaryAction(row: QueueRow) {
    setError(null);
    if (row.actionKind === "send_renewal") {
      setCustomPrice("");
      setRenewRow(row);
      return;
    }
    if (row.actionKind === "assign") {
      setAssignOpen(true);
      return;
    }
    if (row.actionKind === "reschedule") {
      setRescheduleDate(addDays(data.today, 1));
      setRescheduleTech(data.technicians[0]?.id ?? "");
      setRescheduleRow(row);
      return;
    }
    if (row.actionKind === "reply") {
      setBusy(true);
      try {
        const res = await fetch("/api/today", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reply_lead", id: row.id }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Could not send reply.");
        animateAndUpdate(row.key, json.summary);
        showToast(
          json.waMeUrl ? "Opened reply in WhatsApp." : "Reply logged (demo mode).",
          json.waMeUrl
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Action failed.");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (row.actionKind === "send_reminder") {
      setBusy(true);
      try {
        const res = await fetch("/api/money/remind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invoiceId: row.id }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Could not send reminder.");
        if (json.blockedReason) {
          setError(json.blockedReason);
          return;
        }
        animateAndUpdate(row.key, json.summary);
        showToast(
          json.waMeUrl
            ? "Reminder opened in WhatsApp. Waiting on customer."
            : "Reminder queued. Moved to waiting on customers.",
          json.waMeUrl || json.payUrl
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Reminder failed.");
      } finally {
        setBusy(false);
      }
    }
  }

  async function submitRenewal(upliftKind: "keep" | "plus_5" | "plus_10" | "custom") {
    if (!renewRow) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/renewals/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contractId: renewRow.id,
          upliftKind,
          customPriceExGstRupees:
            upliftKind === "custom" ? Number(customPrice) : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not send renewal quote.");
      if (json.blockedReason) {
        setError(json.blockedReason);
        return;
      }
      const key = renewRow.key;
      setRenewRow(null);
      animateAndUpdate(key, json.summary);
      showToast(
        `Renewal quote ${formatInr(json.totalPaise)} ready. Waiting on customer.`,
        json.waMeUrl || json.renewUrl
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send renewal.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReschedule(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleRow) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reschedule_visit",
          id: rescheduleRow.id,
          newDate: rescheduleDate,
          technicianMemberId: rescheduleTech || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not reschedule visit.");
      const key = rescheduleRow.key;
      setRescheduleRow(null);
      animateAndUpdate(key, json.summary);
      showToast(`Visit moved to ${formatDisplayDate(rescheduleDate)}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reschedule failed.");
    } finally {
      setBusy(false);
    }
  }

  async function assignSingleVisit(visitId: string, technicianMemberId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "assign_visit", visitId, technicianMemberId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not assign technician.");
      setData(json.summary);
      if (json.summary.unassignedTomorrowItems.length === 0) {
        setAssignOpen(false);
        showToast("All tomorrow's visits are assigned.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Assignment failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSnooze(e: React.FormEvent) {
    e.preventDefault();
    if (!snoozeRow) return;
    setBusy(true);
    try {
      const res = await fetch("/api/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "snooze",
          kind: snoozeRow.kind,
          id: snoozeRow.id,
          untilDate: snoozeDate,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Snooze failed.");
      const key = snoozeRow.key;
      setSnoozeRow(null);
      animateAndUpdate(key, json.summary);
      showToast(`Snoozed until ${formatDisplayDate(snoozeDate)}. At-risk total unchanged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not snooze item.");
    } finally {
      setBusy(false);
    }
  }

  async function submitLost(e: React.FormEvent) {
    e.preventDefault();
    if (!lostRow || !lostReason.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_lost",
          kind: lostRow.kind,
          id: lostRow.id,
          reason: lostReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not mark lost.");
      const key = lostRow.key;
      setLostRow(null);
      setLostReason("");
      animateAndUpdate(key, json.summary);
      showToast("Marked lost and removed from at risk.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark lost.");
    } finally {
      setBusy(false);
    }
  }

  const rCount = data.counts.renewals;
  const oCount = data.counts.overdueInvoices;
  const mCount = data.counts.missedVisits;

  return (
    <div className="space-y-6">
      {/* Hero At-Risk Summary — no card box, no chart, pure tabular instrument */}
      <section className="pt-2 pb-5 border-b border-[var(--rule)]">
        <button
          type="button"
          onClick={() => setBreakdownOpen(true)}
          className="text-left group cursor-pointer focus-visible:outline-[var(--brand)] rounded"
        >
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span
              data-testid="at-risk-total"
              className="text-[36px] sm:text-[44px] font-semibold tracking-tight leading-none text-[var(--risk)] tabular-nums"
            >
              {formatInr(displayedRisk)}
            </span>
            <span className="text-[20px] sm:text-[22px] font-normal text-[var(--ink-muted)] group-hover:text-[var(--ink)] transition-colors">
              at risk
            </span>
          </div>
          <p className="mt-2.5 text-[15px] text-[var(--ink-muted)] tabular-nums">
            {rCount} {rCount === 1 ? "renewal" : "renewals"} · {oCount}{" "}
            {oCount === 1 ? "overdue invoice" : "overdue invoices"} · {mCount}{" "}
            {mCount === 1 ? "missed visit" : "missed visits"}
            <span className="ml-2 text-[var(--brand)] underline underline-offset-4">
              See items
            </span>
          </p>
        </button>

        {data.waitingOnCustomersPaise > 0 && (
          <p
            data-testid="waiting-on-customers"
            className="mt-2 text-[14px] text-[var(--ink-subtle)] tabular-nums"
          >
            {formatInr(data.waitingOnCustomersPaise)} waiting on customers
          </p>
        )}

        {data.pendingClaimsCount > 0 && (
          <div className="mt-3">
            <Link
              href="/money?filter=claims"
              className="inline-flex items-center gap-2 text-[14px] font-medium text-[var(--warn)] underline underline-offset-4"
            >
              {data.pendingClaimsCount}{" "}
              {data.pendingClaimsCount === 1
                ? "customer says they paid — confirm receipt"
                : "customers say they paid — confirm receipts"}
            </Link>
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] text-[15px] rounded-md flex items-start justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] text-[15px] rounded-md flex flex-wrap items-center justify-between gap-2"
        >
          <span>{toast.text}</span>
          {toast.url && (
            <a
              href={toast.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold underline underline-offset-4"
            >
              <span>Open link</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>
      )}

      {/* Ranked Queue — full-width rows separated by thin 1px rules */}
      <section aria-label="Action queue">
        {data.queue.length === 0 ? (
          <div className="py-16 text-center bg-[var(--surface)] border border-[var(--rule)] rounded-md">
            <p className="text-[18px] font-medium text-[var(--ink)]">
              Nothing is slipping today.
            </p>
            <p className="mt-1 text-[15px] text-[var(--ink-muted)]">
              Every urgent lead, visit, renewal, and overdue bill is covered.
            </p>
          </div>
        ) : (
          <div className="bg-[var(--surface)] border-y border-[var(--rule)] md:border md:rounded-md -mx-4 md:mx-0 divide-y divide-[var(--rule)]">
            {data.queue.map((row) => {
              const exiting = exitingKeys.has(row.key);
              const isRiskRow =
                row.kind === "renewal" || row.kind === "overdue_invoice";
              const isDueSoon = row.kind === "renewal" && (row.daysDelta ?? 0) >= 0;
              return (
                <div
                  key={row.key}
                  data-testid={`queue-row-${row.kind}`}
                  className={`px-4 py-4 flex items-center justify-between gap-3 max-h-[200px] ${
                    exiting ? "row-exit" : "row-interactive"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      {row.customerId ? (
                        <Link
                          href={`/customers/${row.customerId}`}
                          className="text-[16px] font-semibold text-[var(--ink)] hover:text-[var(--brand)] leading-snug break-words max-w-full"
                        >
                          {row.title}
                        </Link>
                      ) : (
                        <span className="text-[16px] font-semibold text-[var(--ink)] leading-snug break-words max-w-full">
                          {row.title}
                        </span>
                      )}
                      {row.amountPaise !== null && (
                        <span
                          className={`text-[16px] font-semibold tabular-nums whitespace-nowrap ${
                            isDueSoon
                              ? "text-[var(--warn)]"
                              : isRiskRow
                                ? "text-[var(--risk)]"
                                : "text-[var(--ink)]"
                          }`}
                        >
                          {formatInr(row.amountPaise)}
                        </span>
                      )}
                    </div>
                    <p className="text-[14px] text-[var(--ink-muted)] mt-0.5 leading-snug">
                      {row.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runPrimaryAction(row)}
                      className={`min-h-[48px] px-3.5 sm:px-4 rounded-md text-[15px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                        row.priorityGroup <= 2 || row.kind === "renewal"
                          ? "btn-primary"
                          : "btn-secondary"
                      }`}
                    >
                      {row.actionLabel}
                    </button>

                    {row.kind !== "unassigned_tomorrow" && (
                      <div className="relative">
                        <button
                          type="button"
                          aria-label={`More actions for ${row.title}`}
                          onClick={() =>
                            setOpenMenuKey((cur) =>
                              cur === row.key ? null : row.key
                            )
                          }
                          className="touch-target flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:bg-[#EDF1F4] cursor-pointer"
                        >
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                        {openMenuKey === row.key && (
                          <>
                            <button
                              type="button"
                              aria-label="Close row menu"
                              className="fixed inset-0 z-30 cursor-default"
                              onClick={() => setOpenMenuKey(null)}
                            />
                            <div className="absolute right-0 mt-1 w-52 bg-[var(--surface)] border border-[var(--rule)] rounded-md shadow-sm z-40 py-1">
                              {row.customerPhone && (
                                <a
                                  href={`tel:${row.customerPhone}`}
                                  onClick={() => setOpenMenuKey(null)}
                                  className="flex items-center gap-2.5 px-3.5 min-h-[48px] text-[15px] text-[var(--ink)] hover:bg-[#F2F5F7]"
                                >
                                  <Phone className="w-4 h-4 text-[var(--ink-muted)]" />
                                  <span>Call</span>
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuKey(null);
                                  setSnoozeDate(addDays(data.today, 3));
                                  setSnoozeRow(row);
                                }}
                                className="w-full flex items-center gap-2.5 px-3.5 min-h-[48px] text-[15px] text-[var(--ink)] hover:bg-[#F2F5F7] text-left cursor-pointer"
                              >
                                <Clock className="w-4 h-4 text-[var(--ink-muted)]" />
                                <span>Snooze to date</span>
                              </button>
                              {row.kind !== "missed_visit" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuKey(null);
                                    setLostReason("");
                                    setLostRow(row);
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3.5 min-h-[48px] text-[15px] text-[var(--risk)] hover:bg-[var(--risk-tint)] text-left cursor-pointer"
                                >
                                  <XCircle className="w-4 h-4" />
                                  <span>Mark lost</span>
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Recovered line */}
      <section className="pt-4 border-t border-[var(--rule)] flex flex-wrap items-baseline justify-between gap-2">
        <button
          type="button"
          onClick={() => setRecoveredOpen(true)}
          data-testid="recovered-total"
          className="text-[16px] text-[var(--ink)] hover:text-[var(--brand)] cursor-pointer text-left"
        >
          Recovered this month:{" "}
          <span className="font-semibold tabular-nums text-[var(--brand)]">
            {formatInr(data.recovered.totalPaise)}
          </span>
        </button>
        <Link
          href="/settings/import"
          className="text-[14px] text-[var(--ink-muted)] hover:text-[var(--brand)] underline underline-offset-4"
        >
          Import Excel
        </Link>
      </section>

      {/* At-Risk Breakdown Modal */}
      {breakdownOpen && (
        <Modal title="Included in at risk" onClose={() => setBreakdownOpen(false)}>
          <div className="divide-y divide-[var(--rule)] max-h-[60vh] overflow-y-auto">
            {data.breakdown.length === 0 && (
              <p className="py-6 text-[var(--ink-muted)] text-center">No at-risk items right now.</p>
            )}
            {data.breakdown.map((b) => (
              <div key={`${b.kind}:${b.id}`} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] font-medium text-[var(--ink)] truncate">
                    {b.label}
                  </div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    {b.reason}
                    {b.waitingOnCustomer ? " · Waiting on customer" : ""}
                    {b.snoozed ? " · Snoozed" : ""}
                  </div>
                </div>
                <div className="text-[15px] font-semibold tabular-nums text-[var(--risk)] shrink-0">
                  {formatInr(b.amountPaise)}
                </div>
              </div>
            ))}
          </div>
          <div className="pt-3 mt-3 border-t border-[var(--rule)] flex items-center justify-between font-semibold text-[16px]">
            <span>Total (incl. GST)</span>
            <span className="tabular-nums text-[var(--risk)]">
              {formatInr(data.atRiskPaise)}
            </span>
          </div>
        </Modal>
      )}

      {/* Recovered Breakdown Modal */}
      {recoveredOpen && (
        <Modal title="Recovered this month" onClose={() => setRecoveredOpen(false)}>
          <div className="space-y-2 pb-3 mb-3 border-b border-[var(--rule)] text-[14px]">
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">After WhatsApp link opened (wa.me)</span>
              <span className="font-medium tabular-nums">{formatInr(data.recovered.viaWaMeOpenedPaise)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--ink-muted)]">After WhatsApp API message sent</span>
              <span className="font-medium tabular-nums">{formatInr(data.recovered.viaCloudApiSentPaise)}</span>
            </div>
            {data.recovered.viaDemoFakePaise > 0 && (
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">After reminder (demo mode)</span>
                <span className="font-medium tabular-nums">{formatInr(data.recovered.viaDemoFakePaise)}</span>
              </div>
            )}
          </div>
          <div className="divide-y divide-[var(--rule)] max-h-[45vh] overflow-y-auto">
            {data.recovered.items.length === 0 && (
              <p className="py-4 text-[var(--ink-muted)] text-center">No recovered items yet this month.</p>
            )}
            {data.recovered.items.map((item) => (
              <div key={item.id} className="py-2.5 flex justify-between gap-3">
                <div>
                  <div className="text-[15px] text-[var(--ink)]">{item.label}</div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    {formatDisplayDate(item.date)} ·{" "}
                    {item.channel === "wa_me" ? "wa.me opened" : item.channel === "cloud_api" ? "Cloud API sent" : "Demo"}
                  </div>
                </div>
                <div className="text-[15px] font-semibold tabular-nums text-[var(--brand)] shrink-0">
                  {formatInr(item.amountPaise)}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* Quick Send Renewal Modal (2 taps from Today) */}
      {renewRow && (
        <Modal title={`Send renewal to ${renewRow.title}`} onClose={() => setRenewRow(null)}>
          <p className="text-[14px] text-[var(--ink-muted)] mb-4">
            Choose the new annual price before GST. The customer gets last year&apos;s visits, photos, certificates, and one Accept button.
          </p>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => submitRenewal("keep")}
              className="touch-target btn-primary rounded-md px-4 font-medium text-[15px] cursor-pointer"
            >
              Keep current price
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => submitRenewal("plus_5")}
              className="touch-target btn-secondary rounded-md px-4 font-medium text-[15px] cursor-pointer"
            >
              Increase by 5%
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => submitRenewal("plus_10")}
              className="touch-target btn-secondary rounded-md px-4 font-medium text-[15px] cursor-pointer"
            >
              Increase by 10%
            </button>
            <div className="pt-2 border-t border-[var(--rule)] flex gap-2">
              <input
                type="number"
                min={0}
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
                placeholder="Custom ex-GST ₹"
                className="flex-1 min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px] tabular-nums"
              />
              <button
                type="button"
                disabled={busy || !customPrice}
                onClick={() => submitRenewal("custom")}
                className="min-h-[48px] px-4 btn-secondary rounded-md font-medium text-[15px] cursor-pointer disabled:opacity-50"
              >
                Send
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Assign Tomorrow's Visits Modal */}
      {assignOpen && (
        <Modal title="Assign tomorrow's visits" onClose={() => setAssignOpen(false)}>
          <div className="divide-y divide-[var(--rule)]">
            {data.unassignedTomorrowItems.map((u) => (
              <div key={u.id} className="py-3 space-y-2">
                <div>
                  <div className="text-[15px] font-medium text-[var(--ink)]">{u.customer_name}</div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    {u.site_name} · {u.scheduled_slot || "anytime"}
                  </div>
                </div>
                <select
                  defaultValue=""
                  aria-label={`Assign technician for ${u.customer_name}`}
                  onChange={(e) => {
                    if (e.target.value) assignSingleVisit(u.id, e.target.value);
                  }}
                  className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white text-[15px]"
                >
                  <option value="">Choose technician…</option>
                  {data.technicians.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {/* Reschedule Missed Visit Modal */}
      {rescheduleRow && (
        <Modal title={`Reschedule ${rescheduleRow.title}`} onClose={() => setRescheduleRow(null)}>
          <form onSubmit={submitReschedule} className="space-y-4">
            <div>
              <label htmlFor="resched-date" className="block text-[14px] font-medium mb-1">
                New date
              </label>
              <input
                id="resched-date"
                type="date"
                required
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
                className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
              />
            </div>
            <div>
              <label htmlFor="resched-tech" className="block text-[14px] font-medium mb-1">
                Technician
              </label>
              <select
                id="resched-tech"
                value={rescheduleTech}
                onChange={(e) => setRescheduleTech(e.target.value)}
                className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white text-[15px]"
              >
                {data.technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] btn-primary rounded-md font-medium text-[15px] cursor-pointer"
            >
              Save new date
            </button>
          </form>
        </Modal>
      )}

      {/* Snooze Modal */}
      {snoozeRow && (
        <Modal title={`Snooze ${snoozeRow.title}`} onClose={() => setSnoozeRow(null)}>
          <form onSubmit={submitSnooze} className="space-y-4">
            <p className="text-[14px] text-[var(--ink-muted)]">
              Hides this row until the chosen date. The at-risk total stays accurate.
            </p>
            <input
              type="date"
              required
              min={addDays(data.today, 1)}
              value={snoozeDate}
              onChange={(e) => setSnoozeDate(e.target.value)}
              className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] btn-primary rounded-md font-medium text-[15px] cursor-pointer"
            >
              Snooze row
            </button>
          </form>
        </Modal>
      )}

      {/* Mark Lost Modal */}
      {lostRow && (
        <Modal title={`Mark ${lostRow.title} lost`} onClose={() => setLostRow(null)}>
          <form onSubmit={submitLost} className="space-y-4">
            <label htmlFor="lost-reason" className="block text-[14px] font-medium">
              Reason
            </label>
            <input
              id="lost-reason"
              type="text"
              required
              value={lostReason}
              onChange={(e) => setLostReason(e.target.value)}
              placeholder="e.g. Chose competitor, premises closed"
              className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[48px] bg-[var(--risk)] text-white rounded-md font-medium text-[15px] cursor-pointer"
            >
              Confirm lost
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full sm:max-w-md bg-[var(--surface)] border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-[18px] font-semibold text-[var(--ink)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="touch-target -mr-2 flex items-center justify-center text-[var(--ink-muted)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
