//! Integration and property tests for edit operations, inverses, history, and replay determinism.
#![allow(clippy::unwrap_used)]

use std::collections::BTreeMap;

use ff_timeline::canonical::{hash_canonical, to_canonical_bytes};
use ff_timeline::engine::Engine;
use ff_timeline::fixed::{MilliDb, Ppm};
use ff_timeline::history::History;
use ff_timeline::id::{
    AssetId, CaptionId, EffectId, ItemId, ProjectId, SequenceId, TrackId, TransitionId,
};
use ff_timeline::invariants::validate_invariants;
use ff_timeline::model::{
    AssetKind, AssetRef, Project, ProjectSettings, Sequence, SourceRange, TrackKind, TransitionKind,
};
use ff_timeline::ops::{
    EffectTarget, GainTarget, InsertMode, Op, PropPath, PropTarget, PropValue, RemoveMode,
    SequenceSettings, TransitionSpec, TrimEdge, TrimMode,
};
use ff_timeline::time::{Rational, Tick};
use proptest::prelude::*;

fn uuid_v7(seed: u64) -> uuid::Uuid {
    let mut b = [0_u8; 16];
    b[8..16].copy_from_slice(&seed.to_be_bytes());
    b[6] = 0x70;
    b[8] = 0x80 | (b[8] & 0x3F);
    uuid::Uuid::from_bytes(b)
}

fn base_project() -> (Project, SequenceId, TrackId, AssetId) {
    let seq_id = SequenceId::from_uuid(uuid_v7(1)).unwrap();
    let track_id = TrackId::from_uuid(uuid_v7(2)).unwrap();
    let asset_id = AssetId::from_uuid(uuid_v7(3)).unwrap();
    let proj_id = ProjectId::from_uuid(uuid_v7(100)).unwrap();

    let mut assets = BTreeMap::new();
    assets.insert(
        asset_id,
        AssetRef {
            id: asset_id,
            kind: AssetKind::Video,
            duration: Some(Tick(1_000_000)),
            width: Some(1920),
            height: Some(1080),
            source_timebase: Some(Rational::new(30, 1).unwrap()),
            content_hash: None,
            missing: false,
        },
    );

    let project = Project {
        schema_version: 1,
        id: proj_id,
        name: "Test".into(),
        settings: ProjectSettings::default(),
        assets,
        sequences: vec![Sequence {
            id: seq_id,
            name: "Main".into(),
            width: 1920,
            height: 1080,
            timebase: Rational::new(30, 1).unwrap(),
            tracks: vec![ff_timeline::model::Track {
                id: track_id,
                kind: TrackKind::Video,
                name: "V1".into(),
                items: Vec::new(),
                transitions: Vec::new(),
                flags: ff_timeline::model::TrackFlags::default(),
            }],
        }],
    };
    (project, seq_id, track_id, asset_id)
}

fn assert_inverse_restores(engine: &mut Engine, ops: Vec<Op>) {
    let before = engine.state_hash().unwrap();
    let patch = engine.apply(ops).unwrap();
    engine.apply(patch.inverse).unwrap();
    assert_eq!(engine.state_hash().unwrap(), before);
}

#[test]
#[allow(clippy::too_many_lines)]
fn all_ops_have_pure_inverses() {
    let (project, seq_id, track_id, asset_id) = base_project();
    let mut engine = Engine::new(project).unwrap();

    let clip1 = ItemId::from_uuid(uuid_v7(10)).unwrap();
    let clip2 = ItemId::from_uuid(uuid_v7(11)).unwrap();
    let gap1 = ItemId::from_uuid(uuid_v7(12)).unwrap();
    let track2 = TrackId::from_uuid(uuid_v7(13)).unwrap();
    let seq2 = SequenceId::from_uuid(uuid_v7(14)).unwrap();
    let eff1 = EffectId::from_uuid(uuid_v7(15)).unwrap();
    let trans1 = TransitionId::from_uuid(uuid_v7(16)).unwrap();
    let cap_track = TrackId::from_uuid(uuid_v7(17)).unwrap();
    let cap_item = ItemId::from_uuid(uuid_v7(18)).unwrap();
    let cap_id = CaptionId::from_uuid(uuid_v7(19)).unwrap();

    // AddTrack
    assert_inverse_restores(
        &mut engine,
        vec![Op::AddTrack {
            seq_id,
            track_id: track2,
            kind: TrackKind::Video,
            index: 1,
        }],
    );

    // InsertClip (Insert)
    assert_inverse_restores(
        &mut engine,
        vec![Op::InsertClip {
            seq_id,
            track_id,
            index: 0,
            clip_id: clip1,
            asset_id,
            source_range: SourceRange {
                start: Tick(0),
                end: Tick(1000),
            },
            duration: Tick(1000),
            mode: InsertMode::Insert,
        }],
    );

    // InsertGap
    assert_inverse_restores(
        &mut engine,
        vec![Op::InsertGap {
            seq_id,
            track_id,
            index: 0,
            gap_id: gap1,
            duration: Tick(500),
        }],
    );

    // Apply clip1 permanently for subsequent ops
    engine
        .apply(vec![Op::InsertClip {
            seq_id,
            track_id,
            index: 0,
            clip_id: clip1,
            asset_id,
            source_range: SourceRange {
                start: Tick(100),
                end: Tick(1100),
            },
            duration: Tick(1000),
            mode: InsertMode::Insert,
        }])
        .unwrap();

    // SplitItem
    assert_inverse_restores(
        &mut engine,
        vec![Op::SplitItem {
            seq_id,
            track_id,
            item_id: clip1,
            at: Tick(400),
            new_id: clip2,
        }],
    );

    // TrimItem (Ripple, Slip)
    assert_inverse_restores(
        &mut engine,
        vec![Op::TrimItem {
            seq_id,
            track_id,
            item_id: clip1,
            edge: TrimEdge::End,
            delta: Tick(-200),
            mode: TrimMode::Ripple,
        }],
    );
    assert_inverse_restores(
        &mut engine,
        vec![Op::TrimItem {
            seq_id,
            track_id,
            item_id: clip1,
            edge: TrimEdge::Start,
            delta: Tick(50),
            mode: TrimMode::Slip,
        }],
    );

    // SetProp
    assert_inverse_restores(
        &mut engine,
        vec![Op::SetProp {
            target: PropTarget::Clip {
                seq_id,
                track_id,
                item_id: clip1,
            },
            path: PropPath::Opacity,
            value: PropValue::Ppm(Ppm(500_000)),
        }],
    );

    // AddEffect
    assert_inverse_restores(
        &mut engine,
        vec![Op::AddEffect {
            target: EffectTarget::Clip {
                seq_id,
                track_id,
                item_id: clip1,
            },
            effect_id: eff1,
            kind: "blur".into(),
            params: BTreeMap::new(),
        }],
    );

    // SetGain
    assert_inverse_restores(
        &mut engine,
        vec![Op::SetGain {
            target: GainTarget::Clip {
                seq_id,
                track_id,
                item_id: clip1,
            },
            gain: MilliDb(-6000),
        }],
    );

    // RemoveItem (Lift & Ripple)
    assert_inverse_restores(
        &mut engine,
        vec![Op::RemoveItem {
            seq_id,
            track_id,
            item_id: clip1,
            mode: RemoveMode::Lift,
        }],
    );
    assert_inverse_restores(
        &mut engine,
        vec![Op::RemoveItem {
            seq_id,
            track_id,
            item_id: clip1,
            mode: RemoveMode::Ripple,
        }],
    );

    // SetTransition
    engine
        .apply(vec![Op::SplitItem {
            seq_id,
            track_id,
            item_id: clip1,
            at: Tick(500),
            new_id: clip2,
        }])
        .unwrap();
    assert_inverse_restores(
        &mut engine,
        vec![Op::SetTransition {
            seq_id,
            track_id,
            between: [clip1, clip2],
            transition: Some(TransitionSpec {
                transition_id: trans1,
                kind: TransitionKind::Crossfade,
                duration: Tick(100),
            }),
        }],
    );

    // CreateSequence & SetSequenceSettings
    assert_inverse_restores(
        &mut engine,
        vec![Op::CreateSequence {
            seq_id: seq2,
            settings: SequenceSettings {
                name: "Vertical".into(),
                width: 1080,
                height: 1920,
                timebase: Rational::new(30, 1).unwrap(),
            },
        }],
    );
    assert_inverse_restores(
        &mut engine,
        vec![Op::SetSequenceSettings {
            seq_id,
            width: 1280,
            height: 720,
            timebase: Rational::new(60, 1).unwrap(),
        }],
    );

    // Captions
    engine
        .apply(vec![Op::AddTrack {
            seq_id,
            track_id: cap_track,
            kind: TrackKind::Caption,
            index: 1,
        }])
        .unwrap();
    assert_inverse_restores(
        &mut engine,
        vec![Op::AddCaption {
            seq_id,
            track_id: cap_track,
            index: 0,
            item_id: cap_item,
            caption_id: cap_id,
            duration: Tick(500),
            text: "Hello".into(),
            style_ref: "default".into(),
        }],
    );
}

#[test]
fn history_undo_redo_coalescing_and_invalidation() {
    let (project, seq_id, track_id, asset_id) = base_project();
    let mut engine = Engine::new(project).unwrap();
    let mut history = History::new();

    let clip1 = ItemId::from_uuid(uuid_v7(20)).unwrap();
    history
        .apply(
            &mut engine,
            vec![Op::InsertClip {
                seq_id,
                track_id,
                index: 0,
                clip_id: clip1,
                asset_id,
                source_range: SourceRange {
                    start: Tick(0),
                    end: Tick(1000),
                },
                duration: Tick(1000),
                mode: InsertMode::Insert,
            }],
            None,
        )
        .unwrap();

    // Two coalesced opacity drags should become 1 undo entry.
    history
        .apply(
            &mut engine,
            vec![Op::SetProp {
                target: PropTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: clip1,
                },
                path: PropPath::Opacity,
                value: PropValue::Ppm(Ppm(800_000)),
            }],
            Some("opacity-drag".into()),
        )
        .unwrap();
    history
        .apply(
            &mut engine,
            vec![Op::SetProp {
                target: PropTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: clip1,
                },
                path: PropPath::Opacity,
                value: PropValue::Ppm(Ppm(500_000)),
            }],
            Some("opacity-drag".into()),
        )
        .unwrap();

    assert_eq!(history.undo_len(), 2);
    history.undo(&mut engine).unwrap();
    assert_eq!(history.undo_len(), 1);
    assert_eq!(history.redo_len(), 1);

    // New edit invalidates redo stack.
    history
        .apply(
            &mut engine,
            vec![Op::SetGain {
                target: GainTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: clip1,
                },
                gain: MilliDb(-3000),
            }],
            None,
        )
        .unwrap();
    assert!(!history.can_redo());
}

#[test]
fn replay_determinism_produces_identical_state_hash() {
    let (project, seq_id, track_id, asset_id) = base_project();
    let mut e1 = Engine::new(project.clone()).unwrap();
    let mut e2 = Engine::new(project).unwrap();

    let clip1 = ItemId::from_uuid(uuid_v7(30)).unwrap();
    let batch = vec![
        Op::InsertClip {
            seq_id,
            track_id,
            index: 0,
            clip_id: clip1,
            asset_id,
            source_range: SourceRange {
                start: Tick(0),
                end: Tick(2000),
            },
            duration: Tick(2000),
            mode: InsertMode::Insert,
        },
        Op::SetGain {
            target: GainTarget::Clip {
                seq_id,
                track_id,
                item_id: clip1,
            },
            gain: MilliDb(-1500),
        },
    ];

    let bytes = to_canonical_bytes(&batch).unwrap();
    let replayed: Vec<Op> = serde_json::from_slice(&bytes).unwrap();

    let p1 = e1.apply(batch).unwrap();
    let p2 = e2.apply(replayed).unwrap();
    assert_eq!(p1.ops_hash, p2.ops_hash);
    assert_eq!(e1.state_hash().unwrap(), e2.state_hash().unwrap());
    assert_eq!(
        hash_canonical(e1.project()).unwrap(),
        e1.state_hash().unwrap()
    );
}

#[test]
fn failed_batch_leaves_state_byte_identical() {
    let (project, seq_id, track_id, asset_id) = base_project();
    let mut engine = Engine::new(project).unwrap();
    let before = engine.state_hash().unwrap();

    let clip1 = ItemId::from_uuid(uuid_v7(40)).unwrap();
    let bad_batch = vec![
        Op::InsertClip {
            seq_id,
            track_id,
            index: 0,
            clip_id: clip1,
            asset_id,
            source_range: SourceRange {
                start: Tick(0),
                end: Tick(1000),
            },
            duration: Tick(1000),
            mode: InsertMode::Insert,
        },
        Op::InsertGap {
            seq_id,
            track_id,
            index: 99, // out of bounds
            gap_id: ItemId::from_uuid(uuid_v7(41)).unwrap(),
            duration: Tick(500),
        },
    ];

    let err = engine.apply(bad_batch).unwrap_err();
    assert_eq!(err.code(), "OP_INDEX_OUT_OF_BOUNDS");
    assert_eq!(engine.state_hash().unwrap(), before);
}

proptest! {
    #[test]
    fn random_insert_and_split_preserve_invariants(dur in 100_i64..10_000, split_frac in 1_i64..99) {
        let (project, seq_id, track_id, asset_id) = base_project();
        let mut engine = Engine::new(project).unwrap();
        let clip1 = ItemId::from_uuid(uuid_v7(50)).unwrap();
        let clip2 = ItemId::from_uuid(uuid_v7(51)).unwrap();
        let at = (dur * split_frac) / 100;
        if at > 0 && at < dur {
            engine.apply(vec![
                Op::InsertClip {
                    seq_id,
                    track_id,
                    index: 0,
                    clip_id: clip1,
                    asset_id,
                    source_range: SourceRange { start: Tick(0), end: Tick(dur) },
                    duration: Tick(dur),
                    mode: InsertMode::Insert,
                },
                Op::SplitItem {
                    seq_id,
                    track_id,
                    item_id: clip1,
                    at: Tick(at),
                    new_id: clip2,
                },
            ]).unwrap();
            prop_assert!(validate_invariants(engine.project()).is_ok());
        }
    }
}
