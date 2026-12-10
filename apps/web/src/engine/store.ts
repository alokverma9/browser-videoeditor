import type { EnginePatchResult, ProjectView, SequenceView } from "@frameforge/schemas";
import { create } from "zustand";
import type { EngineClient } from "./client.js";

export type EngineStatus = "idle" | "initializing" | "ready" | "error";

export interface EngineErrorInfo {
  code: string;
  message: string;
}

export interface ProjectProjectionState {
  readonly status: EngineStatus;
  readonly engineVersion: string | null;
  readonly view: ProjectView | null;
  readonly lastOpsHash: string | null;
  readonly lastError: EngineErrorInfo | null;
  /** Internal bridge methods — only called by the EngineClient event bridge. */
  _setStatus: (status: EngineStatus, engineVersion?: string) => void;
  _applyView: (view: ProjectView, opsHash?: string | null) => void;
  _applyPatch: (patch: EnginePatchResult) => void;
  _setError: (error: EngineErrorInfo | null) => void;
  _reset: () => void;
}

/**
 * Read-only Zustand projection of the Rust/WASM engine state.
 * Rust owns the source of truth (ADR-0003); UI components only read via selectors.
 */
export const useProjectStore = create<ProjectProjectionState>((set) => ({
  status: "idle",
  engineVersion: null,
  view: null,
  lastOpsHash: null,
  lastError: null,
  _setStatus: (status, engineVersion) =>
    set((state) => ({
      status,
      engineVersion: engineVersion ?? state.engineVersion,
    })),
  _applyView: (view, opsHash = null) =>
    set({
      view,
      lastOpsHash: opsHash,
      lastError: null,
    }),
  _applyPatch: (patch) =>
    set((state) => ({
      view: patch.view,
      lastOpsHash: patch.opsHash ?? state.lastOpsHash,
      lastError: null,
    })),
  _setError: (error) => set({ lastError: error }),
  _reset: () =>
    set({
      status: "idle",
      engineVersion: null,
      view: null,
      lastOpsHash: null,
      lastError: null,
    }),
}));

/** Connects an [`EngineClient`] event stream to [`useProjectStore`]. */
export function connectEngineClient(client: EngineClient): () => void {
  const store = useProjectStore.getState();
  store._setStatus("initializing");

  return client.onEvent((event) => {
    const current = useProjectStore.getState();
    switch (event.event) {
      case "ready":
        current._setStatus("ready", event.version);
        break;
      case "viewUpdated":
        current._applyView(event.view, event.opsHash);
        break;
      case "engineError":
        current._setError({ code: event.code, message: event.message });
        break;
    }
  });
}

const EMPTY_SEQUENCES: readonly SequenceView[] = [];

// Selectors
export const selectEngineStatus = (s: ProjectProjectionState) => s.status;
export const selectEngineVersion = (s: ProjectProjectionState) => s.engineVersion;
export const selectProjectView = (s: ProjectProjectionState) => s.view;
export const selectProjectName = (s: ProjectProjectionState) => s.view?.name ?? null;
export const selectRevision = (s: ProjectProjectionState) => s.view?.revision ?? 0;
export const selectStateHash = (s: ProjectProjectionState) => s.view?.stateHash ?? null;
export const selectSequences = (s: ProjectProjectionState): readonly SequenceView[] =>
  s.view?.sequences ?? EMPTY_SEQUENCES;
export const selectSequenceById =
  (seqId: string) =>
  (s: ProjectProjectionState): SequenceView | undefined =>
    s.view?.sequences.find((seq) => seq.id === seqId);
export const selectCanUndo = (s: ProjectProjectionState) => s.view?.history.canUndo ?? false;
export const selectCanRedo = (s: ProjectProjectionState) => s.view?.history.canRedo ?? false;
export const selectLastError = (s: ProjectProjectionState) => s.lastError;
