import { Download, Film, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { COPY } from "../../content/en.js";
import { type ExportEncodeSupport, probeExportEncodeSupport } from "../../export/encode-probe.js";
import { EXPORT_PRESETS, getExportPreset } from "../../export/presets.js";
import type { ExportPresetId } from "../../export/types.js";
import { Button } from "../../ui/Button.js";
import { useExportStore } from "./export-store.js";

const PRESET_ORDER: readonly ExportPresetId[] = ["1080p", "720p", "9:16"];

export interface ExportDialogProps {
  hasSequence: boolean;
  onStartExport: (presetId: ExportPresetId, resume: boolean) => void;
  onCancelExport: () => void;
}

export function ExportDialog({ hasSequence, onStartExport, onCancelExport }: ExportDialogProps) {
  const open = useExportStore((s) => s.open);
  const presetId = useExportStore((s) => s.presetId);
  const activeJob = useExportStore((s) => s.activeJob);
  const resumableJob = useExportStore((s) => s.resumableJob);
  const downloadUrl = useExportStore((s) => s.downloadUrl);
  const errorMessage = useExportStore((s) => s.errorMessage);
  const setOpen = useExportStore((s) => s.setOpen);
  const setPresetId = useExportStore((s) => s.setPresetId);
  const setResumableJob = useExportStore((s) => s.setResumableJob);
  const setErrorMessage = useExportStore((s) => s.setErrorMessage);

  const [encodeSupport, setEncodeSupport] = useState<ExportEncodeSupport | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void probeExportEncodeSupport(getExportPreset(presetId)).then((res) => {
      if (!cancelled) setEncodeSupport(res);
    });
    return () => {
      cancelled = true;
    };
  }, [open, presetId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && activeJob?.status !== "running" && activeJob?.status !== "queued") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, activeJob?.status, setOpen]);

  if (!open) return null;

  const isRunning = activeJob?.status === "running" || activeJob?.status === "queued";
  const isDone = activeJob?.status === "done";
  const isFailed = activeJob?.status === "failed" || errorMessage !== null;

  const totalFrames = activeJob?.totalFrames ?? resumableJob?.totalFrames ?? 0;
  const completedFrames = activeJob?.completedFrames ?? resumableJob?.completedFrames ?? 0;
  const percent =
    totalFrames > 0 ? Math.min(100, Math.round((completedFrames / totalFrames) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-0/80 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        data-testid="export-dialog"
        className="w-full max-w-md rounded-lg border border-border bg-surface-1 p-4 shadow-xl text-text flex flex-col gap-4"
      >
        <div className="flex items-center justify-between border-b border-border pb-2">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 id="export-dialog-title" className="text-sm font-semibold">
              {COPY.action.export}
            </h2>
          </div>
          <Button
            variant="icon"
            aria-label="Close export dialog"
            disabled={isRunning}
            onClick={() => setOpen(false)}
            data-testid="btn-close-export"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Preset selector */}
        <fieldset className="flex flex-col gap-2" disabled={isRunning}>
          <legend className="text-xs font-medium text-text-muted">Export preset</legend>
          <div className="grid grid-cols-1 gap-2">
            {PRESET_ORDER.map((id) => {
              const preset = EXPORT_PRESETS[id];
              const selected = presetId === id;
              return (
                <label
                  key={id}
                  className={`flex items-center justify-between rounded border px-3 py-2 text-xs cursor-pointer ${
                    selected
                      ? "border-accent bg-accent/10 text-text"
                      : "border-border bg-surface-2 text-text-muted hover:text-text"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="export-preset"
                      value={id}
                      checked={selected}
                      onChange={() => setPresetId(id)}
                      data-testid={`preset-${id}`}
                    />
                    <span className="font-medium text-text">{preset.label}</span>
                  </span>
                  <span className="font-mono text-[11px]">
                    {preset.width}×{preset.height} · {preset.fps}fps
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {/* Capability warning */}
        {encodeSupport && (!encodeSupport.videoSupported || !encodeSupport.audioSupported) && (
          <div
            role="status"
            data-testid="export-codec-warning"
            className="rounded border border-warning/40 bg-warning/10 p-2 text-xs text-warning"
          >
            {encodeSupport.reason}
          </div>
        )}

        {/* Resumable / Error state */}
        {(resumableJob || isFailed) && !isRunning && !isDone && (
          <div
            role="alert"
            data-testid="export-error-banner"
            className="rounded border border-danger/40 bg-danger/10 p-3 text-xs text-danger flex flex-col gap-2"
          >
            <p className="font-medium">
              {COPY.errors.exportFailed.replace("{percent}", String(percent))}
            </p>
            {errorMessage && <p className="text-text-muted">{errorMessage}</p>}
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                onClick={() => onStartExport(presetId, true)}
                disabled={!hasSequence}
                data-testid="btn-resume-export"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {COPY.toast.exportResume}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setResumableJob(null);
                  setErrorMessage(null);
                  onStartExport(presetId, false);
                }}
                disabled={!hasSequence}
                data-testid="btn-restart-export"
              >
                {COPY.toast.exportStartOver}
              </Button>
            </div>
          </div>
        )}

        {/* Running progress */}
        {isRunning && (
          <div className="flex flex-col gap-2" data-testid="export-progress">
            <div className="flex items-center justify-between text-xs">
              <span className="text-text-muted">Rendering & encoding MP4…</span>
              <span className="font-mono">{percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Export progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 w-full overflow-hidden rounded bg-surface-0"
            >
              <div className="h-full bg-accent transition-all" style={{ width: `${percent}%` }} />
            </div>
          </div>
        )}

        {/* Done state */}
        {isDone && (
          <div
            role="status"
            data-testid="export-done-banner"
            className="rounded border border-accent/40 bg-accent/10 p-3 text-xs text-text flex items-center justify-between"
          >
            <span>{COPY.toast.exportDone}</span>
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={activeJob?.outputFileName ?? "frameforge-export.mp4"}
                className="inline-flex items-center gap-1 font-medium text-accent underline"
                data-testid="link-export-download"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {COPY.toast.exportShowFile}
              </a>
            )}
          </div>
        )}

        {/* Footer actions */}
        <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
          {isRunning ? (
            <Button variant="secondary" onClick={onCancelExport} data-testid="btn-cancel-export">
              Cancel
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Close
              </Button>
              <Button
                variant="primary"
                disabled={!hasSequence}
                onClick={() => onStartExport(presetId, false)}
                data-testid="btn-start-export"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {COPY.action.export}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
