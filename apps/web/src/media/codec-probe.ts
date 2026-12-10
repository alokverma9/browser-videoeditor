import type { DemuxResult } from "./demux.js";
import { MediaDemuxError } from "./limits.js";

export interface CodecProbeEntry {
  id: string;
  label: string;
  codec: string;
  kind: "video" | "audio";
  supported: boolean;
  hardwareAccelerated: boolean | null;
}

export interface CodecCapabilityMatrix {
  webCodecsAvailable: boolean;
  probedAt: string;
  entries: CodecProbeEntry[];
}

export interface MediaProber {
  isVideoConfigSupported: (
    config: VideoDecoderConfig,
  ) => Promise<{ supported: boolean; hardwareAccelerated?: boolean }>;
  isAudioConfigSupported: (
    config: AudioDecoderConfig,
  ) => Promise<{ supported: boolean; hardwareAccelerated?: boolean }>;
}

const STANDARD_VIDEO_PROBES: Array<{ id: string; label: string; config: VideoDecoderConfig }> = [
  {
    id: "h264",
    label: "H.264 / AVC (High)",
    config: { codec: "avc1.640028", codedWidth: 1920, codedHeight: 1080 },
  },
  {
    id: "hevc",
    label: "H.265 / HEVC (Main)",
    config: { codec: "hvc1.1.6.L93.B0", codedWidth: 1920, codedHeight: 1080 },
  },
  {
    id: "vp9",
    label: "VP9",
    config: { codec: "vp09.00.41.08", codedWidth: 1920, codedHeight: 1080 },
  },
  {
    id: "av1",
    label: "AV1",
    config: { codec: "av01.0.08M.08", codedWidth: 1920, codedHeight: 1080 },
  },
];

const STANDARD_AUDIO_PROBES: Array<{ id: string; label: string; config: AudioDecoderConfig }> = [
  {
    id: "aac",
    label: "AAC-LC",
    config: { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2 },
  },
  {
    id: "opus",
    label: "Opus",
    config: { codec: "opus", sampleRate: 48000, numberOfChannels: 2 },
  },
];

export function createBrowserMediaProber(): MediaProber | null {
  if (typeof VideoDecoder === "undefined" || typeof AudioDecoder === "undefined") {
    return null;
  }
  return {
    async isVideoConfigSupported(config) {
      try {
        const res = await VideoDecoder.isConfigSupported(config);
        return { supported: Boolean(res.supported) };
      } catch {
        return { supported: false };
      }
    },
    async isAudioConfigSupported(config) {
      try {
        const res = await AudioDecoder.isConfigSupported(config);
        return { supported: Boolean(res.supported) };
      } catch {
        return { supported: false };
      }
    },
  };
}

/**
 * Probes the browser's WebCodecs decode capability matrix for diagnostics.
 */
export async function probeCodecMatrix(
  prober: MediaProber | null = createBrowserMediaProber(),
): Promise<CodecCapabilityMatrix> {
  const probedAt = new Date().toISOString();
  if (!prober) {
    return {
      webCodecsAvailable: false,
      probedAt,
      entries: [
        ...STANDARD_VIDEO_PROBES.map((p) => ({
          id: p.id,
          label: p.label,
          codec: p.config.codec,
          kind: "video" as const,
          supported: false,
          hardwareAccelerated: null,
        })),
        ...STANDARD_AUDIO_PROBES.map((p) => ({
          id: p.id,
          label: p.label,
          codec: p.config.codec,
          kind: "audio" as const,
          supported: false,
          hardwareAccelerated: null,
        })),
      ],
    };
  }

  const entries: CodecProbeEntry[] = [];
  for (const probe of STANDARD_VIDEO_PROBES) {
    const res = await prober.isVideoConfigSupported(probe.config);
    entries.push({
      id: probe.id,
      label: probe.label,
      codec: probe.config.codec,
      kind: "video",
      supported: res.supported,
      hardwareAccelerated: res.hardwareAccelerated ?? null,
    });
  }
  for (const probe of STANDARD_AUDIO_PROBES) {
    const res = await prober.isAudioConfigSupported(probe.config);
    entries.push({
      id: probe.id,
      label: probe.label,
      codec: probe.config.codec,
      kind: "audio",
      supported: res.supported,
      hardwareAccelerated: res.hardwareAccelerated ?? null,
    });
  }

  return {
    webCodecsAvailable: true,
    probedAt,
    entries,
  };
}

export interface DemuxedCodecProbeResult {
  supported: boolean;
  videoSupported: boolean;
  audioSupported: boolean;
  unsupportedCodecs: string[];
}

/**
 * Probes whether the demuxed video & audio tracks can be decoded by WebCodecs.
 */
export async function probeDemuxedMedia(
  demux: DemuxResult,
  prober: MediaProber | null = createBrowserMediaProber(),
): Promise<DemuxedCodecProbeResult> {
  if (!prober) {
    const unsupportedCodecs: string[] = [];
    if (demux.video) unsupportedCodecs.push(demux.video.decoderCodec);
    if (demux.audio) unsupportedCodecs.push(demux.audio.decoderCodec);
    return {
      supported: false,
      videoSupported: !demux.video,
      audioSupported: !demux.audio,
      unsupportedCodecs,
    };
  }

  const unsupportedCodecs: string[] = [];
  let videoSupported = true;
  let audioSupported = true;

  if (demux.video) {
    const cfg: VideoDecoderConfig = {
      codec: demux.video.decoderConfig.codec,
      codedWidth: demux.video.decoderConfig.codedWidth ?? demux.video.width,
      codedHeight: demux.video.decoderConfig.codedHeight ?? demux.video.height,
    };
    if (demux.video.decoderConfig.description) {
      cfg.description = demux.video.decoderConfig.description;
    }
    const res = await prober.isVideoConfigSupported(cfg);
    videoSupported = res.supported;
    if (!videoSupported) {
      unsupportedCodecs.push(demux.video.decoderCodec);
    }
  }

  if (demux.audio) {
    const cfg: AudioDecoderConfig = {
      codec: demux.audio.decoderConfig.codec,
      sampleRate: demux.audio.decoderConfig.sampleRate,
      numberOfChannels: demux.audio.decoderConfig.numberOfChannels,
    };
    if (demux.audio.decoderConfig.description) {
      cfg.description = demux.audio.decoderConfig.description;
    }
    const res = await prober.isAudioConfigSupported(cfg);
    audioSupported = res.supported;
    if (!audioSupported) {
      unsupportedCodecs.push(demux.audio.decoderCodec);
    }
  }

  return {
    supported: videoSupported && audioSupported,
    videoSupported,
    audioSupported,
    unsupportedCodecs,
  };
}

export interface UserMediaError {
  code: "E_CODEC_UNSUPPORTED" | "E_MEDIA_CORRUPT" | "E_MEDIA_TOO_LARGE_PARSE" | "E_UNKNOWN";
  message: string;
  action: string;
  whatToDo: string;
}

/**
 * Maps a demux error or unsupported codec list to CONTENT.md §7 user-facing copy and guidance.
 */
export function mapMediaErrorToUserMessage(input: unknown): UserMediaError {
  if (typeof input === "string" && input.length > 0) {
    return {
      code: "E_CODEC_UNSUPPORTED",
      message: `This file uses a format your browser can’t decode (${input}). Your file is unchanged.`,
      action: "Choose another file",
      whatToDo:
        "Convert the file to H.264/AAC MP4 or VP9/Opus WebM, or open FrameForge in a browser with hardware decoder support for this codec.",
    };
  }

  if (input instanceof MediaDemuxError) {
    switch (input.code) {
      case "LIMIT_FILE_TOO_LARGE":
      case "LIMIT_HEADER_TOO_LARGE":
      case "LIMIT_DIMENSIONS_EXCEEDED":
      case "LIMIT_DURATION_EXCEEDED":
      case "LIMIT_SAMPLE_COUNT_EXCEEDED":
      case "LIMIT_PACKET_TOO_LARGE":
      case "LIMIT_AUDIO_CHANNELS_EXCEEDED":
        return {
          code: "E_MEDIA_TOO_LARGE_PARSE",
          message: "This file’s structure is larger than FrameForge can safely read.",
          action: "Choose another file",
          whatToDo:
            "Trim or re-encode the source into shorter segments (under 8K resolution and 12 hours).",
        };
      case "UNSUPPORTED_CONTAINER":
      case "NO_MEDIA_TRACKS":
      case "DEMUX_FAILED":
        return {
          code: "E_MEDIA_CORRUPT",
          message: "This file looks damaged or incomplete, so it can’t be imported.",
          action: "Choose another file",
          whatToDo:
            "Verify the file plays in another media player, or remux it into a standard MP4 or WebM container.",
        };
    }
  }

  return {
    code: "E_UNKNOWN",
    message: "Something went wrong. Your project is safe. Copy diagnostics to report it.",
    action: "Copy diagnostics",
    whatToDo: "Copy diagnostics from the status bar and try importing the file again.",
  };
}
