//! Criterion benchmarks for `ff-timeline` edit operations on 500-item and 10k-item timelines.
#![allow(clippy::unwrap_used, missing_docs)]

use std::collections::BTreeMap;

use criterion::{BatchSize, Criterion, black_box, criterion_group, criterion_main};
use ff_timeline::engine::Engine;
use ff_timeline::fixed::Ppm;
use ff_timeline::id::{AssetId, ItemId, ProjectId, SequenceId, TrackId};
use ff_timeline::model::{
    AssetKind, AssetRef, Clip, ClipProps, Item, Project, ProjectSettings, Sequence, SourceRange,
    Track, TrackFlags, TrackKind,
};
use ff_timeline::ops::{InsertMode, Op, PropPath, PropTarget, PropValue};
use ff_timeline::time::{Rational, Tick};

fn uuid_v7(seed: u64) -> uuid::Uuid {
    let mut b = [0_u8; 16];
    b[8..16].copy_from_slice(&seed.to_be_bytes());
    b[6] = 0x70;
    b[8] = 0x80 | (b[8] & 0x3F);
    uuid::Uuid::from_bytes(b)
}

fn build_project(item_count: usize) -> (Engine, SequenceId, TrackId, AssetId, ItemId) {
    let seq_id = SequenceId::from_uuid(uuid_v7(1)).unwrap();
    let track_id = TrackId::from_uuid(uuid_v7(2)).unwrap();
    let asset_id = AssetId::from_uuid(uuid_v7(3)).unwrap();
    let proj_id = ProjectId::from_uuid(uuid_v7(4)).unwrap();

    let mut assets = BTreeMap::new();
    assets.insert(
        asset_id,
        AssetRef {
            id: asset_id,
            kind: AssetKind::Video,
            duration: Some(Tick(10_000_000)),
            width: Some(1920),
            height: Some(1080),
            source_timebase: Some(Rational::new(30, 1).unwrap()),
            content_hash: None,
            missing: false,
        },
    );

    let mut items = Vec::with_capacity(item_count);
    let mut first_clip_id = ItemId::from_uuid(uuid_v7(1000)).unwrap();
    for i in 0..item_count {
        let clip_id = ItemId::from_uuid(uuid_v7(1000 + i as u64)).unwrap();
        if i == 0 {
            first_clip_id = clip_id;
        }
        items.push(Item::Clip(Clip {
            id: clip_id,
            asset_id,
            source_range: SourceRange {
                start: Tick(0),
                end: Tick(100),
            },
            duration: Tick(100),
            linked_to: None,
            props: ClipProps::default(),
        }));
    }

    let project = Project {
        schema_version: 1,
        id: proj_id,
        name: "Bench".into(),
        settings: ProjectSettings::default(),
        assets,
        sequences: vec![Sequence {
            id: seq_id,
            name: "Main".into(),
            width: 1920,
            height: 1080,
            timebase: Rational::new(30, 1).unwrap(),
            tracks: vec![Track {
                id: track_id,
                kind: TrackKind::Video,
                name: "V1".into(),
                items,
                transitions: Vec::new(),
                flags: TrackFlags::default(),
            }],
        }],
    };

    (
        Engine::new(project).unwrap(),
        seq_id,
        track_id,
        asset_id,
        first_clip_id,
    )
}

fn bench_timeline_ops(c: &mut Criterion) {
    for &(label, count) in &[("500_items", 500_usize), ("10k_items", 10_000_usize)] {
        let (engine, seq_id, track_id, asset_id, first_clip_id) = build_project(count);

        c.bench_function(&format!("set_prop_{label}"), |b| {
            b.iter_batched(
                || engine.clone(),
                |mut eng| {
                    let patch = eng
                        .apply(vec![Op::SetProp {
                            target: PropTarget::Clip {
                                seq_id,
                                track_id,
                                item_id: first_clip_id,
                            },
                            path: PropPath::Opacity,
                            value: PropValue::Ppm(Ppm(500_000)),
                        }])
                        .unwrap();
                    black_box(patch);
                },
                BatchSize::SmallInput,
            );
        });

        let new_clip_id = ItemId::from_uuid(uuid_v7(999_999)).unwrap();
        c.bench_function(&format!("insert_clip_{label}"), |b| {
            b.iter_batched(
                || engine.clone(),
                |mut eng| {
                    let patch = eng
                        .apply(vec![Op::InsertClip {
                            seq_id,
                            track_id,
                            index: count / 2,
                            clip_id: new_clip_id,
                            asset_id,
                            source_range: SourceRange {
                                start: Tick(0),
                                end: Tick(100),
                            },
                            duration: Tick(100),
                            mode: InsertMode::Insert,
                        }])
                        .unwrap();
                    black_box(patch);
                },
                BatchSize::SmallInput,
            );
        });
    }
}

criterion_group!(benches, bench_timeline_ops);
criterion_main!(benches);
