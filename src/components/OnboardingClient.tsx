"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { INDIAN_STATES } from "@/lib/config/app";
import { ImportClient } from "./ImportClient";

export function OnboardingClient({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [companyName, setCompanyName] = useState(initialName);
  const [stateCode, setStateCode] = useState("27");
  const [gstRegistered, setGstRegistered] = useState(true);
  const [gstin, setGstin] = useState("");
  const [upiId, setUpiId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function saveCompanyStep(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const st = INDIAN_STATES.find((s) => s.code === stateCode);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName,
          stateCode,
          stateName: st?.name || "Maharashtra",
          gstRegistered,
          gstin,
          upiId,
          complete: false,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Could not save details.");
      setStep(2);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function skipToToday() {
    const st = INDIAN_STATES.find((s) => s.code === stateCode);
    await fetch("/api/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyName,
        stateCode,
        stateName: st?.name || "Maharashtra",
        gstRegistered,
        gstin,
        upiId,
        complete: true,
      }),
    });
    router.push("/today");
    router.refresh();
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="border-b border-[var(--rule)] pb-3">
        <div className="text-[13px] text-[var(--ink-muted)]">Step {step} of 2</div>
        <h1 className="text-[24px] font-semibold tracking-tight mt-0.5">
          {step === 1 ? "Set up your company" : "Bring in your customer sheet"}
        </h1>
      </div>

      {err && <div className="px-4 py-3 bg-[var(--risk-tint)] text-[var(--risk)] rounded-md text-[14px]">{err}</div>}

      {step === 1 ? (
        <form onSubmit={saveCompanyStep} className="bg-white border border-[var(--rule)] rounded-md p-5 space-y-4">
          <label className="block text-[14px]">
            <span className="font-medium block mb-1">Company name</span>
            <input required value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[16px]" />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">State</span>
              <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
            </label>
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">UPI ID (optional)</span>
              <input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="yourbusiness@upi" className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
            </label>
          </div>
          <label className="flex items-center gap-3 text-[15px] cursor-pointer">
            <input type="checkbox" checked={gstRegistered} onChange={(e) => setGstRegistered(e.target.checked)} className="w-5 h-5" />
            <span>Registered for GST</span>
          </label>
          {gstRegistered && (
            <label className="block text-[14px]">
              <span className="font-medium block mb-1">GSTIN (optional for now)</span>
              <input value={gstin} onChange={(e) => setGstin(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
            </label>
          )}
          <button type="submit" disabled={busy} className="w-full min-h-[48px] btn-primary rounded-md font-semibold cursor-pointer">
            Continue to Excel import
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <ImportClient redirectAfter="/today" />
          <div className="text-center">
            <button type="button" onClick={skipToToday} className="min-h-[48px] px-4 text-[15px] text-[var(--ink-muted)] underline underline-offset-4 cursor-pointer">
              Skip for now and go to Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
