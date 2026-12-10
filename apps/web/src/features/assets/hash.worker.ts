import { streamFileSha256 } from "./sha256-stream.js";

export interface HashWorkerRequest {
  type: "hash";
  assetId: string;
  file: Blob;
}

export type HashWorkerResponse =
  | { type: "progress"; assetId: string; bytesHashed: number; totalBytes: number }
  | { type: "done"; assetId: string; contentHash: string }
  | { type: "error"; assetId: string; message: string };

self.onmessage = async (event: MessageEvent<HashWorkerRequest>) => {
  const msg = event.data;
  if (msg.type !== "hash") return;

  try {
    const contentHash = await streamFileSha256(msg.file, (bytesHashed, totalBytes) => {
      self.postMessage({
        type: "progress",
        assetId: msg.assetId,
        bytesHashed,
        totalBytes,
      } satisfies HashWorkerResponse);
    });
    self.postMessage({
      type: "done",
      assetId: msg.assetId,
      contentHash,
    } satisfies HashWorkerResponse);
  } catch (err) {
    self.postMessage({
      type: "error",
      assetId: msg.assetId,
      message: err instanceof Error ? err.message : String(err),
    } satisfies HashWorkerResponse);
  }
};
