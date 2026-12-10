//! Atomic, invertible edit operations for `FrameForge` timelines.
//!
//! Defines the [`Op`] enum and its parameter types, matching `API_SPEC.md`
//! Appendix A. Every operation carries caller-minted `UUIDv7` identifiers for
//! newly created entities, positions in [`Tick`]s, and fixed-point values.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::fixed::{MilliDb, Ppm};
use crate::id::{AssetId, CaptionId, EffectId, ItemId, SequenceId, TrackId, TransitionId};
use crate::model::{SourceRange, TrackKind, TransitionKind};
use crate::time::{Rational, Tick};

/// Insertion mode for clip placement and item moves.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InsertMode {
    /// Insert at the given index, shifting subsequent items later.
    Insert,
    /// Overwrite items in the target range.
    Overwrite,
}

/// Removal mode for deleting a timeline item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RemoveMode {
    /// Remove the item and close the gap by shifting subsequent items earlier.
    Ripple,
    /// Replace the item with a [`crate::model::Gap`] of the same duration.
    Lift,
}

/// Which edge of an item is being trimmed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrimEdge {
    /// The in-point (start) of the item.
    Start,
    /// The out-point (end) of the item.
    End,
}

/// Trim mode controlling how adjacent items respond.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrimMode {
    /// Adjust this item's duration and shift subsequent items.
    Ripple,
    /// Adjust this item's edge and the adjacent item's opposite edge equally.
    Roll,
    /// Shift the source in/out window without changing timeline duration.
    Slip,
}

/// Target of a [`Op::SetProp`] operation.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PropTarget {
    /// A clip on a track.
    Clip {
        /// Sequence containing the track.
        seq_id: SequenceId,
        /// Track containing the clip.
        track_id: TrackId,
        /// Clip item identifier.
        item_id: ItemId,
    },
    /// A track in a sequence.
    Track {
        /// Sequence containing the track.
        seq_id: SequenceId,
        /// Track identifier.
        track_id: TrackId,
    },
}

/// Typed allowlist of mutable properties for [`Op::SetProp`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PropPath {
    /// Clip opacity (0 ..= `1_000_000` ppm).
    Opacity,
    /// Clip 2D horizontal translation.
    TransformX,
    /// Clip 2D vertical translation.
    TransformY,
    /// Clip 2D horizontal scale.
    TransformScaleX,
    /// Clip 2D vertical scale.
    TransformScaleY,
    /// Clip 2D rotation in degrees.
    TransformRotationDeg,
    /// Clip crop top inset (0.0 ..= 1.0).
    CropTop,
    /// Clip crop right inset (0.0 ..= 1.0).
    CropRight,
    /// Clip crop bottom inset (0.0 ..= 1.0).
    CropBottom,
    /// Clip crop left inset (0.0 ..= 1.0).
    CropLeft,
    /// Track mute flag.
    TrackMuted,
    /// Track solo flag.
    TrackSolo,
    /// Track locked flag.
    TrackLocked,
}

/// Typed value for [`Op::SetProp`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
pub enum PropValue {
    /// Fixed-point parts-per-million numeric value.
    Ppm(Ppm),
    /// Boolean flag.
    Bool(bool),
}

/// Target of [`Op::AddEffect`] / [`Op::RemoveEffect`].
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EffectTarget {
    /// A clip on a track.
    Clip {
        /// Sequence containing the track.
        seq_id: SequenceId,
        /// Track containing the clip.
        track_id: TrackId,
        /// Clip item identifier.
        item_id: ItemId,
    },
}

/// Target of [`Op::SetGain`].
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum GainTarget {
    /// Clip on a track.
    Clip {
        /// Sequence containing the track.
        seq_id: SequenceId,
        /// Track containing the clip.
        track_id: TrackId,
        /// Clip item identifier.
        item_id: ItemId,
    },
}

/// Sequence creation/update settings.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SequenceSettings {
    /// Human-readable sequence name.
    pub name: String,
    /// Frame width in pixels.
    pub width: u32,
    /// Frame height in pixels.
    pub height: u32,
    /// Sequence timebase (ticks per second).
    pub timebase: Rational,
}

/// Specification for a transition between two adjacent items.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TransitionSpec {
    /// Caller-minted transition identifier.
    pub transition_id: TransitionId,
    /// Transition kind (e.g. `Crossfade`).
    pub kind: TransitionKind,
    /// Overlap duration in ticks.
    pub duration: Tick,
}

/// Atomic edit operation on a [`crate::model::Project`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    /// Add a new track to a sequence at `index`.
    AddTrack {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `kind` parameter.
        kind: TrackKind,
        /// `index` parameter.
        index: usize,
    },
    /// Remove a track from a sequence.
    RemoveTrack {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
    },
    /// Insert a clip into a track at `index`.
    InsertClip {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `index` parameter.
        index: usize,
        /// `clip_id` parameter.
        clip_id: ItemId,
        /// `asset_id` parameter.
        asset_id: AssetId,
        /// `source_range` parameter.
        source_range: SourceRange,
        /// `duration` parameter.
        duration: Tick,
        /// `mode` parameter.
        mode: InsertMode,
    },
    /// Insert a gap into a track at `index`.
    InsertGap {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `index` parameter.
        index: usize,
        /// `gap_id` parameter.
        gap_id: ItemId,
        /// `duration` parameter.
        duration: Tick,
    },
    /// Remove an item from a track.
    RemoveItem {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `item_id` parameter.
        item_id: ItemId,
        /// `mode` parameter.
        mode: RemoveMode,
    },
    /// Split an item at `at` ticks from its start, creating `new_id` as the right half.
    SplitItem {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `item_id` parameter.
        item_id: ItemId,
        /// `at` parameter.
        at: Tick,
        /// `new_id` parameter.
        new_id: ItemId,
    },
    /// Merge two contiguous items from the same source.
    MergeItems {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `left_id` parameter.
        left_id: ItemId,
        /// `right_id` parameter.
        right_id: ItemId,
    },
    /// Trim an item's start or end edge by `delta` ticks.
    TrimItem {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `item_id` parameter.
        item_id: ItemId,
        /// `edge` parameter.
        edge: TrimEdge,
        /// `delta` parameter.
        delta: Tick,
        /// `mode` parameter.
        mode: TrimMode,
    },
    /// Move an item within or across compatible tracks.
    MoveItem {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `from_track` parameter.
        from_track: TrackId,
        /// `to_track` parameter.
        to_track: TrackId,
        /// `item_id` parameter.
        item_id: ItemId,
        /// `index` parameter.
        index: usize,
        /// `mode` parameter.
        mode: InsertMode,
    },
    /// Set a typed property on a clip or track.
    SetProp {
        /// `target` parameter.
        target: PropTarget,
        /// `path` parameter.
        path: PropPath,
        /// `value` parameter.
        value: PropValue,
    },
    /// Attach an effect to a clip.
    AddEffect {
        /// `target` parameter.
        target: EffectTarget,
        /// `effect_id` parameter.
        effect_id: EffectId,
        /// `kind` parameter.
        kind: String,
        /// `params` parameter.
        params: BTreeMap<String, i64>,
    },
    /// Remove an effect from a clip.
    RemoveEffect {
        /// `target` parameter.
        target: EffectTarget,
        /// `effect_id` parameter.
        effect_id: EffectId,
    },
    /// Set or clear a transition between two adjacent items.
    SetTransition {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `between` parameter.
        between: [ItemId; 2],
        /// `transition` parameter.
        transition: Option<TransitionSpec>,
    },
    /// Add a caption item to a caption track.
    AddCaption {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `index` parameter.
        index: usize,
        /// `item_id` parameter.
        item_id: ItemId,
        /// `caption_id` parameter.
        caption_id: CaptionId,
        /// `duration` parameter.
        duration: Tick,
        /// `text` parameter.
        text: String,
        /// `style_ref` parameter.
        style_ref: String,
    },
    /// Edit an existing caption item.
    EditCaption {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `caption_id` parameter.
        caption_id: CaptionId,
        /// `duration` parameter.
        duration: Tick,
        /// `text` parameter.
        text: String,
        /// `style_ref` parameter.
        style_ref: String,
    },
    /// Remove a caption item from a caption track.
    RemoveCaption {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `track_id` parameter.
        track_id: TrackId,
        /// `caption_id` parameter.
        caption_id: CaptionId,
    },
    /// Set audio gain in milli-dB on a clip or track.
    SetGain {
        /// `target` parameter.
        target: GainTarget,
        /// `gain` parameter.
        gain: MilliDb,
    },
    /// Create a new sequence.
    CreateSequence {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `settings` parameter.
        settings: SequenceSettings,
    },
    /// Delete a sequence.
    DeleteSequence {
        /// `seq_id` parameter.
        seq_id: SequenceId,
    },
    /// Update sequence resolution and timebase.
    SetSequenceSettings {
        /// `seq_id` parameter.
        seq_id: SequenceId,
        /// `width` parameter.
        width: u32,
        /// `height` parameter.
        height: u32,
        /// `timebase` parameter.
        timebase: Rational,
    },
}
