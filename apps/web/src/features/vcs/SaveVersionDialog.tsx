import { useEffect, useState } from "react";
import { COPY } from "../../content/en.js";

export interface SaveVersionDialogProps {
  open: boolean;
  isSaving?: boolean;
  error?: string | null;
  onClose: () => void;
  onSave: (message: string) => void | Promise<void>;
}

const MAX_MESSAGE_LEN = 2000;

export function SaveVersionDialog({
  open,
  isSaving = false,
  error = null,
  onClose,
  onSave,
}: SaveVersionDialogProps) {
  const [message, setMessage] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setMessage("");
      setValidationError(null);
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      setValidationError("Describe what changed before saving.");
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LEN) {
      setValidationError(`Message must be ${MAX_MESSAGE_LEN} characters or fewer.`);
      return;
    }
    setValidationError(null);
    void onSave(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg-canvas/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-version-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-lg border border-border-default bg-bg-surface p-5 shadow-lg"
      >
        <h2 id="save-version-title" className="text-base font-semibold text-text-primary">
          {COPY.action.saveVersion}
        </h2>
        <p className="mt-1 text-xs text-text-secondary">
          Describe what changed so you can find it later.
        </p>

        <label htmlFor="save-version-message" className="sr-only">
          Version message
        </label>
        <textarea
          id="save-version-message"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Tighten the intro"
          disabled={isSaving}
          className="mt-3 w-full rounded border border-border-default bg-bg-elevated px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
        />

        {(validationError ?? error) && (
          <p className="mt-2 text-xs text-status-error" role="alert">
            {validationError ?? error}
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="rounded border border-border-default px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-elevated"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded bg-accent px-3 py-1.5 text-xs font-medium text-bg-canvas hover:opacity-90 disabled:opacity-50"
          >
            {isSaving ? COPY.status.saving : COPY.action.saveVersion}
          </button>
        </div>
      </form>
    </div>
  );
}
