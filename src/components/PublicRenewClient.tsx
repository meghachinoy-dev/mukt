"use client";

import React, { useState } from "react";
import { CheckCircle2 } from "lucide-react";

export function PublicRenewClient({
  token,
  initialStatus,
}: {
  token: string;
  initialStatus: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showDecline, setShowDecline] = useState(false);
  const [reason, setReason] = useState("");

  async function decide(decision: "accept" | "decline") {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/public/renew/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not record response.");
      setStatus(decision === "accept" ? "accepted" : "declined");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "accepted") {
    return (
      <div
        data-testid="renewal-accepted-banner"
        className="px-4 py-5 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md flex items-start gap-3"
      >
        <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5" />
        <div>
          <div className="font-semibold text-[17px]">Renewal confirmed</div>
          <p className="text-[14px] mt-0.5">
            Thank you. Your new contract term, service schedule, and invoice are created.
          </p>
        </div>
      </div>
    );
  }

  if (status === "declined") {
    return (
      <div className="px-4 py-4 bg-[var(--bg)] border border-[var(--rule)] rounded-md text-[var(--ink-muted)] text-[15px]">
        You declined this renewal quote. Reminders have been stopped.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {err && <div className="px-3 py-2 bg-[var(--risk-tint)] text-[var(--risk)] rounded text-sm">{err}</div>}
      <button
        type="button"
        disabled={busy}
        onClick={() => decide("accept")}
        data-testid="accept-renewal-btn"
        className="w-full touch-target-tech btn-primary rounded-md font-semibold text-[17px] cursor-pointer disabled:opacity-60"
      >
        {busy ? "Confirming…" : "Accept renewal"}
      </button>

      {!showDecline ? (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setShowDecline(true)}
            className="min-h-[44px] text-[14px] text-[var(--ink-muted)] underline underline-offset-4 cursor-pointer"
          >
            Decline
          </button>
        </div>
      ) : (
        <div className="pt-2 space-y-2 border-t border-[var(--rule)]">
          <input
            type="text"
            placeholder="Optional reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[15px]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => decide("decline")}
            className="w-full min-h-[48px] btn-secondary rounded-md text-[15px] text-[var(--risk)] cursor-pointer"
          >
            Confirm decline
          </button>
        </div>
      )}
    </div>
  );
}
