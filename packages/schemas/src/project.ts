import "./config.js";
import { z } from "zod";

/** UUIDv7 (or standard UUID) identifier string. */
export const UuidSchema = z.string().uuid();

/** Canonical SHA-256 content hash (`sha256:<64 hex>`). */
export const ContentHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);

/** Integer timeline tick (705,600,000 ticks/sec). */
export const TickSchema = z.number().int().safe();

/** Non-negative integer timeline tick. */
export const NonNegativeTickSchema = TickSchema.nonnegative();

/** Positive rational number (e.g., frame rate or sample rate). */
export const RationalSchema = z.object({
  num: z.number().int().positive(),
  den: z.number().int().positive(),
});

/** Fixed-point parts-per-million integer. */
export const PpmSchema = z.number().int().safe();

/** Fixed-point milli-decibels integer. */
export const MilliDbSchema = z.number().int().safe();

export const AssetKindSchema = z.enum(["video", "audio", "video_audio", "image"]);

export const AssetRefSchema = z.object({
  id: UuidSchema,
  kind: AssetKindSchema,
  duration: NonNegativeTickSchema.nullable(),
  source_timebase: RationalSchema.nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  content_hash: ContentHashSchema.nullable(),
  missing: z.boolean(),
});

export const TrackKindSchema = z.enum(["video", "audio", "caption"]);

export const TrackFlagsSchema = z.object({
  muted: z.boolean(),
  solo: z.boolean(),
  locked: z.boolean(),
  hidden: z.boolean(),
});

export const TransitionKindSchema = z.enum(["crossfade"]);

export const TransitionSchema = z.object({
  id: UuidSchema,
  left_item_id: UuidSchema,
  right_item_id: UuidSchema,
  kind: TransitionKindSchema,
  duration: NonNegativeTickSchema,
});

export const SourceRangeSchema = z.object({
  start: NonNegativeTickSchema,
  end: NonNegativeTickSchema,
});

export const TransformSchema = z.object({
  x: PpmSchema,
  y: PpmSchema,
  scale_x: PpmSchema,
  scale_y: PpmSchema,
  rotation_micro_deg: z.number().int().safe(),
});

export const CropSchema = z.object({
  top: PpmSchema,
  right: PpmSchema,
  bottom: PpmSchema,
  left: PpmSchema,
});

export const EffectSchema = z.object({
  id: UuidSchema,
  kind: z.string().min(1),
  params: z.record(z.string(), z.number().int().safe()),
});

export const ClipPropsSchema = z.object({
  transform: TransformSchema,
  opacity: PpmSchema,
  crop: CropSchema,
  gain: MilliDbSchema,
  effects: z.array(EffectSchema).max(32),
  fade_in: NonNegativeTickSchema,
  fade_out: NonNegativeTickSchema,
});

export const ClipItemSchema = z.object({
  type: z.literal("clip"),
  id: UuidSchema,
  asset_id: UuidSchema,
  source_range: SourceRangeSchema,
  duration: NonNegativeTickSchema,
  linked_to: UuidSchema.nullable(),
  props: ClipPropsSchema,
});

export const GapItemSchema = z.object({
  type: z.literal("gap"),
  id: UuidSchema,
  duration: NonNegativeTickSchema,
});

export const CaptionItemSchema = z.object({
  type: z.literal("caption"),
  id: UuidSchema,
  caption_id: UuidSchema,
  duration: NonNegativeTickSchema,
  text: z.string().max(500),
  style_ref: z.string(),
});

export const ItemSchema = z.discriminatedUnion("type", [
  ClipItemSchema,
  GapItemSchema,
  CaptionItemSchema,
]);

export const TrackSchema = z.object({
  id: UuidSchema,
  kind: TrackKindSchema,
  name: z.string(),
  items: z.array(ItemSchema).max(20_000),
  transitions: z.array(TransitionSchema),
  flags: TrackFlagsSchema,
});

export const SequenceSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  timebase: RationalSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tracks: z.array(TrackSchema).max(64),
});

export const ProjectSettingsSchema = z.object({
  default_sequence_id: UuidSchema.nullable(),
  audio_sample_rate: z.number().int().positive(),
});

/** Schema for imported FrameForge v1 project files (`PROJECT_FORMAT.md`). */
export const ProjectFileSchema = z.object({
  schema_version: z.literal(1),
  id: UuidSchema,
  name: z.string().min(1).max(200),
  assets: z.record(UuidSchema, AssetRefSchema),
  sequences: z.array(SequenceSchema).max(32),
  settings: ProjectSettingsSchema,
});

export type AssetKind = z.infer<typeof AssetKindSchema>;
export type AssetRef = z.infer<typeof AssetRefSchema>;
export type TrackKind = z.infer<typeof TrackKindSchema>;
export type TrackFlags = z.infer<typeof TrackFlagsSchema>;
export type Transition = z.infer<typeof TransitionSchema>;
export type ClipProps = z.infer<typeof ClipPropsSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Track = z.infer<typeof TrackSchema>;
export type Sequence = z.infer<typeof SequenceSchema>;
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;
export type ProjectFile = z.infer<typeof ProjectFileSchema>;
