//! Core project and timeline data model.
//!
//! All persisted types are deterministic: maps use [`BTreeMap`], times use
//! [`Tick`], numeric properties use fixed-point [`Ppm`] / [`MilliDb`], and
//! identifiers use caller-minted `UUIDv7` newtypes. No floating-point types
//! appear anywhere in this module.

use crate::fixed::{MilliDb, Ppm};
use crate::id::{
    AssetId, CaptionId, EffectId, ItemId, ProjectId, SequenceId, TrackId, TransitionId,
};
use crate::time::{Rational, Tick, TimeError};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Current project schema version.
pub const CURRENT_SCHEMA_VERSION: u32 = 1;

/// Root project document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    /// Format schema version (currently `1`).
    pub schema_version: u32,
    /// Unique project identifier.
    pub id: ProjectId,
    /// Human-readable project title.
    pub name: String,
    /// Pool of media assets shared across all sequences in this project.
    pub assets: BTreeMap<AssetId, AssetRef>,
    /// Ordered list of sequences (including format variants per ADR-0008).
    pub sequences: Vec<Sequence>,
    /// Project-wide settings.
    pub settings: ProjectSettings,
}

/// Project-wide settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectSettings {
    /// Optional default sequence opened by the editor.
    pub default_sequence_id: Option<SequenceId>,
    /// Master audio sample rate in Hz (e.g., `48_000`).
    pub audio_sample_rate: i64,
}

impl Default for ProjectSettings {
    fn default() -> Self {
        Self {
            default_sequence_id: None,
            audio_sample_rate: 48_000,
        }
    }
}

/// Media stream classification for an [`AssetRef`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetKind {
    /// Video-only media.
    Video,
    /// Audio-only media.
    Audio,
    /// Muxed video and audio media.
    VideoAudio,
    /// Still image asset.
    Image,
}

/// Reference to a user-owned media file in the project's asset pool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssetRef {
    /// Unique asset identifier.
    pub id: AssetId,
    /// Stream classification.
    pub kind: AssetKind,
    /// Known media duration in ticks (`None` for still images or unprobed files).
    pub duration: Option<Tick>,
    /// Source media timebase (seconds per PTS unit), if known.
    pub source_timebase: Option<Rational>,
    /// Pixel width, if video or image.
    pub width: Option<u32>,
    /// Pixel height, if video or image.
    pub height: Option<u32>,
    /// Content hash (`sha256:<hex>`), backfilled once streaming hash completes.
    pub content_hash: Option<String>,
    /// Whether the backing file handle is currently missing / needs relink.
    pub missing: bool,
}

/// An edited timeline sequence (e.g., main 16:9 edit or 9:16 Reels variant).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sequence {
    /// Unique sequence identifier.
    pub id: SequenceId,
    /// Sequence name.
    pub name: String,
    /// Sequence frame rate / timebase (frames per second, e.g., `30/1` or `24000/1001`).
    pub timebase: Rational,
    /// Frame width in pixels.
    pub width: u32,
    /// Frame height in pixels.
    pub height: u32,
    /// Ordered list of tracks.
    pub tracks: Vec<Track>,
}

/// Track media type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    /// Visual track (video clips, images, overlays).
    Video,
    /// Audio track.
    Audio,
    /// Caption / subtitle track.
    Caption,
}

/// Per-track playback and edit state flags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct TrackFlags {
    /// Track audio/video output is muted.
    pub muted: bool,
    /// Track is soloed.
    pub solo: bool,
    /// Track is locked against edits.
    pub locked: bool,
    /// Track is hidden in the timeline/preview.
    pub hidden: bool,
}

/// An ordered sequence of non-overlapping timeline items.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Track {
    /// Unique track identifier.
    pub id: TrackId,
    /// Track kind.
    pub kind: TrackKind,
    /// Track label.
    pub name: String,
    /// Ordered items; start position of item `i` is the sum of durations `0..i`.
    pub items: Vec<Item>,
    /// Transitions between adjacent items on this track.
    pub transitions: Vec<Transition>,
    /// Track state flags.
    pub flags: TrackFlags,
}

impl Track {
    /// Derives `(item_id, start_tick, duration_tick)` for every item on the track
    /// by computing the prefix sum of item durations (ADR-0007).
    pub fn item_starts(&self) -> Result<Vec<(ItemId, Tick, Tick)>, TimeError> {
        let mut cursor = Tick::ZERO;
        let mut out = Vec::with_capacity(self.items.len());
        for item in &self.items {
            let dur = item.duration();
            out.push((item.id(), cursor, dur));
            cursor = cursor.checked_add(dur)?;
        }
        Ok(out)
    }

    /// Returns the total duration of all items on this track.
    pub fn total_duration(&self) -> Result<Tick, TimeError> {
        let mut total = Tick::ZERO;
        for item in &self.items {
            total = total.checked_add(item.duration())?;
        }
        Ok(total)
    }
}

/// Supported transition types between adjacent items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransitionKind {
    /// Linear audio/video crossfade.
    Crossfade,
}

/// A transition spanning the boundary between two adjacent items on a track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transition {
    /// Unique transition identifier.
    pub id: TransitionId,
    /// Preceding item ID.
    pub left_item_id: ItemId,
    /// Following item ID.
    pub right_item_id: ItemId,
    /// Transition kind.
    pub kind: TransitionKind,
    /// Overlap/transition duration in ticks.
    pub duration: Tick,
}

/// Half-open source media range `[start, end)` in ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceRange {
    /// Start offset in the source asset (ticks).
    pub start: Tick,
    /// End offset in the source asset (ticks).
    pub end: Tick,
}

impl SourceRange {
    /// Returns the duration `end - start` using checked arithmetic.
    pub fn duration(self) -> Result<Tick, TimeError> {
        self.end.checked_sub(self.start)
    }
}

/// An element on a [`Track`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Item {
    /// A media clip referencing an [`AssetRef`].
    Clip(Clip),
    /// An explicit empty space on a track.
    Gap(Gap),
    /// A caption/subtitle cue on a caption track.
    Caption(CaptionItem),
}

impl Item {
    /// Returns the item's unique [`ItemId`].
    #[must_use]
    pub const fn id(&self) -> ItemId {
        match self {
            Self::Clip(c) => c.id,
            Self::Gap(g) => g.id,
            Self::Caption(cap) => cap.id,
        }
    }

    /// Returns the item's timeline duration in [`Tick`]s.
    #[must_use]
    pub const fn duration(&self) -> Tick {
        match self {
            Self::Clip(c) => c.duration,
            Self::Gap(g) => g.duration,
            Self::Caption(cap) => cap.duration,
        }
    }
}

/// A media clip placed on a video or audio track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Clip {
    /// Unique item identifier.
    pub id: ItemId,
    /// Referenced asset in [`Project::assets`].
    pub asset_id: AssetId,
    /// Trim range within the source asset.
    pub source_range: SourceRange,
    /// Timeline duration in ticks.
    pub duration: Tick,
    /// Optional linked companion item (e.g., linked audio for a video clip).
    pub linked_to: Option<ItemId>,
    /// Fixed-point visual/audio properties and effects.
    pub props: ClipProps,
}

/// An explicit gap on a track.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gap {
    /// Unique item identifier.
    pub id: ItemId,
    /// Gap duration in ticks.
    pub duration: Tick,
}

/// A caption or text overlay item on a caption track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaptionItem {
    /// Unique item identifier on the track.
    pub id: ItemId,
    /// Logical caption identifier.
    pub caption_id: CaptionId,
    /// Display duration in ticks.
    pub duration: Tick,
    /// Plain-text caption content (never interpreted as HTML).
    pub text: String,
    /// Named style preset identifier.
    pub style_ref: String,
}

/// Fixed-point transform, opacity, crop, gain, and effects on a [`Clip`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipProps {
    /// 2D spatial transform.
    pub transform: Transform2D,
    /// Opacity in parts-per-million (`0..=1_000_000`).
    pub opacity: Ppm,
    /// Edge crop insets in parts-per-million (`0..=1_000_000`).
    pub crop: CropInsets,
    /// Audio gain in milli-decibels (`0` = unity).
    pub gain: MilliDb,
    /// Ordered list of effects applied to this clip.
    pub effects: Vec<Effect>,
    /// Fade-in duration in ticks.
    pub fade_in: Tick,
    /// Fade-out duration in ticks.
    pub fade_out: Tick,
}

impl Default for ClipProps {
    fn default() -> Self {
        Self {
            transform: Transform2D::default(),
            opacity: Ppm::ONE,
            crop: CropInsets::default(),
            gain: MilliDb::ZERO,
            effects: Vec::new(),
            fade_in: Tick::ZERO,
            fade_out: Tick::ZERO,
        }
    }
}

/// Fixed-point 2D transform in normalized / ppm coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transform2D {
    /// Horizontal offset in ppm of sequence width (`0` = centered).
    pub x: Ppm,
    /// Vertical offset in ppm of sequence height (`0` = centered).
    pub y: Ppm,
    /// Horizontal scale in ppm (`1_000_000` = `1.0`).
    pub scale_x: Ppm,
    /// Vertical scale in ppm (`1_000_000` = `1.0`).
    pub scale_y: Ppm,
    /// Clockwise rotation in micro-degrees (`1_000_000` = `1°`).
    pub rotation_micro_deg: i32,
}

impl Default for Transform2D {
    fn default() -> Self {
        Self {
            x: Ppm::ZERO,
            y: Ppm::ZERO,
            scale_x: Ppm::ONE,
            scale_y: Ppm::ONE,
            rotation_micro_deg: 0,
        }
    }
}

/// Normalized edge crop insets in parts-per-million (`0..=1_000_000`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct CropInsets {
    /// Top crop inset.
    pub top: Ppm,
    /// Right crop inset.
    pub right: Ppm,
    /// Bottom crop inset.
    pub bottom: Ppm,
    /// Left crop inset.
    pub left: Ppm,
}

/// An effect attached to a clip with deterministic integer/fixed-point parameters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Effect {
    /// Unique effect identifier.
    pub id: EffectId,
    /// Effect type identifier (e.g., `"blur"`, `"color_balance"`).
    pub kind: String,
    /// Whether the effect is active.
    pub enabled: bool,
    /// Ordered parameter map (integer/fixed-point values only).
    pub params: BTreeMap<String, i64>,
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::time::TICKS_PER_SECOND;

    fn sample_track() -> Track {
        let asset_id = AssetId::from_test_seed(1);
        Track {
            id: TrackId::from_test_seed(10),
            kind: TrackKind::Video,
            name: "V1".to_owned(),
            items: vec![
                Item::Clip(Clip {
                    id: ItemId::from_test_seed(100),
                    asset_id,
                    source_range: SourceRange {
                        start: Tick::ZERO,
                        end: Tick(TICKS_PER_SECOND),
                    },
                    duration: Tick(TICKS_PER_SECOND),
                    linked_to: None,
                    props: ClipProps::default(),
                }),
                Item::Gap(Gap {
                    id: ItemId::from_test_seed(101),
                    duration: Tick(TICKS_PER_SECOND / 2),
                }),
                Item::Clip(Clip {
                    id: ItemId::from_test_seed(102),
                    asset_id,
                    source_range: SourceRange {
                        start: Tick(TICKS_PER_SECOND),
                        end: Tick(2 * TICKS_PER_SECOND),
                    },
                    duration: Tick(TICKS_PER_SECOND),
                    linked_to: None,
                    props: ClipProps::default(),
                }),
            ],
            transitions: Vec::new(),
            flags: TrackFlags::default(),
        }
    }

    #[test]
    fn derived_item_starts_and_total_duration() {
        let track = sample_track();
        let starts = track.item_starts().unwrap();
        assert_eq!(starts.len(), 3);
        assert_eq!(starts[0].1, Tick::ZERO);
        assert_eq!(starts[1].1, Tick(TICKS_PER_SECOND));
        assert_eq!(starts[2].1, Tick(TICKS_PER_SECOND + TICKS_PER_SECOND / 2));
        assert_eq!(
            track.total_duration().unwrap(),
            Tick(2 * TICKS_PER_SECOND + TICKS_PER_SECOND / 2)
        );
    }

    #[test]
    fn source_range_duration_is_checked() {
        let r = SourceRange {
            start: Tick(100),
            end: Tick(350),
        };
        assert_eq!(r.duration().unwrap(), Tick(250));
    }
}
