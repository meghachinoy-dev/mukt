"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  CheckCircle2,
  CloudOff,
  FileText,
  LogOut,
  MapPin,
  Mic,
  Minus,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  Square,
  Wifi,
} from "lucide-react";
import { getDict, type SupportedLocale } from "@/lib/i18n";
import {
  getOfflineDb,
  type CachedTechJob,
  type CachedVanProduct,
  type OutboxMediaItem,
} from "@/lib/offline/db";
import { compressPhotoFile } from "@/lib/offline/compress";
import { enqueueOutboxEntry, flushOfflineOutbox, makeClientUuid } from "@/lib/offline/sync-engine";
import { LABEL_COLOUR_CLASSES } from "@/lib/config/app";

const AREA_CHIPS = [
  "Kitchen",
  "Main Kitchen",
  "Kitchen Cabinets",
  "Sink Drain",
  "Bathrooms",
  "Washrooms",
  "Living Room",
  "Balcony",
  "Pantry",
  "Store",
  "Cold Storage",
];

const TREATMENT_CHIPS = [
  "Cockroach Gel",
  "General Pest (Quarterly)",
  "Commercial Kitchen (Monthly)",
  "Termite (Multi-Year Warranty)",
  "Bed Bug (With Follow-Up)",
  "Rodent Control",
  "Mosquito Control",
];

export function TechJobCardClient({ initialLocale }: { initialLocale: SupportedLocale }) {
  const router = useRouter();
  const [locale, setLocale] = useState<SupportedLocale>(initialLocale);
  const t = getDict(locale);

  const [online, setOnline] = useState(true);
  const [memberName, setMemberName] = useState("");
  const [jobs, setJobs] = useState<CachedTechJob[]>([]);
  const [products, setProducts] = useState<CachedVanProduct[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncState, setSyncState] = useState<"idle" | "syncing" | "saved_phone" | "synced">("idle");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  // Active job flow state
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [step, setStep] = useState<"home" | "flow">("home");
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [startCoords, setStartCoords] = useState<{ lat: number | null; lng: number | null; status: "recorded" | "refused" | "unavailable" | "not_recorded" }>({ lat: null, lng: null, status: "not_recorded" });
  const [beforePhoto, setBeforePhoto] = useState<OutboxMediaItem | null>(null);
  const [afterPhoto, setAfterPhoto] = useState<OutboxMediaItem | null>(null);
  const [voiceNote, setVoiceNote] = useState<OutboxMediaItem | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const [treatment, setTreatment] = useState("Cockroach Gel");
  const [selectedAreas, setSelectedAreas] = useState<string[]>(["Kitchen"]);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [signerName, setSignerName] = useState("");
  const [hasSig, setHasSig] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const refreshOutboxCount = useCallback(async () => {
    const db = getOfflineDb();
    const n = await db.outbox.where("status").anyOf(["pending", "failed", "syncing"]).count();
    setPendingCount(n);
    if (n > 0) setSyncState("saved_phone");
  }, []);

  const loadJobs = useCallback(async () => {
    const db = getOfflineDb();
    // Hydrate immediately from IndexedDB so airplane mode opens instantly
    const cachedJobs = await db.cachedJobs.toArray();
    const cachedProds = await db.vanProducts.toArray();
    if (cachedJobs.length > 0) {
      setJobs(cachedJobs);
      setProducts(cachedProds);
      setLoading(false);
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setOnline(false);
      setLoading(false);
      await refreshOutboxCount();
      return;
    }

    try {
      const res = await fetch("/api/technician/jobs");
      if (res.status === 401) {
        router.push("/");
        return;
      }
      if (!res.ok) throw new Error("Could not refresh jobs");
      const data = await res.json();
      setMemberName(data.memberName || "");
      const serverJobs: CachedTechJob[] = data.jobs ?? [];
      const serverProds: CachedVanProduct[] = data.vanProducts ?? [];

      // Keep local completed status for jobs still queued offline
      const unsynced = await db.outbox.where("status").anyOf(["pending", "failed", "syncing"]).toArray();
      const pendingDoneIds = new Set(unsynced.filter((u) => u.phase === "completed").map((u) => u.visitId));
      const mergedJobs = serverJobs.map((j) =>
        pendingDoneIds.has(j.id) ? { ...j, status: "completed" } : j
      );

      await db.cachedJobs.clear();
      await db.cachedJobs.bulkPut(mergedJobs);
      await db.vanProducts.clear();
      await db.vanProducts.bulkPut(serverProds);
      setJobs(mergedJobs);
      setProducts(serverProds);
    } catch {
      // Offline / flaky network: keep showing cached IndexedDB jobs
    } finally {
      setLoading(false);
      await refreshOutboxCount();
    }
  }, [router, refreshOutboxCount]);

  const triggerSync = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSyncState("saved_phone");
      return;
    }
    setSyncState("syncing");
    const res = await flushOfflineOutbox();
    await refreshOutboxCount();
    if (res.failed === 0 && res.attempted > 0) {
      setSyncState("synced");
      await loadJobs();
    } else if (res.failed > 0) {
      setSyncState("saved_phone");
    } else {
      setSyncState("synced");
    }
  }, [loadJobs, refreshOutboxCount]);

  useEffect(() => {
    setOnline(navigator.onLine);
    loadJobs();
    const onOnline = () => {
      setOnline(true);
      triggerSync();
    };
    const onOffline = () => {
      setOnline(false);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [loadJobs, triggerSync]);

  const nextJob =
    jobs.find((j) => j.id === activeJobId) ||
    jobs.find((j) => j.status === "in_progress") ||
    jobs.find((j) => j.status === "scheduled") ||
    null;

  const doneJobs = jobs.filter((j) => j.status === "completed");
  const laterJobs = jobs.filter((j) => j.status === "scheduled" && j.id !== nextJob?.id);

  async function captureOneTimeLocation(): Promise<{ lat: number | null; lng: number | null; status: "recorded" | "refused" | "unavailable" }> {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return { lat: null, lng: null, status: "unavailable" };
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ lat: null, lng: null, status: "unavailable" }), 3500);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, status: "recorded" });
        },
        () => {
          clearTimeout(timer);
          resolve({ lat: null, lng: null, status: "refused" });
        },
        { enableHighAccuracy: false, timeout: 3000, maximumAge: 60000 }
      );
    });
  }

  async function startJob(job: CachedTechJob) {
    setErr(null);
    setActiveJobId(job.id);
    setTreatment(job.treatmentType || "Cockroach Gel");
    setSelectedAreas(job.areasTreated.length > 0 ? job.areasTreated : ["Kitchen"]);
    setBeforePhoto(null);
    setAfterPhoto(null);
    setVoiceNote(null);
    setQtyMap({});
    setSignerName("");
    setHasSig(false);
    const ts = new Date().toISOString();
    setStartedAt(ts);
    setStep("flow");

    const coords = await captureOneTimeLocation();
    setStartCoords(coords);

    const db = getOfflineDb();
    await db.cachedJobs.update(job.id, { status: "in_progress" });
    setJobs((cur) => cur.map((j) => (j.id === job.id ? { ...j, status: "in_progress" } : j)));
  }

  async function handlePhoto(kind: "before_photo" | "after_photo", file: File) {
    try {
      const compressed = await compressPhotoFile(file, 200 * 1024);
      const item: OutboxMediaItem = {
        clientMediaId: makeClientUuid(),
        kind,
        mimeType: compressed.mimeType,
        byteSize: compressed.byteSize,
        dataUrl: compressed.dataUrl,
      };
      if (kind === "before_photo") setBeforePhoto(item);
      else setAfterPhoto(item);
    } catch {
      setErr("Could not attach photo. Try taking it again.");
    }
  }

  async function toggleVoice() {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => chunks.push(ev.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => {
          setVoiceNote({
            clientMediaId: makeClientUuid(),
            kind: "voice_note",
            mimeType: "audio/webm",
            byteSize: blob.size,
            dataUrl: String(reader.result),
          });
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setErr("Microphone permission denied. Voice note is optional.");
    }
  }

  function startDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.strokeStyle = "#10131A";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
    drawingRef.current = true;
    setHasSig(true);
  }

  function moveDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
    ctx.stroke();
  }

  function endDraw() {
    drawingRef.current = false;
  }

  function clearSig() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setHasSig(false);
  }

  async function finishJob() {
    if (!nextJob) return;
    const doneCoords = await captureOneTimeLocation();
    const sigUrl =
      hasSig && canvasRef.current ? canvasRef.current.toDataURL("image/png") : null;
    const media: OutboxMediaItem[] = [
      ...(beforePhoto ? [beforePhoto] : []),
      ...(afterPhoto ? [afterPhoto] : []),
      ...(voiceNote ? [voiceNote] : []),
    ];
    const productsUsed = Object.entries(qtyMap)
      .filter(([, q]) => q > 0)
      .map(([pid, q]) => {
        const prod = products.find((p) => p.id === pid)!;
        return {
          clientItemId: makeClientUuid(),
          productId: pid,
          batchId: prod?.batchId ?? null,
          quantityUsed: q,
          unit: prod?.unit || "ml",
        };
      });

    await enqueueOutboxEntry({
      clientSyncId: makeClientUuid(),
      visitId: nextJob.id,
      phase: "completed",
      startedAt: startedAt || new Date().toISOString(),
      startedLat: startCoords.lat,
      startedLng: startCoords.lng,
      startedLocationStatus: startCoords.status,
      completedAt: new Date().toISOString(),
      completedLat: doneCoords.lat,
      completedLng: doneCoords.lng,
      completedLocationStatus: doneCoords.status,
      treatmentType: treatment,
      areasTreated: selectedAreas,
      observations: "",
      customerSignerName: signerName.trim(),
      signatureDataUrl: sigUrl,
      productsUsed,
      media,
      status: "pending",
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
      syncedAt: null,
    });

    const db = getOfflineDb();
    await db.cachedJobs.update(nextJob.id, { status: "completed" });
    setJobs((cur) => cur.map((j) => (j.id === nextJob.id ? { ...j, status: "completed" } : j)));
    setStep("home");
    setActiveJobId(null);
    await refreshOutboxCount();

    if (navigator.onLine) {
      await triggerSync();
    } else {
      setSyncState("saved_phone");
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] pb-12">
      {/* Compact top bar */}
      <header className="sticky top-0 z-30 bg-[var(--surface)] border-b border-[var(--rule)] px-4 h-16 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-[16px] text-[var(--ink)] truncate">
            {t.nav.tech}
          </div>
          <div className="flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
            {online ? (
              <Wifi className="w-3.5 h-3.5 text-[var(--brand)]" />
            ) : (
              <CloudOff className="w-3.5 h-3.5 text-[var(--warn)]" />
            )}
            <span data-testid="sync-status-badge">
              {syncState === "syncing"
                ? t.common.syncing
                : pendingCount > 0 || !online
                  ? `${t.common.savedOnPhone}${pendingCount > 0 ? ` (${pendingCount})` : ""}`
                  : t.common.synced}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setLocale((l) => (l === "en" ? "hi" : "en"))}
            data-testid="tech-lang-toggle"
            className="min-h-[48px] px-3 btn-secondary rounded-md text-[14px] font-medium cursor-pointer"
          >
            {t.common.language}
          </button>
          {pendingCount > 0 && online && (
            <button
              type="button"
              onClick={triggerSync}
              aria-label={t.common.syncNow}
              className="touch-target btn-secondary rounded-md flex items-center justify-center cursor-pointer"
            >
              <RefreshCw className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={logout}
            aria-label="Sign out"
            className="touch-target btn-secondary rounded-md flex items-center justify-center cursor-pointer"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-4 pt-5 space-y-5">
        {err && (
          <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[15px]">
            {err}
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-[var(--ink-muted)]">{t.common.loading}</div>
        ) : step === "flow" && nextJob ? (
          <div className="space-y-6">
            <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-4">
              <div className="text-[13px] text-[var(--ink-muted)]">
                {memberName ? `${memberName} · ` : ""}
                {t.tech.locationNotice}
              </div>
              <div className="mt-2 font-semibold text-[18px]">
                {locale === "hi" && nextJob.customerNameHi ? nextJob.customerNameHi : nextJob.customerName}
              </div>
              <div className="text-[14px] text-[var(--ink-muted)]">{nextJob.siteAddress}</div>
            </div>

            {/* 1. Before photo */}
            <section className="space-y-2">
              <h2 className="text-[16px] font-semibold">{t.tech.beforePhoto}</h2>
              <label className="w-full touch-target-tech btn-secondary rounded-md px-4 flex items-center justify-center gap-2 font-medium text-[16px] cursor-pointer">
                <Camera className="w-5 h-5" />
                <span>{beforePhoto ? `✓ ${t.tech.beforePhoto} (~${Math.round(beforePhoto.byteSize / 1024)} KB)` : t.tech.takePhoto}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePhoto("before_photo", f);
                  }}
                />
              </label>
            </section>

            {/* 2. Treatment & Area chips */}
            <section className="space-y-2">
              <h2 className="text-[16px] font-semibold">{t.tech.treatmentAndAreas}</h2>
              <div className="flex flex-wrap gap-2">
                {TREATMENT_CHIPS.map((tc) => (
                  <button
                    key={tc}
                    type="button"
                    onClick={() => setTreatment(tc)}
                    className={`min-h-[48px] px-3.5 rounded-md text-[14px] font-medium cursor-pointer border ${
                      treatment === tc
                        ? "bg-[var(--brand)] text-white border-[var(--brand)]"
                        : "bg-white text-[var(--ink)] border-[var(--rule)]"
                    }`}
                  >
                    {tc}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                {AREA_CHIPS.map((area) => {
                  const active = selectedAreas.includes(area);
                  return (
                    <button
                      key={area}
                      type="button"
                      onClick={() =>
                        setSelectedAreas((cur) =>
                          cur.includes(area) ? cur.filter((a) => a !== area) : [...cur, area]
                        )
                      }
                      className={`min-h-[48px] px-3.5 rounded-md text-[14px] cursor-pointer border ${
                        active
                          ? "bg-[var(--brand-tint)] text-[var(--brand)] border-[var(--brand)] font-medium"
                          : "bg-white text-[var(--ink)] border-[var(--rule)]"
                      }`}
                    >
                      {t.tech.areas[area] || area}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 3. Products used (van list with quantity steppers) */}
            <section className="space-y-2">
              <h2 className="text-[16px] font-semibold">{t.tech.productsUsed}</h2>
              <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
                {products.map((p) => {
                  const qty = qtyMap[p.id] ?? 0;
                  const cls = LABEL_COLOUR_CLASSES[p.labelColourClass];
                  return (
                    <div key={p.id} className="px-3.5 py-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-[15px]">{p.name}</div>
                        <div className="flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)] mt-0.5">
                          <span className="inline-block w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: cls.hex }} />
                          <span>{locale === "hi" ? cls.labelHi : cls.labelEn}</span>
                        </div>
                        {p.isExpired && (
                          <div className="text-[12px] font-medium text-[var(--risk)] mt-0.5">
                            {t.tech.expiredBatchWarning}
                          </div>
                        )}
                        {!p.isExpired && p.isLowStock && (
                          <div className="text-[12px] font-medium text-[var(--warn)] mt-0.5">
                            {t.tech.lowStockWarning} ({p.quantityOnHand} {p.unit})
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={`Decrease ${p.name}`}
                          onClick={() => setQtyMap((m) => ({ ...m, [p.id]: Math.max(0, (m[p.id] ?? 0) - 5) }))}
                          className="touch-target-tech btn-secondary rounded-md flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-5 h-5" />
                        </button>
                        <span className="w-12 text-center font-semibold tabular-nums text-[15px]">
                          {qty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${p.name}`}
                          onClick={() => setQtyMap((m) => ({ ...m, [p.id]: (m[p.id] ?? 0) + 5 }))}
                          className="touch-target-tech btn-secondary rounded-md flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4. After photo & optional voice note */}
            <section className="grid grid-cols-1 gap-2">
              <label className="w-full touch-target-tech btn-secondary rounded-md px-4 flex items-center justify-center gap-2 font-medium text-[16px] cursor-pointer">
                <Camera className="w-5 h-5" />
                <span>{afterPhoto ? `✓ ${t.tech.afterPhoto} (~${Math.round(afterPhoto.byteSize / 1024)} KB)` : t.tech.afterPhoto}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePhoto("after_photo", f);
                  }}
                />
              </label>

              <button
                type="button"
                onClick={toggleVoice}
                className="w-full touch-target-tech btn-secondary rounded-md px-4 flex items-center justify-center gap-2 font-medium text-[15px] cursor-pointer"
              >
                {recording ? <Square className="w-5 h-5 text-[var(--risk)]" /> : <Mic className="w-5 h-5" />}
                <span>
                  {recording
                    ? t.tech.stopVoice
                    : voiceNote
                      ? `✓ ${t.tech.voiceSaved}`
                      : t.tech.voiceNote}
                </span>
              </button>
            </section>

            {/* 5. Signature & Done */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-semibold">{t.tech.signature}</h2>
                <button type="button" onClick={clearSig} className="text-[14px] text-[var(--brand)] underline cursor-pointer">
                  {t.tech.clearSignature}
                </button>
              </div>
              <canvas
                ref={canvasRef}
                width={320}
                height={130}
                onPointerDown={startDraw}
                onPointerMove={moveDraw}
                onPointerUp={endDraw}
                onPointerLeave={endDraw}
                data-testid="signature-pad"
                className="w-full h-[130px] bg-white border border-[var(--rule)] rounded-md touch-none"
              />
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder={t.tech.signerName}
                className="w-full touch-target-tech px-3.5 border border-[var(--rule)] rounded-md bg-white text-[16px]"
              />
            </section>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStep("home")}
                className="touch-target-tech px-5 btn-secondary rounded-md font-medium text-[16px] cursor-pointer"
              >
                {t.common.back}
              </button>
              <button
                type="button"
                onClick={finishJob}
                data-testid="tech-complete-btn"
                className="flex-1 touch-target-tech btn-primary rounded-md font-semibold text-[18px] cursor-pointer"
              >
                {t.tech.completeJob}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* My Next Job */}
            <section className="space-y-2">
              <h1 className="text-[15px] font-medium text-[var(--ink-muted)] uppercase tracking-wide">
                {t.tech.myNextJob}
              </h1>
              {nextJob ? (
                <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
                  <div>
                    <div className="text-[22px] font-semibold text-[var(--ink)]">
                      {locale === "hi" && nextJob.customerNameHi
                        ? nextJob.customerNameHi
                        : nextJob.customerName}
                    </div>
                    <div className="text-[15px] text-[var(--ink-muted)] mt-1 flex items-start gap-1.5">
                      <MapPin className="w-4 h-4 shrink-0 mt-1" />
                      <span>{nextJob.siteAddress}</span>
                    </div>
                    <div className="text-[14px] text-[var(--ink-muted)] mt-1">
                      {locale === "hi" && nextJob.treatmentTypeHi
                        ? nextJob.treatmentTypeHi
                        : nextJob.treatmentType}{" "}
                      ·{" "}
                      {locale === "hi"
                        ? `${nextJob.sequenceTotal} ${t.tech.stepOf} ${nextJob.sequenceNumber}`
                        : `${nextJob.sequenceNumber} ${t.tech.stepOf} ${nextJob.sequenceTotal}`}
                    </div>
                    {nextJob.isWarrantyComplaint && (
                      <div className="mt-2 inline-block text-[13px] font-medium text-[var(--warn)]">
                        {t.tech.complaintBadge}
                      </div>
                    )}
                  </div>

                  <p className="text-[13px] text-[var(--ink-subtle)]">{t.tech.locationNotice}</p>

                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(nextJob.siteAddress)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="touch-target-tech btn-secondary rounded-md font-medium text-[15px] flex items-center justify-center gap-2"
                    >
                      <Navigation className="w-5 h-5" /> {t.common.navigate}
                    </a>
                    {nextJob.customerPhone && (
                      <a
                        href={`tel:${nextJob.customerPhone}`}
                        className="touch-target-tech btn-secondary rounded-md font-medium text-[15px] flex items-center justify-center gap-2"
                      >
                        <Phone className="w-5 h-5" /> {t.common.call}
                      </a>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => startJob(nextJob)}
                    data-testid="tech-start-btn"
                    className="w-full touch-target-tech btn-primary rounded-md font-semibold text-[18px] cursor-pointer"
                  >
                    {t.tech.startJob}
                  </button>
                </div>
              ) : (
                <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-8 text-center text-[var(--ink-muted)]">
                  {t.tech.noJobsToday}
                </div>
              )}
            </section>

            {/* Later today */}
            {laterJobs.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-[15px] font-medium text-[var(--ink-muted)]">{t.tech.upcomingJobs}</h2>
                <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
                  {laterJobs.map((j) => (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => setActiveJobId(j.id)}
                      className="w-full px-4 py-4 text-left row-interactive touch-target-tech cursor-pointer"
                    >
                      <div className="font-semibold text-[16px]">
                        {locale === "hi" && j.customerNameHi ? j.customerNameHi : j.customerName}
                      </div>
                      <div className="text-[14px] text-[var(--ink-muted)]">
                        {j.siteArea || j.siteAddress}
                        {j.scheduledSlot ? ` · ${t.tech.slots[j.scheduledSlot] || j.scheduledSlot}` : ""}
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Completed today */}
            {doneJobs.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-[15px] font-medium text-[var(--ink-muted)]">{t.tech.completedJobs}</h2>
                <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
                  {doneJobs.map((j) => (
                    <div key={j.id} className="px-4 py-3.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <CheckCircle2 className="w-5 h-5 text-[var(--brand)] shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-[15px] truncate">
                            {locale === "hi" && j.customerNameHi ? j.customerNameHi : j.customerName}
                          </div>
                          <div className="text-[13px] text-[var(--ink-muted)]">
                            {locale === "hi" && j.treatmentTypeHi ? j.treatmentTypeHi : j.treatmentType}
                          </div>
                        </div>
                      </div>
                      {j.certificateId && (
                        <a
                          href={`/api/certificates/${j.certificateId}/pdf?lang=bilingual`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[48px] px-3 btn-secondary rounded-md text-[13px] font-medium flex items-center gap-1.5 shrink-0"
                        >
                          <FileText className="w-4 h-4" /> PDF
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
