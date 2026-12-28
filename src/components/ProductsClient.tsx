"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, X } from "lucide-react";
import { LABEL_COLOUR_CLASSES, type LabelColourClass } from "@/lib/config/app";
import { formatDisplayDate } from "@/lib/domain/dates";

interface ProductRow {
  id: string;
  name: string;
  active_ingredient: string | null;
  registration_number: string;
  label_colour_class: LabelColourClass;
  unit: string;
  low_stock_threshold: number;
  label_safety_notes: string;
  batch_number: string | null;
  expiry_date: string | null;
  quantity_on_hand: number;
  isExpired: boolean;
  isLowStock: boolean;
}

export function ProductsClient() {
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [ai, setAi] = useState("");
  const [regNo, setRegNo] = useState("");
  const [cls, setCls] = useState<LabelColourClass>("blue");
  const [unit, setUnit] = useState("ml");
  const [lowStock, setLowStock] = useState("100");
  const [safetyNotes, setSafetyNotes] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [expiry, setExpiry] = useState("");
  const [qty, setQty] = useState("500");

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/products");
    if (res.ok) setProducts((await res.json()).products ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const res = await fetch("/api/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        activeIngredient: ai,
        registrationNumber: regNo,
        labelColourClass: cls,
        unit,
        lowStockThreshold: Number(lowStock),
        labelSafetyNotes: safetyNotes,
        batchNumber: batchNo,
        expiryDate: expiry,
        quantityOnHand: Number(qty),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(json.error || "Could not save product.");
      return;
    }
    setAddOpen(false);
    setName("");
    setAi("");
    setRegNo("");
    setSafetyNotes("");
    setBatchNo("");
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/settings" className="inline-flex items-center gap-1.5 text-[14px] text-[var(--ink-muted)] hover:text-[var(--brand)] mb-1">
            <ArrowLeft className="w-4 h-4" /> Settings
          </Link>
          <h1 className="text-[24px] font-semibold tracking-tight">Products &amp; batches</h1>
          <p className="text-[14px] text-[var(--ink-muted)]">
            Enter registration numbers and safety notes directly from the manufacturer&apos;s product label.
          </p>
        </div>
        <button type="button" onClick={() => setAddOpen(true)} className="min-h-[48px] px-4 btn-primary rounded-md font-medium flex items-center gap-2 cursor-pointer">
          <Plus className="w-4 h-4" /> Add product
        </button>
      </div>

      {loading ? (
        <div className="py-10 text-center text-[var(--ink-muted)]">Loading products…</div>
      ) : (
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {products.map((p) => {
            const c = LABEL_COLOUR_CLASSES[p.label_colour_class];
            return (
              <div key={p.id} className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-[16px]">{p.name}</div>
                  <div className="text-[14px] text-[var(--ink-muted)]">
                    {p.active_ingredient || "Active ingredient not entered"} · Reg. No: {p.registration_number || "blank"}
                  </div>
                  <div className="flex items-center gap-2 text-[13px] mt-1">
                    <span className="inline-block w-3 h-3 rounded-xs shrink-0" style={{ backgroundColor: c.hex }} />
                    <span>{c.labelEn}</span>
                  </div>
                </div>
                <div className="text-left sm:text-right tabular-nums text-[14px] shrink-0">
                  <div>
                    Batch {p.batch_number || "—"} · Exp {formatDisplayDate(p.expiry_date)}
                  </div>
                  <div className="text-[var(--ink-muted)]">
                    Stock: {p.quantity_on_hand} {p.unit}
                  </div>
                  {p.isExpired && <div className="text-[var(--risk)] font-medium">Expired batch</div>}
                  {!p.isExpired && p.isLowStock && <div className="text-[var(--warn)] font-medium">Low stock</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setAddOpen(false)}>
          <div className="w-full sm:max-w-md bg-white border border-[var(--rule)] rounded-t-lg sm:rounded-md p-5 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[18px] font-semibold">Add product from label</h2>
              <button type="button" onClick={() => setAddOpen(false)} aria-label="Close" className="touch-target -mr-2 flex items-center justify-center cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {err && <div className="mb-3 px-3 py-2 bg-[var(--risk-tint)] text-[var(--risk)] text-sm rounded">{err}</div>}
            <form onSubmit={save} className="space-y-3">
              <input required placeholder="Product name" value={name} onChange={(e) => setName(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <input placeholder="Active ingredient (from label)" value={ai} onChange={(e) => setAi(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <input placeholder="Registration number (leave blank if unknown)" value={regNo} onChange={(e) => setRegNo(e.target.value)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              <select value={cls} onChange={(e) => setCls(e.target.value as LabelColourClass)} className="w-full min-h-[48px] px-3 border border-[var(--rule)] rounded-md bg-white">
                {Object.entries(LABEL_COLOUR_CLASSES).map(([k, v]) => (
                  <option key={k} value={k}>{v.labelEn}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Batch number" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
                <input type="date" required value={expiry} onChange={(e) => setExpiry(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input type="number" required placeholder="Stock" value={qty} onChange={(e) => setQty(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
                <input required placeholder="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md" />
                <input type="number" required placeholder="Low alert" value={lowStock} onChange={(e) => setLowStock(e.target.value)} className="min-h-[48px] px-3 border border-[var(--rule)] rounded-md tabular-nums" />
              </div>
              <textarea rows={2} placeholder="Safety notes copied from product label" value={safetyNotes} onChange={(e) => setSafetyNotes(e.target.value)} className="w-full p-3 border border-[var(--rule)] rounded-md text-[15px]" />
              <button type="submit" className="w-full min-h-[48px] btn-primary rounded-md font-medium cursor-pointer">Save product</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
