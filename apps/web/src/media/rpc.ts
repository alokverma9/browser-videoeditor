import { z } from "zod";

export const MEDIA_PROTOCOL_VERSION = 1 as const;

export const DemuxLimitsSchema = z
  .object({
    maxFileBytes: z.number().positive(),
    maxHeaderReadBytes: z.number().positive(),
    maxVideoWidth: z.number().int().positive(),
    maxVideoHeight: z.number().int().positive(),
    maxVideoPixels: z.number().int().positive(),
    maxDurationSeconds: z.number().positive(),
    maxVideoSamples: z.number().int().positive(),
    maxAudioSamples: z.number().int().positive(),
    maxPacketBytes: z.number().positive(),
    maxAudioChannels: z.number().int().positive(),
  })
  .partial();

export const SampleEntrySchema = z.object({
  sequenceNumber: z.number().int().nonnegative(),
  ptsSeconds: z.number(),
  durationSeconds: z.number().nonnegative(),
  isKeyframe: z.boolean(),
  byteLength: z.number().int().nonnegative(),
});

export const DemuxResultSchema = z.object({
  formatName: z.string(),
  durationSeconds: z.number().nonnegative(),
  fileBytes: z.number().int().nonnegative(),
  video: z
    .object({
      codec: z.string(),
      decoderCodec: z.string(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      decoderConfig: z.object({
        codec: z.string(),
        codedWidth: z.number().int().positive().optional(),
        codedHeight: z.number().int().positive().optional(),
        displayAspectWidth: z.number().int().positive().optional(),
        displayAspectHeight: z.number().int().positive().optional(),
        description: z.custom<Uint8Array>((v) => v instanceof Uint8Array).optional(),
      }),
      isVfr: z.boolean(),
      minFrameDurationSeconds: z.number().nullable(),
      maxFrameDurationSeconds: z.number().nullable(),
      samples: z.array(SampleEntrySchema),
    })
    .nullable(),
  audio: z
    .object({
      codec: z.string(),
      decoderCodec: z.string(),
      sampleRate: z.number().positive(),
      numberOfChannels: z.number().int().positive(),
      decoderConfig: z.object({
        codec: z.string(),
        sampleRate: z.number().positive(),
        numberOfChannels: z.number().int().positive(),
        description: z.custom<Uint8Array>((v) => v instanceof Uint8Array).optional(),
      }),
      samples: z.array(SampleEntrySchema),
    })
    .nullable(),
});

const BaseEnvelope = {
  protocolVersion: z.literal(MEDIA_PROTOCOL_VERSION),
  id: z.string().min(1),
};

export const MediaRequestSchema = z.discriminatedUnion("type", [
  z.object({ ...BaseEnvelope, type: z.literal("ping") }),
  z.object({
    ...BaseEnvelope,
    type: z.literal("demux"),
    file: z.instanceof(Blob),
    limits: DemuxLimitsSchema.optional(),
  }),
]);

export type MediaRequest = z.infer<typeof MediaRequestSchema>;

export const MediaResponseSchema = z.discriminatedUnion("type", [
  z.object({
    ...BaseEnvelope,
    kind: z.literal("response"),
    type: z.literal("pong"),
    ready: z.literal(true),
  }),
  z.object({
    ...BaseEnvelope,
    kind: z.literal("response"),
    type: z.literal("demuxed"),
    result: DemuxResultSchema,
  }),
  z.object({
    ...BaseEnvelope,
    kind: z.literal("response"),
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);

export type MediaResponse = z.infer<typeof MediaResponseSchema>;
