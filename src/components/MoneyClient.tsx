"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, ExternalLink, Plus, X } from "lucide-react";
import { formatInr, formatInrCompact } from "@/lib/domain/money";
import { addDays, formatDisplayDate, todayIST } from "@/lib/domain/dates";

interface InvoiceRow {
  id: string;
  customer_name: string;
  kind: "tax_invoice" | "opening_balance";
  invoice_number: string | null;
  status: string;
  due_date: string;
  daysOverdue: number;
  ageingBucket: string;
  total_paise: number;
  paid_paise: number;
  tds_paise: number;
  credit_notes_paise: number;
  balance_paise: number;
  is_inter_state: boolean;
  waiting_on_customer: boolean;
}

interface ClaimRow {
  id: string;
  invoice_id: string;
  invoice_number: string | null;
  customer_name: string;
  amount_paise: number;
  reference_note: string | null;
  payment_date: string;
}

export function MoneyClient() {
  const sp = useSearchParams();
  const [bucket, setBucket] = useState(sp.get("filter") || "all");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [customers, setCustomers] = useState<{ id: string; name: string; site_id: string; state_code: string }[]>([]);
  const [ageing, setAgeing] = useState({
    notDuePaise: 0,
    d1_30Paise: 0,
    d31_60Paise: 0,
    d61_90Paise: 0,
    d90PlusPaise: 0,
  });
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ text: string; url?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [payInv, setPayInv] = useState<InvoiceRow | null>(null);
  const [payAmt, setPayAmt] = useState("");
  const [payTds, setPayTds] = useState("0");
  const [payMode, setPayMode] = useState<"upi" | "cash" | "bank" | "cheque">("upi");
  const [payRef, setPayRef] = useState("");

  const [cnInv, setCnInv] = useState<InvoiceRow | null>(null);
  const [cnAmt, setCnAmt] = useState("");
  const [cnReason, setCnReason] = useState("");

  const [newOpen, setNewOpen] = useState(false);
  const [newCust, setNewCust] = useState("");
  const [newDesc, setNewDesc] = useState("Annual Pest Control Service");
  const [newAmt, setNewAmt] = useState("10000");
  const [newDue, setNewDue] = useState(addDays(todayIST(), 15));
  const [issueNow, setIssueNow] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    const apiBucket = bucket === "claims" ? "all" : bucket;
    const res = await fetch(`/api/invoices?bucket=${encodeURIComponent(apiBucket)}`);
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not load invoices.");
      setLoading(false);
      return;
    }
    setInvoices(data.invoices ?? []);
    setClaims(data.claims ?? []);
    setCustomers(data.customers ?? []);
    setAgeing(data.ageing);
    setLoading(false);
  }, [bucket]);

  useEffect(() => {
    load();
  }, [load]);

  function showToast(text: string, url?: string) {
    setToast({ text, url });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 6000);
  }

  async function issueDraft(id: string) {
    const res = await fetch(`/api/invoices/${id}/issue`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) setErr(data.error || "Could not issue invoice.");
    else {
      showToast(`Issued invoice ${data.invoice_number}.`);
      load();
    }
  }

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payInv) return;
    const res = await fetch(`/api/invoices/${payInv.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountRupees: Number(payAmt || 0),
        tdsRupees: Number(payTds || 0),
        mode: payMode,
        referenceNote: payRef,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not record payment.");
      return;
    }
    setPayInv(null);
    showToast(`Payment saved. Remaining balance: ${formatInr(data.balancePaise)}.`);
    load();
  }

  async function submitCreditNote(e: React.FormEvent) {
    e.preventDefault();
    if (!cnInv) return;
    const res = await fetch(`/api/invoices/${cnInv.id}/credit-notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountExGstRupees: Number(cnAmt), reason: cnReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not create credit note.");
      return;
    }
    setCnInv(null);
    showToast(`Credit note ${data.creditNoteNumber} issued.`);
    load();
  }

  async function decideClaim(id: string, decision: "confirm" | "reject") {
    const res = await fetch(`/api/payments/${id}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (res.ok) {
      showToast(decision === "confirm" ? "Payment confirmed." : "Payment claim rejected.");
      load();
    }
  }

  async function sendReminder(id: string) {
    const res = await fetch("/api/money/remind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: id }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast("Reminder link ready.", data.waMeUrl || data.payUrl);
      load();
    } else setErr(data.error || "Reminder failed.");
  }

  async function createInvoice(e: React.FormEvent) {
    e.preventDefault();
    const c = customers.find((x) => x.id === newCust);
    if (!c) return;
    const res = await fetch("/api/invoices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: c.id,
        siteId: c.site_id,
        description: newDesc,
        amountExGstRupees: Number(newAmt),
        dueDate: newDue,
        issueImmediately: issueNow,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "Could not create invoice.");
      return;
    }
    setNewOpen(false);
    showToast(data.invoiceNumber ? `Invoice ${data.invoiceNumber} issued.` : "Draft invoice saved.");
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-semibold tracking-tight">Money</h1>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/invoices/export.csv"
            className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" /> CSV
          </a>
          <button
            type="button"
            onClick={() => {
              if (!newCust && customers[0]) setNewCust(customers[0].id);
              setNewOpen(true);
            }}
            className="min-h-[48px] px-4 btn-primary rounded-md text-[15px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> New invoice
          </button>
        </div>
      </div>

      {/* Ageing summary bar (thin horizontal rules, no tiles) */}
      <div className="flex items-center gap-4 overflow-x-auto border-b border-[var(--rule)] pb-2 text-[14px] tabular-nums">
        {[
          { key: "all", label: "All", val: null },
          { key: "not_due", label: "Not due", val: ageing.notDuePaise },
          { key: "1_30", label: "1–30d", val: ageing.d1_30Paise },
          { key: "31_60", label: "31–60d", val: ageing.d31_60Paise },
          { key: "61_90", label: "61–90d", val: ageing.d61_90Paise },
          { key: "90_plus", label: "90+d", val: ageing.d90PlusPaise },
          { key: "draft", label: "Drafts", val: null },
          { key: "claims", label: `Claims (${claims.length})`, val: null },
        ].map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setBucket(b.key)}
            className={`min-h-[48px] px-1 border-b-2 whitespace-nowrap cursor-pointer ${
              bucket === b.key
                ? "border-[var(--brand)] text-[var(--brand)] font-semibold"
                : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            {b.label}
            {b.val !== null ? ` · ${formatInrCompact(b.val)}` : ""}
          </button>
        ))}
      </div>

      {err && <div className="px-4 py-3 bg-[var(--risk-tint)] text-[var(--risk)] rounded-md text-[14px]">{err}</div>}
      {toast && (
        <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px] flex flex-wrap items-center justify-between gap-2">
          <span>{toast.text}</span>
          {toast.url && (
            <a href={toast.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline inline-flex items-center gap-1">
              Open pay link <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>
      )}

      {/* Pending Customer Claims */}
      {(bucket === "claims" || claims.length > 0) && claims.length > 0 && (
        <section className="bg-[var(--warn-tint)] border border-[#F2D19D] rounded-md divide-y divide-[#F2D19D]">
          {claims.map((cl) => (
            <div key={cl.id} className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[15px] text-[var(--warn)]">
                  Customer says paid: {cl.customer_name} · {formatInr(cl.amount_paise)}
                </div>
                <div className="text-[13px] text-[var(--ink-muted)]">
                  {cl.invoice_number || "Opening balance"} · {cl.reference_note || "No reference"} · {formatDisplayDate(cl.payment_date)}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => decideClaim(cl.id, "confirm")}
                  className="min-h-[48px] px-4 btn-primary rounded-md text-[14px] font-medium cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => decideClaim(cl.id, "reject")}
                  className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] cursor-pointer"
                >
                  Not received
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {bucket === "claims" ? null : loading ? (
        <div className="py-10 text-center text-[var(--ink-muted)]">Loading invoices…</div>
      ) : invoices.length === 0 ? (
        <div className="py-12 text-center bg-white border border-[var(--rule)] rounded-md text-[var(--ink-muted)]">
          No invoices in this ageing bucket.
        </div>
      ) : (
        <div className="bg-[var(--surface)] border-y border-[var(--rule)] md:border md:rounded-md -mx-4 md:mx-0 divide-y divide-[var(--rule)]">
          {invoices.map((inv) => (
            <div key={inv.id} className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-semibold text-[16px] text-[var(--ink)]">{inv.customer_name}</span>
                  <span className="text-[13px] text-[var(--ink-muted)] tabular-nums">
                    {inv.kind === "opening_balance" ? "Opening balance" : inv.invoice_number || "Draft"}
                    {inv.is_inter_state ? " · IGST" : ""}
                  </span>
                </div>
                <div className="text-[14px] text-[var(--ink-muted)] tabular-nums mt-0.5">
                  Due {formatDisplayDate(inv.due_date)}
                  {inv.daysOverdue > 0 && inv.balance_paise > 0 ? (
                    <span className="text-[var(--risk)] font-medium"> · {inv.daysOverdue} days overdue</span>
                  ) : null}
                  {inv.tds_paise > 0 ? ` · TDS ${formatInr(inv.tds_paise)}` : ""}
                  {inv.credit_notes_paise > 0 ? ` · CN ${formatInr(inv.credit_notes_paise)}` : ""}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="text-right mr-1 tabular-nums">
                  <div className={`font-semibold text-[16px] ${inv.balance_paise > 0 && inv.daysOverdue > 0 ? "text-[var(--risk)]" : "text-[var(--ink)]"}`}>
                    {inv.balance_paise > 0 ? formatInr(inv.balance_paise) : "Paid"}
                  </div>
                  <div className="text-[12px] text-[var(--ink-subtle)]">
                    of {formatInr(inv.total_paise)}
                  </div>
                </div>

                {inv.status === "draft" ? (
                  <button
                    type="button"
                    onClick={() => issueDraft(inv.id)}
                    className="min-h-[48px] px-4 btn-primary rounded-md text-[14px] font-medium cursor-pointer"
                  >
                    Issue invoice
                  </button>
                ) : (
                  <>
                    {inv.balance_paise > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPayAmt((inv.balance_paise / 100).toFixed(0));
                            setPayTds("0");
                            setPayRef("");
                            setPayInv(inv);
                          }}
                          className="min-h-[48px] px-3.5 btn-primary rounded-md text-[14px] font-medium cursor-pointer"
                        >
                          Record payment
                        </button>
                        <button
                          type="button"
                          onClick={() => sendReminder(inv.id)}
                          className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] cursor-pointer"
                        >
                          Remind
                        </button>
                      </>
                    )}
                    {inv.kind === "tax_invoice" && (
                      <button
                        type="button"
                        onClick={() => {
                          setCnAmt("");
                          setCnReason("");
                          setCnInv(inv);
                        }}
                        className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] cursor-pointer"
                      >
                        Credit note
                      </button>
                    )}
                    <a
                      href={`/api/invoices/${inv.id}/pdf`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] flex items-center"
                    >
                      PDF
                    </a>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Record Payment Modal */}
      {payInv && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setPayInv(null)}>
          <div className="w-full sm:max-w-md bg-white border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">Record payment · {payInv.customer_name}</h2>
              <button type="button" onClick={() => setPayInv(null)} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={recordPayment} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[13px]">
                  <span className="font-medium block mb-1">Amount received (₹)</span>
                  <input type="number" step="0.01" min={0} required value={payAmt} onChange={(e) => setPayAmt(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums text-[16px]" />
                </label>
                <label className="text-[13px]">
                  <span className="font-medium block mb-1">TDS deducted (₹)</span>
                  <input type="number" step="0.01" min={0} value={payTds} onChange={(e) => setPayTds(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums text-[16px]" />
                </label>
              </div>
              <select value={payMode} onChange={(e) => setPayMode(e.target.value as "upi" | "cash" | "bank" | "cheque")} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                <option value="upi">UPI</option>
                <option value="bank">Bank transfer / NEFT</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
              </select>
              <input placeholder="Reference / UTR / cheque note (optional)" value={payRef} onChange={(e) => setPayRef(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-semibold cursor-pointer">Save payment</button>
            </form>
          </div>
        </div>
      )}

      {/* Credit Note Modal */}
      {cnInv && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setCnInv(null)}>
          <div className="w-full sm:max-w-md bg-white border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">Credit note · {cnInv.invoice_number}</h2>
              <button type="button" onClick={() => setCnInv(null)} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-[13px] text-[var(--ink-muted)] mb-3">
              Issued invoices are never edited. Issue a credit note to adjust the taxable value and GST cleanly.
            </p>
            <form onSubmit={submitCreditNote} className="space-y-3">
              <input type="number" step="0.01" min={1} required placeholder="Adjustment ex-GST (₹)" value={cnAmt} onChange={(e) => setCnAmt(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
              <input required placeholder="Reason for credit note" value={cnReason} onChange={(e) => setCnReason(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-semibold cursor-pointer">Issue credit note</button>
            </form>
          </div>
        </div>
      )}

      {/* New Invoice Modal */}
      {newOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setNewOpen(false)}>
          <div className="w-full sm:max-w-md bg-white border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">New invoice</h2>
              <button type="button" onClick={() => setNewOpen(false)} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={createInvoice} className="space-y-3">
              <select required value={newCust} onChange={(e) => setNewCust(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input required placeholder="Service description" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" required min={1} placeholder="Taxable ₹" value={newAmt} onChange={(e) => setNewAmt(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
                <input type="date" required value={newDue} onChange={(e) => setNewDue(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              </div>
              <label className="flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={issueNow} onChange={(e) => setIssueNow(e.target.checked)} className="w-5 h-5" />
                <span>Issue invoice number right away</span>
              </label>
              <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-semibold cursor-pointer">Save invoice</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
