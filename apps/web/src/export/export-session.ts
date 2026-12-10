import type { SequenceView } from "@frameforge/schemas";
import { useTaskTrayStore } from "../features/assets/task-tray-store.js";
import { useExportStore } from "../features/editor/export-store.js";
import { WebGpuCompositor } from "../gpu/compositor.js";
import { initWebGpu } from "../gpu/webgpu-init.js";
import type { FsDirHandle } from "../storage/opfs.js";
import { probeExportEncodeSupport } from "./encode-probe.js";
import { runResumableExport } from "./export-runner.js";
import { OpfsExportJobStore } from "./job-state.js";
import { collectSequenceAudioMixClips, ticksToSamples } from "./offline-audio.js";
import { OffscreenExportRenderer } from "./offline-video.js";
import { computeExportFrameCount, getExportPreset } from "./presets.js";
import type { ExportJobRecord, ExportPresetId } from "./types.js";
import { encodeSegmentToMp4 } from "./webcodecs-segment.js";

async function getOpfsRoot(): Promise<FsDirHandle> {
  return (await navigator.storage.getDirectory()) as unknown as FsDirHandle;
}

async function getExportsTmpDir(projectId: string): Promise<FsDirHandle> {
  const root = await getOpfsRoot();
  const projects = await root.getDirectoryHandle("projects", { create: true });
  const proj = await projects.getDirectoryHandle(projectId, { create: true });
  return proj.getDirectoryHandle("exports-tmp", { create: true });
}

/**
 * Checks OPFS for any resumable export jobs for `projectId`.
 */
export async function checkResumableExport(projectId: string): Promise<ExportJobRecord | null> {
  try {
    const store = new OpfsExportJobStore(getOpfsRoot);
    const list = await store.listResumable(projectId);
    return list[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Starts (or resumes) an export for `sequence` and updates `useExportStore` + `useTaskTrayStore`.
 */
export async function startSequenceExport(options: {
  projectId: string;
  sequence: SequenceView;
  presetId: ExportPresetId;
  resume: boolean;
  signal: AbortSignal;
}): Promise<ExportJobRecord> {
  const { projectId, sequence, presetId, resume, signal } = options;
  const exportStore = useExportStore.getState();
  const trayStore = useTaskTrayStore.getState();

  const preset = getExportPreset(presetId);
  const totalFrames = Math.max(1, computeExportFrameCount(sequence.duration, preset.fps));
  const totalSamples = Math.max(0, ticksToSamples(sequence.duration, preset.sampleRate));
  const outputFileName = `${sequence.name.replace(/[^a-zA-Z0-9_-]+/g, "_") || "export"}-${presetId}.mp4`;

  const support = await probeExportEncodeSupport(preset);
  if (
    !support.videoSupported ||
    !support.audioSupported ||
    !support.videoConfig ||
    !support.audioConfig
  ) {
    const msg = support.reason ?? "WebCodecs H.264/AAC encode is not supported.";
    exportStore.setErrorMessage(msg);
    throw new Error(msg);
  }
  const videoConfig = support.videoConfig;
  const audioConfig = support.audioConfig;

  const gpu = await initWebGpu();
  if (!gpu.ok) {
    const msg = "WebGPU is unavailable for offscreen export rendering.";
    exportStore.setErrorMessage(msg);
    throw new Error(msg);
  }

  const canvas = new OffscreenCanvas(preset.width, preset.height);
  const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
  if (!context) {
    throw new Error("Could not acquire WebGPU context on OffscreenCanvas.");
  }
  context.configure({
    device: gpu.device,
    format: gpu.presentationFormat,
    alphaMode: "premultiplied",
  });

  const compositor = new WebGpuCompositor(gpu.device, gpu.presentationFormat);
  const renderer = new OffscreenExportRenderer({
    compositor,
    context,
    canvas,
    width: preset.width,
    height: preset.height,
  });

  const audioClips = await collectSequenceAudioMixClips({
    sequence,
    sampleRate: preset.sampleRate,
    resolveAudio: () => null,
  });

  const jobStore = new OpfsExportJobStore(getOpfsRoot);
  const resumeJob = resume ? (exportStore.resumableJob ?? undefined) : undefined;
  const taskId = `export:${resumeJob?.jobId ?? crypto.randomUUID()}`;
  let lastSegmentBytes: Uint8Array | null = null;

  trayStore.upsertTask({
    id: taskId,
    assetId: sequence.id,
    kind: "export",
    label: `Export ${outputFileName}`,
    progress: 0,
    status: "running",
  });

  try {
    const finalJob = await runResumableExport({
      jobStore,
      projectId,
      sequenceId: sequence.id,
      preset,
      outputFileName,
      totalFrames,
      totalSamples,
      resumeJob,
      signal,
      processSegment: async (seg, job) => {
        const tmpDir = await getExportsTmpDir(projectId);
        const segFileName = `${job.jobId}.seg-${seg.segmentIndex}.mp4`;
        const fileHandle = await tmpDir.getFileHandle(segFileName, { create: true });
        const writable = await fileHandle.createWritable();

        const bytesWritten = await encodeSegmentToMp4({
          sequence,
          preset,
          renderer,
          resolveVideoSource: () => ({
            source: { kind: "solid", rgba: [0.08, 0.1, 0.14, 1] },
            width: preset.width,
            height: preset.height,
          }),
          audioClips,
          startFrame: seg.startFrame,
          endFrame: seg.endFrame,
          startSample: seg.startSample,
          endSample: seg.endSample,
          writable,
          videoConfig,
          audioConfig,
          signal,
        });

        const savedFile = await fileHandle.getFile();
        lastSegmentBytes = new Uint8Array(await savedFile.arrayBuffer());

        return {
          segmentIndex: seg.segmentIndex,
          startFrame: seg.startFrame,
          endFrame: seg.endFrame,
          startSample: seg.startSample,
          endSample: seg.endSample,
          bytesWritten,
          opfsSegmentFile: segFileName,
        };
      },
      onProgress: (job) => {
        exportStore.setActiveJob(job);
        const frac = job.totalFrames > 0 ? job.completedFrames / job.totalFrames : 0;
        trayStore.updateProgress(taskId, frac);
      },
    });

    if (finalJob.status === "done") {
      if (lastSegmentBytes) {
        const copy = new Uint8Array(lastSegmentBytes);
        const blob = new Blob([copy.buffer], { type: "video/mp4" });
        exportStore.setDownloadUrl(URL.createObjectURL(blob));
      }
      exportStore.setResumableJob(null);
      exportStore.setErrorMessage(null);
      trayStore.completeTask(taskId);
    } else if (finalJob.status === "canceled") {
      trayStore.cancelTask(taskId);
    }
    return finalJob;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    exportStore.setErrorMessage(msg);
    trayStore.failTask(taskId, msg);
    throw err;
  } finally {
    compositor.destroy();
  }
}
