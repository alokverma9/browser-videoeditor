import type { UserMediaError } from "../media/codec-probe.js";
import { Button } from "./Button.js";

export interface UnsupportedCodecBannerProps {
  error: UserMediaError;
  onDismiss?: () => void;
  onChooseAnother?: () => void;
}

/**
 * Accessible banner for unsupported-codec and media-import errors (P5-T04).
 * Uses CONTENT.md §7 copy and DESIGN_SYSTEM tokens.
 */
export function UnsupportedCodecBanner({
  error,
  onDismiss,
  onChooseAnother,
}: UnsupportedCodecBannerProps) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-danger/40 bg-danger/15 p-3 text-sm text-text"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <p className="font-medium text-text">{error.message}</p>
          <p className="text-xs text-text-muted">{error.whatToDo}</p>
        </div>
        {onDismiss ? (
          <Button variant="ghost" onClick={onDismiss} aria-label="Dismiss media error">
            Dismiss
          </Button>
        ) : null}
      </div>
      {onChooseAnother ? (
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={onChooseAnother}>
            {error.action}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
