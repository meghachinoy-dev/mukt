"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Mail, ShieldCheck, Wrench } from "lucide-react";
import { APP_CONFIG } from "@/lib/config/app";

export function LandingClient({
  googleEnabled,
  initialError,
}: {
  googleEnabled: boolean;
  initialError?: string;
}) {
  const router = useRouter();
  const [busyRole, setBusyRole] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [magicPreview, setMagicPreview] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    initialError === "expired_link"
      ? "That sign-in link expired or was already used. Request a fresh one."
      : initialError
        ? "Sign-in could not be completed. Please try again."
        : null
  );

  async function enterDemo(role: "owner" | "technician", locale?: "en" | "hi") {
    const key = `${role}-${locale ?? "en"}`;
    setBusyRole(key);
    setError(null);
    try {
      const res = await fetch("/api/auth/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, locale }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not start demo.");
        return;
      }
      router.push(data.redirectTo);
      router.refresh();
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setBusyRole(null);
    }
  }

  async function sendMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setEmailBusy(true);
    setError(null);
    setMessage(null);
    setMagicPreview(null);
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, intent: "login" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create sign-in link.");
        return;
      }
      setMessage(data.message);
      if (data.previewUrl) setMagicPreview(data.previewUrl);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setEmailBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[var(--bg)] flex flex-col justify-center px-4 py-10">
      <div className="w-full max-w-md mx-auto">
        <div className="flex items-center gap-3 mb-8">
          <span className="w-10 h-10 rounded bg-[var(--brand)] text-white flex items-center justify-center font-bold text-lg tracking-tight">
            M
          </span>
          <div>
            <h1 className="text-[24px] font-semibold tracking-tight text-[var(--ink)] leading-tight">
              {APP_CONFIG.name}
            </h1>
            <p className="text-[15px] text-[var(--ink-muted)]">
              Suraksha &amp; Indian pest control teams
            </p>
          </div>
        </div>

        <p className="text-[18px] text-[var(--ink)] leading-relaxed mb-8">
          Every morning see which renewals, overdue invoices, missed visits, and leads need attention right now, with one tap to start saving each rupee.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-6 px-4 py-3 border border-[#EABAB2] bg-[var(--risk-tint)] text-[var(--risk)] text-[15px] rounded-md"
          >
            {error}
          </div>
        )}

        {/* Demo access section */}
        <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)] mb-8">
          <div className="px-4 py-3">
            <div className="text-[14px] font-medium text-[var(--ink-muted)]">
              Try with seeded Mumbai data (Suraksha Pest Solutions)
            </div>
          </div>

          <button
            type="button"
            disabled={busyRole !== null}
            onClick={() => enterDemo("owner")}
            className="w-full px-4 py-4 flex items-center justify-between gap-3 text-left btn-primary rounded-none cursor-pointer disabled:opacity-60 touch-target"
          >
            <div className="flex items-center gap-3 min-w-0">
              <ShieldCheck className="w-5 h-5 shrink-0" />
              <div>
                <div className="font-semibold text-[16px]">
                  {busyRole === "owner-en" ? "Opening Today…" : "Open Owner Demo"}
                </div>
                <div className="text-[14px] text-white/85">
                  See renewals, overdue bills, schedule &amp; money
                </div>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 shrink-0" />
          </button>

          <button
            type="button"
            disabled={busyRole !== null}
            onClick={() => enterDemo("technician", "en")}
            className="w-full px-4 py-4 flex items-center justify-between gap-3 text-left row-interactive cursor-pointer disabled:opacity-60 touch-target"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Wrench className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div>
                <div className="font-semibold text-[16px] text-[var(--ink)]">
                  {busyRole === "technician-en"
                    ? "Opening job card…"
                    : "Open Technician Demo (English)"}
                </div>
                <div className="text-[14px] text-[var(--ink-muted)]">
                  Works offline · no prices visible
                </div>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-[var(--ink-muted)] shrink-0" />
          </button>

          <button
            type="button"
            disabled={busyRole !== null}
            onClick={() => enterDemo("technician", "hi")}
            className="w-full px-4 py-4 flex items-center justify-between gap-3 text-left row-interactive cursor-pointer disabled:opacity-60 touch-target"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Wrench className="w-5 h-5 text-[var(--brand)] shrink-0" />
              <div>
                <div className="font-semibold text-[16px] text-[var(--ink)]">
                  {busyRole === "technician-hi"
                    ? "खुल रहा है…"
                    : "तकनीशियन डेमो खोलें (हिंदी)"}
                </div>
                <div className="text-[14px] text-[var(--ink-muted)]">
                  ऑफ़लाइन जॉब कार्ड और सर्टिफ़िकेट
                </div>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-[var(--ink-muted)] shrink-0" />
          </button>
        </section>

        {/* Owner/Staff Email Magic Link Sign-in */}
        <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-4">
          <form onSubmit={sendMagicLink} className="space-y-3">
            <label
              htmlFor="signin-email"
              className="block text-[15px] font-medium text-[var(--ink)]"
            >
              Sign in or start your company with email
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="signin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.in"
                className="flex-1 min-h-[48px] px-3.5 rounded-md border border-[var(--rule)] bg-white text-[16px] text-[var(--ink)]"
              />
              <button
                type="submit"
                disabled={emailBusy}
                className="btn-secondary min-h-[48px] px-4 rounded-md font-medium text-[15px] flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Mail className="w-4 h-4" />
                <span>{emailBusy ? "Sending…" : "Send link"}</span>
              </button>
            </div>
            {googleEnabled && (
              <p className="text-xs text-[var(--ink-muted)]">
                Google sign-in is configured.
              </p>
            )}
          </form>

          {message && (
            <div className="mt-3 pt-3 border-t border-[var(--rule)] text-[14px] text-[var(--ink-muted)] space-y-2">
              <p>{message}</p>
              {magicPreview && (
                <a
                  href={magicPreview}
                  className="inline-flex items-center gap-1.5 font-medium text-[var(--brand)] underline underline-offset-4 break-all"
                >
                  Open one-time sign-in link
                </a>
              )}
            </div>
          )}
        </section>

        <p className="mt-6 text-[13px] text-[var(--ink-subtle)] text-center">
          Demo data uses fictional +91 5xx numbers and mock WhatsApp delivery. No real messages are sent.
        </p>
      </div>
    </main>
  );
}
