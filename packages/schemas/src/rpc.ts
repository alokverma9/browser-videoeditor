import { z } from "zod";
import {
  MilliDbSchema,
  NonNegativeTickSchema,
  RationalSchema,
  SourceRangeSchema,
  TickSchema,
  TrackKindSchema,
  UuidSchema,
} from "./project.js";
import { EnginePatchResultSchema, ProjectViewSchema } from "./view.js";

/** Wire protocol version for UI <-> Engine Worker RPC. */
export const ENGINE_PROTOCOL_VERSION = 1 as const;

export const SequenceSettingsOpSchema = z.object({
  name: z.string().min(1).max(200),
  timebase: RationalSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const OpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("add_track"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    kind: TrackKindSchema,
    name: z.string(),
    index: z.number().int().nonnegative(),
  }),
  z.object({
    op: z.literal("remove_track"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
  }),
  z.object({
    op: z.literal("insert_clip"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    index: z.number().int().nonnegative(),
    clip_id: UuidSchema,
    asset_id: UuidSchema,
    source_range: SourceRangeSchema,
    duration: NonNegativeTickSchema,
    mode: z.enum(["insert", "overwrite"]),
  }),
  z.object({
    op: z.literal("insert_gap"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    index: z.number().int().nonnegative(),
    gap_id: UuidSchema,
    duration: NonNegativeTickSchema,
  }),
  z.object({
    op: z.literal("remove_item"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    item_id: UuidSchema,
    mode: z.enum(["ripple", "lift"]),
    replacement_gap_id: UuidSchema.nullable().optional(),
  }),
  z.object({
    op: z.literal("split_item"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    item_id: UuidSchema,
    at: TickSchema,
    new_id: UuidSchema,
  }),
  z.object({
    op: z.literal("merge_items"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    left_id: UuidSchema,
    right_id: UuidSchema,
  }),
  z.object({
    op: z.literal("trim_item"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    item_id: UuidSchema,
    edge: z.enum(["start", "end"]),
    delta: TickSchema,
    mode: z.enum(["ripple", "roll", "slip"]),
  }),
  z.object({
    op: z.literal("move_item"),
    seq_id: UuidSchema,
    from_track: UuidSchema,
    to_track: UuidSchema,
    item_id: UuidSchema,
    index: z.number().int().nonnegative(),
    mode: z.enum(["insert", "overwrite"]),
    source_gap_id: UuidSchema.nullable().optional(),
  }),
  z.object({
    op: z.literal("set_prop"),
    target: z.record(z.string(), z.unknown()),
    path: z.string(),
    value: z.record(z.string(), z.unknown()),
  }),
  z.object({
    op: z.literal("add_effect"),
    target: z.record(z.string(), z.unknown()),
    effect_id: UuidSchema,
    kind: z.string().min(1),
    params: z.record(z.string(), z.number().int().safe()),
  }),
  z.object({
    op: z.literal("remove_effect"),
    target: z.record(z.string(), z.unknown()),
    effect_id: UuidSchema,
  }),
  z.object({
    op: z.literal("set_transition"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    between: z.tuple([UuidSchema, UuidSchema]),
    transition: z.record(z.string(), z.unknown()).nullable(),
  }),
  z.object({
    op: z.literal("add_caption"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    index: z.number().int().nonnegative(),
    item_id: UuidSchema,
    caption_id: UuidSchema,
    duration: NonNegativeTickSchema,
    text: z.string().max(500),
    style_ref: z.string(),
  }),
  z.object({
    op: z.literal("edit_caption"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    caption_id: UuidSchema,
    duration: NonNegativeTickSchema,
    text: z.string().max(500),
    style_ref: z.string(),
  }),
  z.object({
    op: z.literal("remove_caption"),
    seq_id: UuidSchema,
    track_id: UuidSchema,
    caption_id: UuidSchema,
  }),
  z.object({
    op: z.literal("set_gain"),
    target: z.record(z.string(), z.unknown()),
    gain: MilliDbSchema,
  }),
  z.object({
    op: z.literal("create_sequence"),
    seq_id: UuidSchema,
    settings: SequenceSettingsOpSchema,
  }),
  z.object({
    op: z.literal("delete_sequence"),
    seq_id: UuidSchema,
  }),
  z.object({
    op: z.literal("set_sequence_settings"),
    seq_id: UuidSchema,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    timebase: RationalSchema,
  }),
]);

export const EngineRequestSchema = z.discriminatedUnion("type", [
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("ping"),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("createEmpty"),
    projectId: UuidSchema,
    name: z.string().min(1).max(200),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("loadProject"),
    projectJson: z.string().min(2),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("dispatch"),
    ops: z.array(OpSchema).min(1),
    coalesceKey: z.string().optional(),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("undo"),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("redo"),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    id: z.string().min(1),
    type: z.literal("getView"),
  }),
]);

export const EngineResponseSchema = z.discriminatedUnion("type", [
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("response"),
    id: z.string().min(1),
    type: z.literal("pong"),
    version: z.string(),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("response"),
    id: z.string().min(1),
    type: z.literal("view"),
    view: ProjectViewSchema,
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("response"),
    id: z.string().min(1),
    type: z.literal("patch"),
    result: EnginePatchResultSchema,
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("response"),
    id: z.string().min(1),
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
]);

export const EngineEventSchema = z.discriminatedUnion("event", [
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("event"),
    event: z.literal("ready"),
    version: z.string(),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("event"),
    event: z.literal("viewUpdated"),
    view: ProjectViewSchema,
    opsHash: z.string().nullable(),
  }),
  z.object({
    protocolVersion: z.literal(ENGINE_PROTOCOL_VERSION),
    kind: z.literal("event"),
    event: z.literal("engineError"),
    code: z.string(),
    message: z.string(),
  }),
]);

export const EngineOutboundMessageSchema = z.union([EngineResponseSchema, EngineEventSchema]);

export type Op = z.infer<typeof OpSchema>;
export type EngineRequest = z.infer<typeof EngineRequestSchema>;
export type EngineResponse = z.infer<typeof EngineResponseSchema>;
export type EngineEvent = z.infer<typeof EngineEventSchema>;
export type EngineOutboundMessage = z.infer<typeof EngineOutboundMessageSchema>;
