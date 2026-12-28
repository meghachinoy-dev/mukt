"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";

interface SettingsData {
  org: { is_demo: boolean };
  billing: {
    whatsapp_provider: "wa_me" | "cloud_api" | "fake";
    whatsapp_weekly_cap: number;
    whatsapp_rate_card: {
      effectiveDate: string;
      utilityInr: number;
      marketingInr: number;
      serviceInr: number;
      freeServiceMessagesPerMonth: number;
    };
    enquiry_form_token: string | null;
    has_indiamart_secret: boolean;
  };
  envStatus: {
    whatsappCloudConfigured: boolean;
    googleConfigured: boolean;
    smtpConfigured: boolean;
  };
}

export function WhatsAppSettingsClient() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [provider, setProvider] = useState<"wa_me" | "cloud_api" | "fake">("wa_me");
  const [cap, setCap] = useState("3");
  const [utilRate, setUtilRate] = useState("0.115");
  const [mktRate, setMktRate] = useState("0.8631");
  const [svcRate, setSvcRate] = useState("0.115");
  const [freeSvc, setFreeSvc] = useState("1000");
  const [newImSecret, setNewImSecret] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/settings");
    if (res.ok) {
      const json: SettingsData = await res.json();
      setData(json);
      setProvider(json.billing.whatsapp_provider);
      setCap(String(json.billing.whatsapp_weekly_cap ?? 3));
      const rc = json.billing.whatsapp_rate_card;
      if (rc) {
        setUtilRate(String(rc.utilityInr));
        setMktRate(String(rc.marketingInr));
        setSvcRate(String(rc.serviceInr));
        setFreeSvc(String(rc.freeServiceMessagesPerMonth));
      }
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: "whatsapp",
        whatsappProvider: provider,
        weeklyCap: Number(cap),
        utilityInr: Number(utilRate),
        marketingInr: Number(mktRate),
        serviceInr: Number(svcRate),
        freeServiceMessagesPerMonth: Number(freeSvc),
      }),
    });
    if (res.ok) setMsg("WhatsApp settings saved.");
  }

  async function rotateIndiaMart() {
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "rotate_indiamart_secret" }),
    });
    const json = await res.json();
    if (res.ok && json.secret) {
      setNewImSecret(json.secret);
      setMsg("New IndiaMART Push API secret generated. Copy it once below.");
    }
  }

  if (!data) return <div className="py-10 text-center text-[var(--ink-muted)]">Loading…</div>;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="inline-flex items-center gap-1.5 text-[14px] text-[var(--ink-muted)] hover:text-[var(--brand)] mb-2">
          <ArrowLeft className="w-4 h-4" /> Settings
        </Link>
        <h1 className="text-[24px] font-semibold tracking-tight">WhatsApp, IndiaMART &amp; webhooks</h1>
      </div>

      {msg && <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px]">{msg}</div>}

      {/* Honest Connection Status */}
      <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
        <div className="px-4 py-3.5 flex justify-between items-center gap-2">
          <div>
            <div className="font-medium text-[15px]">WhatsApp Level 1 (wa.me link)</div>
            <div className="text-[13px] text-[var(--ink-muted)]">Opens pre-filled message in WhatsApp; records &quot;opened&quot;, never &quot;sent&quot;.</div>
          </div>
          <span className="text-[13px] font-semibold text-[var(--brand)]">
            {data.org.is_demo ? "Demo mock active" : "Ready"}
          </span>
        </div>
        <div className="px-4 py-3.5 flex justify-between items-center gap-2">
          <div>
            <div className="font-medium text-[15px]">WhatsApp Level 2 (Meta Cloud API)</div>
            <div className="text-[13px] text-[var(--ink-muted)]">Requires WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN.</div>
          </div>
          <span className={`text-[13px] font-semibold ${data.envStatus.whatsappCloudConfigured ? "text-[var(--brand)]" : "text-[var(--warn)]"}`}>
            {data.envStatus.whatsappCloudConfigured ? "Connected" : "Not connected"}
          </span>
        </div>
        <div className="px-4 py-3.5 flex justify-between items-center gap-2">
          <div>
            <div className="font-medium text-[15px]">Google sign-in</div>
            <div className="text-[13px] text-[var(--ink-muted)]">Hidden on login screen until GOOGLE_CLIENT_ID and secret are set.</div>
          </div>
          <span className={`text-[13px] font-semibold ${data.envStatus.googleConfigured ? "text-[var(--brand)]" : "text-[var(--warn)]"}`}>
            {data.envStatus.googleConfigured ? "Connected" : "Email link only"}
          </span>
        </div>
      </section>

      {/* Meta India INR Rate Card (Oct 2026) & Guardrails */}
      <form onSubmit={save} className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <h2 className="text-[18px] font-semibold">Provider &amp; Meta India INR rate card</h2>
        <p className="text-[13px] text-[var(--ink-muted)]">
          Defaults match Meta&apos;s India rate card effective 1 October 2026 (ex-18% GST). Automated Cloud API sends run only 9 am–8 pm IST, honour STOP, never repeat an event key, and separate utility from marketing templates.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Active provider</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value as "wa_me" | "cloud_api" | "fake")} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              <option value="wa_me">Level 1: wa.me link</option>
              <option value="cloud_api">Level 2: Meta Cloud API</option>
              <option value="fake">Demo FakeProvider</option>
            </select>
          </label>
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Weekly cap per customer</span>
            <input type="number" min={1} max={20} value={cap} onChange={(e) => setCap(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Utility rate (₹)</span>
            <input type="number" step="0.0001" value={utilRate} onChange={(e) => setUtilRate(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Marketing rate (₹)</span>
            <input type="number" step="0.0001" value={mktRate} onChange={(e) => setMktRate(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Service rate after free tier (₹)</span>
            <input type="number" step="0.0001" value={svcRate} onChange={(e) => setSvcRate(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
          <label className="text-[14px]">
            <span className="font-medium block mb-1">Free service msgs / month</span>
            <input type="number" value={freeSvc} onChange={(e) => setFreeSvc(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
        </div>
        <button type="submit" className="min-h-[48px] px-5 btn-primary rounded-md font-medium cursor-pointer">Save WhatsApp settings</button>
      </form>

      {/* IndiaMART & Website Form */}
      <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <h2 className="text-[18px] font-semibold">Lead capture endpoints</h2>
        {data.billing.enquiry_form_token && (
          <div className="text-[14px]">
            <div className="font-medium">Website enquiry form link</div>
            <Link href={`/enquire/${data.billing.enquiry_form_token}`} className="text-[var(--brand)] underline break-all">
              /enquire/{data.billing.enquiry_form_token}
            </Link>
          </div>
        )}
        <div className="pt-3 border-t border-[var(--rule)] space-y-2">
          <div className="font-medium text-[15px]">IndiaMART CRM Push API</div>
          <p className="text-[13px] text-[var(--ink-muted)]">
            Protected by a long secret URL path, rate limiting, and UNIQUE_QUERY_ID deduplication.
          </p>
          <button type="button" onClick={rotateIndiaMart} className="min-h-[48px] px-4 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-2 cursor-pointer">
            <RefreshCw className="w-4 h-4" /> Generate new Push API secret URL
          </button>
          {newImSecret && (
            <div className="p-3 bg-[var(--bg)] border border-[var(--rule)] rounded text-[13px] font-mono break-all">
              /api/webhooks/indiamart/{newImSecret}
            </div>
          )}
        </div>
        <div className="pt-3 border-t border-[var(--rule)] text-[13px] text-[var(--ink-muted)]">
          <strong>Justdial:</strong> Justdial has no public self-serve developer API docs. Forward leads using Paste Enquiry in Customers → Leads or our HMAC-SHA256 signed webhook <code>/api/webhooks/leads/&lt;secret&gt;</code>.
        </div>
      </section>
    </div>
  );
}
