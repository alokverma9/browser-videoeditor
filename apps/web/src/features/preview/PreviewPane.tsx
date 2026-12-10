import type { SequenceView } from "@frameforge/schemas";
import { AlertTriangle, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useRef } from "react";
import { formatTickTimecode } from "../../audio/mixer-core.js";
import { COPY } from "../../content/en.js";
import { WebGpuCompositor } from "../../gpu/compositor.js";
import { initWebGpu } from "../../gpu/webgpu-init.js";
import { Button } from "../../ui/Button.js";
import { getPlaybackController } from "./playback-controller.js";
import { usePlaybackStore } from "./playback-store.js";

export interface PreviewPaneProps {
  sequence: SequenceView | null;
}

/**
 * Center-top WebGPU video preview canvas + transport bar (Play/Pause, frame step, J/K/L rate, timecode).
 */
export function PreviewPane({ sequence }: PreviewPaneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadTick = usePlaybackStore((s) => s.playheadTick);
  const playing = usePlaybackStore((s) => s.playing);
  const playbackRate = usePlaybackStore((s) => s.playbackRate);
  const gpuStatus = usePlaybackStore((s) => s.gpuStatus);
  const gpuError = usePlaybackStore((s) => s.gpuError);
  const metrics = usePlaybackStore((s) => s.metrics);

  useEffect(() => {
    const controller = getPlaybackController();
    controller.setSequence(sequence);
  }, [sequence]);

  useEffect(() => {
    let cancelled = false;
    let compositor: WebGpuCompositor | null = null;
    let device: GPUDevice | null = null;
    let canvasCtx: GPUCanvasContext | null = null;
    const controller = getPlaybackController();

    void (async () => {
      const gpu = await initWebGpu(undefined, (reason) => {
        usePlaybackStore.getState().setGpuStatus("unavailable", reason);
      });
      if (cancelled) {
        if (gpu.ok) gpu.device.destroy();
        return;
      }
      if (!gpu.ok) {
        usePlaybackStore.getState().setGpuStatus("unavailable", gpu.reason);
        return;
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("webgpu") ?? null;
      if (!ctx) {
        usePlaybackStore
          .getState()
          .setGpuStatus("unavailable", "Failed to acquire WebGPU canvas context.");
        gpu.device.destroy();
        return;
      }

      ctx.configure({
        device: gpu.device,
        format: gpu.presentationFormat,
        alphaMode: "premultiplied",
      });

      device = gpu.device;
      canvasCtx = ctx;
      compositor = new WebGpuCompositor(gpu.device, gpu.presentationFormat);
      usePlaybackStore.getState().setGpuStatus("ready", null);
      controller.attachCompositor(compositor, ctx);
    })();

    return () => {
      cancelled = true;
      controller.attachCompositor(null, null);
      compositor?.destroy();
      canvasCtx?.unconfigure();
      device?.destroy();
    };
  }, []);

  const fpsNum = sequence?.timebase.num ?? 30;
  const fpsDen = sequence?.timebase.den ?? 1;
  const timecode = formatTickTimecode(playheadTick, fpsNum, fpsDen);

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      <div className="flex-1 min-h-0 bg-canvas border border-hairline rounded-md flex items-center justify-center overflow-hidden relative">
        {gpuStatus === "unavailable" ? (
          <div
            className="p-4 max-w-sm text-center flex flex-col items-center gap-2"
            role="alert"
            data-testid="gpu-unavailable-banner"
          >
            <AlertTriangle className="h-5 w-5 text-warning" aria-hidden="true" />
            <p className="text-xs text-ink">{COPY.errors.gpuUnavailable}</p>
            {gpuError && <p className="text-[11px] font-mono text-ink-subtle">{gpuError}</p>}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            width={sequence?.width ?? 1280}
            height={sequence?.height ?? 720}
            className="max-w-full max-h-full object-contain bg-canvas"
            aria-label="Video preview canvas"
            data-testid="preview-canvas"
          />
        )}
      </div>

      {/* Transport bar */}
      <div className="h-9 shrink-0 flex items-center justify-between gap-3 px-2 bg-surface-2 border border-hairline rounded-md">
        <div className="flex items-center gap-2">
          <span
            className="font-mono text-xs tabular-nums text-playhead font-medium"
            data-testid="preview-timecode"
          >
            {timecode}
          </span>
          {playing && playbackRate !== 1 && (
            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-surface-3 text-ink-muted">
              {playbackRate}x
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className="h-7 px-2"
            onClick={() => getPlaybackController().stepFrames(-1)}
            aria-label="Step backward 1 frame"
            title="Step backward (Left Arrow)"
          >
            <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="primary"
            className="h-7 px-2.5"
            onClick={() => void getPlaybackController().togglePlay()}
            aria-label={playing ? "Pause" : "Play"}
            aria-pressed={playing}
            title="Play/Pause (Space)"
            data-testid="btn-play-pause"
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </Button>
          <Button
            variant="ghost"
            className="h-7 px-2"
            onClick={() => getPlaybackController().stepFrames(1)}
            aria-label="Step forward 1 frame"
            title="Step forward (Right Arrow)"
          >
            <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-ink-subtle tabular-nums">
          <span>{metrics.fps} fps</span>
          {metrics.droppedFrames > 0 && (
            <span className="text-warning">{metrics.droppedFrames} dropped</span>
          )}
        </div>
      </div>
    </div>
  );
}
