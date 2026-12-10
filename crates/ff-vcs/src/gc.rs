//! Mark-and-sweep garbage collection with grace period for unreferenced objects.

use std::collections::{BTreeMap, BTreeSet};

use ff_timeline::canonical::ContentId;

use crate::error::VcsError;
use crate::object::Commit;
use crate::store::{ObjectStore, get_verified};

/// Default GC grace period: 14 days in milliseconds.
pub const DEFAULT_GRACE_PERIOD_MS: i64 = 14 * 24 * 60 * 60 * 1000;

/// Reachability roots for mark-and-sweep GC.
#[derive(Debug, Clone, Default)]
pub struct GcRootSet {
    /// Commit IDs referenced by branch head refs (`refs/heads/*`).
    pub refs: Vec<ContentId>,
    /// Commit IDs referenced by workspace refs (`refs/workspace/*`).
    pub workspace_refs: Vec<ContentId>,
    /// Snapshot or commit IDs pinned by WAL checkpoints.
    pub checkpoints: Vec<ContentId>,
    /// Additional root object IDs (e.g., open AI proposals).
    pub extra_roots: Vec<ContentId>,
}

/// Timestamp metadata for an object in the store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ObjectMetadata {
    /// Object content ID.
    pub id: ContentId,
    /// Creation time in Unix epoch milliseconds.
    pub created_at_ms: i64,
}

/// Configuration for [`collect_garbage`].
#[derive(Debug, Clone, Copy)]
pub struct GcConfig {
    /// Objects younger than `now_ms - grace_period_ms` are never swept.
    pub grace_period_ms: i64,
    /// Current Unix epoch time in milliseconds (injected).
    pub now_ms: i64,
}

/// Summary of a GC pass.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GcReport {
    /// Number of reachable objects marked.
    pub reachable: usize,
    /// Content IDs deleted during the sweep phase.
    pub swept: Vec<ContentId>,
    /// Number of unreachable objects spared because they are within the grace period.
    pub spared_by_grace: usize,
}

/// Marks all objects reachable from `roots` and sweeps unreachable objects older than `grace_period_ms`.
pub fn collect_garbage(
    store: &mut dyn ObjectStore,
    roots: &GcRootSet,
    metadata: &[ObjectMetadata],
    config: &GcConfig,
) -> Result<GcReport, VcsError> {
    let mut marked = BTreeSet::new();
    let mut stack: Vec<ContentId> = Vec::new();

    for root in roots
        .refs
        .iter()
        .chain(roots.workspace_refs.iter())
        .chain(roots.checkpoints.iter())
        .chain(roots.extra_roots.iter())
    {
        if marked.insert(root.clone()) {
            stack.push(root.clone());
        }
    }

    while let Some(id) = stack.pop() {
        // Only commits have outgoing references; snapshots/ops are leaf objects.
        if let Ok(commit) = get_verified::<Commit>(store, &id) {
            marked.insert(commit.snapshot_hash);
            marked.insert(commit.ops_hash);
            for parent in commit.parents {
                if marked.insert(parent.clone()) {
                    stack.push(parent);
                }
            }
        }
    }

    let created_map: BTreeMap<&ContentId, i64> =
        metadata.iter().map(|m| (&m.id, m.created_at_ms)).collect();

    let all_ids = store.list_ids()?;
    let mut swept = Vec::new();
    let mut spared_by_grace = 0_usize;

    for id in all_ids {
        if marked.contains(&id) {
            continue;
        }
        let created_at = created_map.get(&id).copied().unwrap_or(config.now_ms);
        let age_ms = config.now_ms.saturating_sub(created_at);
        if age_ms < config.grace_period_ms {
            spared_by_grace = spared_by_grace.saturating_add(1);
            continue;
        }
        if store.delete(&id)? {
            swept.push(id);
        }
    }

    Ok(GcReport {
        reachable: marked.len(),
        swept,
        spared_by_grace,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::commit::{CreateCommitInput, create_commit};
    use crate::store::InMemoryObjectStore;
    use ff_timeline::id::ProjectId;
    use ff_timeline::model::{CURRENT_SCHEMA_VERSION, Project, ProjectSettings};
    use std::collections::BTreeMap;

    fn sample_project(name: &str) -> Project {
        Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_bytes(crate::test_uuidv7_bytes(1)).unwrap(),
            name: name.to_owned(),
            assets: BTreeMap::new(),
            sequences: Vec::new(),
            settings: ProjectSettings::default(),
        }
    }

    #[test]
    fn sweeps_old_unreachable_objects_and_spares_grace_period() {
        let mut store = InMemoryObjectStore::new();
        let c_keep = create_commit(
            &mut store,
            &sample_project("keep"),
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "keep".to_owned(),
                committed_at_ms: 1_000,
            },
        )
        .unwrap();

        let c_old_orphan = create_commit(
            &mut store,
            &sample_project("old-orphan"),
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "old orphan".to_owned(),
                committed_at_ms: 1_000,
            },
        )
        .unwrap();

        let c_new_orphan = create_commit(
            &mut store,
            &sample_project("new-orphan"),
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "new orphan".to_owned(),
                committed_at_ms: 100_000_000_000,
            },
        )
        .unwrap();

        let now_ms = DEFAULT_GRACE_PERIOD_MS + 5_000;
        let meta: Vec<ObjectMetadata> = store
            .list_ids()
            .unwrap()
            .into_iter()
            .map(|id| {
                let is_new = id == c_new_orphan.commit_id
                    || id == c_new_orphan.snapshot_id
                    || id == c_new_orphan.ops_id;
                ObjectMetadata {
                    id,
                    created_at_ms: if is_new { now_ms - 1000 } else { 1_000 },
                }
            })
            .collect();

        let roots = GcRootSet {
            refs: vec![c_keep.commit_id.clone()],
            ..Default::default()
        };

        let report = collect_garbage(
            &mut store,
            &roots,
            &meta,
            &GcConfig {
                grace_period_ms: DEFAULT_GRACE_PERIOD_MS,
                now_ms,
            },
        )
        .unwrap();

        assert!(store.contains(&c_keep.commit_id).unwrap());
        assert!(!store.contains(&c_old_orphan.commit_id).unwrap());
        assert!(store.contains(&c_new_orphan.commit_id).unwrap());
        assert_ne!(report.swept.len(), 0);
        assert!(report.spared_by_grace >= 1);
    }
}
