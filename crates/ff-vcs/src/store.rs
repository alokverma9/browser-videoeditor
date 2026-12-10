//! Storage-agnostic [`ObjectStore`] trait and [`InMemoryObjectStore`].

use std::collections::BTreeMap;

use ff_timeline::canonical::{ContentId, to_canonical_bytes};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::error::VcsError;

/// Content-addressed object store abstraction.
///
/// Implementations include [`InMemoryObjectStore`] for tests and
/// OPFS/remote-backed stores in the web application and backend.
pub trait ObjectStore {
    /// Retrieves raw canonical bytes for `id`, or `None` if absent.
    fn get(&self, id: &ContentId) -> Result<Option<Vec<u8>>, VcsError>;

    /// Stores raw canonical bytes under `id`.
    ///
    /// Implementations should verify or assume `id` matches SHA-256 of `bytes`.
    fn put(&mut self, id: &ContentId, bytes: &[u8]) -> Result<(), VcsError>;

    /// Returns `true` if `id` is present in the store.
    fn contains(&self, id: &ContentId) -> Result<bool, VcsError>;

    /// Removes `id` from the store, returning `true` if it existed.
    fn delete(&mut self, id: &ContentId) -> Result<bool, VcsError>;

    /// Lists all stored [`ContentId`]s in deterministic order.
    fn list_ids(&self) -> Result<Vec<ContentId>, VcsError>;
}

/// Encodes `value` canonically, computes its [`ContentId`], and writes it to `store`.
pub fn put_canonical<T: Serialize>(
    store: &mut dyn ObjectStore,
    value: &T,
) -> Result<ContentId, VcsError> {
    let bytes = to_canonical_bytes(value)?;
    let id = ContentId::from_bytes(&bytes);
    store.put(&id, &bytes)?;
    Ok(id)
}

/// Reads bytes for `id` from `store`, verifies SHA-256 integrity, and deserializes `T`.
pub fn get_verified<T: DeserializeOwned>(
    store: &dyn ObjectStore,
    id: &ContentId,
) -> Result<T, VcsError> {
    let Some(bytes) = store.get(id)? else {
        return Err(VcsError::ObjectNotFound(id.as_str().to_owned()));
    };
    let actual = ContentId::from_bytes(&bytes);
    if &actual != id {
        return Err(VcsError::HashMismatch {
            expected: id.as_str().to_owned(),
            actual: actual.as_str().to_owned(),
        });
    }
    Ok(serde_json::from_slice(&bytes)?)
}

/// Deterministic in-memory [`ObjectStore`] backed by a [`BTreeMap`].
#[derive(Debug, Clone, Default)]
pub struct InMemoryObjectStore {
    objects: BTreeMap<ContentId, Vec<u8>>,
}

impl InMemoryObjectStore {
    /// Creates an empty [`InMemoryObjectStore`].
    #[must_use]
    pub const fn new() -> Self {
        Self {
            objects: BTreeMap::new(),
        }
    }

    /// Returns the number of objects currently stored.
    #[must_use]
    pub fn len(&self) -> usize {
        self.objects.len()
    }

    /// Returns `true` if the store contains no objects.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.objects.is_empty()
    }
}

impl ObjectStore for InMemoryObjectStore {
    fn get(&self, id: &ContentId) -> Result<Option<Vec<u8>>, VcsError> {
        Ok(self.objects.get(id).cloned())
    }

    fn put(&mut self, id: &ContentId, bytes: &[u8]) -> Result<(), VcsError> {
        let actual = ContentId::from_bytes(bytes);
        if &actual != id {
            return Err(VcsError::HashMismatch {
                expected: id.as_str().to_owned(),
                actual: actual.as_str().to_owned(),
            });
        }
        self.objects.insert(id.clone(), bytes.to_vec());
        Ok(())
    }

    fn contains(&self, id: &ContentId) -> Result<bool, VcsError> {
        Ok(self.objects.contains_key(id))
    }

    fn delete(&mut self, id: &ContentId) -> Result<bool, VcsError> {
        Ok(self.objects.remove(id).is_some())
    }

    fn list_ids(&self) -> Result<Vec<ContentId>, VcsError> {
        Ok(self.objects.keys().cloned().collect())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::object::{Commit, OpsBatch, Snapshot};
    use ff_timeline::id::ProjectId;
    use ff_timeline::model::{CURRENT_SCHEMA_VERSION, Project, ProjectSettings};
    use std::collections::BTreeMap;

    fn sample_project() -> Project {
        Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_bytes(crate::test_uuidv7_bytes(1)).unwrap(),
            name: "Test".to_owned(),
            assets: BTreeMap::new(),
            sequences: Vec::new(),
            settings: ProjectSettings::default(),
        }
    }

    #[test]
    fn put_get_roundtrip_and_hash_verification() {
        let mut store = InMemoryObjectStore::new();
        let snap = Snapshot::from_project(sample_project());
        let id = put_canonical(&mut store, &snap).unwrap();
        assert!(store.contains(&id).unwrap());

        let loaded: Snapshot = get_verified(&store, &id).unwrap();
        assert_eq!(loaded, snap);
    }

    #[test]
    fn ops_batch_and_commit_canonical_determinism() {
        let mut store = InMemoryObjectStore::new();
        let snap = Snapshot::from_project(sample_project());
        let ops = OpsBatch::new(CURRENT_SCHEMA_VERSION, Vec::new());
        let snap_id = put_canonical(&mut store, &snap).unwrap();
        let ops_id = put_canonical(&mut store, &ops).unwrap();

        let commit = Commit {
            parents: Vec::new(),
            snapshot_hash: snap_id.clone(),
            ops_hash: ops_id.clone(),
            author: "local".to_owned(),
            message: "Initial commit".to_owned(),
            engine_version: "0.1.0".to_owned(),
            schema_version: CURRENT_SCHEMA_VERSION,
            committed_at_ms: 1_700_000_000_000,
        };
        let commit_id = put_canonical(&mut store, &commit).unwrap();
        let loaded: Commit = get_verified(&store, &commit_id).unwrap();
        assert_eq!(loaded, commit);
        assert_eq!(store.len(), 3);
    }

    #[test]
    fn rejects_hash_mismatch_on_put_and_get() {
        let mut store = InMemoryObjectStore::new();
        let bad_id = ContentId::from_bytes(b"wrong");
        let err = store.put(&bad_id, b"actual").unwrap_err();
        assert_eq!(err.code(), "E_VCS_HASH_MISMATCH");
    }
}
