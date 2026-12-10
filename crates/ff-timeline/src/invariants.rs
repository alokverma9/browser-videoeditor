//! Project invariant validation.
//!
//! Checked after every transaction, merge, and import (ARCHITECTURE §4.1).
//! Any violation rejects the entire transaction.

use crate::fixed::Ppm;
use crate::id::{AssetId, CaptionId, EffectId, ItemId, SequenceId, TrackId, TransitionId};
use crate::limits::{LimitError, validate_limits};
use crate::model::{AssetKind, Clip, Item, Project, Sequence, Track, TrackKind};
use crate::time::Tick;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use thiserror::Error;

/// A structured invariant violation discovered in a [`Project`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Error)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum Violation {
    /// Sequence width, height, or timebase is not strictly positive.
    #[error("sequence {sequence_id} has non-positive dimensions or timebase")]
    InvalidSequenceDimensionsOrTimebase {
        /// Offending sequence ID.
        sequence_id: SequenceId,
    },
    /// Project audio sample rate is not strictly positive.
    #[error("project audio_sample_rate must be > 0")]
    InvalidAudioSampleRate,
    /// `settings.default_sequence_id` references a non-existent sequence.
    #[error("default_sequence_id {sequence_id} does not exist in project")]
    DanglingDefaultSequence {
        /// Missing sequence ID.
        sequence_id: SequenceId,
    },
    /// An asset map key does not match `AssetRef::id`.
    #[error("asset map key {key} does not match AssetRef.id {actual}")]
    AssetKeyMismatch {
        /// Map key.
        key: AssetId,
        /// Embedded `AssetRef.id`.
        actual: AssetId,
    },
    /// An item has a negative duration or track duration overflowed.
    #[error("item {item_id} in track {track_id} has negative duration or causes overflow")]
    NegativeOrOverflowDuration {
        /// Track containing the item.
        track_id: TrackId,
        /// Offending item ID.
        item_id: ItemId,
    },
    /// A clip's `source_range` is invalid (`start < 0` or `end < start`).
    #[error("clip {item_id} has invalid source_range")]
    InvalidSourceRange {
        /// Offending clip ID.
        item_id: ItemId,
    },
    /// A clip references an `AssetId` absent from `project.assets`.
    #[error("clip {item_id} references missing asset {asset_id}")]
    DanglingAssetRef {
        /// Offending clip ID.
        item_id: ItemId,
        /// Missing asset ID.
        asset_id: AssetId,
    },
    /// A clip's `source_range` exceeds the asset's known duration.
    #[error("clip {item_id} source_range exceeds known duration of asset {asset_id}")]
    SourceRangeOutOfBounds {
        /// Offending clip ID.
        item_id: ItemId,
        /// Referenced asset ID.
        asset_id: AssetId,
    },
    /// A duplicate entity ID was found within the project.
    #[error("duplicate {kind} id: {id}")]
    DuplicateId {
        /// Entity kind (`"sequence"`, `"track"`, `"item"`, `"effect"`, `"transition"`, `"caption"`).
        kind: String,
        /// String representation of the duplicate `UUIDv7`.
        id: String,
    },
    /// A caption item was placed on a non-caption track, or a non-caption clip on a caption track.
    #[error("item {item_id} is incompatible with track {track_id} ({track_kind:?})")]
    TrackKindMismatch {
        /// Offending track ID.
        track_id: TrackId,
        /// Track kind.
        track_kind: TrackKind,
        /// Offending item ID.
        item_id: ItemId,
    },
    /// An audio-only asset was placed on a video track without a linked companion item.
    #[error("audio-only clip {item_id} on video track {track_id} must be linked")]
    UnlinkedAudioOnVideoTrack {
        /// Video track ID.
        track_id: TrackId,
        /// Offending clip ID.
        item_id: ItemId,
    },
    /// A clip's `linked_to` points to itself or to a missing item in the sequence.
    #[error("clip {item_id} has invalid linked_to target {target_id}")]
    InvalidLinkTarget {
        /// Offending clip ID.
        item_id: ItemId,
        /// Target item ID.
        target_id: ItemId,
    },
    /// A transition references non-adjacent items or has invalid duration.
    #[error("transition {transition_id} on track {track_id} is invalid")]
    InvalidTransition {
        /// Track ID.
        track_id: TrackId,
        /// Transition ID.
        transition_id: TransitionId,
    },
    /// A clip property (opacity, crop, fade) is out of valid bounds.
    #[error("clip {item_id} has out-of-bounds property: {detail}")]
    InvalidClipProperty {
        /// Offending clip ID.
        item_id: ItemId,
        /// Description of the invalid property.
        detail: String,
    },
    /// A structural limit was exceeded.
    #[error("limit exceeded: {message}")]
    LimitExceeded {
        /// Description of the limit error.
        message: String,
    },
}

struct IdRegistry {
    sequences: BTreeSet<SequenceId>,
    tracks: BTreeSet<TrackId>,
    items: BTreeSet<ItemId>,
    effects: BTreeSet<EffectId>,
    transitions: BTreeSet<TransitionId>,
    captions: BTreeSet<CaptionId>,
}

impl IdRegistry {
    const fn new() -> Self {
        Self {
            sequences: BTreeSet::new(),
            tracks: BTreeSet::new(),
            items: BTreeSet::new(),
            effects: BTreeSet::new(),
            transitions: BTreeSet::new(),
            captions: BTreeSet::new(),
        }
    }
}

/// Validates all project invariants and structural limits.
///
/// Returns `Ok(())` when every invariant holds, or `Err(violations)` listing
/// every detected violation.
pub fn validate_invariants(project: &Project) -> Result<(), Vec<Violation>> {
    let mut violations = Vec::new();
    let mut ids = IdRegistry::new();

    if let Err(err) = validate_limits(project) {
        violations.push(limit_to_violation(&err));
    }

    if project.settings.audio_sample_rate <= 0 {
        violations.push(Violation::InvalidAudioSampleRate);
    }

    for (key, asset) in &project.assets {
        if *key != asset.id {
            violations.push(Violation::AssetKeyMismatch {
                key: *key,
                actual: asset.id,
            });
        }
    }

    if let Some(default_seq) = project.settings.default_sequence_id
        && !project.sequences.iter().any(|s| s.id == default_seq)
    {
        violations.push(Violation::DanglingDefaultSequence {
            sequence_id: default_seq,
        });
    }

    for seq in &project.sequences {
        validate_sequence(project, seq, &mut ids, &mut violations);
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

fn limit_to_violation(err: &LimitError) -> Violation {
    Violation::LimitExceeded {
        message: err.to_string(),
    }
}

fn validate_sequence(
    project: &Project,
    seq: &Sequence,
    ids: &mut IdRegistry,
    violations: &mut Vec<Violation>,
) {
    if !ids.sequences.insert(seq.id) {
        violations.push(Violation::DuplicateId {
            kind: "sequence".to_owned(),
            id: seq.id.to_string(),
        });
    }

    if seq.width == 0 || seq.height == 0 || !seq.timebase.is_positive() {
        violations.push(Violation::InvalidSequenceDimensionsOrTimebase {
            sequence_id: seq.id,
        });
    }

    let mut seq_items = BTreeSet::new();
    for track in &seq.tracks {
        for item in &track.items {
            seq_items.insert(item.id());
        }
    }

    for track in &seq.tracks {
        validate_track(project, track, &seq_items, ids, violations);
    }
}

fn validate_track(
    project: &Project,
    track: &Track,
    seq_items: &BTreeSet<ItemId>,
    ids: &mut IdRegistry,
    violations: &mut Vec<Violation>,
) {
    if !ids.tracks.insert(track.id) {
        violations.push(Violation::DuplicateId {
            kind: "track".to_owned(),
            id: track.id.to_string(),
        });
    }

    let mut total = Tick::ZERO;
    for item in &track.items {
        if !ids.items.insert(item.id()) {
            violations.push(Violation::DuplicateId {
                kind: "item".to_owned(),
                id: item.id().to_string(),
            });
        }

        let dur = item.duration();
        if dur.is_negative() {
            violations.push(Violation::NegativeOrOverflowDuration {
                track_id: track.id,
                item_id: item.id(),
            });
        } else if let Ok(next) = total.checked_add(dur) {
            total = next;
        } else {
            violations.push(Violation::NegativeOrOverflowDuration {
                track_id: track.id,
                item_id: item.id(),
            });
        }

        match item {
            Item::Clip(clip) => {
                if track.kind == TrackKind::Caption {
                    violations.push(Violation::TrackKindMismatch {
                        track_id: track.id,
                        track_kind: track.kind,
                        item_id: clip.id,
                    });
                }
                validate_clip(project, track, clip, seq_items, ids, violations);
            }
            Item::Gap(_) => {}
            Item::Caption(cap) => {
                if !ids.captions.insert(cap.caption_id) {
                    violations.push(Violation::DuplicateId {
                        kind: "caption".to_owned(),
                        id: cap.caption_id.to_string(),
                    });
                }
                if track.kind != TrackKind::Caption {
                    violations.push(Violation::TrackKindMismatch {
                        track_id: track.id,
                        track_kind: track.kind,
                        item_id: cap.id,
                    });
                }
            }
        }
    }

    validate_transitions(track, ids, violations);
}

fn validate_clip(
    project: &Project,
    track: &Track,
    clip: &Clip,
    seq_items: &BTreeSet<ItemId>,
    ids: &mut IdRegistry,
    violations: &mut Vec<Violation>,
) {
    if clip.source_range.start.is_negative() || clip.source_range.end < clip.source_range.start {
        violations.push(Violation::InvalidSourceRange { item_id: clip.id });
    }

    if let Some(target_id) = clip.linked_to
        && (target_id == clip.id || !seq_items.contains(&target_id))
    {
        violations.push(Violation::InvalidLinkTarget {
            item_id: clip.id,
            target_id,
        });
    }

    if let Some(asset) = project.assets.get(&clip.asset_id) {
        if let Some(asset_dur) = asset.duration
            && clip.source_range.end > asset_dur
        {
            violations.push(Violation::SourceRangeOutOfBounds {
                item_id: clip.id,
                asset_id: clip.asset_id,
            });
        }
        match (track.kind, asset.kind) {
            (TrackKind::Video, AssetKind::Audio) if clip.linked_to.is_none() => {
                violations.push(Violation::UnlinkedAudioOnVideoTrack {
                    track_id: track.id,
                    item_id: clip.id,
                });
            }
            (TrackKind::Audio, AssetKind::Image) => {
                violations.push(Violation::TrackKindMismatch {
                    track_id: track.id,
                    track_kind: track.kind,
                    item_id: clip.id,
                });
            }
            _ => {}
        }
    } else {
        violations.push(Violation::DanglingAssetRef {
            item_id: clip.id,
            asset_id: clip.asset_id,
        });
    }

    validate_clip_props(clip, ids, violations);
}

fn validate_clip_props(clip: &Clip, ids: &mut IdRegistry, violations: &mut Vec<Violation>) {
    for effect in &clip.props.effects {
        if !ids.effects.insert(effect.id) {
            violations.push(Violation::DuplicateId {
                kind: "effect".to_owned(),
                id: effect.id.to_string(),
            });
        }
    }

    if clip.props.opacity < Ppm::ZERO || clip.props.opacity > Ppm::ONE {
        violations.push(Violation::InvalidClipProperty {
            item_id: clip.id,
            detail: "opacity must be within 0..=1_000_000 ppm".to_owned(),
        });
    }

    let crop = clip.props.crop;
    let crop_vals = [crop.top, crop.right, crop.bottom, crop.left];
    if crop_vals.iter().any(|&v| v < Ppm::ZERO || v > Ppm::ONE)
        || crop.top.as_i32().saturating_add(crop.bottom.as_i32()) > Ppm::ONE.as_i32()
        || crop.left.as_i32().saturating_add(crop.right.as_i32()) > Ppm::ONE.as_i32()
    {
        violations.push(Violation::InvalidClipProperty {
            item_id: clip.id,
            detail: "crop insets out of range".to_owned(),
        });
    }

    if clip.props.fade_in.is_negative() || clip.props.fade_out.is_negative() {
        violations.push(Violation::InvalidClipProperty {
            item_id: clip.id,
            detail: "fade durations must be non-negative".to_owned(),
        });
    }
}

fn validate_transitions(track: &Track, ids: &mut IdRegistry, violations: &mut Vec<Violation>) {
    for tr in &track.transitions {
        if !ids.transitions.insert(tr.id) {
            violations.push(Violation::DuplicateId {
                kind: "transition".to_owned(),
                id: tr.id.to_string(),
            });
        }
        let adjacent_ok = track.items.windows(2).any(|pair| match pair {
            [left, right] => {
                left.id() == tr.left_item_id
                    && right.id() == tr.right_item_id
                    && tr.duration > Tick::ZERO
                    && tr.duration <= left.duration()
                    && tr.duration <= right.duration()
            }
            _ => false,
        });
        if !adjacent_ok {
            violations.push(Violation::InvalidTransition {
                track_id: track.id,
                transition_id: tr.id,
            });
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::id::ProjectId;
    use crate::model::{
        AssetRef, CURRENT_SCHEMA_VERSION, CaptionItem, ClipProps, Gap, ProjectSettings,
        SourceRange, TrackFlags, Transition, TransitionKind,
    };
    use crate::time::{Rational, TICKS_PER_SECOND};
    use std::collections::BTreeMap;

    fn valid_project() -> Project {
        let asset_id = AssetId::from_test_seed(1);
        let seq_id = SequenceId::from_test_seed(2);
        let mut assets = BTreeMap::new();
        assets.insert(
            asset_id,
            AssetRef {
                id: asset_id,
                kind: AssetKind::VideoAudio,
                duration: Some(Tick(10 * TICKS_PER_SECOND)),
                source_timebase: Some(Rational {
                    num: 1,
                    den: 90_000,
                }),
                width: Some(1920),
                height: Some(1080),
                content_hash: None,
                missing: false,
            },
        );
        Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_test_seed(1),
            name: "Valid".to_owned(),
            assets,
            sequences: vec![Sequence {
                id: seq_id,
                name: "Main".to_owned(),
                timebase: Rational { num: 30, den: 1 },
                width: 1920,
                height: 1080,
                tracks: vec![Track {
                    id: TrackId::from_test_seed(3),
                    kind: TrackKind::Video,
                    name: "V1".to_owned(),
                    items: vec![Item::Clip(Clip {
                        id: ItemId::from_test_seed(4),
                        asset_id,
                        source_range: SourceRange {
                            start: Tick::ZERO,
                            end: Tick(2 * TICKS_PER_SECOND),
                        },
                        duration: Tick(2 * TICKS_PER_SECOND),
                        linked_to: None,
                        props: ClipProps::default(),
                    })],
                    transitions: Vec::new(),
                    flags: TrackFlags::default(),
                }],
            }],
            settings: ProjectSettings {
                default_sequence_id: Some(seq_id),
                audio_sample_rate: 48_000,
            },
        }
    }

    #[test]
    fn valid_project_passes_invariants() {
        assert_eq!(validate_invariants(&valid_project()), Ok(()));
    }

    #[test]
    fn invariant_negative_duration_fails() {
        let mut p = valid_project();
        p.sequences[0].tracks[0].items.push(Item::Gap(Gap {
            id: ItemId::from_test_seed(99),
            duration: Tick(-1),
        }));
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(
            errs[0],
            Violation::NegativeOrOverflowDuration { .. }
        ));
    }

    #[test]
    fn invariant_dangling_asset_fails() {
        let mut p = valid_project();
        p.assets.clear();
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(errs[0], Violation::DanglingAssetRef { .. }));
    }

    #[test]
    fn invariant_source_range_out_of_bounds_fails() {
        let mut p = valid_project();
        if let Item::Clip(ref mut c) = p.sequences[0].tracks[0].items[0] {
            c.source_range.end = Tick(20 * TICKS_PER_SECOND);
        }
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(errs[0], Violation::SourceRangeOutOfBounds { .. }));
    }

    #[test]
    fn invariant_duplicate_id_fails() {
        let mut p = valid_project();
        let dup = p.sequences[0].tracks[0].items[0].clone();
        p.sequences[0].tracks[0].items.push(dup);
        let errs = validate_invariants(&p).unwrap_err();
        assert!(
            errs.iter()
                .any(|v| matches!(v, Violation::DuplicateId { .. }))
        );
    }

    #[test]
    fn invariant_caption_on_video_track_fails() {
        let mut p = valid_project();
        p.sequences[0].tracks[0]
            .items
            .push(Item::Caption(CaptionItem {
                id: ItemId::from_test_seed(55),
                caption_id: CaptionId::from_test_seed(56),
                duration: Tick(TICKS_PER_SECOND),
                text: "Hello".to_owned(),
                style_ref: "default".to_owned(),
            }));
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(errs[0], Violation::TrackKindMismatch { .. }));
    }

    #[test]
    fn invariant_unlinked_audio_on_video_track_fails() {
        let mut p = valid_project();
        let audio_id = AssetId::from_test_seed(77);
        p.assets.insert(
            audio_id,
            AssetRef {
                id: audio_id,
                kind: AssetKind::Audio,
                duration: Some(Tick(5 * TICKS_PER_SECOND)),
                source_timebase: None,
                width: None,
                height: None,
                content_hash: None,
                missing: false,
            },
        );
        if let Item::Clip(ref mut c) = p.sequences[0].tracks[0].items[0] {
            c.asset_id = audio_id;
        }
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(
            errs[0],
            Violation::UnlinkedAudioOnVideoTrack { .. }
        ));
    }

    #[test]
    fn invariant_sequence_zero_dimensions_fails() {
        let mut p = valid_project();
        p.sequences[0].width = 0;
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(
            errs[0],
            Violation::InvalidSequenceDimensionsOrTimebase { .. }
        ));
    }

    #[test]
    fn invariant_invalid_transition_fails() {
        let mut p = valid_project();
        p.sequences[0].tracks[0].transitions.push(Transition {
            id: TransitionId::from_test_seed(88),
            left_item_id: ItemId::from_test_seed(4),
            right_item_id: ItemId::from_test_seed(999),
            kind: TransitionKind::Crossfade,
            duration: Tick(100),
        });
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(errs[0], Violation::InvalidTransition { .. }));
    }

    #[test]
    fn invariant_invalid_opacity_fails() {
        let mut p = valid_project();
        if let Item::Clip(ref mut c) = p.sequences[0].tracks[0].items[0] {
            c.props.opacity = Ppm::new(1_000_001);
        }
        let errs = validate_invariants(&p).unwrap_err();
        assert!(matches!(errs[0], Violation::InvalidClipProperty { .. }));
    }
}
