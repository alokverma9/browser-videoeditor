export interface ClosableFrame {
  close: () => void;
  codedWidth?: number;
  codedHeight?: number;
}

export interface FrameCacheStats {
  frameCount: number;
  totalBytes: number;
  maxBytes: number;
  maxFrames: number;
  hits: number;
  misses: number;
  evictions: number;
}

interface CacheEntry<T extends ClosableFrame> {
  key: string;
  frame: T;
  byteSize: number;
}

export const DEFAULT_GPU_FRAME_BUDGET_BYTES = 256 * 1024 * 1024; // 256 MiB
export const DEFAULT_MAX_CACHED_FRAMES = 180;

export function estimateVideoFrameBytes(width: number, height: number): number {
  return Math.max(1, width) * Math.max(1, height) * 4;
}

/**
 * Bounded LRU cache for decoded `VideoFrame`s.
 * Calls `frame.close()` on eviction/clear so GPU & decoder textures never leak.
 */
export class FrameLruCache<T extends ClosableFrame = ClosableFrame> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly maxBytes: number;
  private readonly maxFrames: number;
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options?: { maxBytes?: number; maxFrames?: number }) {
    this.maxBytes = options?.maxBytes ?? DEFAULT_GPU_FRAME_BUDGET_BYTES;
    this.maxFrames = options?.maxFrames ?? DEFAULT_MAX_CACHED_FRAMES;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    // Promote to MRU by re-inserting at Map tail.
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits++;
    return entry.frame;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  set(key: string, frame: T, byteSize?: number): boolean {
    const size =
      byteSize ?? estimateVideoFrameBytes(frame.codedWidth ?? 1920, frame.codedHeight ?? 1080);

    // If a single frame exceeds the entire budget, close and refuse to cache.
    if (size > this.maxBytes || this.maxFrames <= 0) {
      frame.close();
      return false;
    }

    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.byteSize;
      this.entries.delete(key);
      if (existing.frame !== frame) {
        existing.frame.close();
      }
    }

    while (this.entries.size >= this.maxFrames || this.totalBytes + size > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.byteSize;
        oldest.frame.close();
        this.evictions++;
      }
    }

    this.entries.set(key, { key, frame, byteSize: size });
    this.totalBytes += size;
    return true;
  }

  evictByPrefix(prefix: string): number {
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        this.totalBytes -= entry.byteSize;
        entry.frame.close();
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.frame.close();
    }
    this.entries.clear();
    this.totalBytes = 0;
  }

  stats(): FrameCacheStats {
    return {
      frameCount: this.entries.size,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
      maxFrames: this.maxFrames,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}
