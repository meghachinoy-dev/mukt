"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import { formatInr } from "@/lib/domain/money";

export function PublicPayClient({
  token,
  upiId,
  upiUri,
  balancePaise,
  qrSvg,
}: {
  token: string;
  upiId: string | null;
  upiUri: string | null;
  balancePaise: number;
  qrSvg: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function copyUpi() {
    if (!upiId) return;
    navigator.clipboard?.writeText(upiId).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function submitPaid(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/public/pay/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utrOrNote: utr }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not record payment claim.");
      setClaimed(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  if (balancePaise <= 0) {
    return (
      <div className="px-4 py-4 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-center font-medium">
        This invoice is already paid. Thank you.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {qrSvg && (
        <div className="flex flex-col items-center py-4 border-y border-[var(--rule)]">
          <div className="w-48 h-48" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <p className="text-[13px] text-[var(--ink-muted)] mt-2">
            Scan with any UPI app to pay {formatInr(balancePaise)}
          </p>
        </div>
      )}

      {upiUri && (
        <a
          href={upiUri}
          className="w-full touch-target-tech btn-primary rounded-md font-semibold text-[16px] flex items-center justify-center"
        >
          Pay {formatInr(balancePaise)} with UPI
        </a>
      )}

      {upiId && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[var(--rule)] rounded-md bg-[var(--bg)]">
          <div className="min-w-0">
            <div className="text-[12px] text-[var(--ink-muted)]">UPI ID</div>
            <div className="font-medium text-[15px] truncate">{upiId}</div>
          </div>
          <button
            type="button"
            onClick={copyUpi}
            className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 text-[var(--brand)]" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      )}

      {claimed ? (
        <div className="px-4 py-4 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[15px]">
          Thank you. We noted that you paid and the office will confirm receipt soon.
        </div>
      ) : (
        <form onSubmit={submitPaid} className="pt-3 border-t border-[var(--rule)] space-y-3">
          {err && <div className="px-3 py-2 bg-[var(--risk-tint)] text-[var(--risk)] text-sm rounded">{err}</div>}
          <input
            type="text"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            placeholder="UTR / reference number (optional)"
            className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md text-[15px]"
          />
          <button
            type="submit"
            disabled={busy}
            data-testid="public-i-have-paid-btn"
            className="w-full touch-target-tech btn-secondary rounded-md font-semibold text-[16px] cursor-pointer"
          >
            {busy ? "Recording…" : "I have paid"}
          </button>
        </form>
      )}
    </div>
  );
}
