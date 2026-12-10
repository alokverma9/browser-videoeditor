import { useState } from "react";
import { COPY } from "../content/en.js";
import { Button } from "../ui/Button.js";

export interface ReadOnlyBannerProps {
  onTakeOver: () => Promise<void> | void;
}

/**
 * Banner shown when another tab holds the project's exclusive Web Lock.
 * Includes an explicit confirmation step before taking over write ownership.
 */
export function ReadOnlyBanner({ onTakeOver }: ReadOnlyBannerProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onTakeOver();
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      data-testid="readonly-banner"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface-2 px-4 py-2 text-xs text-ink-muted"
    >
      <span>{COPY.status.readOnly}</span>
      {!confirming ? (
        <Button
          variant="secondary"
          data-testid="takeover-button"
          onClick={() => setConfirming(true)}
        >
          {COPY.status.takeOver}
        </Button>
      ) : (
        <div role="dialog" aria-label={COPY.dlg.takeOver.title} className="flex items-center gap-2">
          <span className="text-ink">{COPY.dlg.takeOver.body}</span>
          <Button
            variant="primary"
            disabled={busy}
            data-testid="takeover-confirm"
            onClick={() => {
              void handleConfirm();
            }}
          >
            {COPY.status.takeOver}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
