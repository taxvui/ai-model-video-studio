export interface VaultAssetRecord {
  id: string;
  userId?: string;
  assetKind:
    | "face"
    | "model"
    | "outfit"
    | "accessory"
    | "pose"
    | "product"
    | "cropped_frame"
    | "generated_image";
  label: string;
  mimeType: string;
  dataUrl: string;
  width: number | null;
  height: number | null;
  aspectRatioLabel?: string | null;
  createdAt: string;
  savedAtMs: number;
}

export interface VaultJobItemRecord {
  id: string;
  itemIndex: number;
  status: string;
  outputAssetId: string | null;
  mimeType: string | null;
  actualWidth: number | null;
  actualHeight: number | null;
  durationSeconds: number | null;
  signedUrl: string | null;
  errorMessage: string | null;
}

export interface VaultJobRecord {
  id: string;
  userId: string;
  jobType: string;
  provider: string;
  model: string;
  promptText: string;
  aspectRatio: string;
  requestedResolution: string;
  actualResolution: string | null;
  outputCount: number;
  status: string;
  estimatedCostUsd: number | null;
  actualCostUsd: number | null;
  errorCode?: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  options?: Record<string, unknown>;
  items: VaultJobItemRecord[];
  savedAtMs: number;
}

const DB_NAME = "ai_model_video_studio_vault_v1";
const DB_VERSION = 1;
const STORE_JOBS = "jobs";
const STORE_ASSETS = "assets";
const MAX_VAULT_JOBS = 60;
const MAX_VAULT_ASSETS = 80;
const MAX_CACHED_DATA_URL_CHARS = 8 * 1024 * 1024;

function isIndexedDbSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.indexedDB !== "undefined" &&
    window.indexedDB !== null
  );
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_JOBS)) {
          db.createObjectStore(STORE_JOBS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          db.createObjectStore(STORE_ASSETS, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function buildDownloadHref(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:")) {
    return trimmed.includes("#")
      ? `${trimmed}&download=1`
      : `${trimmed}#download=1`;
  }
  return `${trimmed}${trimmed.includes("?") ? "&" : "?"}download=1`;
}

export function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof FileReader === "undefined") {
      resolve(null);
      return;
    }
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const res = typeof reader.result === "string" ? reader.result : null;
        resolve(res);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

async function fetchUrlAsImageDataUrl(url: string): Promise<string | null> {
  if (url.startsWith("data:image/")) {
    return url.split("#")[0] ?? url;
  }
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(url, { cache: "force-cache" });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.startsWith("image/")) return null;
    const blob = await res.blob();
    if (blob.size <= 0 || blob.size > 5.5 * 1024 * 1024) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

async function pruneStoreOldest(
  db: IDBDatabase,
  storeName: string,
  maxItems: number
): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const rows = Array.isArray(getAllReq.result)
          ? (getAllReq.result as Array<{ id: string; savedAtMs?: number }>)
          : [];
        if (rows.length <= maxItems) {
          resolve();
          return;
        }
        rows.sort((a, b) => (b.savedAtMs ?? 0) - (a.savedAtMs ?? 0));
        for (const stale of rows.slice(maxItems)) {
          if (stale?.id) store.delete(stale.id);
        }
        resolve();
      };
      getAllReq.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveVaultAsset(record: VaultAssetRecord): Promise<void> {
  if (
    !record.id ||
    !record.dataUrl.startsWith("data:image/") ||
    record.dataUrl.length > MAX_CACHED_DATA_URL_CHARS
  ) {
    return;
  }
  const db = await openVaultDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_ASSETS, "readwrite");
      tx.objectStore(STORE_ASSETS).put({
        ...record,
        dataUrl: record.dataUrl.split("#")[0] ?? record.dataUrl,
        savedAtMs: record.savedAtMs || Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    await pruneStoreOldest(db, STORE_ASSETS, MAX_VAULT_ASSETS);
  } finally {
    db.close();
  }
}

export async function listVaultAssets(
  userId?: string,
  kinds?: string[]
): Promise<VaultAssetRecord[]> {
  const db = await openVaultDb();
  if (!db) return [];
  try {
    const all = await new Promise<VaultAssetRecord[]>((resolve) => {
      const tx = db.transaction(STORE_ASSETS, "readonly");
      const req = tx.objectStore(STORE_ASSETS).getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as VaultAssetRecord[]) : []);
      req.onerror = () => resolve([]);
    });
    const kindSet = kinds && kinds.length > 0 ? new Set(kinds) : null;
    return all
      .filter((a) => {
        if (userId && a.userId && a.userId !== userId) return false;
        if (kindSet && !kindSet.has(a.assetKind)) return false;
        return Boolean(a.dataUrl);
      })
      .sort((a, b) => (b.savedAtMs ?? 0) - (a.savedAtMs ?? 0));
  } finally {
    db.close();
  }
}

export async function collectVaultInlineAssets(
  userId: string | undefined,
  refsOrIds: Array<string | undefined | null>
): Promise<
  | Record<
      string,
      {
        dataUrl: string;
        label?: string;
        kind?: VaultAssetRecord["assetKind"];
      }
    >
  | undefined
> {
  const wantedIds = new Set<string>();
  for (const raw of refsOrIds) {
    const val = (raw ?? "").trim();
    if (!val || val.startsWith("atlas:")) continue;
    const cleanId = val.startsWith("asset:")
      ? val.slice("asset:".length).trim()
      : val;
    if (cleanId) wantedIds.add(cleanId);
  }
  if (wantedIds.size === 0) return undefined;

  const assets = await listVaultAssets(userId);
  const out: Record<
    string,
    {
      dataUrl: string;
      label?: string;
      kind?: VaultAssetRecord["assetKind"];
    }
  > = {};
  for (const asset of assets) {
    if (wantedIds.has(asset.id)) {
      out[asset.id] = {
        dataUrl: asset.dataUrl,
        label: asset.label,
        kind: asset.assetKind,
      };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function saveVaultJobSnapshot(
  userId: string,
  payload: {
    job: {
      id: string;
      jobType?: string;
      provider?: string;
      model: string;
      promptText?: string;
      aspectRatio: string;
      requestedResolution: string;
      actualResolution?: string | null;
      outputCount?: number;
      status: string;
      estimatedCostUsd?: number | null;
      actualCostUsd?: number | null;
      errorCode?: string | null;
      errorMessage: string | null;
      createdAt?: string;
      completedAt?: string | null;
      options?: Record<string, unknown>;
    };
    items: Array<{
      id: string;
      itemIndex: number;
      status: string;
      outputAssetId?: string | null;
      mimeType?: string | null;
      actualWidth?: number | null;
      actualHeight?: number | null;
      durationSeconds?: number | null;
      signedUrl?: string | null;
      errorMessage?: string | null;
    }>;
  },
  defaults?: {
    jobType?: string;
    provider?: string;
    promptText?: string;
  }
): Promise<void> {
  const db = await openVaultDb();
  if (!db) return;

  try {
    const nowIso = new Date().toISOString();
    const resolvedItems: VaultJobItemRecord[] = [];
    const assetsToSave: VaultAssetRecord[] = [];

    for (const item of payload.items ?? []) {
      let bestUrl = item.signedUrl ?? null;
      const isImage =
        !item.mimeType || item.mimeType.startsWith("image/");

      if (bestUrl && isImage && !bestUrl.startsWith("data:")) {
        const fetchedDataUrl = await fetchUrlAsImageDataUrl(bestUrl);
        if (fetchedDataUrl) {
          bestUrl = fetchedDataUrl;
        }
      }

      resolvedItems.push({
        id: item.id,
        itemIndex: item.itemIndex,
        status: item.status,
        outputAssetId: item.outputAssetId ?? null,
        mimeType: item.mimeType ?? (isImage ? "image/png" : null),
        actualWidth: item.actualWidth ?? null,
        actualHeight: item.actualHeight ?? null,
        durationSeconds: item.durationSeconds ?? null,
        signedUrl: bestUrl,
        errorMessage: item.errorMessage ?? null,
      });

      if (
        item.outputAssetId &&
        bestUrl &&
        bestUrl.startsWith("data:image/") &&
        bestUrl.length <= MAX_CACHED_DATA_URL_CHARS
      ) {
        assetsToSave.push({
          id: item.outputAssetId,
          userId,
          assetKind: "generated_image",
          label: `${payload.job.model} #${item.itemIndex + 1}`,
          mimeType: item.mimeType ?? "image/png",
          dataUrl: bestUrl.split("#")[0] ?? bestUrl,
          width: item.actualWidth ?? null,
          height: item.actualHeight ?? null,
          aspectRatioLabel: payload.job.aspectRatio,
          createdAt: payload.job.createdAt ?? nowIso,
          savedAtMs: Date.now(),
        });
      }
    }

    const record: VaultJobRecord = {
      id: payload.job.id,
      userId,
      jobType: payload.job.jobType ?? defaults?.jobType ?? "image",
      provider:
        payload.job.provider ??
        defaults?.provider ??
        (payload.job.model.toLowerCase().includes("kling") ? "kling" : "gemini"),
      model: payload.job.model,
      promptText: payload.job.promptText ?? defaults?.promptText ?? "",
      aspectRatio: payload.job.aspectRatio,
      requestedResolution: payload.job.requestedResolution,
      actualResolution: payload.job.actualResolution ?? null,
      outputCount: payload.job.outputCount ?? Math.max(1, resolvedItems.length),
      status: payload.job.status,
      estimatedCostUsd: payload.job.estimatedCostUsd ?? null,
      actualCostUsd: payload.job.actualCostUsd ?? null,
      errorCode: payload.job.errorCode ?? null,
      errorMessage: payload.job.errorMessage ?? null,
      createdAt: payload.job.createdAt ?? nowIso,
      completedAt:
        payload.job.completedAt ??
        (payload.job.status === "completed" ? nowIso : null),
      options: payload.job.options,
      items: resolvedItems,
      savedAtMs: Date.now(),
    };

    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_JOBS, STORE_ASSETS], "readwrite");
      tx.objectStore(STORE_JOBS).put(record);
      const assetStore = tx.objectStore(STORE_ASSETS);
      for (const a of assetsToSave) {
        assetStore.put(a);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });

    await pruneStoreOldest(db, STORE_JOBS, MAX_VAULT_JOBS);
    if (assetsToSave.length > 0) {
      await pruneStoreOldest(db, STORE_ASSETS, MAX_VAULT_ASSETS);
    }
  } finally {
    db.close();
  }
}

export async function listVaultJobs(userId: string): Promise<VaultJobRecord[]> {
  const db = await openVaultDb();
  if (!db) return [];
  try {
    const all = await new Promise<VaultJobRecord[]>((resolve) => {
      const tx = db.transaction(STORE_JOBS, "readonly");
      const req = tx.objectStore(STORE_JOBS).getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as VaultJobRecord[]) : []);
      req.onerror = () => resolve([]);
    });
    return all
      .filter((j) => !j.userId || j.userId === userId)
      .sort(
        (a, b) =>
          (Date.parse(b.createdAt) || b.savedAtMs || 0) -
          (Date.parse(a.createdAt) || a.savedAtMs || 0)
      );
  } finally {
    db.close();
  }
}

export async function deleteVaultJobs(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openVaultDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_JOBS, "readwrite");
      const store = tx.objectStore(STORE_JOBS);
      for (const id of ids) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}
