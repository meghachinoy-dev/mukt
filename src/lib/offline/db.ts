import Dexie, { type Table } from "dexie";

export interface CachedTechJob {
  id: string; // visit UUID
  customerName: string;
  customerNameHi: string | null;
  customerPhone: string | null;
  siteName: string;
  siteAddress: string;
  siteArea: string | null;
  siteType: string;
  scheduledDate: string;
  scheduledSlot: string | null;
  sequenceNumber: number;
  sequenceTotal: number;
  status: string;
  isWarrantyComplaint: boolean;
  treatmentType: string;
  treatmentTypeHi: string | null;
  areasTreated: string[];
  certificateId?: string | null;
  updatedAt: string;
}

export interface CachedVanProduct {
  id: string;
  name: string;
  activeIngredient: string | null;
  labelColourClass: "red" | "yellow" | "blue" | "green";
  unit: string;
  lowStockThreshold: number;
  labelSafetyNotes: string;
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantityOnHand: number;
  isExpired: boolean;
  isLowStock: boolean;
}

export interface OutboxMediaItem {
  clientMediaId: string;
  kind: "before_photo" | "after_photo" | "voice_note" | "signature";
  mimeType: string;
  byteSize: number;
  dataUrl: string;
}

export interface OutboxProductItem {
  clientItemId: string;
  productId: string;
  batchId: string | null;
  quantityUsed: number;
  unit: string;
}

export interface OutboxEntry {
  clientSyncId: string; // device-generated UUID for harmless double sync
  visitId: string;
  phase: "started" | "completed";
  startedAt: string | null;
  startedLat: number | null;
  startedLng: number | null;
  startedLocationStatus: "recorded" | "refused" | "unavailable" | "not_recorded";
  completedAt: string | null;
  completedLat: number | null;
  completedLng: number | null;
  completedLocationStatus: "recorded" | "refused" | "unavailable" | "not_recorded";
  treatmentType: string;
  areasTreated: string[];
  observations: string;
  customerSignerName: string;
  signatureDataUrl: string | null;
  productsUsed: OutboxProductItem[];
  media: OutboxMediaItem[];
  status: "pending" | "syncing" | "synced" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: string;
  syncedAt: string | null;
}

class MuktOfflineDB extends Dexie {
  cachedJobs!: Table<CachedTechJob, string>;
  vanProducts!: Table<CachedVanProduct, string>;
  outbox!: Table<OutboxEntry, string>;

  constructor() {
    super("mukt-field-offline");
    this.version(1).stores({
      cachedJobs: "id, scheduledDate, status",
      vanProducts: "id",
      outbox: "clientSyncId, visitId, status, createdAt",
    });
  }
}

let instance: MuktOfflineDB | null = null;

export function getOfflineDb(): MuktOfflineDB {
  if (!instance) {
    instance = new MuktOfflineDB();
  }
  return instance;
}
