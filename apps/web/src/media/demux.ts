import { ALL_FORMATS, CustomSource, EncodedPacketSink, Input } from "mediabunny";
import {
  DEFAULT_DEMUX_LIMITS,
  type DemuxLimits,
  type DemuxLimitsOverrides,
  MediaDemuxError,
} from "./limits.js";

export interface SampleEntry {
  sequenceNumber: number;
  /** Presentation timestamp in seconds. */
  ptsSeconds: number;
  /** Sample duration in seconds. */
  durationSeconds: number;
  isKeyframe: boolean;
  byteLength: number;
}

export interface DemuxedVideoTrack {
  codec: string;
  decoderCodec: string;
  width: number;
  height: number;
  /** WebCodecs VideoDecoderConfig fields (serialized without non-cloneable buffers if needed). */
  decoderConfig: {
    codec: string;
    codedWidth?: number | undefined;
    codedHeight?: number | undefined;
    displayAspectWidth?: number | undefined;
    displayAspectHeight?: number | undefined;
    description?: Uint8Array | undefined;
  };
  isVfr: boolean;
  minFrameDurationSeconds: number | null;
  maxFrameDurationSeconds: number | null;
  samples: SampleEntry[];
}

export interface DemuxedAudioTrack {
  codec: string;
  decoderCodec: string;
  sampleRate: number;
  numberOfChannels: number;
  decoderConfig: {
    codec: string;
    sampleRate: number;
    numberOfChannels: number;
    description?: Uint8Array | undefined;
  };
  samples: SampleEntry[];
}

export interface DemuxResult {
  formatName: string;
  durationSeconds: number;
  fileBytes: number;
  video: DemuxedVideoTrack | null;
  audio: DemuxedAudioTrack | null;
}

function toUint8Array(buf: AllowSharedBufferSource | undefined): Uint8Array | undefined {
  if (!buf) return undefined;
  if (buf instanceof Uint8Array) return buf;
  if (ArrayBuffer.isView(buf)) {
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return new Uint8Array(buf);
}

/**
 * Demuxes a media `Blob`/`File` into video & audio sample tables using `mediabunny`
 * while enforcing hard parse limits on file size, header read budget, dimensions,
 * duration, packet size, and sample count.
 */
export async function demuxMedia(
  blob: Blob,
  overrides?: DemuxLimitsOverrides,
): Promise<DemuxResult> {
  const limits: DemuxLimits = {
    maxFileBytes: overrides?.maxFileBytes ?? DEFAULT_DEMUX_LIMITS.maxFileBytes,
    maxHeaderReadBytes: overrides?.maxHeaderReadBytes ?? DEFAULT_DEMUX_LIMITS.maxHeaderReadBytes,
    maxVideoWidth: overrides?.maxVideoWidth ?? DEFAULT_DEMUX_LIMITS.maxVideoWidth,
    maxVideoHeight: overrides?.maxVideoHeight ?? DEFAULT_DEMUX_LIMITS.maxVideoHeight,
    maxVideoPixels: overrides?.maxVideoPixels ?? DEFAULT_DEMUX_LIMITS.maxVideoPixels,
    maxDurationSeconds: overrides?.maxDurationSeconds ?? DEFAULT_DEMUX_LIMITS.maxDurationSeconds,
    maxVideoSamples: overrides?.maxVideoSamples ?? DEFAULT_DEMUX_LIMITS.maxVideoSamples,
    maxAudioSamples: overrides?.maxAudioSamples ?? DEFAULT_DEMUX_LIMITS.maxAudioSamples,
    maxPacketBytes: overrides?.maxPacketBytes ?? DEFAULT_DEMUX_LIMITS.maxPacketBytes,
    maxAudioChannels: overrides?.maxAudioChannels ?? DEFAULT_DEMUX_LIMITS.maxAudioChannels,
  };

  if (blob.size <= 0) {
    throw new MediaDemuxError("UNSUPPORTED_CONTAINER", "Media file is empty");
  }
  if (blob.size > limits.maxFileBytes) {
    throw new MediaDemuxError(
      "LIMIT_FILE_TOO_LARGE",
      `File size ${blob.size} exceeds limit of ${limits.maxFileBytes} bytes`,
      { limit: limits.maxFileBytes, actual: blob.size },
    );
  }

  let headerPhase = true;
  let headerBytesRead = 0;

  const source = new CustomSource({
    getSize: () => blob.size,
    read: async (start, end) => {
      const chunkLen = end - start;
      if (headerPhase) {
        headerBytesRead += chunkLen;
        if (headerBytesRead > limits.maxHeaderReadBytes) {
          throw new MediaDemuxError(
            "LIMIT_HEADER_TOO_LARGE",
            `Container header reads (${headerBytesRead} B) exceed limit of ${limits.maxHeaderReadBytes} B`,
            { limit: limits.maxHeaderReadBytes, actual: headerBytesRead },
          );
        }
      }
      const ab = await blob.slice(start, end).arrayBuffer();
      return new Uint8Array(ab);
    },
    maxCacheSize: 8 * 1024 * 1024,
    prefetchProfile: "fileSystem",
  });

  const input = new Input({
    formats: ALL_FORMATS,
    source,
  });

  try {
    let formatName: string;
    try {
      const format = await input.getFormat();
      formatName = format.name;
    } catch (err) {
      if (err instanceof MediaDemuxError) throw err;
      throw new MediaDemuxError(
        "UNSUPPORTED_CONTAINER",
        err instanceof Error ? err.message : "Unsupported or malformed container",
      );
    }

    const durationSeconds = await input.computeDuration();
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      throw new MediaDemuxError("DEMUX_FAILED", "Invalid media duration");
    }
    if (durationSeconds > limits.maxDurationSeconds) {
      throw new MediaDemuxError(
        "LIMIT_DURATION_EXCEEDED",
        `Duration ${durationSeconds.toFixed(1)}s exceeds limit of ${limits.maxDurationSeconds}s`,
        { limit: limits.maxDurationSeconds, actual: durationSeconds },
      );
    }

    const videoTrack = await input.getPrimaryVideoTrack();
    const audioTrack = await input.getPrimaryAudioTrack();
    if (!videoTrack && !audioTrack) {
      throw new MediaDemuxError("NO_MEDIA_TRACKS", "Container has no video or audio tracks");
    }

    headerPhase = false;

    let video: DemuxedVideoTrack | null = null;
    if (videoTrack) {
      const width = videoTrack.displayWidth;
      const height = videoTrack.displayHeight;
      const pixels = width * height;
      if (
        width <= 0 ||
        height <= 0 ||
        width > limits.maxVideoWidth ||
        height > limits.maxVideoHeight ||
        pixels > limits.maxVideoPixels
      ) {
        throw new MediaDemuxError(
          "LIMIT_DIMENSIONS_EXCEEDED",
          `Video dimensions ${width}x${height} exceed limits (${limits.maxVideoWidth}x${limits.maxVideoHeight}, max ${limits.maxVideoPixels} px)`,
          { limit: limits.maxVideoPixels, actual: pixels },
        );
      }

      const rawCfg = await videoTrack.getDecoderConfig();
      if (!rawCfg) {
        throw new MediaDemuxError("DEMUX_FAILED", "Could not extract video decoder config");
      }

      const samples: SampleEntry[] = [];
      let minDur = Number.POSITIVE_INFINITY;
      let maxDur = 0;

      const sink = new EncodedPacketSink(videoTrack);
      for await (const pkt of sink.packets(undefined, undefined, { metadataOnly: true })) {
        if (samples.length >= limits.maxVideoSamples) {
          throw new MediaDemuxError(
            "LIMIT_SAMPLE_COUNT_EXCEEDED",
            `Video sample count exceeds limit of ${limits.maxVideoSamples}`,
            { limit: limits.maxVideoSamples, actual: samples.length + 1 },
          );
        }
        if (pkt.byteLength > limits.maxPacketBytes) {
          throw new MediaDemuxError(
            "LIMIT_PACKET_TOO_LARGE",
            `Video packet size ${pkt.byteLength} exceeds limit of ${limits.maxPacketBytes} bytes`,
            { limit: limits.maxPacketBytes, actual: pkt.byteLength },
          );
        }
        if (pkt.duration > 0) {
          minDur = Math.min(minDur, pkt.duration);
          maxDur = Math.max(maxDur, pkt.duration);
        }
        samples.push({
          sequenceNumber: pkt.sequenceNumber,
          ptsSeconds: pkt.timestamp,
          durationSeconds: pkt.duration,
          isKeyframe: pkt.type === "key",
          byteLength: pkt.byteLength,
        });
      }

      const minFrameDurationSeconds = minDur === Number.POSITIVE_INFINITY ? null : minDur;
      const maxFrameDurationSeconds = maxDur === 0 ? null : maxDur;
      const isVfr =
        minFrameDurationSeconds !== null &&
        maxFrameDurationSeconds !== null &&
        maxFrameDurationSeconds - minFrameDurationSeconds > 0.002;

      video = {
        codec: videoTrack.codec ?? rawCfg.codec,
        decoderCodec: rawCfg.codec,
        width,
        height,
        decoderConfig: {
          codec: rawCfg.codec,
          codedWidth: rawCfg.codedWidth,
          codedHeight: rawCfg.codedHeight,
          displayAspectWidth: rawCfg.displayAspectWidth,
          displayAspectHeight: rawCfg.displayAspectHeight,
          description: toUint8Array(rawCfg.description),
        },
        isVfr,
        minFrameDurationSeconds,
        maxFrameDurationSeconds,
        samples,
      };
    }

    let audio: DemuxedAudioTrack | null = null;
    if (audioTrack) {
      if (audioTrack.numberOfChannels > limits.maxAudioChannels) {
        throw new MediaDemuxError(
          "LIMIT_AUDIO_CHANNELS_EXCEEDED",
          `Audio channel count ${audioTrack.numberOfChannels} exceeds limit of ${limits.maxAudioChannels}`,
          { limit: limits.maxAudioChannels, actual: audioTrack.numberOfChannels },
        );
      }

      const rawCfg = await audioTrack.getDecoderConfig();
      if (!rawCfg) {
        throw new MediaDemuxError("DEMUX_FAILED", "Could not extract audio decoder config");
      }

      const samples: SampleEntry[] = [];
      const sink = new EncodedPacketSink(audioTrack);
      for await (const pkt of sink.packets(undefined, undefined, { metadataOnly: true })) {
        if (samples.length >= limits.maxAudioSamples) {
          throw new MediaDemuxError(
            "LIMIT_SAMPLE_COUNT_EXCEEDED",
            `Audio sample count exceeds limit of ${limits.maxAudioSamples}`,
            { limit: limits.maxAudioSamples, actual: samples.length + 1 },
          );
        }
        if (pkt.byteLength > limits.maxPacketBytes) {
          throw new MediaDemuxError(
            "LIMIT_PACKET_TOO_LARGE",
            `Audio packet size ${pkt.byteLength} exceeds limit of ${limits.maxPacketBytes} bytes`,
            { limit: limits.maxPacketBytes, actual: pkt.byteLength },
          );
        }
        samples.push({
          sequenceNumber: pkt.sequenceNumber,
          ptsSeconds: pkt.timestamp,
          durationSeconds: pkt.duration,
          isKeyframe: pkt.type === "key",
          byteLength: pkt.byteLength,
        });
      }

      audio = {
        codec: audioTrack.codec ?? rawCfg.codec,
        decoderCodec: rawCfg.codec,
        sampleRate: audioTrack.sampleRate,
        numberOfChannels: audioTrack.numberOfChannels,
        decoderConfig: {
          codec: rawCfg.codec,
          sampleRate: rawCfg.sampleRate,
          numberOfChannels: rawCfg.numberOfChannels,
          description: toUint8Array(rawCfg.description),
        },
        samples,
      };
    }

    return {
      formatName,
      durationSeconds,
      fileBytes: blob.size,
      video,
      audio,
    };
  } catch (err) {
    if (err instanceof MediaDemuxError) throw err;
    throw new MediaDemuxError(
      "DEMUX_FAILED",
      err instanceof Error ? err.message : "Failed to demux media container",
    );
  } finally {
    input.dispose();
  }
}
