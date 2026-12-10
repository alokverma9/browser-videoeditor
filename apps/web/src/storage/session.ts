import { getEngineClient } from "../engine/engine-client.js";
import { AutosaveScheduler, type AutosaveSnapshot } from "./autosave.js";
import { type ProjectRecord, StorageDb } from "./idb.js";
import { type LockMode, ProjectLock } from "./lock.js";
import { OpfsObjectStore } from "./opfs.js";
import { requestPersistentStorage } from "./quota.js";
import { enterSessionSafeModeCheck, markSessionCleanExit } from "./safe-mode.js";
import { recoverProject, type WalEngineAdapter, WalManager } from "./wal.js";

export interface SessionCallbacks {
  onProjectsChange: (projects: ProjectRecord[]) => void;
  onActiveProjectChange: (projectId: string | null) => void;
  onLockModeChange: (mode: LockMode) => void;
  onAutosaveChange: (snapshot: AutosaveSnapshot) => void;
  onSafeModeChange: (safeMode: boolean) => void;
}

/**
 * Coordinates IndexedDB, OPFS, Web Locks, WAL recovery, autosave, and safe mode
 * for the active browser editor session.
 */
export class PersistenceSession {
  private db: StorageDb | null = null;
  private store: OpfsObjectStore | null = null;
  private lock: ProjectLock | null = null;
  private autosave: AutosaveScheduler | null = null;
  private activeProjectId: string | null = null;
  private initialized = false;

  constructor(private readonly callbacks: SessionCallbacks) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    this.db = await StorageDb.open();
    if (typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function") {
      try {
        this.store = await OpfsObjectStore.openBrowser();
      } catch {
        this.store = null;
      }
    }

    const safeState = await enterSessionSafeModeCheck(this.db);
    this.callbacks.onSafeModeChange(safeState.safeMode);

    const projects = await this.db.listProjects();
    this.callbacks.onProjectsChange(projects);

    if (projects[0]) {
      await this.openProject(projects[0].projectId);
    }
  }

  async markCleanExit(): Promise<void> {
    await this.autosave?.flush().catch(() => {});
    if (this.db) {
      await markSessionCleanExit(this.db);
    }
  }

  async createProject(projectId: string, name: string): Promise<ProjectRecord> {
    const db = this.db ?? (await StorageDb.open());
    this.db = db;

    const now = Date.now();
    const record: ProjectRecord = {
      projectId,
      name,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
      engineVersion: "0.1.0",
      headRef: "refs/heads/main",
    };
    await db.putProject(record);
    void requestPersistentStorage();

    const projects = await db.listProjects();
    this.callbacks.onProjectsChange(projects);
    await this.openProject(projectId);
    return record;
  }

  async renameProject(projectId: string, newName: string): Promise<void> {
    if (!this.db) return;
    const existing = await this.db.getProject(projectId);
    if (!existing) return;
    await this.db.putProject({ ...existing, name: newName, updatedAt: Date.now() });
    this.callbacks.onProjectsChange(await this.db.listProjects());
  }

  async deleteProject(projectId: string): Promise<void> {
    if (!this.db) return;
    if (this.activeProjectId === projectId) {
      await this.closeActiveProject();
    }
    await this.db.deleteProject(projectId);
    await this.store?.deleteProjectData(projectId);
    const projects = await this.db.listProjects();
    this.callbacks.onProjectsChange(projects);
    if (this.activeProjectId === null && projects[0]) {
      await this.openProject(projects[0].projectId);
    }
  }

  async openProject(projectId: string): Promise<void> {
    if (!this.db) return;
    if (this.activeProjectId === projectId && this.lock) return;

    await this.closeActiveProject();
    const project = await this.db.getProject(projectId);
    if (!project) return;

    this.activeProjectId = projectId;
    this.callbacks.onActiveProjectChange(projectId);

    const lock = new ProjectLock({
      projectId,
      onModeChange: (mode) => this.callbacks.onLockModeChange(mode),
      onBeforeYield: async () => {
        await this.autosave?.flush().catch(() => {});
      },
    });
    this.lock = lock;
    const mode = await lock.acquire();
    this.callbacks.onLockModeChange(mode);

    const client = getEngineClient();
    if (this.store) {
      const wal = new WalManager({
        projectId,
        db: this.db,
        store: this.store,
      });
      await wal.initFromMeta();

      this.autosave = new AutosaveScheduler({
        flushDelayMs: 300,
        maxWaitMs: 1000,
        onStatusChange: (snap) => this.callbacks.onAutosaveChange(snap),
        writeBatch: async (items) => {
          for (const item of items) {
            await wal.append(item.ops, item.opsHash);
          }
          if (this.db) {
            const cur = await this.db.getProject(projectId);
            if (cur) {
              await this.db.putProject({ ...cur, updatedAt: Date.now() });
              this.callbacks.onProjectsChange(await this.db.listProjects());
            }
          }
        },
      });

      const pendingReplays: string[] = [];
      const adapter: WalEngineAdapter = {
        exportSnapshot: () => "",
        applyReplay: (opsJson: string) => {
          pendingReplays.push(opsJson);
        },
        stateHash: () => "",
      };

      await recoverProject({
        projectId,
        db: this.db,
        store: this.store,
        loadFromSnapshot: () => adapter,
        loadInitial: async () => adapter,
      });

      await client.createEmpty(projectId, project.name);
      for (const opsJson of pendingReplays) {
        await client.dispatch(JSON.parse(opsJson) as never);
      }
    } else {
      await client.createEmpty(projectId, project.name);
    }
  }

  async takeOverLock(): Promise<void> {
    if (!this.lock) return;
    const mode = await this.lock.takeOver();
    this.callbacks.onLockModeChange(mode);
  }

  recordEdit(ops: unknown[], opsHash: string): void {
    if (!this.lock?.isWriter) return;
    this.autosave?.enqueue({ ops, opsHash });
  }

  async flushNow(): Promise<void> {
    await this.autosave?.flush();
  }

  getDb(): StorageDb | null {
    return this.db;
  }

  private async closeActiveProject(): Promise<void> {
    await this.autosave?.flush().catch(() => {});
    this.autosave?.dispose();
    this.autosave = null;
    await this.lock?.close();
    this.lock = null;
    this.activeProjectId = null;
    this.callbacks.onActiveProjectChange(null);
  }
}
