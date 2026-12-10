import type { FsDirHandle } from "../storage/opfs.js";
import {
  type ExportJobRecord,
  ExportJobRecordSchema,
  type ExportJobStatus,
  type ExportPresetId,
  type ExportSegmentCheckpoint,
} from "./types.js";

export class ExportStateError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ExportStateError";
    this.code = code;
  }
}

export type ExportJobEvent =
  | { type: "START" }
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | {
      type: "CHECKPOINT";
      checkpoint: ExportSegmentCheckpoint;
    }
  | { type: "COMPLETE" }
  | { type: "FAIL"; errorCode: string; errorMessage: string }
  | { type: "CANCEL" };

export interface CreateExportJobInput {
  jobId: string;
  projectId: string;
  sequenceId: string;
  presetId: ExportPresetId;
  outputFileName: string;
  totalFrames: number;
  totalSamples: number;
  nowMs?: number;
}

export function createExportJob(input: CreateExportJobInput): ExportJobRecord {
  const now = input.nowMs ?? Date.now();
  return ExportJobRecordSchema.parse({
    jobId: input.jobId,
    projectId: input.projectId,
    sequenceId: input.sequenceId,
    presetId: input.presetId,
    status: "queued",
    outputFileName: input.outputFileName,
    totalFrames: Math.max(0, input.totalFrames),
    completedFrames: 0,
    totalSamples: Math.max(0, input.totalSamples),
    completedSamples: 0,
    nextSegmentIndex: 0,
    segments: [],
    createdAt: now,
    updatedAt: now,
  });
}

const VALID_TRANSITIONS: Record<ExportJobStatus, readonly ExportJobEvent["type"][]> = {
  queued: ["START", "CANCEL", "FAIL"],
  running: ["PAUSE", "CHECKPOINT", "COMPLETE", "FAIL", "CANCEL"],
  paused: ["RESUME", "CANCEL"],
  failed: ["RESUME", "CANCEL"],
  done: [],
  canceled: [],
};

/**
 * Pure state machine transition for export jobs.
 */
export function transitionExportJob(
  job: ExportJobRecord,
  event: ExportJobEvent,
  nowMs = Date.now(),
): ExportJobRecord {
  const allowed = VALID_TRANSITIONS[job.status];
  if (!allowed.includes(event.type)) {
    throw new ExportStateError(
      "E_EXPORT_INVALID_TRANSITION",
      `Cannot apply ${event.type} when export job is ${job.status}`,
    );
  }

  switch (event.type) {
    case "START":
      return {
        ...job,
        status: "running",
        updatedAt: nowMs,
      };
    case "PAUSE":
      return {
        ...job,
        status: "paused",
        updatedAt: nowMs,
      };
    case "RESUME": {
      const next: ExportJobRecord = {
        ...job,
        status: "running",
        updatedAt: nowMs,
      };
      delete next.errorCode;
      delete next.errorMessage;
      return next;
    }
    case "CHECKPOINT": {
      const cp = event.checkpoint;
      if (cp.segmentIndex !== job.nextSegmentIndex) {
        throw new ExportStateError(
          "E_EXPORT_CHECKPOINT_ORDER",
          `Expected segment ${job.nextSegmentIndex}, got ${cp.segmentIndex}`,
        );
      }
      return {
        ...job,
        completedFrames: Math.min(job.totalFrames, Math.max(job.completedFrames, cp.endFrame)),
        completedSamples: Math.min(job.totalSamples, Math.max(job.completedSamples, cp.endSample)),
        nextSegmentIndex: job.nextSegmentIndex + 1,
        segments: [...job.segments, cp],
        updatedAt: nowMs,
      };
    }
    case "COMPLETE":
      return {
        ...job,
        status: "done",
        completedFrames: job.totalFrames,
        completedSamples: job.totalSamples,
        updatedAt: nowMs,
      };
    case "FAIL":
      return {
        ...job,
        status: "failed",
        errorCode: event.errorCode,
        errorMessage: event.errorMessage,
        updatedAt: nowMs,
      };
    case "CANCEL":
      return {
        ...job,
        status: "canceled",
        updatedAt: nowMs,
      };
  }
}

export interface ExportJobStore {
  save(job: ExportJobRecord): Promise<void>;
  load(projectId: string, jobId: string): Promise<ExportJobRecord | null>;
  listResumable(projectId: string): Promise<ExportJobRecord[]>;
  remove(projectId: string, jobId: string): Promise<void>;
}

/**
 * OPFS-backed export job persistence under `projects/<projectId>/exports-tmp/`.
 */
export class OpfsExportJobStore implements ExportJobStore {
  private readonly getRoot: () => Promise<FsDirHandle>;

  constructor(getRoot: () => Promise<FsDirHandle>) {
    this.getRoot = getRoot;
  }

  private async getExportsDir(projectId: string, create: boolean): Promise<FsDirHandle | null> {
    try {
      const root = await this.getRoot();
      const projects = await root.getDirectoryHandle("projects", { create });
      const projectDir = await projects.getDirectoryHandle(projectId, { create });
      return await projectDir.getDirectoryHandle("exports-tmp", { create });
    } catch {
      return null;
    }
  }

  async save(job: ExportJobRecord): Promise<void> {
    const validated = ExportJobRecordSchema.parse(job);
    const dir = await this.getExportsDir(validated.projectId, true);
    if (!dir) {
      throw new ExportStateError("E_STORAGE_WRITE", "Could not open OPFS exports-tmp directory");
    }
    const finalName = `${validated.jobId}.job.json`;
    const tmpName = `.tmp-${validated.jobId}-${crypto.randomUUID()}`;
    const bytes = new TextEncoder().encode(JSON.stringify(validated));
    const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
    const writable = await tmpHandle.createWritable();
    await writable.write(bytes);
    await writable.close();
    if (typeof tmpHandle.move === "function") {
      await tmpHandle.move(dir, finalName);
    } else {
      const finalHandle = await dir.getFileHandle(finalName, { create: true });
      const fw = await finalHandle.createWritable();
      await fw.write(bytes);
      await fw.close();
      await dir.removeEntry(tmpName);
    }
  }

  async load(projectId: string, jobId: string): Promise<ExportJobRecord | null> {
    const dir = await this.getExportsDir(projectId, false);
    if (!dir) return null;
    try {
      const handle = await dir.getFileHandle(`${jobId}.job.json`, { create: false });
      const file = await handle.getFile();
      const text = new TextDecoder().decode(await file.arrayBuffer());
      const parsed: unknown = JSON.parse(text);
      return ExportJobRecordSchema.parse(parsed);
    } catch {
      return null;
    }
  }

  async listResumable(projectId: string): Promise<ExportJobRecord[]> {
    const dir = await this.getExportsDir(projectId, false);
    if (!dir) return [];
    const results: ExportJobRecord[] = [];
    for await (const [name, entry] of dir.entries()) {
      if (entry.kind !== "file" || !name.endsWith(".job.json") || name.startsWith(".tmp-")) {
        continue;
      }
      try {
        const file = await entry.getFile();
        const text = new TextDecoder().decode(await file.arrayBuffer());
        const job = ExportJobRecordSchema.parse(JSON.parse(text));
        if (job.status === "paused" || job.status === "failed" || job.status === "running") {
          results.push(job);
        }
      } catch {
        // Ignore corrupt/incomplete job metadata
      }
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async remove(projectId: string, jobId: string): Promise<void> {
    const dir = await this.getExportsDir(projectId, false);
    if (!dir) return;
    try {
      await dir.removeEntry(`${jobId}.job.json`);
    } catch {
      // Ignore missing entry
    }
  }
}

/**
 * In-memory `ExportJobStore` for unit tests.
 */
export class MemoryExportJobStore implements ExportJobStore {
  private readonly jobs = new Map<string, ExportJobRecord>();

  private key(projectId: string, jobId: string): string {
    return `${projectId}:${jobId}`;
  }

  async save(job: ExportJobRecord): Promise<void> {
    const validated = ExportJobRecordSchema.parse(job);
    this.jobs.set(this.key(validated.projectId, validated.jobId), structuredClone(validated));
  }

  async load(projectId: string, jobId: string): Promise<ExportJobRecord | null> {
    const found = this.jobs.get(this.key(projectId, jobId));
    return found ? structuredClone(found) : null;
  }

  async listResumable(projectId: string): Promise<ExportJobRecord[]> {
    const list: ExportJobRecord[] = [];
    for (const job of this.jobs.values()) {
      if (
        job.projectId === projectId &&
        (job.status === "paused" || job.status === "failed" || job.status === "running")
      ) {
        list.push(structuredClone(job));
      }
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async remove(projectId: string, jobId: string): Promise<void> {
    this.jobs.delete(this.key(projectId, jobId));
  }
}
