import type { CommitRecord, ProjectRecord, StorageDb } from "./idb.js";
import { type FsDirHandle, type ObjectStore, parseSha256Hex, sha256Hex } from "./opfs.js";

export interface PermissionCapableDirHandle extends FsDirHandle {
  queryPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
}

/**
 * Checks and optionally requests readwrite permission on a mirrored folder handle.
 */
export async function ensureMirrorPermission(
  handle: PermissionCapableDirHandle,
  requestIfNeeded = true,
): Promise<boolean> {
  if (handle.queryPermission) {
    const state = await handle.queryPermission({ mode: "readwrite" });
    if (state === "granted") return true;
    if (requestIfNeeded && handle.requestPermission) {
      return (await handle.requestPermission({ mode: "readwrite" })) === "granted";
    }
    return false;
  }
  return true;
}

async function ensureSubdir(root: FsDirHandle, segments: string[]): Promise<FsDirHandle> {
  let cur = root;
  for (const seg of segments) {
    cur = await cur.getDirectoryHandle(seg, { create: true });
  }
  return cur;
}

async function writeFileBytes(dir: FsDirHandle, name: string, bytes: Uint8Array): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();
}

/**
 * Mirrors a project's metadata, commits, and content-addressed objects to a user-chosen disk folder.
 */
export async function mirrorProjectToFolder(
  project: ProjectRecord,
  commits: CommitRecord[],
  objectHashes: string[],
  store: ObjectStore,
  mirrorRoot: PermissionCapableDirHandle,
): Promise<{ objectsWritten: number; commitsWritten: number }> {
  const allowed = await ensureMirrorPermission(mirrorRoot, true);
  if (!allowed) {
    throw new Error("Permission denied for backup folder");
  }

  const projDir = await ensureSubdir(mirrorRoot, [project.projectId]);
  await writeFileBytes(
    projDir,
    "project.json",
    new TextEncoder().encode(JSON.stringify(project, null, 2)),
  );

  const commitsDir = await ensureSubdir(projDir, ["commits"]);
  let commitsWritten = 0;
  for (const commit of commits) {
    const hex = parseSha256Hex(commit.hash);
    await writeFileBytes(
      commitsDir,
      `${hex}.json`,
      new TextEncoder().encode(JSON.stringify(commit, null, 2)),
    );
    commitsWritten += 1;
  }

  let objectsWritten = 0;
  for (const hash of objectHashes) {
    const bytes = await store.getObject(project.projectId, hash);
    if (!bytes) continue;
    const hex = parseSha256Hex(hash);
    const shardDir = await ensureSubdir(projDir, ["objects", hex.slice(0, 2), hex.slice(2, 4)]);
    await writeFileBytes(shardDir, hex, bytes);
    objectsWritten += 1;
  }

  return { objectsWritten, commitsWritten };
}

/**
 * Restores projects, commits, and verified objects from a mirror folder into IDB + OPFS.
 */
export async function restoreFromMirrorFolder(
  mirrorRoot: PermissionCapableDirHandle,
  db: StorageDb,
  store: ObjectStore,
): Promise<{ projectsRestored: number; objectsRestored: number }> {
  const allowed = await ensureMirrorPermission(mirrorRoot, true);
  if (!allowed) {
    throw new Error("Permission denied for backup folder");
  }

  let projectsRestored = 0;
  let objectsRestored = 0;

  for await (const [, entry] of mirrorRoot.entries()) {
    if (entry.kind !== "directory") continue;
    let projectJson: string;
    try {
      const projHandle = await entry.getFileHandle("project.json", { create: false });
      const file = await projHandle.getFile();
      projectJson = new TextDecoder().decode(await file.arrayBuffer());
    } catch {
      continue;
    }

    const project = JSON.parse(projectJson) as ProjectRecord;
    await db.putProject(project);
    projectsRestored += 1;

    // Restore commits if present
    try {
      const commitsDir = await entry.getDirectoryHandle("commits", { create: false });
      for await (const [name, cHandle] of commitsDir.entries()) {
        if (cHandle.kind !== "file" || !name.endsWith(".json")) continue;
        const text = new TextDecoder().decode(await (await cHandle.getFile()).arrayBuffer());
        const commit = JSON.parse(text) as CommitRecord;
        const existingRef = await db.getRef(project.projectId, project.headRef);
        await db.commitRefUpdateCas(commit, project.headRef, existingRef?.version ?? null);
      }
    } catch {
      // No commits directory yet.
    }

    // Restore sharded objects with SHA-256 verification
    try {
      const objsDir = await entry.getDirectoryHandle("objects", { create: false });
      for await (const [, aaEntry] of objsDir.entries()) {
        if (aaEntry.kind !== "directory") continue;
        for await (const [, bbEntry] of aaEntry.entries()) {
          if (bbEntry.kind !== "directory") continue;
          for await (const [hexName, objHandle] of bbEntry.entries()) {
            if (objHandle.kind !== "file") continue;
            const bytes = new Uint8Array(await (await objHandle.getFile()).arrayBuffer());
            const actualHex = await sha256Hex(bytes);
            if (actualHex !== hexName) {
              throw new Error(`Mirror object corrupt: expected ${hexName}, got ${actualHex}`);
            }
            await store.putObject(project.projectId, `sha256:${hexName}`, bytes);
            objectsRestored += 1;
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === "NotFoundError") {
        continue;
      }
      throw err;
    }
  }

  return { projectsRestored, objectsRestored };
}
