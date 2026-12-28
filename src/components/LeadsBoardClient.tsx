"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, Plus, X, ArrowRight, MessageSquare } from "lucide-react";
import { formatInr } from "@/lib/domain/money";
import { formatWaitingLabel } from "@/lib/domain/today";
import { parsePastedEnquiry } from "@/lib/domain/lead-parser";

interface LeadRow {
  id: string;
  name: string;
  phone: string | null;
  area: string | null;
  city: string | null;
  site_type: string | null;
  pest_type: string | null;
  source: string;
  stage: string;
  estimated_value_paise: number | null;
  first_replied_at: string | null;
  created_at: string;
  converted_customer_id: string | null;
}

const STAGES = ["new", "contacted", "inspection", "quoted", "won", "lost"] as const;

export function LeadsBoardClient({
  openNewInitially = false,
}: {
  openNewInitially?: boolean;
}) {
  const router = useRouter();
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modalMode, setModalMode] = useState<"manual" | "paste" | null>(
    openNewInitially ? "manual" : null
  );
  const [rawPaste, setRawPaste] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [pestType, setPestType] = useState("Cockroach");
  const [estValue, setEstValue] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/leads");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load leads.");
      setLeads(data.leads ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function applyPaste() {
    const parsed = parsePastedEnquiry(rawPaste, { allowDemoPrefix: true });
    setName(parsed.name);
    setPhone(parsed.phone || "");
    setArea(parsed.area || "");
    setPestType(parsed.pestType || "General Pest");
    setModalMode("manual");
  }

  async function submitLead(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          phone: phone || null,
          area: area || null,
          pestType: pestType || null,
          source: rawPaste ? "paste" : "manual",
          rawMessage: rawPaste || null,
          estimatedValueRupees: estValue ? Number(estValue) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save lead.");
      setModalMode(null);
      setRawPaste("");
      setName("");
      setPhone("");
      setArea("");
      setEstValue("");
      await load();
      setNotice("Lead saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  async function updateStage(id: string, stage: string) {
    try {
      const res = await fetch(`/api/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Update failed.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    }
  }

  async function replyLead(id: string) {
    try {
      const res = await fetch("/api/today", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply_lead", id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reply failed.");
      setNotice(data.waMeUrl ? "Opened reply in WhatsApp." : "Reply logged.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reply failed.");
    }
  }

  async function convertWon(lead: LeadRow) {
    setError(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priceExGstRupees: lead.estimated_value_paise
            ? Math.round(lead.estimated_value_paise / 100)
            : 8000,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Conversion failed.");
      router.push(`/customers/${data.customerId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not convert lead.");
    }
  }

  const nowMs = Date.now();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setRawPaste("");
            setModalMode("paste");
          }}
          className="min-h-[48px] px-4 btn-primary rounded-md text-[15px] font-medium flex items-center gap-2 cursor-pointer"
        >
          <ClipboardPaste className="w-4 h-4" />
          <span>Paste enquiry</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setRawPaste("");
            setModalMode("manual");
          }}
          className="min-h-[48px] px-4 btn-secondary rounded-md text-[15px] font-medium flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Add lead</span>
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[14px]">
          {error}
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px]">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-[var(--ink-muted)]">Loading leads…</div>
      ) : leads.length === 0 ? (
        <div className="py-12 text-center bg-[var(--surface)] border border-[var(--rule)] rounded-md text-[var(--ink-muted)]">
          No enquiries yet. Add one manually or paste a WhatsApp message.
        </div>
      ) : (
        <div className="bg-[var(--surface)] border-y border-[var(--rule)] md:border md:rounded-md -mx-4 md:mx-0 divide-y divide-[var(--rule)]">
          {leads.map((l) => (
            <div
              key={l.id}
              className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[16px] font-semibold text-[var(--ink)]">
                    {l.name}
                    {l.area ? `, ${l.area}` : ""}
                  </span>
                  <span className="text-[13px] px-2 py-0.5 rounded border border-[var(--rule)] text-[var(--ink-muted)] capitalize">
                    {l.stage}
                  </span>
                  {l.estimated_value_paise ? (
                    <span className="text-[14px] tabular-nums text-[var(--ink-muted)]">
                      {formatInr(l.estimated_value_paise)}
                    </span>
                  ) : null}
                </div>
                <p className="text-[14px] text-[var(--ink-muted)] mt-0.5">
                  {l.pest_type || "Enquiry"} · {l.source.replace("_", " ")}
                  {l.phone ? ` · ${l.phone}` : ""}
                  {!l.first_replied_at && l.stage !== "won" && l.stage !== "lost"
                    ? ` · ${formatWaitingLabel(l.created_at, nowMs)}`
                    : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!l.first_replied_at && l.stage !== "won" && l.stage !== "lost" && (
                  <button
                    type="button"
                    onClick={() => replyLead(l.id)}
                    className="min-h-[48px] px-3.5 btn-primary rounded-md text-[14px] font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>Reply</span>
                  </button>
                )}

                {l.stage !== "won" && l.stage !== "lost" && (
                  <select
                    aria-label={`Stage for ${l.name}`}
                    value={l.stage}
                    onChange={(e) => {
                      if (e.target.value === "won") {
                        convertWon(l);
                      } else {
                        updateStage(l.id, e.target.value);
                      }
                    }}
                    className="min-h-[48px] px-2.5 border border-[var(--rule)] rounded-md bg-white text-[14px]"
                  >
                    {STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st === "won" ? "Won (convert)" : st}
                      </option>
                    ))}
                  </select>
                )}

                {l.stage !== "won" && l.stage !== "lost" && (
                  <button
                    type="button"
                    onClick={() => convertWon(l)}
                    className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <span>Convert</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {modalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4"
          onClick={() => setModalMode(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-md bg-[var(--surface)] border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">
                {modalMode === "paste" ? "Paste message" : "New lead"}
              </h2>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close"
                className="touch-target -mr-2 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalMode === "paste" ? (
              <div className="space-y-3">
                <textarea
                  rows={5}
                  value={rawPaste}
                  onChange={(e) => setRawPaste(e.target.value)}
                  placeholder="Paste WhatsApp, SMS, or Justdial enquiry (English or Hindi)…"
                  className="w-full p-3 border border-[var(--rule)] rounded-md text-[15px]"
                />
                <button
                  type="button"
                  disabled={!rawPaste.trim()}
                  onClick={applyPaste}
                  className="w-full min-h-[48px] btn-primary rounded-md font-medium text-[15px] cursor-pointer disabled:opacity-50"
                >
                  Pull details &amp; review
                </button>
              </div>
            ) : (
              <form onSubmit={submitLead} className="space-y-3">
                <input
                  required
                  placeholder="Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
                />
                <input
                  placeholder="Phone (+91 or 10 digits)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px] tabular-nums"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    placeholder="Area"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
                  />
                  <input
                    placeholder="Pest (e.g. Termite)"
                    value={pestType}
                    onChange={(e) => setPestType(e.target.value)}
                    className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]"
                  />
                </div>
                <input
                  type="number"
                  min={0}
                  placeholder="Estimated annual value ₹ (optional)"
                  value={estValue}
                  onChange={(e) => setEstValue(e.target.value)}
                  className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px] tabular-nums"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full min-h-[48px] btn-primary rounded-md font-medium text-[16px] cursor-pointer"
                >
                  {saving ? "Saving…" : "Save lead"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
