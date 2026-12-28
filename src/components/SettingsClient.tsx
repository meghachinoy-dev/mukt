"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, QrCode, Trash2 } from "lucide-react";
import { INDIAN_STATES } from "@/lib/config/app";
import { formatDisplayDate } from "@/lib/domain/dates";

interface SettingsPayload {
  org: {
    name: string;
    licence_number: string | null;
    phone: string | null;
    address: string | null;
    state_code: string;
    state_name: string;
    gst_registered: boolean;
    sunday_rule: "keep" | "next_working_day" | "previous_working_day";
    holiday_rule: "keep" | "next_working_day" | "previous_working_day";
  };
  billing: {
    gstin: string | null;
    invoice_prefix: string;
    sac_code: string;
    gst_rate_bps: number;
    place_of_supply_rule: "site_state" | "billing_state";
    rounding_mode: "section_170_half_up" | "exact_paise";
    upi_id: string | null;
    upi_payee_name: string | null;
    renewal_reminder_days: number[];
  };
  members: { id: string; role: string; name: string; phone: string | null; preferred_locale: string }[];
  devices: { id: string; member_id: string; label: string; bound_at: string | null; revoked_at: string | null }[];
  holidays: { id: string; holiday_date: string; name: string }[];
}

export function SettingsClient() {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [licence, setLicence] = useState("");
  const [gstRegistered, setGstRegistered] = useState(true);
  const [gstin, setGstin] = useState("");
  const [prefix, setPrefix] = useState("INV");
  const [sac, setSac] = useState("998531");
  const [ratePct, setRatePct] = useState("18");
  const [stateCode, setStateCode] = useState("27");
  const [posRule, setPosRule] = useState<"site_state" | "billing_state">("site_state");
  const [roundingMode, setRoundingMode] = useState<"section_170_half_up" | "exact_paise">("section_170_half_up");
  const [sundayRule, setSundayRule] = useState<"keep" | "next_working_day" | "previous_working_day">("next_working_day");
  const [upiId, setUpiId] = useState("");
  const [reminderDays, setReminderDays] = useState("45, 30, 15, 7, 1, -7");

  const [holDate, setHolDate] = useState("");
  const [holName, setHolName] = useState("");
  const [newTechName, setNewTechName] = useState("");
  const [newTechLocale, setNewTechLocale] = useState<"en" | "hi">("en");
  const [inviteModal, setInviteModal] = useState<{ name: string; url: string; svg: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/settings");
    if (res.ok) {
      const json: SettingsPayload = await res.json();
      setData(json);
      setName(json.org.name);
      setLicence(json.org.licence_number || "");
      setGstRegistered(json.org.gst_registered);
      setGstin(json.billing.gstin || "");
      setPrefix(json.billing.invoice_prefix || "INV");
      setSac(json.billing.sac_code || "998531");
      setRatePct(String((json.billing.gst_rate_bps ?? 1800) / 100));
      setStateCode(json.org.state_code || "27");
      setPosRule(json.billing.place_of_supply_rule || "site_state");
      setRoundingMode(json.billing.rounding_mode || "section_170_half_up");
      setSundayRule(json.org.sunday_rule || "next_working_day");
      setUpiId(json.billing.upi_id || "");
      setReminderDays((json.billing.renewal_reminder_days ?? [45, 30, 15, 7, 1, -7]).join(", "));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveCompany(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const st = INDIAN_STATES.find((s) => s.code === stateCode);
    const parsedDays = reminderDays
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: "company",
        name,
        licenceNumber: licence,
        stateCode,
        stateName: st?.name || "Maharashtra",
        gstRegistered,
        sundayRule,
        holidayRule: sundayRule,
        gstin,
        invoicePrefix: prefix,
        sacCode: sac,
        gstRateBps: Math.round(Number(ratePct) * 100),
        placeOfSupplyRule: posRule,
        roundingMode,
        upiId,
        upiPayeeName: name,
        renewalReminderDays: parsedDays,
      }),
    });
    const json = await res.json();
    if (!res.ok) setErr(json.error || "Could not save settings.");
    else setMsg("Settings saved.");
  }

  async function addHoliday(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "add_holiday", holidayDate: holDate, name: holName }),
    });
    if (res.ok) {
      setHolDate("");
      setHolName("");
      load();
    }
  }

  async function deleteHoliday(id: string) {
    await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "delete_holiday", id }),
    });
    load();
  }

  async function addTech(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "add_tech", name: newTechName, locale: newTechLocale }),
    });
    if (res.ok) {
      setNewTechName("");
      load();
    }
  }

  async function makeInvite(memberId: string) {
    const res = await fetch("/api/auth/tech-invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId }),
    });
    const json = await res.json();
    if (res.ok) {
      setInviteModal({ name: json.technicianName, url: json.inviteUrl, svg: json.qrSvg });
      load();
    } else {
      setErr(json.error || "Could not create invite link.");
    }
  }

  async function revokeDevice(deviceId: string) {
    await fetch("/api/auth/tech-invite", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId }),
    });
    setMsg("Device revoked immediately.");
    load();
  }

  if (loading || !data) {
    return <div className="py-12 text-center text-[var(--ink-muted)]">Loading settings…</div>;
  }

  const techs = data.members.filter((m) => m.role === "technician");

  return (
    <div className="space-y-8">
      <h1 className="text-[24px] font-semibold tracking-tight">Settings</h1>

      {/* Shortcut Links */}
      <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
        {[
          { href: "/settings/import", title: "Import Excel / CSV", desc: "Upload customer sheet with 24-hour undo" },
          { href: "/settings/products", title: "Products & batches", desc: "Label colour classes, expiry and low-stock warnings" },
          { href: "/settings/whatsapp", title: "WhatsApp, IndiaMART & webhooks", desc: "Connection status, Meta INR rates and lead links" },
          { href: "/onboarding", title: "Setup checklist", desc: "Walk through first-run setup again" },
        ].map((l) => (
          <Link key={l.href} href={l.href} className="px-4 py-3.5 flex items-center justify-between gap-3 row-interactive">
            <div>
              <div className="text-[16px] font-medium">{l.title}</div>
              <div className="text-[13px] text-[var(--ink-muted)]">{l.desc}</div>
            </div>
            <ArrowRight className="w-5 h-5 text-[var(--ink-muted)] shrink-0" />
          </Link>
        ))}
      </div>

      {msg && <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px]">{msg}</div>}
      {err && <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[14px]">{err}</div>}

      {/* Company & GST defaults */}
      <form onSubmit={saveCompany} className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <h2 className="text-[18px] font-semibold">Company, GST &amp; scheduling defaults</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Company name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Licence number</span>
            <input value={licence} onChange={(e) => setLicence(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Supplier state</span>
            <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </select>
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">UPI ID for pay links</span>
            <input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="company@upi" className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          </label>
        </div>

        <label className="flex items-center gap-3 text-[15px] cursor-pointer">
          <input type="checkbox" checked={gstRegistered} onChange={(e) => setGstRegistered(e.target.checked)} className="w-5 h-5" />
          <span>Registered for GST (uncheck to hide all tax lines on invoices)</span>
        </label>

        {gstRegistered && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">GSTIN</span>
              <input value={gstin} onChange={(e) => setGstin(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </label>
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">SAC code</span>
              <input value={sac} onChange={(e) => setSac(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </label>
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">Default GST %</span>
              <input type="number" step="0.5" value={ratePct} onChange={(e) => setRatePct(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </label>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Invoice prefix (max 4 chars)</span>
            <input value={prefix} maxLength={4} onChange={(e) => setPrefix(e.target.value.toUpperCase())} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Place of supply default</span>
            <select value={posRule} onChange={(e) => setPosRule(e.target.value as "site_state" | "billing_state")} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              <option value="site_state">Site state (default)</option>
              <option value="billing_state">Billing state</option>
            </select>
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Invoice rounding</span>
            <select value={roundingMode} onChange={(e) => setRoundingMode(e.target.value as "section_170_half_up" | "exact_paise")} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              <option value="section_170_half_up">Nearest rupee (50p up)</option>
              <option value="exact_paise">Exact paise</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">When visit falls on Sunday or holiday</span>
            <select value={sundayRule} onChange={(e) => setSundayRule(e.target.value as "keep" | "next_working_day" | "previous_working_day")} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
              <option value="next_working_day">Move to next working day</option>
              <option value="previous_working_day">Move to previous working day</option>
              <option value="keep">Keep on Sunday/holiday</option>
            </select>
          </label>
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Renewal reminders (days before end)</span>
            <input value={reminderDays} onChange={(e) => setReminderDays(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
          </label>
        </div>

        <button type="submit" className="min-h-[48px] px-5 btn-primary rounded-md font-medium cursor-pointer">
          Save company settings
        </button>
      </form>

      {/* Technicians & Devices */}
      <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <h2 className="text-[18px] font-semibold">Technicians &amp; devices</h2>
        <form onSubmit={addTech} className="flex flex-wrap gap-2">
          <input required placeholder="Technician name" value={newTechName} onChange={(e) => setNewTechName(e.target.value)} className="flex-1 min-w-[180px] min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          <select value={newTechLocale} onChange={(e) => setNewTechLocale(e.target.value as "en" | "hi")} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
            <option value="en">English</option>
            <option value="hi">हिंदी</option>
          </select>
          <button type="submit" className="min-h-[48px] px-4 btn-secondary rounded-md font-medium cursor-pointer">Add technician</button>
        </form>
        <div className="divide-y divide-[var(--rule)] border-t border-[var(--rule)]">
          {techs.map((t) => {
            const dev = data.devices.find((d) => d.member_id === t.id && !d.revoked_at);
            return (
              <div key={t.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-[15px]">{t.name}</div>
                  <div className="text-[13px] text-[var(--ink-muted)]">
                    {t.preferred_locale === "hi" ? "हिंदी" : "English"} · {dev ? `Linked: ${dev.label}` : "No active phone linked"}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => makeInvite(t.id)} className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] flex items-center gap-1.5 cursor-pointer">
                    <QrCode className="w-4 h-4" /> Invite link / QR
                  </button>
                  {dev && (
                    <button type="button" onClick={() => revokeDevice(dev.id)} className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] text-[var(--risk)] cursor-pointer">
                      Revoke phone
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Holidays */}
      <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <h2 className="text-[18px] font-semibold">Company holidays</h2>
        <form onSubmit={addHoliday} className="flex flex-wrap gap-2">
          <input type="date" required value={holDate} onChange={(e) => setHolDate(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          <input required placeholder="Holiday name" value={holName} onChange={(e) => setHolName(e.target.value)} className="flex-1 min-w-[160px] min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
          <button type="submit" className="min-h-[48px] px-4 btn-secondary rounded-md font-medium cursor-pointer">Add holiday</button>
        </form>
        <div className="divide-y divide-[var(--rule)]">
          {data.holidays.map((h) => (
            <div key={h.id} className="py-2.5 flex items-center justify-between text-[15px]">
              <span>{formatDisplayDate(h.holiday_date)} · {h.name}</span>
              <button type="button" aria-label={`Delete ${h.name}`} onClick={() => deleteHoliday(h.id)} className="touch-target flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--risk)] cursor-pointer">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {inviteModal && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" onClick={() => setInviteModal(null)}>
          <div className="w-full max-w-sm bg-white border border-[var(--rule)] rounded-md p-5 text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[18px] font-semibold">Invite {inviteModal.name}</h3>
            <div className="w-48 h-48 mx-auto" dangerouslySetInnerHTML={{ __html: inviteModal.svg }} />
            <p className="text-[12px] text-[var(--ink-muted)] break-all">{inviteModal.url}</p>
            <button type="button" onClick={() => setInviteModal(null)} className="w-full min-h-[48px] btn-primary rounded-md cursor-pointer">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
