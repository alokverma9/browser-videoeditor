#![allow(clippy::unwrap_used)]
//! Property tests for project serialization, canonical stability, hash
//! determinism, and the no-floats invariant in `model` and `canonical`.

use ff_timeline::canonical::{hash_canonical, to_canonical_bytes};
use ff_timeline::fixed::{MilliDb, Ppm};
use ff_timeline::id::{AssetId, CaptionId, ItemId, ProjectId, SequenceId, TrackId};
use ff_timeline::invariants::validate_invariants;
use ff_timeline::migrate::read_project;
use ff_timeline::model::{
    AssetKind, AssetRef, CURRENT_SCHEMA_VERSION, CaptionItem, Clip, ClipProps, CropInsets, Effect,
    Gap, Item, Project, ProjectSettings, Sequence, SourceRange, Track, TrackFlags, TrackKind,
    Transform2D,
};
use ff_timeline::time::{Rational, TICKS_PER_SECOND, Tick};
use proptest::prelude::*;
use std::collections::BTreeMap;

fn test_id_from_u64<T: core::str::FromStr>(seed: u64) -> T
where
    T::Err: core::fmt::Debug,
{
    let s = format!("01936b8a-7c20-7000-8000-{seed:012x}");
    s.parse().unwrap()
}

fn arb_clip_props(base_seed: u64) -> impl Strategy<Value = ClipProps> {
    (
        -1_000_000_i32..=1_000_000,
        -1_000_000_i32..=1_000_000,
        100_000_i32..=2_000_000,
        100_000_i32..=2_000_000,
        -180_000_000_i32..=180_000_000,
        0_i32..=1_000_000,
        0_i32..=400_000,
        0_i32..=400_000,
        -96_000_i32..=12_000,
        prop::collection::vec(("[a-z_]{3,8}", -10_000_i64..=10_000), 0..4),
    )
        .prop_map(
            move |(x, y, sx, sy, rot, opacity, crop_tb, crop_lr, gain, param_pairs)| {
                let mut params = BTreeMap::new();
                for (k, v) in param_pairs {
                    params.insert(k, v);
                }
                let effects = if params.is_empty() {
                    Vec::new()
                } else {
                    vec![Effect {
                        id: test_id_from_u64(base_seed + 500),
                        kind: "color_grade".to_owned(),
                        enabled: true,
                        params,
                    }]
                };
                ClipProps {
                    transform: Transform2D {
                        x: Ppm::new(x),
                        y: Ppm::new(y),
                        scale_x: Ppm::new(sx),
                        scale_y: Ppm::new(sy),
                        rotation_micro_deg: rot,
                    },
                    opacity: Ppm::new(opacity),
                    crop: CropInsets {
                        top: Ppm::new(crop_tb),
                        bottom: Ppm::new(crop_tb),
                        left: Ppm::new(crop_lr),
                        right: Ppm::new(crop_lr),
                    },
                    gain: MilliDb::new(gain),
                    effects,
                    fade_in: Tick::ZERO,
                    fade_out: Tick::ZERO,
                }
            },
        )
}

fn arb_project() -> impl Strategy<Value = Project> {
    (
        "[A-Za-z0-9 _-]{1,24}",
        1_i64..=10,
        1_i64..=5,
        arb_clip_props(1000),
        "[A-Za-z0-9 .,!?]{1,40}",
    )
        .prop_map(|(name, dur_secs, gap_secs, props, caption_text)| {
            let asset_id: AssetId = test_id_from_u64(1);
            let seq_id: SequenceId = test_id_from_u64(2);
            let mut assets = BTreeMap::new();
            assets.insert(
                asset_id,
                AssetRef {
                    id: asset_id,
                    kind: AssetKind::VideoAudio,
                    duration: Some(Tick(20 * TICKS_PER_SECOND)),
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

            let clip_dur = Tick(dur_secs * TICKS_PER_SECOND);
            let gap_dur = Tick(gap_secs * TICKS_PER_SECOND);

            Project {
                schema_version: CURRENT_SCHEMA_VERSION,
                id: test_id_from_u64::<ProjectId>(10),
                name,
                assets,
                sequences: vec![Sequence {
                    id: seq_id,
                    name: "Main".to_owned(),
                    timebase: Rational { num: 30, den: 1 },
                    width: 1920,
                    height: 1080,
                    tracks: vec![
                        Track {
                            id: test_id_from_u64::<TrackId>(20),
                            kind: TrackKind::Video,
                            name: "V1".to_owned(),
                            items: vec![
                                Item::Clip(Clip {
                                    id: test_id_from_u64::<ItemId>(30),
                                    asset_id,
                                    source_range: SourceRange {
                                        start: Tick::ZERO,
                                        end: clip_dur,
                                    },
                                    duration: clip_dur,
                                    linked_to: None,
                                    props,
                                }),
                                Item::Gap(Gap {
                                    id: test_id_from_u64::<ItemId>(31),
                                    duration: gap_dur,
                                }),
                            ],
                            transitions: Vec::new(),
                            flags: TrackFlags::default(),
                        },
                        Track {
                            id: test_id_from_u64::<TrackId>(21),
                            kind: TrackKind::Caption,
                            name: "C1".to_owned(),
                            items: vec![Item::Caption(CaptionItem {
                                id: test_id_from_u64::<ItemId>(32),
                                caption_id: test_id_from_u64::<CaptionId>(40),
                                duration: clip_dur,
                                text: caption_text,
                                style_ref: "default".to_owned(),
                            })],
                            transitions: Vec::new(),
                            flags: TrackFlags::default(),
                        },
                    ],
                }],
                settings: ProjectSettings {
                    default_sequence_id: Some(seq_id),
                    audio_sample_rate: 48_000,
                },
            }
        })
}

proptest! {
    #[test]
    fn project_serde_roundtrip_and_hash_determinism(project in arb_project()) {
        prop_assert_eq!(validate_invariants(&project), Ok(()));

        let json_bytes = serde_json::to_vec(&project).unwrap();
        let decoded = read_project(&json_bytes).unwrap();
        prop_assert_eq!(&decoded, &project);

        let h1 = hash_canonical(&project).unwrap();
        let h2 = hash_canonical(&decoded).unwrap();
        prop_assert_eq!(h1, h2);
    }

    #[test]
    fn canonical_bytes_independent_of_map_insertion_order(
        entries in prop::collection::vec(("[a-z]{1,8}", -1_000_i64..=1_000_i64), 1..12)
    ) {
        let mut forward = BTreeMap::new();
        for (k, v) in &entries {
            forward.insert(k.clone(), *v);
        }

        let mut reverse = BTreeMap::new();
        for (k, v) in entries.iter().rev() {
            // Note: only compare when keys are unique, or insert in reverse preserving last-win
            // by iterating unique keys in reverse order.
            reverse.entry(k.clone()).or_insert(*v);
        }
        // Build `forward_unique` from `reverse` keys in reverse so both maps have identical entries.
        let mut rebuilt = BTreeMap::new();
        for (k, v) in reverse.iter().rev() {
            rebuilt.insert(k.clone(), *v);
        }

        prop_assert_eq!(
            to_canonical_bytes(&reverse).unwrap(),
            to_canonical_bytes(&rebuilt).unwrap()
        );
        prop_assert_eq!(
            hash_canonical(&reverse).unwrap(),
            hash_canonical(&rebuilt).unwrap()
        );
    }
}

#[test]
fn no_floats_in_model_or_canonical_modules() {
    let model_src = include_str!("../src/model.rs");
    let canonical_src = include_str!("../src/canonical.rs");
    assert!(
        !model_src.contains("f32") && !model_src.contains("f64"),
        "model.rs must not contain f32 or f64"
    );
    assert!(
        !canonical_src.contains("f32") && !canonical_src.contains("f64"),
        "canonical.rs must not contain f32 or f64"
    );
}
