import {
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  type StreamTargetChunk,
} from "mediabunny";
import type { FsWritableStream } from "../storage/opfs.js";

export interface MuxedPacket {
  data: Uint8Array;
  type: "key" | "delta";
  timestampSeconds: number;
  durationSeconds: number;
}

/**
 * Wraps a `FsWritableStream` (e.g. `FileSystemWritableFileStream` or OPFS writable)
 * into a `WritableStream<StreamTargetChunk>` for `mediabunny`'s `StreamTarget`.
 * Tracks total bytes written without buffering the file in memory.
 */
export function createStreamingWritable(
  writable: FsWritableStream,
  onBytesWritten?: (totalBytes: number) => void,
): { stream: WritableStream<StreamTargetChunk>; getBytesWritten: () => number } {
  let bytesWritten = 0;

  const stream = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      const payload = new Uint8Array(chunk.data);
      // FileSystemWritableFileStream supports { type: "write", position, data }
      const maybeRandomAccess = writable as FsWritableStream & {
        write(params: { type: "write"; position: number; data: Uint8Array }): Promise<void>;
      };
      if (typeof chunk.position === "number" && chunk.position >= 0) {
        try {
          await maybeRandomAccess.write({
            type: "write",
            position: chunk.position,
            data: payload,
          });
        } catch {
          await writable.write(payload);
        }
      } else {
        await writable.write(payload);
      }
      bytesWritten = Math.max(bytesWritten, chunk.position + payload.byteLength);
      onBytesWritten?.(bytesWritten);
    },
    async close() {
      await writable.close();
    },
    async abort(reason) {
      if (typeof writable.abort === "function") {
        await writable.abort(reason);
      } else {
        await writable.close();
      }
    },
  });

  return {
    stream,
    getBytesWritten: () => bytesWritten,
  };
}

/**
 * Streaming MP4 muxer (H.264 + AAC) backed by `mediabunny` `StreamTarget`
 * with fragmented MP4 (`fastStart: "fragmented"`) so no whole-file buffer is held in RAM.
 */
export class StreamingMp4Muxer {
  private readonly output: Output;
  private readonly videoSource: EncodedVideoPacketSource;
  private readonly audioSource: EncodedAudioPacketSource;
  private readonly getBytesWrittenFn: () => number;
  private started = false;
  private finalized = false;

  constructor(options: {
    writable: FsWritableStream;
    hasAudio?: boolean;
    onBytesWritten?: (totalBytes: number) => void;
  }) {
    const { stream, getBytesWritten } = createStreamingWritable(
      options.writable,
      options.onBytesWritten,
    );
    this.getBytesWrittenFn = getBytesWritten;

    this.output = new Output({
      format: new Mp4OutputFormat({ fastStart: "fragmented" }),
      target: new StreamTarget(stream),
    });

    this.videoSource = new EncodedVideoPacketSource("avc");
    this.output.addVideoTrack(this.videoSource);

    this.audioSource = new EncodedAudioPacketSource("aac");
    if (options.hasAudio !== false) {
      this.output.addAudioTrack(this.audioSource);
    }
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.output.start();
    this.started = true;
  }

  async addVideoPacket(packet: MuxedPacket, decoderConfig?: VideoDecoderConfig): Promise<void> {
    if (!this.started) {
      await this.start();
    }
    const encoded = new EncodedPacket(
      packet.data,
      packet.type,
      packet.timestampSeconds,
      packet.durationSeconds,
    );
    await this.videoSource.add(encoded, decoderConfig ? { decoderConfig } : undefined);
  }

  async addAudioPacket(packet: MuxedPacket, decoderConfig?: AudioDecoderConfig): Promise<void> {
    if (!this.started) {
      await this.start();
    }
    const encoded = new EncodedPacket(
      packet.data,
      packet.type,
      packet.timestampSeconds,
      packet.durationSeconds,
    );
    await this.audioSource.add(encoded, decoderConfig ? { decoderConfig } : undefined);
  }

  async finalize(): Promise<number> {
    if (this.finalized) return this.getBytesWrittenFn();
    if (!this.started) {
      await this.start();
    }
    await this.output.finalize();
    this.finalized = true;
    return this.getBytesWrittenFn();
  }

  getBytesWritten(): number {
    return this.getBytesWrittenFn();
  }
}
