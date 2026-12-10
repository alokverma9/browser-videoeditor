import { AlertTriangle, Monitor } from "lucide-react";
import { COPY } from "../content/en.js";
import { Panel } from "../ui/Panel.js";

export interface UnsupportedScreenProps {
  mode: "browser" | "desktop";
  missingFeatures?: string[];
}

/**
 * Full-screen gate for unsupported browsers or narrow/mobile viewports (< 1024px).
 */
export function UnsupportedScreen({ mode, missingFeatures = [] }: UnsupportedScreenProps) {
  const isBrowser = mode === "browser";
  const title = isBrowser ? COPY.unsupported.title : COPY.desktop.title;
  const body = isBrowser ? COPY.unsupported.body : COPY.desktop.body;

  return (
    <main className="min-h-full bg-canvas text-ink flex items-center justify-center p-6">
      <Panel label={title} className="max-w-md w-full p-6 gap-4">
        <div className="flex items-center gap-3">
          {isBrowser ? (
            <AlertTriangle className="h-5 w-5 text-warning shrink-0" aria-hidden="true" />
          ) : (
            <Monitor className="h-5 w-5 text-info shrink-0" aria-hidden="true" />
          )}
          <h1 className="text-base font-semibold text-ink">{title}</h1>
        </div>
        <p className="text-sm text-ink-muted">{body}</p>
        {isBrowser && missingFeatures.length > 0 && (
          <p className="text-xs font-mono text-ink-subtle">Missing: {missingFeatures.join(", ")}</p>
        )}
      </Panel>
    </main>
  );
}
