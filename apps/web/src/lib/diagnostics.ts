import type { ProjectProjectionState } from "../engine/store.js";
import { type BrowserCapabilities, checkBrowserCapabilities } from "./capabilities.js";

export interface DiagnosticsBundle {
  generatedAt: string;
  engineVersion: string | null;
  schemaVersion: number | null;
  crossOriginIsolated: boolean;
  capabilities: BrowserCapabilities;
  viewport: { width: number; height: number };
  project: {
    revision: number;
    stateHash: string | null;
    sequenceCount: number;
  };
  lastError: { code: string; message: string } | null;
}

/**
 * Builds a privacy-safe diagnostics bundle (no PII, filenames, or media content).
 */
export function buildDiagnosticsBundle(state: ProjectProjectionState): DiagnosticsBundle {
  const capabilities = checkBrowserCapabilities();
  return {
    generatedAt: new Date().toISOString(),
    engineVersion: state.engineVersion,
    schemaVersion: state.view?.schemaVersion ?? null,
    crossOriginIsolated: capabilities.crossOriginIsolated,
    capabilities,
    viewport:
      typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : { width: 0, height: 0 },
    project: {
      revision: state.view?.revision ?? 0,
      stateHash: state.view?.stateHash ?? null,
      sequenceCount: state.view?.sequences.length ?? 0,
    },
    lastError: state.lastError,
  };
}
