import { TICKS_PER_SECOND } from "../../audio/mixer-core.js";

const PPM_ONE = 1_000_000;

/** Converts parts-per-million (`1_000_000` = 100%) to UI percentage. */
export function ppmToPercent(ppm: number): number {
  return Number(((ppm / PPM_ONE) * 100).toFixed(1));
}

/** Converts UI percentage to integer parts-per-million. */
export function percentToPpm(percent: number): number {
  return Math.round((percent / 100) * PPM_ONE);
}

/** Converts micro-degrees (`1_000_000` = 1 deg) to UI degrees. */
export function microDegToDeg(microDeg: number): number {
  return Number((microDeg / PPM_ONE).toFixed(1));
}

/** Converts UI degrees to integer micro-degrees. */
export function degToMicroDeg(deg: number): number {
  return Math.round(deg * PPM_ONE);
}

/** Converts milli-dB (`1000` = 1 dB) to UI decibels. */
export function milliDbToDb(milliDb: number): number {
  return Number((milliDb / 1000).toFixed(1));
}

/** Converts UI decibels to integer milli-dB, clamped to [-60_000, 12_000]. */
export function dbToMilliDb(db: number): number {
  return Math.max(-60_000, Math.min(12_000, Math.round(db * 1000)));
}

/** Converts integer ticks to seconds for UI display. */
export function ticksToSeconds(ticks: number): number {
  return Number((ticks / TICKS_PER_SECOND).toFixed(2));
}

/** Converts UI seconds to integer ticks. */
export function secondsToTicks(sec: number): number {
  return Math.max(1, Math.round(sec * TICKS_PER_SECOND));
}
