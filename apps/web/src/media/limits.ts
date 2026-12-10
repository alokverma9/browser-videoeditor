/**
 * Hard parsing limits for untrusted media containers (P5-T03).
 * Prevents OOM, pathological atom trees, and oversized frame allocations.
 */
export interface DemuxLimits {
  /** Maximum container file size in bytes. */
  maxFileBytes: number;
  /** Maximum bytes read during container header/metadata parsing. */
  maxHeaderReadBytes: number;
  /** Maximum video width in pixels. */
  maxVideoWidth: number;
  /** Maximum video height in pixels. */
  maxVideoHeight: number;
  /** Maximum total video pixels (width * height). */
  maxVideoPixels: number;
  /** Maximum media duration in seconds. */
  maxDurationSeconds: number;
  /** Maximum number of video samples/packets per track. */
  maxVideoSamples: number;
  /** Maximum number of audio samples/packets per track. */
  maxAudioSamples: number;
  /** Maximum compressed packet size in bytes. */
  maxPacketBytes: number;
  /** Maximum number of audio channels. */
  maxAudioChannels: number;
}

export const DEFAULT_DEMUX_LIMITS: DemuxLimits = {
  maxFileBytes: 16 * 1024 * 1024 * 1024, // 16 GiB
  maxHeaderReadBytes: 64 * 1024 * 1024, // 64 MiB
  maxVideoWidth: 8192,
  maxVideoHeight: 8192,
  maxVideoPixels: 33_177_600, // 8K UHD (7680x4320)
  maxDurationSeconds: 12 * 3600, // 12 hours
  maxVideoSamples: 2_000_000, // ~9h @ 60fps
  maxAudioSamples: 4_000_000,
  maxPacketBytes: 32 * 1024 * 1024, // 32 MiB per compressed frame
  maxAudioChannels: 16,
};

export type MediaErrorCode =
  | "LIMIT_FILE_TOO_LARGE"
  | "LIMIT_HEADER_TOO_LARGE"
  | "LIMIT_DIMENSIONS_EXCEEDED"
  | "LIMIT_DURATION_EXCEEDED"
  | "LIMIT_SAMPLE_COUNT_EXCEEDED"
  | "LIMIT_PACKET_TOO_LARGE"
  | "LIMIT_AUDIO_CHANNELS_EXCEEDED"
  | "UNSUPPORTED_CONTAINER"
  | "NO_MEDIA_TRACKS"
  | "DEMUX_FAILED";

export type DemuxLimitsOverrides = {
  [K in keyof DemuxLimits]?: DemuxLimits[K] | undefined;
};

export class MediaDemuxError extends Error {
  readonly code: MediaErrorCode;
  readonly limit?: number | undefined;
  readonly actual?: number | undefined;

  constructor(
    code: MediaErrorCode,
    message: string,
    details?: { limit?: number | undefined; actual?: number | undefined },
  ) {
    super(message);
    this.name = "MediaDemuxError";
    this.code = code;
    this.limit = details?.limit;
    this.actual = details?.actual;
  }
}
