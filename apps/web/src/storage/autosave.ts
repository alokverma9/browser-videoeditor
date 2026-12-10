export type AutosaveState = "idle" | "saving" | "saved" | "error";

export interface AutosaveSnapshot {
  state: AutosaveState;
  lastSavedAt: number | null;
  consecutiveFailures: number;
  lastError: string | null;
  pendingCount: number;
}

export interface PendingWalItem {
  ops: unknown[];
  opsHash: string;
}

export interface AutosaveSchedulerOptions {
  /** Target debounce delay before flushing pending WAL entries (must be <= 1000 ms). */
  flushDelayMs?: number;
  /** Maximum delay from first queued edit to flush (default 1000 ms). */
  maxWaitMs?: number;
  writeBatch: (items: PendingWalItem[]) => Promise<void>;
  onStatusChange?: (snapshot: AutosaveSnapshot) => void;
  now?: () => number;
}

const DEFAULT_FLUSH_DELAY_MS = 400;
const MAX_ALLOWED_CADENCE_MS = 1000;

/**
 * Schedules WAL flushes within <= 1 s of edits and tracks save status & failures.
 */
export class AutosaveScheduler {
  private readonly flushDelayMs: number;
  private readonly maxWaitMs: number;
  private readonly writeBatch: (items: PendingWalItem[]) => Promise<void>;
  private readonly onStatusChange: ((snapshot: AutosaveSnapshot) => void) | undefined;
  private readonly now: () => number;

  private queue: PendingWalItem[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstQueuedAt: number | null = null;
  private flushing: Promise<void> | null = null;

  private state: AutosaveState = "idle";
  private lastSavedAt: number | null = null;
  private consecutiveFailures = 0;
  private lastError: string | null = null;

  constructor(options: AutosaveSchedulerOptions) {
    this.flushDelayMs = Math.min(
      options.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS,
      MAX_ALLOWED_CADENCE_MS,
    );
    this.maxWaitMs = Math.min(options.maxWaitMs ?? MAX_ALLOWED_CADENCE_MS, MAX_ALLOWED_CADENCE_MS);
    this.writeBatch = options.writeBatch;
    this.onStatusChange = options.onStatusChange;
    this.now = options.now ?? (() => Date.now());
  }

  getSnapshot(): AutosaveSnapshot {
    return {
      state: this.state,
      lastSavedAt: this.lastSavedAt,
      consecutiveFailures: this.consecutiveFailures,
      lastError: this.lastError,
      pendingCount: this.queue.length,
    };
  }

  enqueue(item: PendingWalItem): void {
    this.queue.push(item);
    const current = this.now();
    if (this.firstQueuedAt === null) {
      this.firstQueuedAt = current;
    }

    const elapsed = current - this.firstQueuedAt;
    const remainingMax = Math.max(0, this.maxWaitMs - elapsed);
    const delay = Math.min(this.flushDelayMs, remainingMax);

    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().catch(() => {});
    }, delay);
    this.emit();
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.flushing) {
      await this.flushing;
      if (this.queue.length === 0) return;
    }
    if (this.queue.length === 0) return;

    const run = async () => {
      while (this.queue.length > 0) {
        const batch = this.queue;
        this.queue = [];
        this.firstQueuedAt = null;
        this.state = "saving";
        this.emit();
        try {
          await this.writeBatch(batch);
          this.state = "saved";
          this.lastSavedAt = this.now();
          this.consecutiveFailures = 0;
          this.lastError = null;
          this.emit();
        } catch (err) {
          // Re-queue failed items at the front so nothing is lost on retry.
          this.queue = [...batch, ...this.queue];
          this.state = "error";
          this.consecutiveFailures += 1;
          this.lastError = err instanceof Error ? err.message : String(err);
          this.emit();
          throw err;
        }
      }
    };

    this.flushing = run().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  dispose(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private emit(): void {
    this.onStatusChange?.(this.getSnapshot());
  }
}
