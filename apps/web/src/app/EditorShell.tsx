import {
  Activity,
  Copy,
  Download,
  FolderPlus,
  Keyboard,
  Plus,
  Redo2,
  ShieldAlert,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatTickTimecode } from "../audio/mixer-core.js";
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
import { checkResumableExport, startSequenceExport } from "../export/export-session.js";
import type { ExportPresetId } from "../export/types.js";
import { AssetPanel, type AssetPanelItem } from "../features/assets/AssetPanel.js";
import {
  importMediaFiles,
  loadProjectAssetItems,
} from "../features/assets/asset-import-controller.js";
import { ExportDialog } from "../features/editor/ExportDialog.js";
import { useExportStore } from "../features/editor/export-store.js";
import { InspectorPanel } from "../features/editor/InspectorPanel.js";
import { ShortcutSheet } from "../features/editor/ShortcutSheet.js";
import { handleEditorKeyDown } from "../features/editor/shortcuts.js";
import { PreviewPane } from "../features/preview/PreviewPane.js";
import { getPlaybackController } from "../features/preview/playback-controller.js";
import { usePlaybackStore } from "../features/preview/playback-store.js";
import { TimelinePane } from "../features/timeline/TimelinePane.js";
import {
  buildRemoveItemOps,
  buildSplitAtPlayheadOps,
  buildTrimToPlayheadOps,
  dispatchTimelineOps,
} from "../features/timeline/timeline-ops.js";
import { useTimelineStore } from "../features/timeline/timeline-store.js";
import { checkBrowserCapabilities } from "../lib/capabilities.js";
import { buildDiagnosticsBundle } from "../lib/diagnostics.js";
import type { UserMediaError } from "../media/codec-probe.js";
import type { AutosaveSnapshot } from "../storage/autosave.js";
import type { ProjectRecord } from "../storage/idb.js";
import type { LockMode } from "../storage/lock.js";
import { PersistenceSession } from "../storage/session.js";
import { Button } from "../ui/Button.js";
import { ContextMenu, type ContextMenuItem } from "../ui/ContextMenu.js";
import { Panel } from "../ui/Panel.js";
import { ProjectLibrary } from "../ui/ProjectLibrary.js";
import { ReadOnlyBanner } from "../ui/ReadOnlyBanner.js";
import { ResizableSplitter } from "../ui/ResizableSplit.js";
import { StorageStatusChip } from "../ui/StorageStatusChip.js";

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
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    itemId: string | null;
  } | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [lockMode, setLockMode] = useState<LockMode>("acquiring");
  const [safeMode, setSafeMode] = useState(false);
  const [assetItems, setAssetItems] = useState<AssetPanelItem[]>([]);
  const [assetImportError, setAssetImportError] = useState<UserMediaError | null>(null);
  const [autosave, setAutosave] = useState<AutosaveSnapshot>({
    state: "idle",
    lastSavedAt: null,
    consecutiveFailures: 0,
    lastError: null,
    pendingCount: 0,
  });

  const sessionRef = useRef<PersistenceSession | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (status !== "ready" || sessionRef.current) return;
    const session = new PersistenceSession({
      onProjectsChange: (list) => setProjects(list),
      onActiveProjectChange: (id) => setActiveProjectId(id),
      onLockModeChange: (mode) => setLockMode(mode),
      onAutosaveChange: (snap) => setAutosave(snap),
      onSafeModeChange: (safe) => setSafeMode(safe),
    });
    sessionRef.current = session;
    void session
      .init()
      .catch((err) => {
        setProjectsError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setProjectsLoading(false));

    const handleCleanExit = () => {
      void session.markCleanExit();
    };
    window.addEventListener("pagehide", handleCleanExit);
    window.addEventListener("beforeunload", handleCleanExit);
    return () => {
      window.removeEventListener("pagehide", handleCleanExit);
      window.removeEventListener("beforeunload", handleCleanExit);
    };
  }, [status]);

  const capabilities = checkBrowserCapabilities();

  const refreshAssets = useCallback(async () => {
    const db = sessionRef.current?.getDb();
    if (!db || !activeProjectId) {
      setAssetItems([]);
      return;
    }
    const items = await loadProjectAssetItems(activeProjectId, db);
    setAssetItems(items);
  }, [activeProjectId]);

  useEffect(() => {
    void refreshAssets();
  }, [refreshAssets]);

  const handleImportFiles = useCallback(
    (files: FileList) => {
      const db = sessionRef.current?.getDb();
      if (!db || !activeProjectId) return;
      setAssetImportError(null);
      void importMediaFiles({
        projectId: activeProjectId,
        files,
        db,
        onRefresh: refreshAssets,
        onError: (err) => setAssetImportError(err),
      });
    },
    [activeProjectId, refreshAssets],
  );

  const handleCreateProject = useCallback(
    async (customName?: string) => {
      const projectId = mintUuidV7();
      const name =
        customName ??
        (projects.length === 0 ? "Untitled Project" : `Untitled Project ${projects.length + 1}`);
      if (sessionRef.current) {
        await sessionRef.current.createProject(projectId, name);
      } else {
        await getEngineClient().createEmpty(projectId, name);
      }
      setAnnouncement(`Created project ${name}.`);
    },
    [projects.length],
  );

  const handleAddSequence = useCallback(async () => {
    if (lockMode === "read-only") return;
    const client = getEngineClient();
    const seqId = mintUuidV7();
    const trackId = mintUuidV7();
    const gapId = mintUuidV7();
    const ops = [
      {
        op: "create_sequence" as const,
        seq_id: seqId,
        settings: {
          name: `Sequence ${sequences.length + 1}`,
          timebase: { num: 30, den: 1 },
          width: 1920,
          height: 1080,
        },
      },
      {
        op: "add_track" as const,
        seq_id: seqId,
        track_id: trackId,
        kind: "video" as const,
        name: "V1",
        index: 0,
      },
      {
        op: "insert_gap" as const,
        seq_id: seqId,
        track_id: trackId,
        index: 0,
        gap_id: gapId,
        duration: 705_600_000,
      },
    ];
    const patch = await client.dispatch(ops);
    if (patch.opsHash) {
      sessionRef.current?.recordEdit(ops, patch.opsHash);
    }
    setAnnouncement(`Added Sequence ${sequences.length + 1} with track V1.`);
  }, [lockMode, sequences.length]);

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

  const activeSequence =
    sequences.find((s) => s.id === useTimelineStore.getState().activeSequenceId) ??
    sequences[0] ??
    null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const controller = getPlaybackController();
      const selectedId = useTimelineStore.getState().primarySelectedItemId;
      const playheadTick = usePlaybackStore.getState().playheadTick;
      const readOnly = lockMode === "read-only";

      handleEditorKeyDown(e, {
        onTogglePlay: () => void controller.togglePlay(),
        onShuttleReverse: () => void controller.shuttleReverse(),
        onShuttleStop: () => controller.shuttleStop(),
        onShuttleForward: () => void controller.shuttleForward(),
        onStepFrames: (frames) => controller.stepFrames(frames),
        onSplit: () => {
          if (!activeSequence || !selectedId || readOnly) return;
          const ops = buildSplitAtPlayheadOps(activeSequence, selectedId, playheadTick);
          if (!ops) return;
          const tc = formatTickTimecode(
            playheadTick,
            activeSequence.timebase.num,
            activeSequence.timebase.den,
          );
          void dispatchTimelineOps(ops, `Clip split at ${tc}.`, sessionRef.current);
        },
        onRippleDelete: () => {
          if (!activeSequence || !selectedId || readOnly) return;
          const ops = buildRemoveItemOps(activeSequence, selectedId, "ripple");
          if (ops) {
            void dispatchTimelineOps(ops, "Ripple deleted selected item.", sessionRef.current).then(
              (ok) => {
                if (ok) useTimelineStore.getState().clearSelection();
              },
            );
          }
        },
        onLiftDelete: () => {
          if (!activeSequence || !selectedId || readOnly) return;
          const ops = buildRemoveItemOps(activeSequence, selectedId, "lift");
          if (ops) {
            void dispatchTimelineOps(ops, "Lifted selected item.", sessionRef.current).then(
              (ok) => {
                if (ok) useTimelineStore.getState().clearSelection();
              },
            );
          }
        },
        onTrimStartToPlayhead: () => {
          if (!activeSequence || !selectedId || readOnly) return;
          const ops = buildTrimToPlayheadOps(activeSequence, selectedId, "start", playheadTick);
          if (ops) void dispatchTimelineOps(ops, "Trimmed start to playhead.", sessionRef.current);
        },
        onTrimEndToPlayhead: () => {
          if (!activeSequence || !selectedId || readOnly) return;
          const ops = buildTrimToPlayheadOps(activeSequence, selectedId, "end", playheadTick);
          if (ops) void dispatchTimelineOps(ops, "Trimmed end to playhead.", sessionRef.current);
        },
        onUndo: () => {
          if (canUndo && !readOnly) void handleUndo();
        },
        onRedo: () => {
          if (canRedo && !readOnly) void handleRedo();
        },
        onToggleShortcutSheet: () => setShowShortcuts((prev) => !prev),
        onEscape: () => {
          setShowShortcuts(false);
          setContextMenu(null);
          useTimelineStore.getState().setTransientDrag(null);
        },
      });
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSequence, canRedo, canUndo, handleRedo, handleUndo, lockMode]);

  const contextMenuItems: ContextMenuItem[] = contextMenu
    ? [
        {
          id: "ctx-split",
          label: "Split at playhead",
          shortcut: "S",
          disabled: !activeSequence || !contextMenu.itemId || lockMode === "read-only",
          onSelect: () => {
            if (!activeSequence || !contextMenu.itemId) return;
            const ops = buildSplitAtPlayheadOps(
              activeSequence,
              contextMenu.itemId,
              usePlaybackStore.getState().playheadTick,
            );
            if (ops) void dispatchTimelineOps(ops, "Clip split.", sessionRef.current);
          },
        },
        {
          id: "ctx-ripple-del",
          label: "Ripple delete",
          shortcut: "Delete",
          disabled: !activeSequence || !contextMenu.itemId || lockMode === "read-only",
          onSelect: () => {
            if (!activeSequence || !contextMenu.itemId) return;
            const ops = buildRemoveItemOps(activeSequence, contextMenu.itemId, "ripple");
            if (ops) {
              void dispatchTimelineOps(ops, "Ripple deleted.", sessionRef.current).then((ok) => {
                if (ok) useTimelineStore.getState().clearSelection();
              });
            }
          },
        },
        {
          id: "ctx-undo",
          label: COPY.action.undo,
          shortcut: "Ctrl+Z",
          disabled: !canUndo || lockMode === "read-only",
          onSelect: () => void handleUndo(),
        },
        {
          id: "ctx-redo",
          label: COPY.action.redo,
          shortcut: "Ctrl+Shift+Z",
          disabled: !canRedo || lockMode === "read-only",
          onSelect: () => void handleRedo(),
        },
      ]
    : [];

  return (
    <div className="h-full bg-canvas text-ink flex flex-col overflow-hidden">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {/* Top Bar */}
      <header className="h-11 shrink-0 bg-surface-1 border-b border-hairline px-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="font-semibold text-sm tracking-tight text-ink">{COPY.brand.name}</h1>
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
          <StorageStatusChip autosave={autosave} />
          {safeMode && (
            <span
              data-testid="safe-mode-badge"
              className="inline-flex items-center gap-1 rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning"
            >
              <ShieldAlert className="h-3 w-3" aria-hidden="true" />
              Safe mode
            </span>
          )}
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
            disabled={view === null || lockMode === "read-only"}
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
            disabled={!canUndo || lockMode === "read-only"}
            data-testid="btn-undo"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            aria-label={COPY.action.redo}
            title={COPY.action.redo}
            onClick={() => void handleRedo()}
            disabled={!canRedo || lockMode === "read-only"}
            data-testid="btn-redo"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="icon"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            onClick={() => setShowShortcuts((prev) => !prev)}
            data-testid="btn-shortcuts"
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (activeProjectId) {
                void checkResumableExport(activeProjectId).then((resumable) => {
                  useExportStore.getState().setResumableJob(resumable);
                });
              }
              useExportStore.getState().setOpen(true);
            }}
            disabled={activeSequence === null}
            data-testid="btn-export-video"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {COPY.action.export}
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

      {lockMode === "read-only" && activeProjectId !== null && (
        <ReadOnlyBanner onTakeOver={() => sessionRef.current?.takeOverLock()} />
      )}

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
      <main className="flex-1 min-h-0 flex p-2 gap-1">
        {/* Left panel: Projects & Assets */}
        <Panel
          label="Assets and assistant"
          style={{ width: `${leftWidthPct}%` }}
          className="shrink-0 p-3 gap-4 overflow-y-auto"
        >
          <ProjectLibrary
            projects={projects}
            activeProjectId={activeProjectId}
            loading={projectsLoading}
            error={projectsError}
            onSelect={(id) => void sessionRef.current?.openProject(id)}
            onCreate={(name) => handleCreateProject(name)}
            onRename={(id, newName) => sessionRef.current?.renameProject(id, newName)}
            onDelete={(id) => sessionRef.current?.deleteProject(id)}
          />
          <div className="border-t border-hairline pt-2 flex-1 min-h-0">
            <AssetPanel
              items={assetItems}
              importError={assetImportError}
              onDismissImportError={() => setAssetImportError(null)}
              onImportFiles={
                activeProjectId && lockMode !== "read-only" ? handleImportFiles : undefined
              }
            />
          </div>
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
            className="shrink-0 p-3 gap-2"
          >
            <div className="flex items-center justify-between shrink-0">
              <h2 className="text-xs font-medium text-ink-muted">Preview</h2>
              <span className="text-xs font-mono text-ink-subtle">
                {status === "ready" ? COPY.status.engineReady : COPY.status.loadingEngine}
              </span>
            </div>
            <div className="flex-1 min-h-0">
              <PreviewPane sequence={activeSequence} />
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

          <Panel label="Timeline" className="flex-1 p-3 gap-2 min-h-0">
            <div className="flex items-center justify-between shrink-0">
              <h2 className="text-xs font-medium text-ink-muted">Timeline</h2>
              <span className="text-xs font-mono text-ink-subtle" data-testid="sequence-count">
                {sequences.length} {sequences.length === 1 ? "sequence" : "sequences"}
              </span>
            </div>
            {sequences.length === 0 ? (
              <p className="text-xs text-ink-subtle">{COPY.empty.timeline}</p>
            ) : (
              <div className="flex-1 min-h-0">
                <TimelinePane
                  sequence={activeSequence}
                  assets={view?.assets ?? {}}
                  readOnly={lockMode === "read-only"}
                  session={sessionRef.current}
                  onOpenContextMenu={(pos) => setContextMenu(pos)}
                />
              </div>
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
          <h2 className="text-xs font-medium text-ink-muted">Inspector</h2>
          <InspectorPanel
            sequence={activeSequence}
            readOnly={lockMode === "read-only"}
            session={sessionRef.current}
          />

          <div className="border-t border-hairline pt-3 flex flex-col gap-2">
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
          </div>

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
      </main>

      <ShortcutSheet open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <ExportDialog
        hasSequence={activeSequence !== null}
        onStartExport={(presetId: ExportPresetId, resume: boolean) => {
          if (!activeProjectId || !activeSequence) return;
          exportAbortRef.current?.abort();
          const controller = new AbortController();
          exportAbortRef.current = controller;
          void startSequenceExport({
            projectId: activeProjectId,
            sequence: activeSequence,
            presetId,
            resume,
            signal: controller.signal,
          }).catch(() => {
            // Error state is recorded in useExportStore & TaskTray
          });
        }}
        onCancelExport={() => {
          exportAbortRef.current?.abort();
        }}
      />
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
