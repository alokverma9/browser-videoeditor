import {
  mapMediaErrorToUserMessage,
  probeDemuxedMedia,
  type UserMediaError,
} from "../../media/codec-probe.js";
import { demuxMedia } from "../../media/demux.js";
import type { AssetStreamInfo, StorageDb } from "../../storage/idb.js";
import type { AssetPanelItem } from "./AssetPanel.js";
import { importAssets } from "./asset-service.js";
import { useTaskTrayStore } from "./task-tray-store.js";

/**
 * Loads all persisted `AssetRecord`s for `projectId` into `AssetPanelItem[]`.
 */
export async function loadProjectAssetItems(
  projectId: string,
  db: StorageDb,
): Promise<AssetPanelItem[]> {
  const records = await db.listAssets(projectId);
  return records.map((asset) => ({ asset }));
}

/**
 * Imports browser `FileList` items into IndexedDB, runs streaming SHA-256 hashing,
 * demuxes container metadata, probes WebCodecs decode support, and updates `TaskTray`.
 */
export async function importMediaFiles(options: {
  projectId: string;
  files: FileList;
  db: StorageDb;
  onRefresh: () => Promise<void>;
  onError: (err: UserMediaError) => void;
}): Promise<void> {
  const { projectId, files, db, onRefresh, onError } = options;
  const inputs = Array.from(files).map((file) => ({ file }));
  if (inputs.length === 0) return;

  const tray = useTaskTrayStore.getState();

  const { assets, hashingDone } = await importAssets(projectId, inputs, db, {
    onProgress: ({ assetId, bytesHashed, totalBytes }) => {
      const frac = totalBytes > 0 ? bytesHashed / totalBytes : 1;
      tray.upsertTask({
        id: `hash:${assetId}`,
        assetId,
        kind: "hash",
        label: "Hashing media",
        progress: frac,
        status: frac >= 1 ? "done" : "running",
      });
    },
    onBackfill: () => {
      void onRefresh();
    },
  });

  await onRefresh();

  for (let i = 0; i < inputs.length; i++) {
    const file = inputs[i]?.file;
    const record = assets[i];
    if (!file || !record) continue;

    const demuxTaskId = `demux:${record.assetId}`;
    tray.upsertTask({
      id: demuxTaskId,
      assetId: record.assetId,
      kind: "demux",
      label: `Inspect ${file.name}`,
      progress: 0.25,
      status: "running",
    });

    try {
      const demuxed = await demuxMedia(file);
      const streams: AssetStreamInfo[] = [];
      const codecs: string[] = [];

      if (demuxed.video) {
        streams.push({
          kind: "video",
          codec: demuxed.video.decoderCodec,
          width: demuxed.video.width,
          height: demuxed.video.height,
        });
        codecs.push(demuxed.video.decoderCodec);
      }
      if (demuxed.audio) {
        streams.push({
          kind: "audio",
          codec: demuxed.audio.decoderCodec,
          sampleRate: demuxed.audio.sampleRate,
          channels: demuxed.audio.numberOfChannels,
        });
        codecs.push(demuxed.audio.decoderCodec);
      }

      const probe = await probeDemuxedMedia(demuxed);
      const status = probe.supported ? "ok" : "unsupported";

      await db.putAsset({
        ...record,
        durationTicks: Math.round(demuxed.durationSeconds * 705_600_000),
        streams,
        codecs,
        status,
      });

      if (status === "unsupported") {
        onError(mapMediaErrorToUserMessage(probe.unsupportedCodecs[0] ?? codecs[0] ?? file.name));
      }
      tray.completeTask(demuxTaskId);
    } catch (err) {
      const userErr = mapMediaErrorToUserMessage(err);
      tray.failTask(demuxTaskId, userErr.message);
      onError(userErr);
    }
  }

  await hashingDone;
  await onRefresh();
}
