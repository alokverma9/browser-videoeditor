import { z } from "zod";

export const ExportPresetIdSchema = z.enum(["1080p", "720p", "9:16"]);
export type ExportPresetId = z.infer<typeof ExportPresetIdSchema>;

export const ExportJobStatusSchema = z.enum([
  "queued",
  "running",
  "paused",
  "failed",
  "done",
  "canceled",
]);
export type ExportJobStatus = z.infer<typeof ExportJobStatusSchema>;

export const ExportSegmentCheckpointSchema = z.object({
  segmentIndex: z.number().int().nonnegative(),
  startFrame: z.number().int().nonnegative(),
  endFrame: z.number().int().nonnegative(),
  startSample: z.number().int().nonnegative(),
  endSample: z.number().int().nonnegative(),
  bytesWritten: z.number().int().nonnegative(),
  opfsSegmentFile: z.string().min(1).optional(),
});
export type ExportSegmentCheckpoint = z.infer<typeof ExportSegmentCheckpointSchema>;

export const ExportJobRecordSchema = z.object({
  jobId: z.string().min(1),
  projectId: z.string().min(1),
  sequenceId: z.string().min(1),
  presetId: ExportPresetIdSchema,
  status: ExportJobStatusSchema,
  outputFileName: z.string().min(1),
  totalFrames: z.number().int().nonnegative(),
  completedFrames: z.number().int().nonnegative(),
  totalSamples: z.number().int().nonnegative(),
  completedSamples: z.number().int().nonnegative(),
  nextSegmentIndex: z.number().int().nonnegative(),
  segments: z.array(ExportSegmentCheckpointSchema),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
});
export type ExportJobRecord = z.infer<typeof ExportJobRecordSchema>;

export interface ExportPreset {
  id: ExportPresetId;
  label: string;
  width: number;
  height: number;
  fps: number;
  videoBitrateBps: number;
  audioBitrateBps: number;
  sampleRate: number;
  keyframeIntervalSec: number;
}
