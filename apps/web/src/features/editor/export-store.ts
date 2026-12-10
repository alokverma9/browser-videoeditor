import { create } from "zustand";
import type { ExportJobRecord, ExportPresetId } from "../../export/types.js";

export interface ExportUiState {
  open: boolean;
  presetId: ExportPresetId;
  activeJob: ExportJobRecord | null;
  resumableJob: ExportJobRecord | null;
  downloadUrl: string | null;
  errorMessage: string | null;
  setOpen: (open: boolean) => void;
  setPresetId: (presetId: ExportPresetId) => void;
  setActiveJob: (job: ExportJobRecord | null) => void;
  setResumableJob: (job: ExportJobRecord | null) => void;
  setDownloadUrl: (url: string | null) => void;
  setErrorMessage: (message: string | null) => void;
  reset: () => void;
}

export const useExportStore = create<ExportUiState>((set, get) => ({
  open: false,
  presetId: "1080p",
  activeJob: null,
  resumableJob: null,
  downloadUrl: null,
  errorMessage: null,
  setOpen: (open) => set({ open }),
  setPresetId: (presetId) => set({ presetId }),
  setActiveJob: (activeJob) => set({ activeJob }),
  setResumableJob: (resumableJob) => set({ resumableJob }),
  setDownloadUrl: (downloadUrl) => {
    const prev = get().downloadUrl;
    if (prev && prev !== downloadUrl) {
      URL.revokeObjectURL(prev);
    }
    set({ downloadUrl });
  },
  setErrorMessage: (errorMessage) => set({ errorMessage }),
  reset: () => {
    const prev = get().downloadUrl;
    if (prev) URL.revokeObjectURL(prev);
    set({
      activeJob: null,
      resumableJob: null,
      downloadUrl: null,
      errorMessage: null,
    });
  },
}));
