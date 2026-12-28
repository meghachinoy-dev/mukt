"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, Undo2, Upload } from "lucide-react";
import { formatInr } from "@/lib/domain/money";
import { formatDisplayDate } from "@/lib/domain/dates";
import type { ColumnMapping, ImportFieldKey, ParsedImportRow } from "@/lib/domain/import-parser";

interface ImportHistory {
  id: string;
  filename: string;
  row_count: number;
  created_customers: number;
  created_contracts: number;
  created_opening_invoices: number;
  status: string;
  undo_expires_at: string;
  created_at: string;
  summary_json: { removedCustomers?: number; keptRecords?: { name: string; reason: string }[] };
}

const FIELDS: { key: ImportFieldKey; label: string }[] = [
  { key: "name", label: "Customer name" },
  { key: "phone", label: "Phone" },
  { key: "siteType", label: "Site type" },
  { key: "area", label: "Area" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "treatment", label: "Treatment" },
  { key: "contractEndDate", label: "Contract end date" },
  { key: "contractValue", label: "Contract value (₹)" },
  { key: "unpaidBalance", label: "Unpaid balance (₹)" },
  { key: "balanceDueDate", label: "Balance due date" },
];

export function ImportClient({ redirectAfter = "/today" }: { redirectAfter?: string }) {
  const router = useRouter();
  const [history, setHistory] = useState<ImportHistory[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [filename, setFilename] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [rows, setRows] = useState<ParsedImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undoMsg, setUndoMsg] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    const res = await fetch("/api/import");
    if (res.ok) {
      const data = await res.json();
      setHistory(data.imports ?? []);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  async function previewFile(targetFile: File, customMapping?: ColumnMapping) {
    setBusy(true);
    setError(null);
    setFile(targetFile);
    try {
      const fd = new FormData();
      fd.append("file", targetFile);
      if (customMapping) fd.append("mapping", JSON.stringify(customMapping));
      const res = await fetch("/api/import", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read spreadsheet.");
      setFilename(data.filename);
      setHeaders(data.headers ?? []);
      setMapping(data.mapping ?? {});
      setRows(data.rows ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not parse file.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMessySample() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/import/sample?kind=messy");
      if (!res.ok) throw new Error("Sample file unavailable.");
      const blob = await res.blob();
      const f = new File([blob], "messy-200-import.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      await previewFile(f);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load sample.");
      setBusy(false);
    }
  }

  function updateCell(idx: number, patch: Partial<ParsedImportRow>) {
    setRows((cur) =>
      cur.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, ...patch };
        if (patch.name !== undefined || patch.phoneRaw !== undefined) {
          next.errors = next.errors.filter((e) => !e.toLowerCase().includes("missing customer"));
        }
        return next;
      })
    );
  }

  async function commitImport() {
    setBusy(true);
    setError(null);
    try {
      const payloadRows = rows.map((r) => ({
        name: r.name,
        phone: r.phoneNormalized || r.phoneRaw,
        siteType: r.siteType,
        area: r.area,
        city: r.city,
        stateName: r.stateName,
        stateCode: r.stateCode,
        treatment: r.treatment,
        contractEndDate: r.contractEndDate,
        contractValuePaise: r.contractValuePaise,
        unpaidBalancePaise: r.unpaidBalancePaise,
        balanceDueDate: r.balanceDueDate,
        skip: r.skip,
      }));
      const res = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: filename || "import.xlsx", rows: payloadRows }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed.");
      router.push(redirectAfter);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function undoImport(id: string) {
    setBusy(true);
    setUndoMsg(null);
    setError(null);
    try {
      const res = await fetch(`/api/import/${id}/undo`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not undo import.");
      const kept = (data.keptRecords ?? []).length;
      setUndoMsg(
        `Removed ${data.removedCustomers} imported customers.` +
          (kept > 0
            ? ` Kept ${kept} worked-on record(s): ${(data.keptRecords as { name: string; reason: string }[]).map((k) => `${k.name} (${k.reason})`).join(", ")}.`
            : "")
      );
      await loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Undo failed.");
    } finally {
      setBusy(false);
    }
  }

  const readyCount = rows.filter((r) => !r.skip).length;
  const dupCount = rows.filter((r) => r.isDuplicate).length;
  const errCount = rows.filter((r) => r.errors.length > 0).length;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="inline-flex items-center gap-1.5 text-[14px] text-[var(--ink-muted)] hover:text-[var(--brand)] mb-2">
          <ArrowLeft className="w-4 h-4" /> Settings
        </Link>
        <h1 className="text-[24px] font-semibold tracking-tight">Import Excel or CSV</h1>
        <p className="text-[15px] text-[var(--ink-muted)] mt-1">
          Brings in customers, contracts with end dates, and unpaid opening balances. Opening balances never take a GST invoice number.
        </p>
      </div>

      {error && (
        <div className="px-4 py-3 bg-[var(--risk-tint)] border border-[#EABAB2] text-[var(--risk)] rounded-md text-[14px]">
          {error}
        </div>
      )}
      {undoMsg && (
        <div className="px-4 py-3 bg-[var(--brand-tint)] border border-[#B8D8D8] text-[var(--brand)] rounded-md text-[14px]">
          {undoMsg}
        </div>
      )}

      {/* Upload box */}
      <section className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-h-[48px] px-4 btn-primary rounded-md font-medium text-[15px] inline-flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Choose .xlsx or .csv</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) previewFile(f);
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={loadMessySample}
            className="min-h-[48px] px-4 btn-secondary rounded-md font-medium text-[15px] cursor-pointer"
          >
            Load messy 200-row sample
          </button>
          <a
            href="/api/import/sample?kind=clean"
            className="min-h-[48px] px-3 text-[14px] text-[var(--brand)] inline-flex items-center gap-1.5 underline underline-offset-4"
          >
            <Download className="w-4 h-4" /> Clean sample
          </a>
        </div>
        {busy && rows.length === 0 && (
          <p className="text-[14px] text-[var(--ink-muted)]">Reading spreadsheet…</p>
        )}
      </section>

      {/* Column mapper & preview */}
      {rows.length > 0 && (
        <section className="space-y-4">
          <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md p-4">
            <h2 className="text-[17px] font-semibold mb-3">Column mapping</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {FIELDS.map((f) => (
                <label key={f.key} className="block text-[13px] text-[var(--ink-muted)]">
                  <span className="block mb-1 font-medium text-[var(--ink)]">{f.label}</span>
                  <select
                    value={mapping[f.key] || ""}
                    onChange={(e) => {
                      const next = { ...mapping, [f.key]: e.target.value || undefined };
                      setMapping(next);
                      if (file) previewFile(file, next);
                    }}
                    className="w-full min-h-[44px] px-2.5 border border-[var(--rule)] rounded bg-white text-[14px] text-[var(--ink)]"
                  >
                    <option value="">Not mapped</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[var(--surface)] border border-[var(--rule)] rounded-md">
            <div className="text-[15px] tabular-nums">
              <strong className="text-[var(--brand)]">{readyCount}</strong> ready ·{" "}
              <span>{dupCount} duplicates skipped</span> ·{" "}
              <span className={errCount > 0 ? "text-[var(--risk)]" : ""}>{errCount} with errors</span>
            </div>
            <button
              type="button"
              disabled={busy || readyCount === 0}
              onClick={commitImport}
              data-testid="commit-import-btn"
              className="min-h-[48px] px-5 btn-primary rounded-md font-semibold text-[15px] cursor-pointer disabled:opacity-50"
            >
              {busy ? "Importing…" : `Import ${readyCount} rows`}
            </button>
          </div>

          <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md overflow-x-auto">
            <table className="w-full text-left text-[14px] border-collapse">
              <thead>
                <tr className="border-b border-[var(--rule)] text-[var(--ink-muted)]">
                  <th className="p-2.5">Keep</th>
                  <th className="p-2.5">Name</th>
                  <th className="p-2.5">Phone</th>
                  <th className="p-2.5">End date</th>
                  <th className="p-2.5 text-right">Value</th>
                  <th className="p-2.5 text-right">Opening bal</th>
                  <th className="p-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rule)]">
                {rows.slice(0, 40).map((r, idx) => (
                  <tr key={r.rowIndex} className={r.skip ? "opacity-55 bg-[#FAFAFB]" : ""}>
                    <td className="p-2.5">
                      <input
                        type="checkbox"
                        checked={!r.skip}
                        onChange={(e) => updateCell(idx, { skip: !e.target.checked })}
                        aria-label={`Import row ${r.rowIndex}`}
                        className="w-5 h-5"
                      />
                    </td>
                    <td className="p-2.5">
                      <input
                        value={r.name}
                        onChange={(e) => updateCell(idx, { name: e.target.value })}
                        className="min-w-[140px] px-2 py-1 border border-[var(--rule)] rounded text-[14px]"
                      />
                    </td>
                    <td className="p-2.5 tabular-nums whitespace-nowrap">
                      {r.phoneNormalized || r.phoneRaw}
                    </td>
                    <td className="p-2.5 tabular-nums whitespace-nowrap">
                      {r.contractEndDate || "—"}
                    </td>
                    <td className="p-2.5 text-right tabular-nums whitespace-nowrap">
                      {r.contractValuePaise ? formatInr(r.contractValuePaise) : "—"}
                    </td>
                    <td className="p-2.5 text-right tabular-nums whitespace-nowrap">
                      {r.unpaidBalancePaise ? formatInr(r.unpaidBalancePaise) : "—"}
                    </td>
                    <td className="p-2.5 text-[13px] whitespace-nowrap">
                      {r.errors.length > 0 ? (
                        <span className="text-[var(--risk)]">{r.errors.join("; ")}</span>
                      ) : r.isDuplicate ? (
                        <span className="text-[var(--warn)]">Duplicate</span>
                      ) : (
                        <span className="text-[var(--brand)]">Ready</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 40 && (
              <div className="px-4 py-2.5 text-[13px] text-[var(--ink-muted)] border-t border-[var(--rule)]">
                Showing first 40 of {rows.length} rows. All {readyCount} valid rows will import.
              </div>
            )}
          </div>
        </section>
      )}

      {/* Import History with 24h Undo */}
      <section className="space-y-2">
        <h2 className="text-[18px] font-semibold">Recent imports</h2>
        <div className="bg-[var(--surface)] border border-[var(--rule)] rounded-md divide-y divide-[var(--rule)]">
          {history.length === 0 ? (
            <div className="px-4 py-6 text-center text-[var(--ink-muted)]">No imports yet.</div>
          ) : (
            history.map((h) => {
              const canUndo =
                h.status === "completed" &&
                new Date(h.undo_expires_at).getTime() > Date.now();
              return (
                <div key={h.id} className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-[15px]">{h.filename}</div>
                    <div className="text-[13px] text-[var(--ink-muted)] tabular-nums">
                      {formatDisplayDate(h.created_at)} · {h.created_customers} customers ·{" "}
                      {h.created_contracts} contracts · {h.created_opening_invoices} opening balances · {h.status}
                    </div>
                  </div>
                  {canUndo && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => undoImport(h.id)}
                      className="min-h-[48px] px-3.5 btn-secondary rounded-md text-[14px] font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Undo2 className="w-4 h-4" /> Undo
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
