import { create } from "zustand";

export interface VcsCommitSummary {
  hash: string;
  parents: string[];
  snapshotHash: string;
  opsHash: string;
  message: string;
  author: string;
  committedAt: number;
}

export interface DiffChangeItem {
  kind: string;
  item_id?: string;
  track_id?: string;
  sequence_id?: string;
  name?: string;
  fields?: string[];
  old_duration?: number;
  new_duration?: number;
}

export interface DiffGroupItem {
  category: string;
  track_id?: string | null;
  count: number;
  summary: string;
}

export interface DiffSummaryView {
  total_changes: number;
  changes: DiffChangeItem[];
  groups: DiffGroupItem[];
}

export interface RestoreUndoBanner {
  restoredCommitHash: string;
  restoredLabel: string;
  previousSnapshotJson: string;
}

interface VcsState {
  commits: VcsCommitSummary[];
  headCommitHash: string | null;
  selectedCommitHash: string | null;
  selectedDiff: DiffSummaryView | null;
  saveDialogOpen: boolean;
  historyOpen: boolean;
  toastMessage: string | null;
  restoreUndo: RestoreUndoBanner | null;
  isSaving: boolean;
  error: string | null;
  setCommits: (commits: VcsCommitSummary[], headCommitHash: string | null) => void;
  addCommit: (commit: VcsCommitSummary) => void;
  selectCommit: (hash: string | null, diff: DiffSummaryView | null) => void;
  setSaveDialogOpen: (open: boolean) => void;
  setHistoryOpen: (open: boolean) => void;
  setSaving: (saving: boolean) => void;
  setError: (error: string | null) => void;
  showSavedToast: () => void;
  showRestoredToast: (banner: RestoreUndoBanner) => void;
  clearToast: () => void;
  reset: () => void;
}

export const useVcsStore = create<VcsState>((set) => ({
  commits: [],
  headCommitHash: null,
  selectedCommitHash: null,
  selectedDiff: null,
  saveDialogOpen: false,
  historyOpen: false,
  toastMessage: null,
  restoreUndo: null,
  isSaving: false,
  error: null,

  setCommits: (commits, headCommitHash) =>
    set({
      commits: [...commits].sort((a, b) => b.committedAt - a.committedAt),
      headCommitHash,
    }),

  addCommit: (commit) =>
    set((state) => ({
      commits: [commit, ...state.commits.filter((c) => c.hash !== commit.hash)],
      headCommitHash: commit.hash,
      selectedCommitHash: commit.hash,
    })),

  selectCommit: (hash, diff) =>
    set({
      selectedCommitHash: hash,
      selectedDiff: diff,
    }),

  setSaveDialogOpen: (open) => set({ saveDialogOpen: open, error: null }),

  setHistoryOpen: (open) => set({ historyOpen: open }),

  setSaving: (isSaving) => set({ isSaving }),

  setError: (error) => set({ error }),

  showSavedToast: () =>
    set({
      toastMessage: "Version saved.",
      restoreUndo: null,
    }),

  showRestoredToast: (banner) =>
    set({
      toastMessage: `Restored “${banner.restoredLabel}”.`,
      restoreUndo: banner,
      headCommitHash: banner.restoredCommitHash,
    }),

  clearToast: () => set({ toastMessage: null, restoreUndo: null }),

  reset: () =>
    set({
      commits: [],
      headCommitHash: null,
      selectedCommitHash: null,
      selectedDiff: null,
      saveDialogOpen: false,
      historyOpen: false,
      toastMessage: null,
      restoreUndo: null,
      isSaving: false,
      error: null,
    }),
}));
