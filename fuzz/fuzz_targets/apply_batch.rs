#![no_main]

use std::collections::BTreeMap;

use ff_timeline::engine::Engine;
use ff_timeline::fixed::{MilliDb, Ppm};
use ff_timeline::id::{AssetId, CaptionId, EffectId, ItemId, ProjectId, SequenceId, TrackId};
use ff_timeline::invariants::validate_invariants;
use ff_timeline::model::{
    AssetKind, AssetRef, Project, ProjectSettings, Sequence, SourceRange, Track, TrackFlags,
    TrackKind,
};
use ff_timeline::ops::{
    EffectTarget, GainTarget, InsertMode, Op, PropPath, PropTarget, PropValue, RemoveMode,
    SequenceSettings, TrimEdge, TrimMode,
};
use ff_timeline::time::{Rational, Tick};
use libfuzzer_sys::fuzz_target;

fn uuid_v7(seed: u64) -> uuid::Uuid {
    let mut b = [0_u8; 16];
    b[8..16].copy_from_slice(&seed.to_be_bytes());
    b[6] = 0x70;
    b[8] = 0x80 | (b[8] & 0x3F);
    uuid::Uuid::from_bytes(b)
}

fn next_u8(data: &mut &[u8]) -> u8 {
    if let Some((&first, rest)) = data.split_first() {
        *data = rest;
        first
    } else {
        0
    }
}

fn next_i64(data: &mut &[u8]) -> i64 {
    let mut buf = [0_u8; 8];
    for b in &mut buf {
        *b = next_u8(data);
    }
    i64::from_le_bytes(buf)
}

fn base_engine() -> (Engine, SequenceId, TrackId, AssetId) {
    let seq_id = SequenceId::from_uuid(uuid_v7(1)).expect("valid v7");
    let track_id = TrackId::from_uuid(uuid_v7(2)).expect("valid v7");
    let asset_id = AssetId::from_uuid(uuid_v7(3)).expect("valid v7");
    let proj_id = ProjectId::from_uuid(uuid_v7(4)).expect("valid v7");

    let mut assets = BTreeMap::new();
    assets.insert(
        asset_id,
        AssetRef {
            id: asset_id,
            kind: AssetKind::Video,
            duration: Some(Tick(1_000_000)),
            width: Some(1920),
            height: Some(1080),
            source_timebase: Some(Rational::new(30, 1).expect("valid rational")),
            content_hash: None,
            missing: false,
        },
    );

    let project = Project {
        schema_version: 1,
        id: proj_id,
        name: "Fuzz".into(),
        settings: ProjectSettings::default(),
        assets,
        sequences: vec![Sequence {
            id: seq_id,
            name: "Main".into(),
            width: 1920,
            height: 1080,
            timebase: Rational::new(30, 1).expect("valid rational"),
            tracks: vec![Track {
                id: track_id,
                kind: TrackKind::Video,
                name: "V1".into(),
                items: Vec::new(),
                transitions: Vec::new(),
                flags: TrackFlags::default(),
            }],
        }],
    };
    (Engine::new(project).expect("valid base"), seq_id, track_id, asset_id)
}

fuzz_target!(|data: &[u8]| {
    let (mut engine, seq_id, track_id, asset_id) = base_engine();
    let mut cursor = data;
    let steps = (next_u8(&mut cursor) % 16) as usize;
    let mut batch = Vec::with_capacity(steps);

    for i in 0..steps {
        let tag = next_u8(&mut cursor) % 12;
        let item_a = ItemId::from_uuid(uuid_v7(10 + u64::from(next_u8(&mut cursor) % 6))).expect("v7");
        let item_b = ItemId::from_uuid(uuid_v7(20 + i as u64)).expect("v7");
        let track_b = TrackId::from_uuid(uuid_v7(30 + u64::from(next_u8(&mut cursor) % 4))).expect("v7");
        let dur = Tick(next_i64(&mut cursor).clamp(-100, 10_000));
        let idx = usize::from(next_u8(&mut cursor) % 8);

        let op = match tag {
            0 => Op::InsertClip {
                seq_id,
                track_id,
                index: idx,
                clip_id: item_a,
                asset_id,
                source_range: SourceRange {
                    start: Tick(0),
                    end: dur.max(Tick(1)),
                },
                duration: dur,
                mode: if next_u8(&mut cursor).is_multiple_of(2) {
                    InsertMode::Insert
                } else {
                    InsertMode::Overwrite
                },
            },
            1 => Op::InsertGap {
                seq_id,
                track_id,
                index: idx,
                gap_id: item_a,
                duration: dur,
            },
            2 => Op::RemoveItem {
                seq_id,
                track_id,
                item_id: item_a,
                mode: if next_u8(&mut cursor).is_multiple_of(2) {
                    RemoveMode::Ripple
                } else {
                    RemoveMode::Lift
                },
            },
            3 => Op::SplitItem {
                seq_id,
                track_id,
                item_id: item_a,
                at: dur,
                new_id: item_b,
            },
            4 => Op::TrimItem {
                seq_id,
                track_id,
                item_id: item_a,
                edge: if next_u8(&mut cursor).is_multiple_of(2) {
                    TrimEdge::Start
                } else {
                    TrimEdge::End
                },
                delta: dur,
                mode: match next_u8(&mut cursor) % 3 {
                    0 => TrimMode::Ripple,
                    1 => TrimMode::Roll,
                    _ => TrimMode::Slip,
                },
            },
            5 => Op::SetProp {
                target: PropTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: item_a,
                },
                path: PropPath::Opacity,
                value: PropValue::Ppm(Ppm(next_i64(&mut cursor).clamp(-100, 1_100_000) as i32)),
            },
            6 => Op::AddEffect {
                target: EffectTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: item_a,
                },
                effect_id: EffectId::from_uuid(uuid_v7(40 + i as u64)).expect("v7"),
                kind: "blur".into(),
                params: BTreeMap::new(),
            },
            7 => Op::SetGain {
                target: GainTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: item_a,
                },
                gain: MilliDb(next_i64(&mut cursor).clamp(-100_000, 30_000) as i32),
            },
            8 => Op::AddTrack {
                seq_id,
                track_id: track_b,
                kind: TrackKind::Video,
                index: idx,
            },
            9 => Op::RemoveTrack {
                seq_id,
                track_id: track_b,
            },
            10 => Op::CreateSequence {
                seq_id: SequenceId::from_uuid(uuid_v7(50 + i as u64)).expect("v7"),
                settings: SequenceSettings {
                    name: "Alt".into(),
                    width: 1280,
                    height: 720,
                    timebase: Rational::new(30, 1).expect("rational"),
                },
            },
            _ => Op::AddCaption {
                seq_id,
                track_id,
                index: idx,
                item_id: item_a,
                caption_id: CaptionId::from_uuid(uuid_v7(60 + i as u64)).expect("v7"),
                duration: dur,
                text: "fuzz".into(),
                style_ref: "default".into(),
            },
        };
        batch.push(op);
    }

    let before = engine.state_hash().expect("hash");
    match engine.apply(batch) {
        Ok(patch) => {
            assert!(validate_invariants(engine.project()).is_ok());
            // Inverse must restore exact prior state.
            engine.apply(patch.inverse).expect("inverse must apply");
            assert_eq!(engine.state_hash().expect("hash"), before);
        }
        Err(_) => {
            // Failed batch must leave state byte-identical.
            assert_eq!(engine.state_hash().expect("hash"), before);
        }
    }
});
