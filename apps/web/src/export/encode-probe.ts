import type { ExportPreset } from "./types.js";

export interface ExportEncodeSupport {
  videoSupported: boolean;
  audioSupported: boolean;
  videoConfig: VideoEncoderConfig | null;
  audioConfig: AudioEncoderConfig | null;
  reason?: string;
}

const H264_CODEC_CANDIDATES = [
  "avc1.4d4028", // Main Profile Level 4.0
  "avc1.42E01E", // Baseline Profile Level 3.0
  "avc1.640028", // High Profile Level 4.0
];

const AAC_CODEC_CANDIDATES = ["mp4a.40.2"];

/**
 * Probes WebCodecs `VideoEncoder` (H.264) and `AudioEncoder` (AAC) support for a preset.
 */
export async function probeExportEncodeSupport(preset: ExportPreset): Promise<ExportEncodeSupport> {
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") {
    return {
      videoSupported: false,
      audioSupported: false,
      videoConfig: null,
      audioConfig: null,
      reason: "WebCodecs VideoEncoder/AudioEncoder is unavailable in this browser.",
    };
  }

  let videoConfig: VideoEncoderConfig | null = null;
  for (const codec of H264_CODEC_CANDIDATES) {
    const candidate: VideoEncoderConfig = {
      codec,
      width: preset.width,
      height: preset.height,
      framerate: preset.fps,
      bitrate: preset.videoBitrateBps,
      avc: { format: "avc" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(candidate);
      if (support.supported) {
        videoConfig = support.config ?? candidate;
        break;
      }
    } catch {
      // Try next H.264 profile candidate
    }
  }

  let audioConfig: AudioEncoderConfig | null = null;
  for (const codec of AAC_CODEC_CANDIDATES) {
    const candidate: AudioEncoderConfig = {
      codec,
      sampleRate: preset.sampleRate,
      numberOfChannels: 2,
      bitrate: preset.audioBitrateBps,
    };
    try {
      const support = await AudioEncoder.isConfigSupported(candidate);
      if (support.supported) {
        audioConfig = support.config ?? candidate;
        break;
      }
    } catch {
      // Try next AAC candidate
    }
  }

  const videoSupported = videoConfig !== null;
  const audioSupported = audioConfig !== null;

  if (!videoSupported || !audioSupported) {
    const missing = [
      !videoSupported ? "H.264 video encode" : null,
      !audioSupported ? "AAC audio encode" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      videoSupported,
      audioSupported,
      videoConfig,
      audioConfig,
      reason: `Browser lacks WebCodecs ${missing} support for ${preset.label}.`,
    };
  }

  return {
    videoSupported: true,
    audioSupported: true,
    videoConfig,
    audioConfig,
  };
}
