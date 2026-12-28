"use client";

import React, { useState } from "react";

export function PublicEnquireClient({
  token,
  orgName,
}: {
  token: string;
  orgName: string;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [area, setArea] = useState("");
  const [pestType, setPestType] = useState("Cockroach");
  const [notes, setNotes] = useState("");
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/public/enquire/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, area, pestType, notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit enquiry.");
      setDone(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="px-4 py-5 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md">
        <div className="font-semibold text-[17px]">Enquiry received</div>
        <p className="text-[14px] mt-1">{orgName} will reach out shortly on your number.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {err && <div className="px-3 py-2 bg-[var(--risk-tint)] text-[var(--risk)] rounded text-sm">{err}</div>}
      <input required placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
      <input required placeholder="Mobile number (+91 or 10 digits)" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
      <input placeholder="Area / locality" value={area} onChange={(e) => setArea(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
      <select value={pestType} onChange={(e) => setPestType(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
        <option value="Cockroach">Cockroach</option>
        <option value="Termite">Termite</option>
        <option value="Bed Bug">Bed Bug</option>
        <option value="Rodent">Rodent</option>
        <option value="Mosquito">Mosquito</option>
        <option value="Commercial Kitchen">Commercial Kitchen</option>
        <option value="General Pest">General Pest</option>
      </select>
      <textarea rows={3} placeholder="Details (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full p-3 border border-[var(--rule)] rounded-md text-[15px]" />
      <button type="submit" disabled={busy} className="w-full min-h-[52px] btn-primary rounded-md font-semibold cursor-pointer">
        {busy ? "Sending…" : "Request inspection"}
      </button>
    </form>
  );
}
