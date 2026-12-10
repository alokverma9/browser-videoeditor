import type { StorageDb } from "./idb.js";

export interface StorageManagerLike {
  persist?: () => Promise<boolean>;
  persisted?: () => Promise<boolean>;
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
}

export interface StorageQuota {
  usage: number;
  quota: number;
  headroom: number;
}

export type HeadroomCheckResult =
  | { ok: true; headroom: number }
  | { ok: false; code: "E_STORAGE_FULL"; headroom: number; required: number };

const SITE_DATA_WARNING_KEY = "site_data_warning_dismissed";

function defaultStorageManager(): StorageManagerLike | undefined {
  if (typeof navigator !== "undefined" && navigator.storage) {
    return navigator.storage;
  }
  return undefined;
}

/**
 * Requests persistent browser storage (`navigator.storage.persist()`).
 * Returns `false` if unavailable or denied.
 */
export async function requestPersistentStorage(
  storage: StorageManagerLike | undefined = defaultStorageManager(),
): Promise<boolean> {
  if (!storage?.persist) return false;
  try {
    return await storage.persist();
  } catch {
    return false;
  }
}

/**
 * Returns current storage usage, quota, and remaining headroom in bytes.
 */
export async function getStorageQuota(
  storage: StorageManagerLike | undefined = defaultStorageManager(),
): Promise<StorageQuota | null> {
  if (!storage?.estimate) return null;
  try {
    const est = await storage.estimate();
    const usage = est.usage ?? 0;
    const quota = est.quota ?? 0;
    return {
      usage,
      quota,
      headroom: Math.max(0, quota - usage),
    };
  } catch {
    return null;
  }
}

/**
 * Blocks imports/proxy generation when `estimate()` headroom < 2x requested size.
 */
export async function checkStorageHeadroom(
  neededBytes: number,
  storage: StorageManagerLike | undefined = defaultStorageManager(),
): Promise<HeadroomCheckResult> {
  const required = Math.max(0, neededBytes) * 2;
  const est = await getStorageQuota(storage);
  if (!est) {
    return { ok: true, headroom: Number.POSITIVE_INFINITY };
  }
  if (est.headroom < required) {
    return {
      ok: false,
      code: "E_STORAGE_FULL",
      headroom: est.headroom,
      required,
    };
  }
  return { ok: true, headroom: est.headroom };
}

/**
 * Returns `true` when the pre-import warning about clearing site data should be shown.
 */
export async function shouldShowSiteDataWarning(
  db: StorageDb,
  storage: StorageManagerLike | undefined = defaultStorageManager(),
): Promise<boolean> {
  const dismissed = await db.getSetting<boolean>(SITE_DATA_WARNING_KEY);
  if (dismissed) return false;
  if (storage?.persisted) {
    try {
      if (await storage.persisted()) return false;
    } catch {
      // Ignore and show warning.
    }
  }
  return true;
}

export async function dismissSiteDataWarning(db: StorageDb): Promise<void> {
  await db.putSetting(SITE_DATA_WARNING_KEY, true);
}
