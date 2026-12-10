//! Hard structural limits for projects, sequences, tracks, items, and JSON payloads.
//!
//! Enforced on load, import, and API boundaries (ARCHITECTURE §4 rule 6).

use crate::model::{Item, Project};
use serde_json::Value;
use thiserror::Error;

/// Maximum number of sequences per project.
pub const MAX_SEQUENCES: usize = 32;

/// Maximum number of tracks per sequence.
pub const MAX_TRACKS_PER_SEQUENCE: usize = 64;

/// Maximum number of items per track.
pub const MAX_ITEMS_PER_TRACK: usize = 20_000;

/// Maximum number of effects per clip.
pub const MAX_EFFECTS_PER_CLIP: usize = 32;

/// Maximum serialized project JSON size in bytes (32 MiB).
pub const MAX_PROJECT_JSON_BYTES: usize = 32 * 1024 * 1024;

/// Maximum JSON nesting depth accepted by project readers.
pub const MAX_NESTING_DEPTH: usize = 16;

/// Maximum character length for a single caption item's text.
pub const MAX_CAPTION_TEXT_LEN: usize = 500;

/// Errors returned when a project or payload exceeds hard limits.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum LimitError {
    /// Too many sequences in project.
    #[error("project has {count} sequences, max is {MAX_SEQUENCES}")]
    TooManySequences {
        /// Actual sequence count.
        count: usize,
    },
    /// Too many tracks in a sequence.
    #[error("sequence {sequence_index} has {count} tracks, max is {MAX_TRACKS_PER_SEQUENCE}")]
    TooManyTracks {
        /// Zero-based index of the sequence.
        sequence_index: usize,
        /// Actual track count.
        count: usize,
    },
    /// Too many items on a track.
    #[error(
        "track {track_index} in sequence {sequence_index} has {count} items, max is {MAX_ITEMS_PER_TRACK}"
    )]
    TooManyItems {
        /// Zero-based index of the sequence.
        sequence_index: usize,
        /// Zero-based index of the track.
        track_index: usize,
        /// Actual item count.
        count: usize,
    },
    /// Too many effects on a clip.
    #[error("clip has {count} effects, max is {MAX_EFFECTS_PER_CLIP}")]
    TooManyEffects {
        /// Actual effect count.
        count: usize,
    },
    /// Caption text exceeds [`MAX_CAPTION_TEXT_LEN`].
    #[error("caption text has {len} chars, max is {MAX_CAPTION_TEXT_LEN}")]
    CaptionTooLong {
        /// Actual character count.
        len: usize,
    },
    /// Project JSON payload exceeds [`MAX_PROJECT_JSON_BYTES`].
    #[error("project JSON is {bytes} bytes, max is {MAX_PROJECT_JSON_BYTES}")]
    PayloadTooLarge {
        /// Actual byte length.
        bytes: usize,
    },
    /// JSON nesting depth exceeds [`MAX_NESTING_DEPTH`].
    #[error("JSON nesting depth {depth} exceeds max {MAX_NESTING_DEPTH}")]
    NestingTooDeep {
        /// Observed depth.
        depth: usize,
    },
}

/// Validates all structural count limits on a [`Project`].
pub fn validate_limits(project: &Project) -> Result<(), LimitError> {
    if project.sequences.len() > MAX_SEQUENCES {
        return Err(LimitError::TooManySequences {
            count: project.sequences.len(),
        });
    }

    for (seq_idx, seq) in project.sequences.iter().enumerate() {
        if seq.tracks.len() > MAX_TRACKS_PER_SEQUENCE {
            return Err(LimitError::TooManyTracks {
                sequence_index: seq_idx,
                count: seq.tracks.len(),
            });
        }
        for (track_idx, track) in seq.tracks.iter().enumerate() {
            if track.items.len() > MAX_ITEMS_PER_TRACK {
                return Err(LimitError::TooManyItems {
                    sequence_index: seq_idx,
                    track_index: track_idx,
                    count: track.items.len(),
                });
            }
            for item in &track.items {
                match item {
                    Item::Clip(clip) if clip.props.effects.len() > MAX_EFFECTS_PER_CLIP => {
                        return Err(LimitError::TooManyEffects {
                            count: clip.props.effects.len(),
                        });
                    }
                    Item::Caption(cap) if cap.text.chars().count() > MAX_CAPTION_TEXT_LEN => {
                        return Err(LimitError::CaptionTooLong {
                            len: cap.text.chars().count(),
                        });
                    }
                    _ => {}
                }
            }
        }
    }

    Ok(())
}

/// Validates that a raw JSON byte slice does not exceed [`MAX_PROJECT_JSON_BYTES`].
pub const fn validate_json_size(bytes: &[u8]) -> Result<(), LimitError> {
    if bytes.len() > MAX_PROJECT_JSON_BYTES {
        return Err(LimitError::PayloadTooLarge { bytes: bytes.len() });
    }
    Ok(())
}

/// Validates that a parsed JSON [`Value`] does not exceed [`MAX_NESTING_DEPTH`].
pub fn validate_json_nesting(value: &Value) -> Result<(), LimitError> {
    check_depth(value, 1)
}

fn check_depth(value: &Value, depth: usize) -> Result<(), LimitError> {
    if depth > MAX_NESTING_DEPTH {
        return Err(LimitError::NestingTooDeep { depth });
    }
    match value {
        Value::Array(arr) => {
            for elem in arr {
                check_depth(elem, depth + 1)?;
            }
        }
        Value::Object(map) => {
            for v in map.values() {
                check_depth(v, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::id::{AssetId, CaptionId, EffectId, ItemId, ProjectId, SequenceId, TrackId};
    use crate::model::{
        CURRENT_SCHEMA_VERSION, CaptionItem, Clip, ClipProps, Effect, ProjectSettings, Sequence,
        SourceRange, Track, TrackFlags, TrackKind,
    };
    use crate::time::{Rational, Tick};
    use std::collections::BTreeMap;

    fn empty_project() -> Project {
        Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_test_seed(1),
            name: "Test".to_owned(),
            assets: BTreeMap::new(),
            sequences: Vec::new(),
            settings: ProjectSettings::default(),
        }
    }

    fn empty_sequence(seed: u64) -> Sequence {
        Sequence {
            id: SequenceId::from_test_seed(seed),
            name: "Seq".to_owned(),
            timebase: Rational { num: 30, den: 1 },
            width: 1920,
            height: 1080,
            tracks: Vec::new(),
        }
    }

    #[test]
    fn accepts_project_within_limits() {
        let mut p = empty_project();
        p.sequences.push(empty_sequence(1));
        assert_eq!(validate_limits(&p), Ok(()));
    }

    #[test]
    fn rejects_too_many_sequences() {
        let mut p = empty_project();
        for i in 0..=MAX_SEQUENCES {
            p.sequences.push(empty_sequence(i as u64));
        }
        assert_eq!(
            validate_limits(&p),
            Err(LimitError::TooManySequences {
                count: MAX_SEQUENCES + 1
            })
        );
    }

    #[test]
    fn rejects_too_many_tracks() {
        let mut p = empty_project();
        let mut seq = empty_sequence(1);
        for i in 0..=MAX_TRACKS_PER_SEQUENCE {
            seq.tracks.push(Track {
                id: TrackId::from_test_seed(i as u64),
                kind: TrackKind::Video,
                name: "V".to_owned(),
                items: Vec::new(),
                transitions: Vec::new(),
                flags: TrackFlags::default(),
            });
        }
        p.sequences.push(seq);
        assert_eq!(
            validate_limits(&p),
            Err(LimitError::TooManyTracks {
                sequence_index: 0,
                count: MAX_TRACKS_PER_SEQUENCE + 1,
            })
        );
    }

    #[test]
    fn rejects_too_many_effects_and_long_caption() {
        let mut p = empty_project();
        let mut seq = empty_sequence(1);
        let mut effects = Vec::new();
        for i in 0..=MAX_EFFECTS_PER_CLIP {
            effects.push(Effect {
                id: EffectId::from_test_seed(i as u64),
                kind: "blur".to_owned(),
                enabled: true,
                params: BTreeMap::new(),
            });
        }
        seq.tracks.push(Track {
            id: TrackId::from_test_seed(1),
            kind: TrackKind::Video,
            name: "V1".to_owned(),
            items: vec![Item::Clip(Clip {
                id: ItemId::from_test_seed(1),
                asset_id: AssetId::from_test_seed(1),
                source_range: SourceRange {
                    start: Tick::ZERO,
                    end: Tick(100),
                },
                duration: Tick(100),
                linked_to: None,
                props: ClipProps {
                    effects,
                    ..ClipProps::default()
                },
            })],
            transitions: Vec::new(),
            flags: TrackFlags::default(),
        });
        p.sequences.push(seq);
        assert_eq!(
            validate_limits(&p),
            Err(LimitError::TooManyEffects {
                count: MAX_EFFECTS_PER_CLIP + 1,
            })
        );

        let mut p2 = empty_project();
        let mut seq2 = empty_sequence(2);
        seq2.tracks.push(Track {
            id: TrackId::from_test_seed(2),
            kind: TrackKind::Caption,
            name: "C1".to_owned(),
            items: vec![Item::Caption(CaptionItem {
                id: ItemId::from_test_seed(2),
                caption_id: CaptionId::from_test_seed(2),
                duration: Tick(100),
                text: "a".repeat(MAX_CAPTION_TEXT_LEN + 1),
                style_ref: "default".to_owned(),
            })],
            transitions: Vec::new(),
            flags: TrackFlags::default(),
        });
        p2.sequences.push(seq2);
        assert_eq!(
            validate_limits(&p2),
            Err(LimitError::CaptionTooLong {
                len: MAX_CAPTION_TEXT_LEN + 1,
            })
        );
    }

    #[test]
    fn rejects_excessive_json_nesting() {
        let mut val = Value::Null;
        for _ in 0..MAX_NESTING_DEPTH {
            val = Value::Array(vec![val]);
        }
        assert_eq!(
            validate_json_nesting(&val),
            Err(LimitError::NestingTooDeep {
                depth: MAX_NESTING_DEPTH + 1,
            })
        );
    }
}
