import { getOfflineDb, type OutboxEntry } from "./db";

export interface SyncRunSummary {
  attempted: number;
  synced: number;
  failed: number;
  clashes: number;
  certificates: Record<string, string>; // visitId -> certificateId
}

/**
 * Flushes pending/failed technician outbox entries to `/api/technician/sync`.
 * Every entry carries a device-generated `clientSyncId` UUID so retrying after
 * an interrupted upload or dropped connection is strictly idempotent.
 */
export async function flushOfflineOutbox(
  fetchImpl: typeof fetch = fetch
): Promise<SyncRunSummary> {
  const db = getOfflineDb();
  const pending = await db.outbox
    .where("status")
    .anyOf(["pending", "failed", "syncing"])
    .sortBy("createdAt");

  const summary: SyncRunSummary = {
    attempted: pending.length,
    synced: 0,
    failed: 0,
    clashes: 0,
    certificates: {},
  };

  for (const entry of pending) {
    await db.outbox.update(entry.clientSyncId, {
      status: "syncing",
      attempts: entry.attempts + 1,
    });
    try {
      const res = await fetchImpl("/api/technician/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Server returned ${res.status}`);
      }
      const data = (await res.json()) as {
        ok: boolean;
        reassignmentClash?: boolean;
        certificateId?: string | null;
      };
      await db.outbox.update(entry.clientSyncId, {
        status: "synced",
        syncedAt: new Date().toISOString(),
        lastError: null,
      });
      if (data.reassignmentClash) summary.clashes++;
      if (data.certificateId) {
        summary.certificates[entry.visitId] = data.certificateId;
        await db.cachedJobs.update(entry.visitId, {
          status: entry.phase === "completed" ? "completed" : "in_progress",
          certificateId: data.certificateId,
        });
      } else {
        await db.cachedJobs.update(entry.visitId, {
          status: entry.phase === "completed" ? "completed" : "in_progress",
        });
      }
      summary.synced++;
    } catch (e) {
      summary.failed++;
      await db.outbox.update(entry.clientSyncId, {
        status: "failed",
        lastError: e instanceof Error ? e.message : "Upload interrupted",
      });
    }
  }

  return summary;
}

export function makeClientUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function enqueueOutboxEntry(entry: OutboxEntry): Promise<void> {
  const db = getOfflineDb();
  await db.outbox.put(entry);
}
