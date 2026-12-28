"use client";

import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { APP_CONFIG } from "@/lib/config/app";

export default function TechInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [label, setLabel] = useState("My Android phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(pin)) {
      setError("Enter a 6-digit number PIN.");
      return;
    }
    if (pin !== confirmPin) {
      setError("Both PINs must match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/tech-bind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteToken: decodeURIComponent(token),
          pin,
          deviceLabel: label.trim() || "Technician phone",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not link this phone.");
        return;
      }
      localStorage.setItem(
        "mukt_device",
        JSON.stringify({ deviceId: data.deviceId, deviceSecret: data.deviceSecret })
      );
      router.push(data.redirectTo || "/tech");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm bg-[var(--surface)] border border-[var(--rule)] rounded-md p-6">
        <h1 className="text-[22px] font-semibold text-[var(--ink)] mb-1">
          Set up {APP_CONFIG.name} on this phone
        </h1>
        <p className="text-[15px] text-[var(--ink-muted)] mb-6">
          Choose a 6-digit PIN to open your daily jobs quickly.
        </p>

        {error && (
          <div className="mb-4 px-3.5 py-2.5 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] text-sm rounded">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="dev-label" className="block text-[15px] font-medium mb-1">
              Phone name
            </label>
            <input
              id="dev-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full touch-target-tech px-3.5 border border-[var(--rule)] rounded-md bg-white text-[16px]"
            />
          </div>
          <div>
            <label htmlFor="pin-1" className="block text-[15px] font-medium mb-1">
              6-digit PIN
            </label>
            <input
              id="pin-1"
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              className="w-full touch-target-tech px-3.5 border border-[var(--rule)] rounded-md bg-white text-[20px] tracking-[0.35em] tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="pin-2" className="block text-[15px] font-medium mb-1">
              Confirm PIN
            </label>
            <input
              id="pin-2"
              type="password"
              inputMode="numeric"
              maxLength={6}
              required
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
              className="w-full touch-target-tech px-3.5 border border-[var(--rule)] rounded-md bg-white text-[20px] tracking-[0.35em] tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full touch-target-tech btn-primary rounded-md font-semibold text-[16px] cursor-pointer"
          >
            {busy ? "Linking phone…" : "Save PIN and open my jobs"}
          </button>
        </form>
      </div>
    </main>
  );
}
