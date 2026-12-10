import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { EDITOR_SHORTCUTS } from "./shortcuts.js";

export interface ShortcutSheetProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS = ["Playback", "Timeline", "Edit"] as const;

export function ShortcutSheet({ open, onClose }: ShortcutSheetProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      closeBtnRef.current?.focus();
    }
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close keyboard shortcuts backdrop"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-sheet-title"
        className="relative z-10 w-full max-w-lg bg-surface-2 border border-hairline-strong rounded-lg p-4 flex flex-col gap-4 shadow-xl"
        data-testid="shortcut-sheet-dialog"
      >
        <div className="flex items-center justify-between border-b border-hairline pb-2">
          <h2 id="shortcut-sheet-title" className="text-sm font-semibold text-ink">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
            className="h-7 w-7 rounded-md inline-flex items-center justify-center text-ink-muted hover:bg-surface-3 hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 max-h-[65vh] overflow-y-auto">
          {GROUPS.map((group) => (
            <section key={group} className="flex flex-col gap-1.5">
              <h3 className="text-xs font-medium text-ink-muted">{group}</h3>
              <dl className="divide-y divide-hairline border border-hairline rounded-md bg-surface-1">
                {EDITOR_SHORTCUTS.filter((s) => s.group === group).map((s) => (
                  <div key={s.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                    <dt className="text-ink">{s.label}</dt>
                    <dd>
                      <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-surface-3 border border-hairline text-ink-muted">
                        {s.keys}
                      </kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
