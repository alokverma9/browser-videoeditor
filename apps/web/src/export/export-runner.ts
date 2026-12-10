import {
  createExportJob,
  type ExportJobStore,
  ExportStateError,
  transitionExportJob,
} from "./job-state.js";
import type { ExportJobRecord, ExportPreset, ExportSegmentCheckpoint } from "./types.js";

export interface ExportLockHandle {
  wakeLockAcquired: boolean;
  webLockAcquired: boolean;
  release: () => Promise<void>;
}

/**
 * Acquires an exclusive Web Lock (`ff:export:<projectId>`) and a Screen Wake Lock
 * (best-effort) for the duration of an export run.
 */
export async function acquireExportLocks(
  projectId: string,
  signal?: AbortSignal,
): Promise<ExportLockHandle> {
  let wakeLockAcquired = false;
  let webLockAcquired = false;
  let wakeSentinel: { release: () => Promise<void> } | null = null;
  let releaseWebLock: (() => void) | null = null;

  // Best-effort Wake Lock
  try {
    const nav = globalThis.navigator as Navigator & {
      wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> };
    };
    if (nav?.wakeLock && typeof nav.wakeLock.request === "function") {
      wakeSentinel = await nav.wakeLock.request("screen");
      wakeLockAcquired = true;
    }
  } catch {
    wakeLockAcquired = false;
  }

  // Exclusive Web Lock held until release() is called
  if (typeof globalThis.navigator !== "undefined" && navigator.locks) {
    await new Promise<void>((resolveReady, rejectReady) => {
      let settled = false;
      void navigator.locks
        .request(
          `ff:export:${projectId}`,
          { mode: "exclusive", ifAvailable: true },
          async (lock) => {
            if (!lock) {
              if (!settled) {
                settled = true;
                rejectReady(
                  new ExportStateError(
                    "E_EXPORT_LOCKED",
                    "Another export is already running for this project.",
                  ),
                );
              }
              return;
            }
            webLockAcquired = true;
            if (!settled) {
              settled = true;
              resolveReady();
            }
            await new Promise<void>((resolveRelease) => {
              releaseWebLock = resolveRelease;
              if (signal?.aborted) {
                resolveRelease();
              } else {
                signal?.addEventListener("abort", () => resolveRelease(), { once: true });
              }
            });
          },
        )
        .catch((err) => {
          if (!settled) {
            settled = true;
            rejectReady(err);
          }
        });
    });
  }

  return {
    wakeLockAcquired,
    webLockAcquired,
    release: async () => {
      releaseWebLock?.();
      releaseWebLock = null;
      if (wakeSentinel) {
        try {
          await wakeSentinel.release();
        } catch {
          // Ignore wake lock release errors
        }
        wakeSentinel = null;
      }
    },
  };
}

export interface SegmentRange {
  segmentIndex: number;
  startFrame: number;
  endFrame: number;
  startSample: number;
  endSample: number;
}

/**
 * Partitions `[0, totalFrames)` into GOP-aligned segments for checkpointed resume.
 */
export function planExportSegments(options: {
  totalFrames: number;
  totalSamples: number;
  preset: ExportPreset;
}): SegmentRange[] {
  const { totalFrames, totalSamples, preset } = options;
  if (totalFrames <= 0) return [];
  const framesPerSegment = Math.max(1, Math.round(preset.fps * preset.keyframeIntervalSec));
  const segments: SegmentRange[] = [];
  let segmentIndex = 0;

  for (let startFrame = 0; startFrame < totalFrames; startFrame += framesPerSegment) {
    const endFrame = Math.min(totalFrames, startFrame + framesPerSegment);
    const startSample = Math.floor((startFrame * totalSamples) / totalFrames);
    const endSample =
      endFrame === totalFrames ? totalSamples : Math.floor((endFrame * totalSamples) / totalFrames);
    segments.push({
      segmentIndex,
      startFrame,
      endFrame,
      startSample,
      endSample,
    });
    segmentIndex += 1;
  }

  return segments;
}

export interface RunResumableExportOptions {
  jobStore: ExportJobStore;
  projectId: string;
  sequenceId: string;
  preset: ExportPreset;
  outputFileName: string;
  totalFrames: number;
  totalSamples: number;
  /** Existing job to resume (if resuming after reload/pause/failure). */
  resumeJob?: ExportJobRecord | undefined;
  signal?: AbortSignal | undefined;
  /** Renders, encodes, and muxes a single GOP-aligned segment. */
  processSegment: (segment: SegmentRange, job: ExportJobRecord) => Promise<ExportSegmentCheckpoint>;
  onProgress?: ((job: ExportJobRecord) => void) | undefined;
}

/**
 * Executes a checkpointed, resumable, cancelable export under Wake Lock + Web Lock.
 * Persists `ExportJobRecord` after every segment so a tab reload can resume from
 * `nextSegmentIndex` without re-rendering completed segments.
 */
export async function runResumableExport(
  options: RunResumableExportOptions,
): Promise<ExportJobRecord> {
  const {
    jobStore,
    projectId,
    sequenceId,
    preset,
    outputFileName,
    totalFrames,
    totalSamples,
    resumeJob,
    signal,
    processSegment,
    onProgress,
  } = options;

  const lock = await acquireExportLocks(projectId, signal);
  let job: ExportJobRecord =
    resumeJob ??
    createExportJob({
      jobId: crypto.randomUUID(),
      projectId,
      sequenceId,
      presetId: preset.id,
      outputFileName,
      totalFrames,
      totalSamples,
    });

  try {
    if (job.status === "queued") {
      job = transitionExportJob(job, { type: "START" });
    } else if (job.status === "paused" || job.status === "failed") {
      job = transitionExportJob(job, { type: "RESUME" });
    }
    await jobStore.save(job);
    onProgress?.(job);

    const segments = planExportSegments({ totalFrames, totalSamples, preset });
    for (let i = job.nextSegmentIndex; i < segments.length; i++) {
      if (signal?.aborted) {
        job = transitionExportJob(job, { type: "CANCEL" });
        await jobStore.save(job);
        onProgress?.(job);
        return job;
      }

      const segment = segments[i];
      if (!segment) continue;

      const checkpoint = await processSegment(segment, job);
      job = transitionExportJob(job, { type: "CHECKPOINT", checkpoint });
      await jobStore.save(job);
      onProgress?.(job);
    }

    job = transitionExportJob(job, { type: "COMPLETE" });
    await jobStore.save(job);
    onProgress?.(job);
    return job;
  } catch (err) {
    if (signal?.aborted) {
      job = transitionExportJob(job, { type: "CANCEL" });
      await jobStore.save(job);
      onProgress?.(job);
      return job;
    }
    const code = err instanceof ExportStateError ? err.code : "E_EXPORT_FAILED";
    const message = err instanceof Error ? err.message : String(err);
    if (job.status === "running" || job.status === "queued") {
      job = transitionExportJob(job, {
        type: "FAIL",
        errorCode: code,
        errorMessage: message,
      });
      await jobStore.save(job);
      onProgress?.(job);
    }
    throw err;
  } finally {
    await lock.release();
  }
}
