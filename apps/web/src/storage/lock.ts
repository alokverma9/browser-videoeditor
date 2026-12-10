export type LockMode = "acquiring" | "writer" | "read-only";

export interface LockManagerLike {
  request<T>(
    name: string,
    options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
    callback: (lock: { name: string } | null) => Promise<T> | T,
  ): Promise<T>;
}

export interface BroadcastChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

export interface ProjectLockOptions {
  projectId: string;
  tabId?: string;
  locks?: LockManagerLike;
  createChannel?: (name: string) => BroadcastChannelLike | null;
  onModeChange?: (mode: LockMode) => void;
  /** Called before yielding the lock to another tab so pending WAL can flush. */
  onBeforeYield?: () => Promise<void> | void;
}

interface LockMessage {
  type: "takeover-request" | "lock-released";
  projectId: string;
  senderTabId: string;
}

function isLockMessage(data: unknown, projectId: string): data is LockMessage {
  if (typeof data !== "object" || data === null) return false;
  const msg = data as Partial<LockMessage>;
  return (
    (msg.type === "takeover-request" || msg.type === "lock-released") &&
    msg.projectId === projectId &&
    typeof msg.senderTabId === "string"
  );
}

function defaultCreateChannel(name: string): BroadcastChannelLike | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const ch = new BroadcastChannel(name);
  return {
    get onmessage() {
      return ch.onmessage as ((event: { data: unknown }) => void) | null;
    },
    set onmessage(fn: ((event: { data: unknown }) => void) | null) {
      ch.onmessage = fn ? (ev) => fn({ data: ev.data }) : null;
    },
    postMessage(message: unknown) {
      ch.postMessage(message);
    },
    close() {
      ch.close();
    },
  };
}

function defaultLockManager(): LockManagerLike {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks as unknown as LockManagerLike;
  }
  // Fallback in-process lock manager when Web Locks API is absent (e.g., SSR/older test env).
  return new InMemoryLockManager();
}

/**
 * Single-writer Web Lock (`ff:project:<id>`) with BroadcastChannel takeover support.
 *
 * - First tab acquires the exclusive lock immediately (`writer`).
 * - Second tab sees `ifAvailable: true` return `null` and enters `read-only` mode.
 * - `takeOver()` asks the current holder to flush & release, then acquires the lock.
 */
export class ProjectLock {
  readonly projectId: string;
  readonly tabId: string;
  private mode: LockMode = "acquiring";
  private releaseHolder: (() => void) | null = null;
  private channel: BroadcastChannelLike | null = null;
  private closed = false;

  private readonly locks: LockManagerLike;
  private readonly onModeChange: ((mode: LockMode) => void) | undefined;
  private readonly onBeforeYield: (() => Promise<void> | void) | undefined;

  constructor(options: ProjectLockOptions) {
    this.projectId = options.projectId;
    this.tabId = options.tabId ?? crypto.randomUUID();
    this.locks = options.locks ?? defaultLockManager();
    this.onModeChange = options.onModeChange;
    this.onBeforeYield = options.onBeforeYield;

    const createCh = options.createChannel ?? defaultCreateChannel;
    this.channel = createCh(`ff:project-lock:${this.projectId}`);
    if (this.channel) {
      this.channel.onmessage = (event) => {
        void this.handleMessage(event.data);
      };
    }
  }

  get lockName(): string {
    return `ff:project:${this.projectId}`;
  }

  get currentMode(): LockMode {
    return this.mode;
  }

  get isWriter(): boolean {
    return this.mode === "writer";
  }

  /**
   * Attempts to acquire the exclusive writer lock without blocking.
   * Transitions to `writer` if free, or `read-only` if another tab holds it.
   */
  async acquire(): Promise<LockMode> {
    if (this.closed) return "read-only";
    if (this.mode === "writer") return "writer";

    return new Promise<LockMode>((resolve) => {
      let settled = false;
      void this.locks.request(
        this.lockName,
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock) {
            this.setMode("read-only");
            if (!settled) {
              settled = true;
              resolve("read-only");
            }
            return;
          }

          await new Promise<void>((holdResolve) => {
            this.releaseHolder = holdResolve;
            this.setMode("writer");
            if (!settled) {
              settled = true;
              resolve("writer");
            }
          });
          this.releaseHolder = null;
          this.channel?.postMessage({
            type: "lock-released",
            projectId: this.projectId,
            senderTabId: this.tabId,
          } satisfies LockMessage);
        },
      );
    });
  }

  /**
   * Requests the current writer tab to flush and yield, then blocks until this
   * tab acquires the exclusive writer lock.
   */
  async takeOver(): Promise<LockMode> {
    if (this.closed) return "read-only";
    if (this.mode === "writer") return "writer";

    this.channel?.postMessage({
      type: "takeover-request",
      projectId: this.projectId,
      senderTabId: this.tabId,
    } satisfies LockMessage);

    return new Promise<LockMode>((resolve) => {
      let settled = false;
      void this.locks.request(this.lockName, { mode: "exclusive" }, async () => {
        if (this.closed) {
          if (!settled) {
            settled = true;
            resolve("read-only");
          }
          return;
        }
        await new Promise<void>((holdResolve) => {
          this.releaseHolder = holdResolve;
          this.setMode("writer");
          if (!settled) {
            settled = true;
            resolve("writer");
          }
        });
        this.releaseHolder = null;
        this.channel?.postMessage({
          type: "lock-released",
          projectId: this.projectId,
          senderTabId: this.tabId,
        } satisfies LockMessage);
      });
    });
  }

  /**
   * Releases the lock if held and transitions to `read-only`.
   */
  async releaseToReadOnly(): Promise<void> {
    if (this.releaseHolder) {
      await this.onBeforeYield?.();
      this.setMode("read-only");
      this.releaseHolder();
      this.releaseHolder = null;
    } else {
      this.setMode("read-only");
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.releaseToReadOnly();
    this.channel?.close();
    this.channel = null;
  }

  private setMode(next: LockMode): void {
    if (this.mode !== next) {
      this.mode = next;
      this.onModeChange?.(next);
    }
  }

  private async handleMessage(data: unknown): Promise<void> {
    if (!isLockMessage(data, this.projectId)) return;
    if (data.senderTabId === this.tabId) return;

    if (data.type === "takeover-request" && this.mode === "writer") {
      await this.releaseToReadOnly();
    }
  }
}

/**
 * Deterministic in-process lock manager for unit tests.
 */
export class InMemoryLockManager implements LockManagerLike {
  private readonly held = new Set<string>();
  private readonly waiters = new Map<string, Array<() => void>>();

  async request<T>(
    name: string,
    options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
    callback: (lock: { name: string } | null) => Promise<T> | T,
  ): Promise<T> {
    if (this.held.has(name)) {
      if (options.ifAvailable) {
        return callback(null);
      }
      await new Promise<void>((resolve) => {
        const list = this.waiters.get(name) ?? [];
        list.push(resolve);
        this.waiters.set(name, list);
      });
    }

    this.held.add(name);
    try {
      return await callback({ name });
    } finally {
      this.held.delete(name);
      const list = this.waiters.get(name);
      const next = list?.shift();
      if (next) {
        next();
      }
    }
  }
}

/**
 * In-memory BroadcastChannel hub for multi-tab unit tests.
 */
export class InMemoryBroadcastHub {
  private readonly channels = new Map<string, Set<InMemoryChannel>>();

  createChannel(name: string): BroadcastChannelLike {
    const ch = new InMemoryChannel(name, this);
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    set.add(ch);
    return ch;
  }

  dispatch(name: string, sender: InMemoryChannel, data: unknown): void {
    const set = this.channels.get(name);
    if (!set) return;
    for (const ch of set) {
      if (ch !== sender && ch.onmessage) {
        ch.onmessage({ data });
      }
    }
  }

  remove(name: string, ch: InMemoryChannel): void {
    this.channels.get(name)?.delete(ch);
  }
}

class InMemoryChannel implements BroadcastChannelLike {
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(
    private readonly name: string,
    private readonly hub: InMemoryBroadcastHub,
  ) {}

  postMessage(message: unknown): void {
    this.hub.dispatch(this.name, this, message);
  }

  close(): void {
    this.hub.remove(this.name, this);
    this.onmessage = null;
  }
}
