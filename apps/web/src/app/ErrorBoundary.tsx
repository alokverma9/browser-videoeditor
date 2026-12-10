import { Component, type ErrorInfo, type ReactNode } from "react";
import { COPY } from "../content/en.js";
import { useProjectStore } from "../engine/store.js";
import { buildDiagnosticsBundle } from "../lib/diagnostics.js";
import { Button } from "../ui/Button.js";
import { Panel } from "../ui/Panel.js";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  copied: boolean;
}

/**
 * Top-level error boundary showing calm recovery actions and diagnostics export.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    copied: false,
  };

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally avoid logging raw stack traces or user data to console in production.
  }

  private handleCopyDiagnostics = async () => {
    const bundle = buildDiagnosticsBundle(useProjectStore.getState());
    try {
      await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
      this.setState({ copied: true });
    } catch {
      this.setState({ copied: false });
    }
  };

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main className="min-h-full bg-canvas text-ink flex items-center justify-center p-6">
        <Panel label="Error recovery" className="max-w-md w-full p-6 gap-4">
          <h1 className="text-lg font-semibold text-ink">{COPY.brand.name}</h1>
          <p className="text-sm text-ink-muted" role="alert">
            {COPY.errors.unknown}
          </p>
          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => window.location.reload()}>
              {COPY.action.reload}
            </Button>
            <Button variant="secondary" onClick={() => void this.handleCopyDiagnostics()}>
              {this.state.copied ? COPY.action.diagnosticsCopied : COPY.action.copyDiagnostics}
            </Button>
          </div>
        </Panel>
      </main>
    );
  }
}
