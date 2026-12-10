import type { StorageDb } from "./idb.js";

export const SAFE_MODE_THRESHOLD = 2;

export interface SafeModeState {
  safeMode: boolean;
  uncleanExits: number;
}

/**
 * Checks `unclean_exits` on startup and increments it for the active session.
 * After 2 consecutive unclean exits, `safeMode` is `true` so media/decoders are not auto-loaded.
 */
export async function enterSessionSafeModeCheck(db: StorageDb): Promise<SafeModeState> {
  const prev = (await db.getDiagnostic<number>("unclean_exits")) ?? 0;
  const safeMode = prev >= SAFE_MODE_THRESHOLD;
  const next = await db.incrementUncleanExits();
  return {
    safeMode,
    uncleanExits: next,
  };
}

/**
 * Marks the current session as cleanly exited, resetting `unclean_exits` to 0.
 */
export async function markSessionCleanExit(db: StorageDb): Promise<void> {
  await db.resetUncleanExits();
}
