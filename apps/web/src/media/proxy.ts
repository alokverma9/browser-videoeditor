import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import type { MediaCacheStore } from "./cache-store.js";
import type { DemuxedVideoTrack } from "./demux.js";

export const MAX_PROXY_HEIGHT = 540;
export const PROXY_KEYFRAME_INTERVAL_SECONDS = 0.5;

export interface ProxyDimensions {
  width: number;
  height: number;
}

/**
 * Computes even-aligned proxy dimensions capped at 540p height.
 */
export function computeProxyDimensions(srcWidth: number, srcHeight: number): ProxyDimensions {
  if (srcWidth <= 0 || srcHeight <= 0) {
    throw new RangeError("Source dimensions must be positive");
  }
  const scale = srcHeight > MAX_PROXY_HEIGHT ? MAX_PROXY_HEIGHT / srcHeight : 1;
  const rawW = Math.max(2, Math.round(srcWidth * scale));
  const rawH = Math.max(2, Math.round(srcHeight * scale));
  return {
    width: rawW - (rawW % 2),
    height: rawH - (rawH % 2),
  };
}

/**
 * Selection rule: generate a short-GOP proxy when source is > 540p, VFR, or long-GOP.
 */
export function shouldGenerateProxy(video: DemuxedVideoTrack): boolean {
  if (video.height > MAX_PROXY_HEIGHT || video.isVfr) {
    return true;
  }
  const keyframes = video.samples.filter((s) => s.isKeyframe).length;
  if (video.samples.length > 0 && keyframes > 0) {
    const avgSamplesPerGop = video.samples.length / keyframes;
    if (avgSamplesPerGop > 30) {
      return true;
    }
  }
  return false;
}

export type PlaybackPurpose = "scrub" | "preview" | "export";

/**
 * Selection rule: export always uses original; scrub/preview prefer proxy when ready.
 */
export function selectPlaybackSource(options: {
  purpose: PlaybackPurpose;
  proxyReady: boolean;
}): "original" | "proxy" {
  if (options.purpose === "export") {
    return "original";
  }
  return options.proxyReady ? "proxy" : "original";
}

export interface EncodedProxyPacket {
  data: Uint8Array;
  type: "key" | "delta";
  timestampSeconds: number;
  durationSeconds: number;
  decoderConfig?: VideoDecoderConfig;
}

export interface GenerateProxyOptions {
  projectId: string;
  cacheKey: string;
  cache: MediaCacheStore;
  srcWidth: number;
  srcHeight: number;
  /** Yields encoded short-GOP H.264 packets for the proxy. */
  encodePackets: (dims: ProxyDimensions) => AsyncIterable<EncodedProxyPacket>;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  totalPacketsHint?: number;
}

/**
 * Generates (or returns cached) short-GOP <= 540p MP4 proxy in OPFS,
 * supporting progress reporting and `AbortSignal` cancellation.
 */
export async function generateProxy(options: GenerateProxyOptions): Promise<Uint8Array> {
  const {
    projectId,
    cacheKey,
    cache,
    srcWidth,
    srcHeight,
    encodePackets,
    signal,
    onProgress,
    totalPacketsHint,
  } = options;

  const existing = await cache.getBytes(projectId, "proxies", `${cacheKey}.mp4`);
  if (existing) {
    onProgress?.(1);
    return existing;
  }

  const dims = computeProxyDimensions(srcWidth, srcHeight);
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "fragmented" }),
    target,
  });
  const videoSrc = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(videoSrc);
  await output.start();

  let count = 0;
  let first = true;
  for await (const pkt of encodePackets(dims)) {
    if (signal?.aborted) {
      await output.cancel();
      throw new DOMException("Proxy generation canceled", "AbortError");
    }
    const encoded = new EncodedPacket(
      pkt.data,
      pkt.type,
      pkt.timestampSeconds,
      pkt.durationSeconds,
    );
    await videoSrc.add(
      encoded,
      first && pkt.decoderConfig ? { decoderConfig: pkt.decoderConfig } : undefined,
    );
    first = false;
    count++;
    if (totalPacketsHint && totalPacketsHint > 0) {
      onProgress?.(Math.min(0.99, count / totalPacketsHint));
    }
  }

  await output.finalize();
  const bytes = new Uint8Array(target.buffer ?? new ArrayBuffer(0));
  await cache.putBytes(projectId, "proxies", `${cacheKey}.mp4`, bytes);
  onProgress?.(1);
  return bytes;
}
