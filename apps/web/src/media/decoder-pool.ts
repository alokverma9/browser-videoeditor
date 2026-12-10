import { type ClosableFrame, estimateVideoFrameBytes, type FrameLruCache } from "./frame-cache.js";
import {
  findKeyframeDecodeIndex,
  microsecondsToTicks,
  type NormalizedTimeline,
} from "./timebase.js";

export interface ManagedDecoder<TFrame extends ClosableFrame = ClosableFrame> {
  configure: (config: VideoDecoderConfig) => void;
  decode: (chunk: EncodedVideoChunk) => void;
  flush: () => Promise<void>;
  reset: () => void;
  close: () => void;
  readonly state: string;
  /** Internal hook for tests; browser implementation wires `VideoDecoder` output. */
  setOutputHandler?: (onFrame: (frame: TFrame) => void, onError: (err: Error) => void) => void;
}

export type DecoderFactory<TFrame extends ClosableFrame = ClosableFrame> = (
  onFrame: (frame: TFrame) => void,
  onError: (err: Error) => void,
) => ManagedDecoder<TFrame>;

export interface DecoderPoolStats {
  activeDecoders: number;
  maxDecoders: number;
  evictions: number;
}

interface PoolEntry<TFrame extends ClosableFrame> {
  key: string;
  decoder: ManagedDecoder<TFrame>;
  configKey: string;
  onFrame: (frame: TFrame) => void;
  onError: (err: Error) => void;
}

export const DEFAULT_MAX_DECODERS = 4;

/**
 * Bounded LRU pool of `VideoDecoder` instances.
 * Evicts least-recently-used decoders (calling `close()`) when at budget.
 */
export class DecoderPool<TFrame extends ClosableFrame = ClosableFrame> {
  private readonly entries = new Map<string, PoolEntry<TFrame>>();
  private readonly maxDecoders: number;
  private readonly factory: DecoderFactory<TFrame>;
  private evictions = 0;

  constructor(options?: { maxDecoders?: number; factory?: DecoderFactory<TFrame> }) {
    this.maxDecoders = options?.maxDecoders ?? DEFAULT_MAX_DECODERS;
    this.factory =
      options?.factory ??
      ((onFrame, onError) => {
        const decoder = new VideoDecoder({
          output: (frame) => onFrame(frame as unknown as TFrame),
          error: (err) => onError(err),
        });
        return decoder as unknown as ManagedDecoder<TFrame>;
      });
  }

  acquire(
    key: string,
    config: VideoDecoderConfig,
    onFrame: (frame: TFrame) => void,
    onError: (err: Error) => void,
  ): ManagedDecoder<TFrame> {
    const configKey = `${config.codec}:${config.codedWidth ?? 0}x${config.codedHeight ?? 0}`;
    const existing = this.entries.get(key);

    if (existing && existing.decoder.state !== "closed") {
      // Promote to MRU
      this.entries.delete(key);
      this.entries.set(key, existing);
      existing.onFrame = onFrame;
      existing.onError = onError;
      existing.decoder.setOutputHandler?.(onFrame, onError);
      if (existing.configKey !== configKey) {
        existing.decoder.configure(config);
        existing.configKey = configKey;
      }
      return existing.decoder;
    }

    if (existing) {
      this.entries.delete(key);
    }

    while (this.entries.size >= this.maxDecoders) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        if (oldest.decoder.state !== "closed") {
          oldest.decoder.close();
        }
        this.evictions++;
      }
    }

    const entry: PoolEntry<TFrame> = {
      key,
      configKey,
      onFrame,
      onError,
      decoder: null as unknown as ManagedDecoder<TFrame>,
    };
    const decoder = this.factory(
      (frame) => entry.onFrame(frame),
      (err) => entry.onError(err),
    );
    decoder.configure(config);
    entry.decoder = decoder;
    this.entries.set(key, entry);
    return decoder;
  }

  release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.decoder.state !== "closed") {
      entry.decoder.close();
    }
  }

  disposeAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.decoder.state !== "closed") {
        entry.decoder.close();
      }
    }
    this.entries.clear();
  }

  stats(): DecoderPoolStats {
    return {
      activeDecoders: this.entries.size,
      maxDecoders: this.maxDecoders,
      evictions: this.evictions,
    };
  }
}

export interface SeekDecodeOptions<TFrame extends ClosableFrame & { timestamp: number }> {
  assetId: string;
  timeline: NormalizedTimeline;
  targetTicks: number;
  config: VideoDecoderConfig;
  pool: DecoderPool<TFrame>;
  cache: FrameLruCache<TFrame>;
  /** Yields `EncodedVideoChunk`s in decode order starting at `startDecodeIndex`. */
  readChunk: (decodeIndex: number) => Promise<EncodedVideoChunk | null>;
}

/**
 * Seeks to the nearest keyframe <= `targetTicks`, decodes forward in decode order,
 * caches the target frame (and nearby frames within budget), and closes unused frames.
 */
export async function seekAndDecodeForward<TFrame extends ClosableFrame & { timestamp: number }>(
  options: SeekDecodeOptions<TFrame>,
): Promise<TFrame | null> {
  const { assetId, timeline, targetTicks, config, pool, cache, readChunk } = options;
  if (timeline.decodeOrder.length === 0) return null;

  const startIdx = findKeyframeDecodeIndex(timeline, targetTicks);
  const decodedFrames: Array<{ ptsTicks: number; frame: TFrame }> = [];
  let decodeError: Error | null = null;

  const decoder = pool.acquire(
    assetId,
    config,
    (frame) => {
      const ptsTicks = microsecondsToTicks(frame.timestamp) - timeline.ptsOffsetTicks;
      decodedFrames.push({ ptsTicks, frame });
    },
    (err) => {
      decodeError = err;
    },
  );

  if (decoder.state === "configured") {
    decoder.reset();
    decoder.configure(config);
  }

  for (let i = startIdx; i < timeline.decodeOrder.length; i++) {
    const sample = timeline.decodeOrder[i];
    if (!sample) break;
    const chunk = await readChunk(i);
    if (!chunk) break;
    decoder.decode(chunk);
    // Stop feeding once we've passed targetTicks and hit the next keyframe or enough lookahead.
    if (sample.ptsTicks > targetTicks && i > startIdx && sample.isKeyframe) {
      break;
    }
    if (sample.ptsTicks > targetTicks && i - startIdx >= 8) {
      break;
    }
  }

  await decoder.flush();
  if (decodeError) {
    for (const item of decodedFrames) item.frame.close();
    throw decodeError;
  }

  // Pick closest frame with ptsTicks <= targetTicks (or earliest decoded if all > targetTicks).
  let best: { ptsTicks: number; frame: TFrame } | null = null;
  for (const item of decodedFrames) {
    if (item.ptsTicks <= targetTicks && (!best || item.ptsTicks > best.ptsTicks)) {
      best = item;
    }
  }
  if (!best && decodedFrames[0]) {
    best = decodedFrames[0];
  }

  // Cache target + nearby frames; close anything else.
  for (const item of decodedFrames) {
    const cacheKey = `${assetId}:${item.ptsTicks}`;
    if (item === best || Math.abs(item.ptsTicks - targetTicks) <= 150_000_000) {
      const bytes = estimateVideoFrameBytes(
        item.frame.codedWidth ?? config.codedWidth ?? 1920,
        item.frame.codedHeight ?? config.codedHeight ?? 1080,
      );
      cache.set(cacheKey, item.frame, bytes);
    } else {
      item.frame.close();
    }
  }

  return best ? (cache.get(`${assetId}:${best.ptsTicks}`) ?? best.frame) : null;
}
