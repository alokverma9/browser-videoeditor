//! Branch and workspace refs with compare-and-swap (CAS) semantics.

use std::collections::BTreeMap;

use ff_timeline::canonical::ContentId;
use serde::{Deserialize, Serialize};

use crate::error::VcsError;

/// Prefix for branch head refs (`refs/heads/<name>`).
pub const HEADS_PREFIX: &str = "refs/heads/";

/// Prefix for per-branch auto-saved workspace refs (`refs/workspace/<name>`).
pub const WORKSPACE_PREFIX: &str = "refs/workspace/";

/// Default branch name.
pub const DEFAULT_BRANCH: &str = "main";

/// A versioned ref pointing to a commit content ID.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefRecord {
    /// Target commit content ID.
    pub commit_hash: ContentId,
    /// Monotonically increasing CAS version (starts at 1).
    pub version: u64,
}

/// Validates a ref name (`refs/heads/<branch>` or `refs/workspace/<branch>`).
pub fn validate_ref_name(name: &str) -> Result<(), VcsError> {
    let branch = name
        .strip_prefix(HEADS_PREFIX)
        .or_else(|| name.strip_prefix(WORKSPACE_PREFIX))
        .ok_or_else(|| {
            VcsError::InvalidRefName(format!(
                "ref must start with {HEADS_PREFIX} or {WORKSPACE_PREFIX}: {name}"
            ))
        })?;

    if branch.is_empty() || branch.len() > 100 {
        return Err(VcsError::InvalidRefName(
            "branch segment must be 1..=100 chars".to_owned(),
        ));
    }
    if branch.starts_with('.') || branch.ends_with('.') || branch.contains("..") {
        return Err(VcsError::InvalidRefName(
            "branch segment must not start/end with '.' or contain '..'".to_owned(),
        ));
    }
    if !branch
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err(VcsError::InvalidRefName(
            "branch segment contains invalid characters".to_owned(),
        ));
    }
    Ok(())
}

/// Formats `refs/heads/<branch>`.
#[must_use]
pub fn head_ref_name(branch: &str) -> String {
    format!("{HEADS_PREFIX}{branch}")
}

/// Formats `refs/workspace/<branch>`.
#[must_use]
pub fn workspace_ref_name(branch: &str) -> String {
    format!("{WORKSPACE_PREFIX}{branch}")
}

/// Storage-agnostic ref store with compare-and-swap (CAS) updates.
pub trait RefStore {
    /// Returns the ref record for `name`, or `None` if it does not exist.
    fn get_ref(&self, name: &str) -> Result<Option<RefRecord>, VcsError>;

    /// Lists refs matching an optional prefix in deterministic order.
    fn list_refs(&self, prefix: Option<&str>) -> Result<Vec<(String, RefRecord)>, VcsError>;

    /// Atomically creates or updates `name` if its current version matches `expected_version`.
    ///
    /// Pass `expected_version = None` to require that the ref does not yet exist.
    fn compare_and_swap(
        &mut self,
        name: &str,
        expected_version: Option<u64>,
        new_commit: ContentId,
    ) -> Result<RefRecord, VcsError>;

    /// Deletes `name` if its current version matches `expected_version`.
    fn delete_ref(&mut self, name: &str, expected_version: u64) -> Result<(), VcsError>;
}

/// Deterministic in-memory [`RefStore`] backed by a [`BTreeMap`].
#[derive(Debug, Clone, Default)]
pub struct InMemoryRefStore {
    refs: BTreeMap<String, RefRecord>,
}

impl InMemoryRefStore {
    /// Creates an empty [`InMemoryRefStore`].
    #[must_use]
    pub const fn new() -> Self {
        Self {
            refs: BTreeMap::new(),
        }
    }
}

impl RefStore for InMemoryRefStore {
    fn get_ref(&self, name: &str) -> Result<Option<RefRecord>, VcsError> {
        Ok(self.refs.get(name).cloned())
    }

    fn list_refs(&self, prefix: Option<&str>) -> Result<Vec<(String, RefRecord)>, VcsError> {
        let out = self
            .refs
            .iter()
            .filter(|(k, _)| prefix.is_none_or(|p| k.starts_with(p)))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        Ok(out)
    }

    fn compare_and_swap(
        &mut self,
        name: &str,
        expected_version: Option<u64>,
        new_commit: ContentId,
    ) -> Result<RefRecord, VcsError> {
        validate_ref_name(name)?;
        let current_version = self.refs.get(name).map(|r| r.version);
        if current_version != expected_version {
            return Err(VcsError::RefConflict {
                name: name.to_owned(),
                expected: expected_version,
                actual: current_version,
            });
        }
        let next_version = expected_version.map_or(1, |v| v.saturating_add(1));
        let record = RefRecord {
            commit_hash: new_commit,
            version: next_version,
        };
        self.refs.insert(name.to_owned(), record.clone());
        Ok(record)
    }

    fn delete_ref(&mut self, name: &str, expected_version: u64) -> Result<(), VcsError> {
        let Some(existing) = self.refs.get(name) else {
            return Err(VcsError::RefNotFound(name.to_owned()));
        };
        if existing.version != expected_version {
            return Err(VcsError::RefConflict {
                name: name.to_owned(),
                expected: Some(expected_version),
                actual: Some(existing.version),
            });
        }
        self.refs.remove(name);
        Ok(())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn cas_create_update_and_conflict() {
        let mut refs = InMemoryRefStore::new();
        let c1 = ContentId::from_bytes(b"c1");
        let c2 = ContentId::from_bytes(b"c2");
        let head = head_ref_name(DEFAULT_BRANCH);

        let r1 = refs.compare_and_swap(&head, None, c1.clone()).unwrap();
        assert_eq!(r1.version, 1);

        // Stale None fails
        let conflict = refs.compare_and_swap(&head, None, c2.clone()).unwrap_err();
        assert_eq!(conflict.code(), "E_VCS_REF_CONFLICT");

        // Correct expected version succeeds
        let r2 = refs.compare_and_swap(&head, Some(1), c2).unwrap();
        assert_eq!(r2.version, 2);

        // Workspace ref helper
        let ws = workspace_ref_name("alt-cut");
        let wr = refs.compare_and_swap(&ws, None, c1).unwrap();
        assert_eq!(wr.version, 1);
        assert_eq!(refs.list_refs(Some(WORKSPACE_PREFIX)).unwrap().len(), 1);
    }

    #[test]
    fn rejects_invalid_ref_names() {
        assert!(validate_ref_name("refs/heads/main").is_ok());
        assert!(validate_ref_name("refs/workspace/feature_1").is_ok());
        assert!(validate_ref_name("main").is_err());
        assert!(validate_ref_name("refs/heads/..").is_err());
        assert!(validate_ref_name("refs/heads/a/b").is_err());
    }
}
