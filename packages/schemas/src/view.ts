import { z } from "zod";
import {
  AssetRefSchema,
  ContentHashSchema,
  ItemSchema,
  NonNegativeTickSchema,
  ProjectSettingsSchema,
  RationalSchema,
  TrackFlagsSchema,
  TrackKindSchema,
  TransitionSchema,
  UuidSchema,
} from "./project.js";

export const HistoryViewSchema = z.object({
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  undoLen: z.number().int().nonnegative(),
  redoLen: z.number().int().nonnegative(),
});

export const ItemViewSchema = z.object({
  id: UuidSchema,
  start: NonNegativeTickSchema,
  duration: NonNegativeTickSchema,
  item: ItemSchema,
});

export const TrackViewSchema = z.object({
  id: UuidSchema,
  kind: TrackKindSchema,
  name: z.string(),
  duration: NonNegativeTickSchema,
  flags: TrackFlagsSchema,
  items: z.array(ItemViewSchema),
  transitions: z.array(TransitionSchema),
});

export const SequenceViewSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  timebase: RationalSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  duration: NonNegativeTickSchema,
  tracks: z.array(TrackViewSchema),
});

export const ProjectViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  stateHash: ContentHashSchema,
  schemaVersion: z.number().int().positive(),
  id: UuidSchema,
  name: z.string(),
  settings: ProjectSettingsSchema,
  assets: z.record(UuidSchema, AssetRefSchema),
  sequences: z.array(SequenceViewSchema),
  history: HistoryViewSchema,
});

export const EnginePatchResultSchema = z.object({
  changed: z.boolean(),
  opsHash: ContentHashSchema.nullable(),
  view: ProjectViewSchema,
});

export type HistoryView = z.infer<typeof HistoryViewSchema>;
export type ItemView = z.infer<typeof ItemViewSchema>;
export type TrackView = z.infer<typeof TrackViewSchema>;
export type SequenceView = z.infer<typeof SequenceViewSchema>;
export type ProjectView = z.infer<typeof ProjectViewSchema>;
export type EnginePatchResult = z.infer<typeof EnginePatchResultSchema>;
