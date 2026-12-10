import { COPY } from "../content/en.js";
import type { AutosaveSnapshot } from "../storage/autosave.js";
import { Button } from "./Button.js";

export interface StorageStatusChipProps {
  autosave: AutosaveSnapshot;
  onBackupNow?: () => void;
}

function formatSavedTime(lastSavedAt: number | null): string {
  if (!lastSavedAt) return COPY.status.savedLocal;
  const seconds = Math.max(0, Math.floor((Date.now() - lastSavedAt) / 1000));
  const label = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`;
  return COPY.status.saved.replace("{time}", label);
}

/**
 * Compact status chip for autosave state plus an escalation banner on write failures.
 */
export function StorageStatusChip({ autosave, onBackupNow }: StorageStatusChipProps) {
  const label =
    autosave.state === "saving"
      ? COPY.status.saving
      : autosave.state === "error"
        ? "Save failed"
        : formatSavedTime(autosave.lastSavedAt);

  return (
    <div className="flex items-center gap-2">
      <span
        data-testid="autosave-chip"
        className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-ink-muted"
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${
            autosave.state === "error"
              ? "bg-danger"
              : autosave.state === "saving"
                ? "bg-warning"
                : "bg-success"
          }`}
        />
        {label}
      </span>

      {autosave.state === "error" && (
        <div
          role="alert"
          data-testid="storage-write-banner"
          className="flex items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-1 text-xs text-ink"
        >
          <span>{COPY.errors.storageWrite}</span>
          {onBackupNow && (
            <Button variant="secondary" onClick={onBackupNow}>
              Back up now
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
