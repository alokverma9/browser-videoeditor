//! Commit log traversal, restore (checkout to workspace), and revert.

use std::collections::{BTreeSet, BinaryHeap};

use ff_timeline::canonical::ContentId;
use ff_timeline::engine::Engine;
use ff_timeline::invariants::validate_invariants;
use ff_timeline::migrate::read_project;
use ff_timeline::model::Project;

use crate::commit::{CreateCommitInput, CreatedCommit, create_commit};
use crate::error::VcsError;
use crate::object::{Commit, OpsBatch, Snapshot};
use crate::refs::{RefRecord, RefStore};
use crate::store::{ObjectStore, get_verified};

/// A commit paired with its content-addressed ID.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitEntry {
    /// Content ID of the commit.
    pub id: ContentId,
    /// Decoded commit metadata.
    pub commit: Commit,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct QueueItem {
    committed_at_ms: i64,
    id: ContentId,
    commit: Commit,
}

impl Ord for QueueItem {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.committed_at_ms
            .cmp(&other.committed_at_ms)
            .then_with(|| self.id.cmp(&other.id))
    }
}

impl PartialOrd for QueueItem {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

/// Walks commit history starting from `start`, ordered newest-first (`committed_at_ms` desc).
pub fn walk_log(
    store: &dyn ObjectStore,
    start: &ContentId,
    limit: usize,
) -> Result<Vec<CommitEntry>, VcsError> {
    if limit == 0 {
        return Ok(Vec::new());
    }

    let first: Commit = get_verified(store, start)?;
    let mut heap = BinaryHeap::new();
    let mut seen = BTreeSet::new();

    seen.insert(start.clone());
    heap.push(QueueItem {
        committed_at_ms: first.committed_at_ms,
        id: start.clone(),
        commit: first,
    });

    let mut out = Vec::new();
    while let Some(item) = heap.pop() {
        for parent_id in &item.commit.parents {
            if seen.insert(parent_id.clone()) {
                let parent_commit: Commit = get_verified(store, parent_id)?;
                heap.push(QueueItem {
                    committed_at_ms: parent_commit.committed_at_ms,
                    id: parent_id.clone(),
                    commit: parent_commit,
                });
            }
        }
        out.push(CommitEntry {
            id: item.id,
            commit: item.commit,
        });
        if out.len() >= limit {
            break;
        }
    }

    Ok(out)
}

/// Loads and validates the [`Project`] snapshot of `commit_id`.
///
/// If the snapshot uses an older schema version, upgrades it in-memory via
/// [`read_project`].
pub fn load_commit_project(
    store: &dyn ObjectStore,
    commit_id: &ContentId,
) -> Result<(Commit, Project), VcsError> {
    let commit: Commit = get_verified(store, commit_id)?;
    let snapshot: Snapshot = get_verified(store, &commit.snapshot_hash)?;
    let bytes = serde_json::to_vec(&snapshot.project)?;
    let project = read_project(&bytes).map_err(|e| VcsError::Canonical(e.to_string()))?;
    validate_invariants(&project).map_err(VcsError::InvariantViolation)?;
    Ok((commit, project))
}

/// Restores `target_commit` into `workspace_ref` via CAS, returning the restored [`Project`]
/// and updated [`RefRecord`].
pub fn restore_commit(
    store: &dyn ObjectStore,
    refs: &mut dyn RefStore,
    target_commit: &ContentId,
    workspace_ref: &str,
    expected_ws_version: Option<u64>,
) -> Result<(Project, RefRecord), VcsError> {
    let (_commit, project) = load_commit_project(store, target_commit)?;
    let ref_record =
        refs.compare_and_swap(workspace_ref, expected_ws_version, target_commit.clone())?;
    Ok((project, ref_record))
}

/// Reverts `target_commit` on top of `head_commit` by computing the inverse of
/// `target_commit`'s [`OpsBatch`] against its parent state and applying it to `engine`.
///
/// Creates and returns a new commit whose parent is `head_commit`.
pub fn revert_commit(
    store: &mut dyn ObjectStore,
    engine: &mut Engine,
    target_commit: &ContentId,
    head_commit: &ContentId,
    author: String,
    message: Option<String>,
    committed_at_ms: i64,
) -> Result<CreatedCommit, VcsError> {
    let target: Commit = get_verified(store, target_commit)?;
    let ops_batch: OpsBatch = get_verified(store, &target.ops_hash)?;

    if ops_batch.ops.is_empty() {
        return Err(VcsError::InvalidMessage(
            "cannot revert a commit with an empty ops batch".to_owned(),
        ));
    }

    // Reconstruct the parent state to compute exact inverse ops for `target_commit`.
    let inverse_ops = if let Some(parent_id) = target.parents.first() {
        let (_parent_commit, parent_project) = load_commit_project(store, parent_id)?;
        let mut temp_engine = Engine::new(parent_project)?;
        let patch = temp_engine.apply(ops_batch.ops)?;
        patch.inverse
    } else {
        // Root commit with ops: apply against empty/default state or apply directly to current engine
        let mut temp_engine = Engine::new(engine.project().clone())?;
        let patch = temp_engine.apply(ops_batch.ops)?;
        patch.inverse
    };

    let applied_patch = engine.apply(inverse_ops)?;
    let msg = message.unwrap_or_else(|| format!("Revert \"{}\"", target.message));

    create_commit(
        store,
        engine.project(),
        CreateCommitInput {
            parents: vec![head_commit.clone()],
            ops: applied_patch.ops,
            author,
            message: msg,
            committed_at_ms,
        },
    )
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::refs::{InMemoryRefStore, workspace_ref_name};
    use crate::store::InMemoryObjectStore;
    use ff_timeline::id::{AssetId, ItemId, ProjectId, SequenceId, TrackId};
    use ff_timeline::model::{
        AssetKind, AssetRef, CURRENT_SCHEMA_VERSION, ProjectSettings, Sequence, SourceRange, Track,
        TrackFlags, TrackKind,
    };
    use ff_timeline::ops::{InsertMode, Op};
    use ff_timeline::time::{Rational, TICKS_PER_SECOND, Tick};
    use proptest::prelude::*;
    use std::collections::BTreeMap;

    fn base_project() -> (Project, SequenceId, TrackId, AssetId) {
        let proj_id = ProjectId::from_bytes(crate::test_uuidv7_bytes(1)).unwrap();
        let seq_id = SequenceId::from_bytes(crate::test_uuidv7_bytes(2)).unwrap();
        let track_id = TrackId::from_bytes(crate::test_uuidv7_bytes(3)).unwrap();
        let asset_id = AssetId::from_bytes(crate::test_uuidv7_bytes(4)).unwrap();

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

        let project = Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: proj_id,
            name: "History Test".to_owned(),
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
                    items: Vec::new(),
                    transitions: Vec::new(),
                    flags: TrackFlags::default(),
                }],
            }],
            settings: ProjectSettings::default(),
        };
        (project, seq_id, track_id, asset_id)
    }

    #[test]
    fn log_walk_restore_and_revert_roundtrip() {
        let mut store = InMemoryObjectStore::new();
        let mut refs = InMemoryRefStore::new();
        let (proj, seq_id, track_id, asset_id) = base_project();
        let mut engine = Engine::new(proj).unwrap();

        let c1 = create_commit(
            &mut store,
            engine.project(),
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "Empty timeline".to_owned(),
                committed_at_ms: 1000,
            },
        )
        .unwrap();

        let clip_id = ItemId::from_bytes(crate::test_uuidv7_bytes(100)).unwrap();
        let insert_op = Op::InsertClip {
            seq_id,
            track_id,
            index: 0,
            clip_id,
            asset_id,
            source_range: SourceRange {
                start: Tick(0),
                end: Tick(TICKS_PER_SECOND * 2),
            },
            duration: Tick(TICKS_PER_SECOND * 2),
            mode: InsertMode::Insert,
        };
        let patch = engine.apply(vec![insert_op]).unwrap();

        let c2 = create_commit(
            &mut store,
            engine.project(),
            CreateCommitInput {
                parents: vec![c1.commit_id.clone()],
                ops: patch.ops,
                author: "local".to_owned(),
                message: "Add intro clip".to_owned(),
                committed_at_ms: 2000,
            },
        )
        .unwrap();

        // Log walk returns c2 then c1
        let log = walk_log(&store, &c2.commit_id, 10).unwrap();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].id, c2.commit_id);
        assert_eq!(log[1].id, c1.commit_id);

        // Restore c1 to workspace ref
        let ws = workspace_ref_name("main");
        let (restored, ref_rec) =
            restore_commit(&store, &mut refs, &c1.commit_id, &ws, None).unwrap();
        assert_eq!(ref_rec.commit_hash, c1.commit_id);
        assert_eq!(restored.sequences[0].tracks[0].items.len(), 0);

        // Revert c2 on top of c2 -> restores empty track
        let c3 = revert_commit(
            &mut store,
            &mut engine,
            &c2.commit_id,
            &c2.commit_id,
            "local".to_owned(),
            None,
            3000,
        )
        .unwrap();
        assert_eq!(c3.commit.parents, vec![c2.commit_id]);
        assert_eq!(engine.project().sequences[0].tracks[0].items.len(), 0);
        assert_eq!(
            engine.state_hash().unwrap(),
            Engine::new(restored).unwrap().state_hash().unwrap()
        );
    }

    proptest! {
        #[test]
        fn prop_restore_always_recovers_exact_state_hash(
            dur_secs in 1_i64..=8_i64,
            count in 1_usize..=5_usize,
        ) {
            let mut store = InMemoryObjectStore::new();
            let mut refs = InMemoryRefStore::new();
            let (proj, seq_id, track_id, asset_id) = base_project();
            let mut engine = Engine::new(proj).unwrap();

            let mut commits = Vec::new();
            let mut hashes = Vec::new();
            let mut parent = None;

            for idx in 0..count {
                let item_id =
                    ItemId::from_bytes(crate::test_uuidv7_bytes(1000 + u64::try_from(idx).unwrap()))
                        .unwrap();
                let op = Op::InsertClip {
                    seq_id,
                    track_id,
                    index: idx,
                    clip_id: item_id,
                    asset_id,
                    source_range: SourceRange {
                        start: Tick(0),
                        end: Tick(TICKS_PER_SECOND * dur_secs),
                    },
                    duration: Tick(TICKS_PER_SECOND * dur_secs),
                    mode: InsertMode::Insert,
                };
                let patch = engine.apply(vec![op]).unwrap();
                let created = create_commit(
                    &mut store,
                    engine.project(),
                    CreateCommitInput {
                        parents: parent.into_iter().collect(),
                        ops: patch.ops,
                        author: "local".to_owned(),
                        message: format!("Step {idx}"),
                        committed_at_ms: 1000 + i64::try_from(idx).unwrap() * 100,
                    },
                ).unwrap();
                hashes.push(engine.state_hash().unwrap());
                parent = Some(created.commit_id.clone());
                commits.push(created.commit_id);
            }

            let ws = workspace_ref_name("prop");
            let mut ws_ver = None;
            for (cid, expected_hash) in commits.iter().zip(hashes.iter()) {
                let (restored, rec) = restore_commit(&store, &mut refs, cid, &ws, ws_ver).unwrap();
                ws_ver = Some(rec.version);
                let restored_hash = Engine::new(restored).unwrap().state_hash().unwrap();
                prop_assert_eq!(restored_hash, expected_hash.clone());
            }

            // Also verify revert of the last commit matches the second-to-last hash (if count > 1)
            if count > 1 {
                let last_cid = commits.last().unwrap();
                let _reverted = revert_commit(
                    &mut store,
                    &mut engine,
                    last_cid,
                    last_cid,
                    "local".to_owned(),
                    None,
                    99_000,
                ).unwrap();
                prop_assert_eq!(engine.state_hash().unwrap(), hashes[count - 2].clone());
            }
        }
    }
}
