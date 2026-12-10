import { COPY } from "../../content/en.js";
import type {
  DiffChangeItem,
  DiffSummaryView,
  RestoreUndoBanner,
  VcsCommitSummary,
} from "./vcs-store.js";

export interface HistoryPanelProps {
  commits: VcsCommitSummary[];
  headCommitHash: string | null;
  selectedCommitHash: string | null;
  selectedDiff: DiffSummaryView | null;
  toastMessage: string | null;
  restoreUndo: RestoreUndoBanner | null;
  onSelectCommit: (hash: string) => void;
  onRestoreCommit: (commit: VcsCommitSummary) => void;
  onUndoRestore: () => void;
  onDismissToast: () => void;
  onOpenSaveDialog: () => void;
}

function formatChangeLine(change: DiffChangeItem): string {
  switch (change.kind) {
    case "sequence_added":
      return `Added sequence “${change.name ?? "Untitled"}”`;
    case "sequence_removed":
      return `Removed sequence “${change.name ?? "Untitled"}”`;
    case "track_added":
      return "Added track";
    case "track_removed":
      return "Removed track";
    case "item_added":
      return "Added clip/gap";
    case "item_removed":
      return "Removed clip/gap";
    case "item_moved":
      return "Moved clip/gap";
    case "item_trimmed":
      return "Trimmed clip/gap";
    case "item_property_changed":
      return `Updated ${change.fields?.join(", ") ?? "properties"}`;
    default:
      return change.kind;
  }
}

export function HistoryPanel({
  commits,
  headCommitHash,
  selectedCommitHash,
  selectedDiff,
  toastMessage,
  restoreUndo,
  onSelectCommit,
  onRestoreCommit,
  onUndoRestore,
  onDismissToast,
  onOpenSaveDialog,
}: HistoryPanelProps) {
  const selectedCommit = commits.find((c) => c.hash === selectedCommitHash) ?? null;

  return (
    <section
      aria-label="Version history"
      className="flex h-full flex-col gap-3 rounded border border-border-default bg-bg-surface p-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
          Version history
        </h2>
        <button
          type="button"
          onClick={onOpenSaveDialog}
          className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-bg-canvas hover:opacity-90"
        >
          {COPY.action.saveVersion}
        </button>
      </div>

      {toastMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded border border-border-default bg-bg-elevated px-2.5 py-1.5 text-xs text-text-primary"
        >
          <span>{toastMessage}</span>
          <div className="flex items-center gap-2">
            {restoreUndo && (
              <button
                type="button"
                onClick={onUndoRestore}
                className="font-medium text-accent hover:underline"
              >
                {COPY.action.undo}
              </button>
            )}
            <button
              type="button"
              onClick={onDismissToast}
              aria-label="Dismiss notification"
              className="text-text-muted hover:text-text-primary"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {commits.length === 0 ? (
        <p className="py-6 text-center text-xs text-text-muted">{COPY.empty.history}</p>
      ) : (
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto">
          <ul className="flex flex-col gap-1" aria-label="Saved versions">
            {commits.map((commit) => {
              const isSelected = commit.hash === selectedCommitHash;
              const isHead = commit.hash === headCommitHash;
              return (
                <li key={commit.hash}>
                  <button
                    type="button"
                    onClick={() => onSelectCommit(commit.hash)}
                    className={`w-full rounded border px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? "border-accent bg-bg-elevated text-text-primary"
                        : "border-border-default bg-bg-surface text-text-secondary hover:bg-bg-elevated"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-text-primary">
                        {commit.message}
                      </span>
                      {isHead && (
                        <span className="shrink-0 rounded bg-accent/20 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-text-muted">
                      <span>{commit.author}</span>
                      <span className="font-mono">{commit.hash.slice(7, 15)}</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {selectedCommit && (
            <div className="mt-2 rounded border border-border-default bg-bg-elevated p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-text-primary">Changes</span>
                <button
                  type="button"
                  onClick={() => onRestoreCommit(selectedCommit)}
                  className="rounded border border-border-default px-2 py-1 text-[11px] text-text-primary hover:bg-bg-surface"
                >
                  {COPY.action.restore}
                </button>
              </div>

              {selectedDiff && selectedDiff.total_changes > 0 ? (
                <ul className="mt-2 flex flex-col gap-1 text-[11px] text-text-secondary">
                  {selectedDiff.groups.map((group) => (
                    <li key={`${group.category}-${group.track_id ?? "all"}`}>{group.summary}</li>
                  ))}
                  {selectedDiff.changes.slice(0, 12).map((change, idx) => (
                    <li key={`${change.kind}-${change.item_id ?? idx}`}>
                      {formatChangeLine(change)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[11px] text-text-muted">No structural changes.</p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
