import { Activity, Copy, FolderPlus, Plus, Redo2, Undo2 } from "lucide-react";
import { useCallback, useState } from "react";
import { COPY } from "../content/en.js";
import { getEngineClient } from "../engine/engine-client.js";
import {
  selectCanRedo,
  selectCanUndo,
  selectEngineStatus,
  selectEngineVersion,
  selectLastError,
  selectProjectName,
  selectProjectView,
  selectRevision,
  selectSequences,
  selectStateHash,
  useProjectStore,
} from "../engine/store.js";
import { checkBrowserCapabilities } from "../lib/capabilities.js";
import { buildDiagnosticsBundle } from "../lib/diagnostics.js";
import { Button } from "../ui/Button.js";
import { Panel } from "../ui/Panel.js";
import { ResizableSplitter } from "../ui/ResizableSplit.js";

/**
 * Generates a deterministic-format UUIDv7-compatible ID using `crypto.randomUUID()`
 * with the v7 version nibble set for engine ops.
 */
function mintUuidV7(): string {
  const raw = crypto.randomUUID();
  return `${raw.slice(0, 14)}7${raw.slice(15)}`;
}

/**
 * Main desktop editor shell: top bar, keyboard-resizable 3-column workspace,
 * live `ProjectView` readout, and diagnostics drawer.
 */
export function EditorShell() {
  const status = useProjectStore(selectEngineStatus);
  const engineVersion = useProjectStore(selectEngineVersion);
  const projectName = useProjectStore(selectProjectName);
  const view = useProjectStore(selectProjectView);
  const revision = useProjectStore(selectRevision);
  const stateHash = useProjectStore(selectStateHash);
  const sequences = useProjectStore(selectSequences);
  const canUndo = useProjectStore(selectCanUndo);
  const canRedo = useProjectStore(selectCanRedo);
  const lastError = useProjectStore(selectLastError);

  const [leftWidthPct, setLeftWidthPct] = useState(22);
  const [rightWidthPct, setRightWidthPct] = useState(24);
  const [previewHeightPct, setPreviewHeightPct] = useState(56);
  const [announcement, setAnnouncement] = useState("");
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);

  const capabilities = checkBrowserCapabilities();

  const handleCreateProject = useCallback(async () => {
    const client = getEngineClient();
    const projectId = mintUuidV7();
    await client.createEmpty(projectId, "Untitled Project");
    setAnnouncement("Created in-memory project Untitled Project.");
  }, []);

  const handleAddSequence = useCallback(async () => {
    const client = getEngineClient();
    const seqId = mintUuidV7();
    const trackId = mintUuidV7();
    const gapId = mintUuidV7();
    await client.dispatch([
      {
        op: "create_sequence",
        seq_id: seqId,
        settings: {
          name: `Sequence ${sequences.length + 1}`,
          timebase: { num: 30, den: 1 },
          width: 1920,
          height: 1080,
        },
      },
      {
        op: "add_track",
        seq_id: seqId,
        track_id: trackId,
        kind: "video",
        name: "V1",
        index: 0,
      },
      {
        op: "insert_gap",
        seq_id: seqId,
        track_id: trackId,
        index: 0,
        gap_id: gapId,
        duration: 705_600_000,
      },
    ]);
    setAnnouncement(`Added Sequence ${sequences.length + 1} with track V1.`);
  }, [sequences.length]);

  const handleUndo = useCallback(async () => {
    await getEngineClient().undo();
    setAnnouncement("Undid last edit.");
  }, []);

  const handleRedo = useCallback(async () => {
    await getEngineClient().redo();
    setAnnouncement("Redid edit.");
  }, []);

  const handleCopyDiagnostics = useCallback(async () => {
    const bundle = buildDiagnosticsBundle(useProjectStore.getState());
    try {
      await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
      setCopiedDiag(true);
    } catch {
      setCopiedDiag(false);
    }
  }, []);

  return (
    <div className="h-full bg-canvas text-ink flex flex-col overflow-hidden">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {/* Top Bar */}
      <header className="h-11 shrink-0 bg-surface-1 border-b border-hairline px-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-semibold text-sm tracking-tight text-ink">{COPY.brand.name}</span>
          <span className="text-hairline-strong" aria-hidden="true">
            /
          </span>
          <span className="text-xs text-ink-muted truncate" data-testid="project-name">
            {projectName ?? "No project open"}
          </span>
          {engineVersion !== null && (
            <span
              className="text-xs font-mono text-ink-subtle hidden lg:inline"
              data-testid="engine-version"
            >
              {engineVersion}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            onClick={() => void handleCreateProject()}
            disabled={status !== "ready"}
            data-testid="btn-new-project"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            {COPY.action.newProject}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void handleAddSequence()}
            disabled={view === null}
            data-testid="btn-add-sequence"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {COPY.action.addSequence}
          </Button>
          <Button
            variant="icon"
            aria-label={COPY.action.undo}
            title={COPY.action.undo}
            onClick={() => void handleUndo()}
            disabled={!canUndo}
            data-testid="btn-undo"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            aria-label={COPY.action.redo}
            title={COPY.action.redo}
            onClick={() => void handleRedo()}
            disabled={!canRedo}
            data-testid="btn-redo"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            onClick={() => setShowDiagnostics((prev) => !prev)}
            aria-expanded={showDiagnostics}
            data-testid="btn-diagnostics"
          >
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            Diagnostics
          </Button>
        </div>
      </header>

      {lastError !== null && (
        <div
          role="alert"
          className="bg-surface-2 border-b border-danger px-3 py-1.5 text-xs text-danger flex items-center justify-between"
        >
          <span>
            {lastError.code}: {lastError.message}
          </span>
        </div>
      )}

      {/* Main 3-column workspace */}
      <div className="flex-1 min-h-0 flex p-2 gap-1">
        {/* Left panel: Assets / AI */}
        <Panel
          label="Assets and assistant"
          style={{ width: `${leftWidthPct}%` }}
          className="shrink-0 p-3 gap-3"
        >
          <h2 className="text-xs font-medium text-ink-muted">Assets</h2>
          <p className="text-xs text-ink-subtle">{COPY.empty.assets}</p>
        </Panel>

        <ResizableSplitter
          orientation="vertical"
          label="Resize assets panel"
          value={leftWidthPct}
          min={15}
          max={35}
          onChange={setLeftWidthPct}
        />

        {/* Center column: Preview + Timeline */}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <Panel
            label="Preview"
            style={{ height: `${previewHeightPct}%` }}
            className="shrink-0 p-3 justify-between"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium text-ink-muted">Preview</h2>
              <span className="text-xs font-mono text-ink-subtle">
                {status === "ready" ? COPY.status.engineReady : COPY.status.loadingEngine}
              </span>
            </div>
            <div className="flex-1 flex items-center justify-center border border-hairline rounded-md bg-canvas my-2">
              <span className="text-xs text-ink-subtle">
                {sequences.length > 0
                  ? `${sequences[0]?.name} (${sequences[0]?.width}×${sequences[0]?.height})`
                  : COPY.empty.timeline}
              </span>
            </div>
          </Panel>

          <ResizableSplitter
            orientation="horizontal"
            label="Resize preview and timeline"
            value={previewHeightPct}
            min={30}
            max={75}
            onChange={setPreviewHeightPct}
          />

          <Panel label="Timeline" className="flex-1 p-3 gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-medium text-ink-muted">Timeline</h2>
              <span className="text-xs font-mono text-ink-subtle" data-testid="sequence-count">
                {sequences.length} {sequences.length === 1 ? "sequence" : "sequences"}
              </span>
            </div>
            {sequences.length === 0 ? (
              <p className="text-xs text-ink-subtle">{COPY.empty.timeline}</p>
            ) : (
              <ul className="space-y-1.5 overflow-auto" data-testid="sequence-list">
                {sequences.map((seq) => (
                  <li
                    key={seq.id}
                    className="bg-surface-2 border border-hairline rounded-md px-2.5 py-2 text-xs flex items-center justify-between"
                  >
                    <span className="font-medium text-ink">{seq.name}</span>
                    <span className="font-mono text-ink-muted">
                      {seq.tracks.length} tracks · {seq.duration} ticks
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <ResizableSplitter
          orientation="vertical"
          label="Resize inspector panel"
          value={rightWidthPct}
          min={15}
          max={35}
          onChange={setRightWidthPct}
        />

        {/* Right panel: Inspector / Diagnostics */}
        <Panel
          label="Inspector and diagnostics"
          style={{ width: `${rightWidthPct}%` }}
          className="shrink-0 p-3 gap-3 overflow-auto"
        >
          <h2 className="text-xs font-medium text-ink-muted">Engine state</h2>
          <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
            <dt className="text-ink-subtle">Revision</dt>
            <dd className="font-mono text-ink text-right" data-testid="project-revision">
              {revision}
            </dd>
            <dt className="text-ink-subtle">State hash</dt>
            <dd className="font-mono text-ink-muted text-right truncate" title={stateHash ?? ""}>
              {stateHash ? `${stateHash.slice(0, 18)}…` : "—"}
            </dd>
            <dt className="text-ink-subtle">Isolated</dt>
            <dd className="font-mono text-ink-muted text-right" data-testid="coi-status">
              {String(capabilities.crossOriginIsolated)}
            </dd>
          </dl>

          {showDiagnostics && (
            <div className="border-t border-hairline pt-3 flex flex-col gap-2">
              <h3 className="text-xs font-medium text-ink-muted">Diagnostics</h3>
              <dl className="grid grid-cols-2 gap-y-1 text-xs">
                <dt className="text-ink-subtle">WebAssembly</dt>
                <dd className="font-mono text-right">{String(capabilities.wasm)}</dd>
                <dt className="text-ink-subtle">WebCodecs</dt>
                <dd className="font-mono text-right">{String(capabilities.webCodecs)}</dd>
                <dt className="text-ink-subtle">WebGPU</dt>
                <dd className="font-mono text-right">{String(capabilities.webGpu)}</dd>
                <dt className="text-ink-subtle">crossOriginIsolated</dt>
                <dd className="font-mono text-right">{String(capabilities.crossOriginIsolated)}</dd>
              </dl>
              <Button variant="secondary" onClick={() => void handleCopyDiagnostics()}>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                {copiedDiag ? COPY.action.diagnosticsCopied : COPY.action.copyDiagnostics}
              </Button>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
