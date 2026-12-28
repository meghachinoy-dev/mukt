"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, FileText, Phone, Plus, Trash2, X } from "lucide-react";
import { formatInr } from "@/lib/domain/money";
import { formatDisplayDate, todayIST } from "@/lib/domain/dates";
import { INDIAN_STATES, SITE_TYPES } from "@/lib/config/app";

interface CustomerDetailPayload {
  customer: {
    id: string;
    name: string;
    name_hi: string | null;
    phone: string;
    email: string | null;
    gstin: string | null;
    billing_address: string | null;
    billing_state_code: string;
    whatsapp_opted_out: boolean;
    anonymised_at: string | null;
  };
  sites: {
    id: string;
    name: string;
    site_type: string;
    address: string;
    area: string | null;
    city: string;
    state_code: string;
    state_name: string;
  }[];
  contracts: {
    id: string;
    site_id: string;
    site_name: string;
    title: string;
    start_date: string;
    end_date: string;
    visits_total: number;
    cadence: string;
    value_incl_gst_paise: number;
    price_ex_gst_paise: number;
    status: string;
  }[];
  visits: {
    id: string;
    site_id: string;
    scheduled_date: string;
    sequence_number: number;
    sequence_total: number;
    status: string;
    is_warranty_complaint: boolean;
    technician_name: string | null;
    treatment_type: string | null;
  }[];
  invoices: {
    id: string;
    invoice_number: string | null;
    kind: string;
    status: string;
    due_date: string;
    total_paise: number;
    balance_paise: number;
    is_inter_state: boolean;
  }[];
  certificates: {
    id: string;
    certificate_number: string;
    issued_date: string;
    next_service_date: string | null;
    treatment_summary: string;
    revoked_at: string | null;
  }[];
  messages: {
    id: string;
    channel: string;
    status: string;
    body_preview: string;
    sent_at: string;
  }[];
  activities: {
    id: string;
    kind: string;
    summary: string;
    created_at: string;
  }[];
  complaints: { tech_name: string; treatment: string; count: number }[];
  templates: {
    id: string;
    name: string;
    default_duration_months: number;
    visits_per_year: number;
    warranty_months: number;
    default_price_ex_gst_paise: number;
    default_payment_terms: string;
  }[];
}

export function CustomerDetailClient({ id }: { id: string }) {
  const [data, setData] = useState<CustomerDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [siteModal, setSiteModal] = useState(false);
  const [siteName, setSiteName] = useState("");
  const [siteType, setSiteType] = useState<(typeof SITE_TYPES)[number]>("office");
  const [siteAddress, setSiteAddress] = useState("");
  const [siteArea, setSiteArea] = useState("");
  const [siteState, setSiteState] = useState("27");

  const [contractModal, setContractModal] = useState(false);
  const [selectedTpl, setSelectedTpl] = useState("");
  const [cSiteId, setCSiteId] = useState("");
  const [cTitle, setCTitle] = useState("");
  const [cStart, setCStart] = useState(todayIST());
  const [cMonths, setCMonths] = useState(12);
  const [cVisits, setCVisits] = useState(4);
  const [cCadence, setCCadence] = useState("quarterly");
  const [cTerms, setCTerms] = useState("annual_upfront");
  const [cPrice, setCPrice] = useState("8000");

  const [complaintVisitId, setComplaintVisitId] = useState<string | null>(null);
  const [complaintReason, setComplaintReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/customers/${id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Customer not found.");
      setData(json);
      if (json.sites?.[0]) {
        setCSiteId((cur) => cur || json.sites[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4500);
  }

  async function addSite(e: React.FormEvent) {
    e.preventDefault();
    const st = INDIAN_STATES.find((s) => s.code === siteState);
    const res = await fetch(`/api/customers/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: siteName,
        siteType,
        address: siteAddress,
        area: siteArea,
        stateCode: siteState,
        stateName: st?.name || "Maharashtra",
      }),
    });
    if (!res.ok) {
      setError((await res.json()).error || "Could not add site.");
      return;
    }
    setSiteModal(false);
    setSiteName("");
    setSiteAddress("");
    setSiteArea("");
    showToast("Site added.");
    await load();
  }

  async function addContract(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/contracts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: id,
        siteId: cSiteId || data?.sites[0]?.id,
        templateId: selectedTpl || null,
        title: cTitle,
        startDate: cStart,
        durationMonths: cMonths,
        visitsTotal: cVisits,
        cadence: cCadence,
        paymentTerms: cTerms,
        priceExGstRupees: Number(cPrice),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error || "Could not save contract.");
      return;
    }
    setContractModal(false);
    showToast(`Contract saved with ${json.visitsCreated} visits and a draft invoice.`);
    await load();
  }

  async function bookWarranty(e: React.FormEvent) {
    e.preventDefault();
    if (!complaintVisitId) return;
    const res = await fetch("/api/visits/warranty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        originalVisitId: complaintVisitId,
        reason: complaintReason,
      }),
    });
    if (!res.ok) {
      setError((await res.json()).error || "Could not book complaint visit.");
      return;
    }
    setComplaintVisitId(null);
    setComplaintReason("");
    showToast("Free warranty complaint visit booked.");
    await load();
  }

  async function shareCert(certId: string) {
    const res = await fetch(`/api/certificates/${certId}/share`, { method: "POST" });
    const json = await res.json();
    if (res.ok && json.verifyUrl) {
      navigator.clipboard?.writeText(json.verifyUrl).catch(() => {});
      showToast(`Verification link copied: ${json.verifyUrl}`);
    } else {
      setError(json.error || "Could not create link.");
    }
  }

  async function revokeCert(certId: string) {
    const res = await fetch(`/api/certificates/${certId}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Revoked by owner" }),
    });
    if (res.ok) {
      showToast("Verification links revoked.");
      await load();
    }
  }

  async function anonymiseCustomer() {
    if (!confirm("Remove this customer's personal details? Statutory GST invoices remain locked for tax records.")) {
      return;
    }
    const res = await fetch(`/api/customers/${id}/delete`, { method: "POST" });
    if (res.ok) {
      showToast("Personal data removed and logged in audit trail.");
      await load();
    } else {
      setError((await res.json()).error || "Could not delete data.");
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-[var(--ink-muted)]">Loading customer…</div>;
  }
  if (error || !data) {
    return (
      <div className="space-y-4">
        <Link href="/customers" className="inline-flex items-center gap-1.5 text-[var(--brand)]">
          <ArrowLeft className="w-4 h-4" /> Back to Customers
        </Link>
        <div className="px-4 py-3 bg-[var(--risk-tint)] text-[var(--risk)] rounded-md">
          {error || "Customer not found."}
        </div>
      </div>
    );
  }

  const c = data.customer;
  const fromDate = `${Number(todayIST().slice(0, 4)) - 1}${todayIST().slice(4)}`;
  const toDate = todayIST();

  return (
    <div className="space-y-7">
      <div>
        <Link
          href="/customers"
          className="inline-flex items-center gap-1.5 text-[14px] text-[var(--ink-muted)] hover:text-[var(--brand)] mb-3"
        >
          <ArrowLeft className="w-4 h-4" /> Customers
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-[var(--ink)]">
              {c.name}
            </h1>
            <p className="text-[15px] text-[var(--ink-muted)] tabular-nums mt-0.5">
              {c.phone}
              {c.gstin ? ` · GSTIN ${c.gstin}` : ""}
              {c.whatsapp_opted_out ? " · WhatsApp STOP active" : ""}
              {c.anonymised_at ? " · Personal data removed" : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`tel:${c.phone}`}
              className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1.5"
            >
              <Phone className="w-4 h-4" /> Call
            </a>
            <a
              href={`/api/customers/${c.id}/export`}
              className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Export data
            </a>
            {!c.anonymised_at && (
              <button
                type="button"
                onClick={anonymiseCustomer}
                className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium text-[var(--risk)] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" /> Delete data
              </button>
            )}
          </div>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px] break-all">
          {toast}
        </div>
      )}

      {/* Sites */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold">Sites</h2>
          <button
            type="button"
            onClick={() => setSiteModal(true)}
            className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add site
          </button>
        </div>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {data.sites.map((s) => (
            <div key={s.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium text-[15px]">
                  {s.name}{" "}
                  <span className="text-[13px] text-[var(--ink-muted)] font-normal capitalize">
                    · {s.site_type.replace("_", " ")}
                  </span>
                </div>
                <div className="text-[13px] text-[var(--ink-muted)]">
                  {s.address} · {s.state_name} ({s.state_code})
                </div>
              </div>
              <a
                href={`/api/sites/${s.id}/audit-pack?from=${fromDate}&to=${toDate}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] font-medium flex items-center gap-1.5"
              >
                <FileText className="w-4 h-4" /> Audit pack PDF
              </a>
            </div>
          ))}
        </div>
      </section>

      {/* Contracts */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold">Contracts</h2>
          <button
            type="button"
            onClick={() => {
              const firstTpl = data.templates[0];
              if (firstTpl) {
                setSelectedTpl(firstTpl.id);
                setCTitle(firstTpl.name);
                setCMonths(firstTpl.default_duration_months);
                setCVisits(firstTpl.visits_per_year);
                setCTerms(firstTpl.default_payment_terms);
                setCPrice(String(Math.round(firstTpl.default_price_ex_gst_paise / 100)));
              }
              setContractModal(true);
            }}
            className="min-h-[48px] px-3 btn-primary rounded-md text-[14px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> New contract
          </button>
        </div>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {data.contracts.length === 0 ? (
            <div className="px-4 py-6 text-[var(--ink-muted)] text-center">No contracts yet.</div>
          ) : (
            data.contracts.map((ct) => (
              <div key={ct.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[15px]">{ct.title}</div>
                  <div className="text-[13px] text-[var(--ink-muted)] tabular-nums">
                    {formatDisplayDate(ct.start_date)} to {formatDisplayDate(ct.end_date)} · {ct.visits_total} visits · {ct.status}
                  </div>
                </div>
                <div className="text-[15px] font-semibold tabular-nums">
                  {formatInr(ct.value_incl_gst_paise)}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Warranty Complaint counts if any */}
      {data.complaints.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-[18px] font-semibold">Warranty complaints by technician &amp; treatment</h2>
          <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
            {data.complaints.map((cp, idx) => (
              <div key={idx} className="px-4 py-2.5 flex justify-between text-[15px]">
                <span>{cp.tech_name} · {cp.treatment}</span>
                <span className="font-semibold tabular-nums">{cp.count}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Visits & Certificates */}
      <section className="space-y-2">
        <h2 className="text-[18px] font-semibold">Visits &amp; certificates</h2>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {data.visits.length === 0 ? (
            <div className="px-4 py-6 text-[var(--ink-muted)] text-center">No visits logged.</div>
          ) : (
            data.visits.slice(0, 12).map((v) => {
              return (
                <div key={v.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-[15px]">
                      {v.treatment_type || "Pest control"} · service {v.sequence_number}/{v.sequence_total}
                      {v.is_warranty_complaint && (
                        <span className="ml-2 text-[12px] text-[var(--warn)] font-medium">Warranty</span>
                      )}
                    </div>
                    <div className="text-[13px] text-[var(--ink-muted)] tabular-nums">
                      {formatDisplayDate(v.scheduled_date)} · {v.status} · {v.technician_name || "Unassigned"}
                    </div>
                  </div>
                  {v.status === "completed" && !v.is_warranty_complaint && (
                    <button
                      type="button"
                      onClick={() => {
                        setComplaintReason("");
                        setComplaintVisitId(v.id);
                      }}
                      className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] font-medium cursor-pointer"
                    >
                      Book free complaint
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {data.certificates.length > 0 && (
          <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)] mt-3">
            {data.certificates.map((cert) => (
              <div key={cert.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[15px] tabular-nums">
                    {cert.certificate_number}{" "}
                    {cert.revoked_at && (
                      <span className="text-[12px] text-[var(--risk)]">Revoked</span>
                    )}
                  </div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    {formatDisplayDate(cert.issued_date)} · {cert.treatment_summary}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/api/certificates/${cert.id}/pdf?lang=bilingual`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] font-medium flex items-center"
                  >
                    PDF (EN+HI)
                  </a>
                  <button
                    type="button"
                    onClick={() => shareCert(cert.id)}
                    className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] font-medium cursor-pointer"
                  >
                    Copy verify link
                  </button>
                  {!cert.revoked_at && (
                    <button
                      type="button"
                      onClick={() => revokeCert(cert.id)}
                      className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] text-[var(--risk)] cursor-pointer"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Invoices */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-semibold">Invoices &amp; balances</h2>
          <Link href="/money" className="text-[14px] text-[var(--brand)] underline underline-offset-4">
            Open Money
          </Link>
        </div>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {data.invoices.length === 0 ? (
            <div className="px-4 py-6 text-[var(--ink-muted)] text-center">No invoices yet.</div>
          ) : (
            data.invoices.map((inv) => (
              <div key={inv.id} className="px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[15px] tabular-nums">
                    {inv.kind === "opening_balance" ? "Opening balance" : inv.invoice_number || "Draft invoice"}
                  </div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    Due {formatDisplayDate(inv.due_date)} · {inv.status}
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className={`font-semibold text-[15px] ${inv.balance_paise > 0 ? "text-[var(--risk)]" : "text-[var(--brand)]"}`}>
                    {inv.balance_paise > 0 ? `${formatInr(inv.balance_paise)} due` : "Paid"}
                  </div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    Total {formatInr(inv.total_paise)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Timeline */}
      <section className="space-y-2">
        <h2 className="text-[18px] font-semibold">Timeline</h2>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {data.activities.length === 0 && data.messages.length === 0 ? (
            <div className="px-4 py-6 text-[var(--ink-muted)] text-center">No activity logged yet.</div>
          ) : (
            <>
              {data.activities.map((a) => (
                <div key={a.id} className="px-4 py-2.5">
                  <div className="text-[15px]">{a.summary}</div>
                  <div className="text-[12px] text-[var(--ink-subtle)] capitalize">
                    {a.kind} · {formatDisplayDate(a.created_at)}
                  </div>
                </div>
              ))}
              {data.messages.map((m) => (
                <div key={m.id} className="px-4 py-2.5">
                  <div className="text-[15px]">{m.body_preview}</div>
                  <div className="text-[12px] text-[var(--ink-subtle)]">
                    {m.channel} · {m.status} · {formatDisplayDate(m.sent_at)}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      {/* Add Site Modal */}
      {siteModal && (
        <SimpleModal title="Add site" onClose={() => setSiteModal(false)}>
          <form onSubmit={addSite} className="space-y-3">
            <input required placeholder="Site name" value={siteName} onChange={(e) => setSiteName(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
            <select value={siteType} onChange={(e) => setSiteType(e.target.value as (typeof SITE_TYPES)[number])} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              {SITE_TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
            </select>
            <input required placeholder="Address" value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Area" value={siteArea} onChange={(e) => setSiteArea(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <select value={siteState} onChange={(e) => setSiteState(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
            </div>
            <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-medium cursor-pointer">Save site</button>
          </form>
        </SimpleModal>
      )}

      {/* New Contract Modal */}
      {contractModal && (
        <SimpleModal title="New contract" onClose={() => setContractModal(false)}>
          <form onSubmit={addContract} className="space-y-3">
            <select
              value={selectedTpl}
              onChange={(e) => {
                setSelectedTpl(e.target.value);
                const t = data.templates.find((x) => x.id === e.target.value);
                if (t) {
                  setCTitle(t.name);
                  setCMonths(t.default_duration_months);
                  setCVisits(t.visits_per_year);
                  setCTerms(t.default_payment_terms);
                  setCPrice(String(Math.round(t.default_price_ex_gst_paise / 100)));
                }
              }}
              className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white"
            >
              {data.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select value={cSiteId} onChange={(e) => setCSiteId(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              {data.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input required placeholder="Contract title" value={cTitle} onChange={(e) => setCTitle(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" required value={cStart} onChange={(e) => setCStart(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <input type="number" required min={1} value={cVisits} onChange={(e) => setCVisits(Number(e.target.value))} placeholder="Visits" className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={cCadence} onChange={(e) => setCCadence(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                <option value="fortnightly">Fortnightly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="half_yearly">Half-yearly</option>
                <option value="annual">Annual</option>
              </select>
              <input type="number" required min={0} value={cPrice} onChange={(e) => setCPrice(e.target.value)} placeholder="Price ex-GST ₹" className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </div>
            <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-medium cursor-pointer">
              Save contract &amp; create visits
            </button>
          </form>
        </SimpleModal>
      )}

      {/* Book Warranty Complaint Modal */}
      {complaintVisitId && (
        <SimpleModal title="Book free warranty complaint" onClose={() => setComplaintVisitId(null)}>
          <form onSubmit={bookWarranty} className="space-y-3">
            <p className="text-[14px] text-[var(--ink-muted)]">
              Linked to the original visit at zero charge. Tracked per technician and per treatment.
            </p>
            <input required placeholder="What did the customer report?" value={complaintReason} onChange={(e) => setComplaintReason(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
            <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-medium cursor-pointer">
              Book free visit
            </button>
          </form>
        </SimpleModal>
      )}
    </div>
  );
}

function SimpleModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="w-full sm:max-w-md bg-[var(--surface)] border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[18px] font-semibold">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
