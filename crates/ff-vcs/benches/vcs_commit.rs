//! Criterion benchmark for 5,000-item VCS commit creation.
#![allow(clippy::unwrap_used, missing_docs)]

use std::collections::BTreeMap;

use criterion::{Criterion, black_box, criterion_group, criterion_main};
use ff_timeline::id::{AssetId, ItemId, ProjectId, SequenceId, TrackId};
use ff_timeline::model::{
    AssetKind, AssetRef, CURRENT_SCHEMA_VERSION, Clip, ClipProps, Item, Project, ProjectSettings,
    Sequence, SourceRange, Track, TrackFlags, TrackKind,
};
use ff_timeline::time::{Rational, TICKS_PER_SECOND, Tick};
use ff_vcs::commit::{CreateCommitInput, create_commit};
use ff_vcs::store::InMemoryObjectStore;

fn uuidv7_bytes(n: u64) -> [u8; 16] {
    let mut b = [0_u8; 16];
    b[8..16].copy_from_slice(&n.to_be_bytes());
    b[6] = 0x70;
    b[8] = (b[8] & 0x3f) | 0x80;
    b
}

fn build_5k_project() -> Project {
    let proj_id = ProjectId::from_bytes(uuidv7_bytes(1)).unwrap();
    let seq_id = SequenceId::from_bytes(uuidv7_bytes(2)).unwrap();
    let track_id = TrackId::from_bytes(uuidv7_bytes(3)).unwrap();
    let asset_id = AssetId::from_bytes(uuidv7_bytes(4)).unwrap();

    let mut assets = BTreeMap::new();
    assets.insert(
        asset_id,
        AssetRef {
            id: asset_id,
            kind: AssetKind::Video,
            duration: Some(Tick(TICKS_PER_SECOND * 10)),
            source_timebase: None,
            width: Some(1920),
            height: Some(1080),
            content_hash: None,
            missing: false,
        },
    );

    let items: Vec<Item> = (0..5_000_u64)
        .map(|i| {
            Item::Clip(Clip {
                id: ItemId::from_bytes(uuidv7_bytes(100 + i)).unwrap(),
                asset_id,
                source_range: SourceRange {
                    start: Tick(0),
                    end: Tick(TICKS_PER_SECOND),
                },
                duration: Tick(TICKS_PER_SECOND),
                linked_to: None,
                props: ClipProps::default(),
            })
        })
        .collect();

    Project {
        schema_version: CURRENT_SCHEMA_VERSION,
        id: proj_id,
        name: "5k Benchmark".to_owned(),
        assets,
        sequences: vec![Sequence {
            id: seq_id,
            name: "Main".to_owned(),
            timebase: Rational::new(TICKS_PER_SECOND, 1).unwrap(),
            width: 1920,
            height: 1080,
            tracks: vec![Track {
                id: track_id,
                kind: TrackKind::Video,
                name: "V1".to_owned(),
                items,
                transitions: Vec::new(),
                flags: TrackFlags::default(),
            }],
        }],
        settings: ProjectSettings::default(),
    }
}

fn bench_commit_5k(c: &mut Criterion) {
    let project = build_5k_project();
    c.bench_function("vcs_create_commit_5k_items", |b| {
        b.iter(|| {
            let mut store = InMemoryObjectStore::new();
            let res = create_commit(
                &mut store,
                black_box(&project),
                CreateCommitInput {
                    parents: Vec::new(),
                    ops: Vec::new(),
                    author: "bench".to_owned(),
                    message: "5k-item snapshot commit".to_owned(),
                    committed_at_ms: 1_700_000_000_000,
                },
            )
            .unwrap();
            black_box(res)
        });
    });
}

criterion_group!(benches, bench_commit_5k);
criterion_main!(benches);
