//! Commit creation from engine state with message validation.

use ff_timeline::canonical::ContentId;
use ff_timeline::invariants::validate_invariants;
use ff_timeline::model::Project;
use ff_timeline::ops::Op;

use crate::error::VcsError;
use crate::object::{Commit, OpsBatch, Snapshot};
use crate::store::{ObjectStore, put_canonical};

/// Maximum allowed commit message length in Unicode scalar values.
pub const MAX_COMMIT_MESSAGE_LEN: usize = 2000;

/// Maximum allowed author string length in Unicode scalar values.
pub const MAX_AUTHOR_LEN: usize = 120;

/// Inputs required to create a new commit.
#[derive(Debug, Clone)]
pub struct CreateCommitInput {
    /// Parent commit content IDs.
    pub parents: Vec<ContentId>,
    /// Edit operations included in this commit (since parent or last commit).
    pub ops: Vec<Op>,
    /// Author identifier.
    pub author: String,
    /// Commit message (validated).
    pub message: String,
    /// Unix epoch timestamp in milliseconds (injected, never read from system clock).
    pub committed_at_ms: i64,
}

/// Result of creating and storing a commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreatedCommit {
    /// Content ID of the stored [`Commit`].
    pub commit_id: ContentId,
    /// Stored [`Commit`] metadata.
    pub commit: Commit,
    /// Content ID of the stored [`Snapshot`].
    pub snapshot_id: ContentId,
    /// Content ID of the stored [`OpsBatch`].
    pub ops_id: ContentId,
}

/// Validates a commit message (non-empty, ≤ 2000 chars, no disallowed control chars).
pub fn validate_commit_message(message: &str) -> Result<String, VcsError> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err(VcsError::InvalidMessage(
            "commit message must not be empty".to_owned(),
        ));
    }
    if trimmed.chars().count() > MAX_COMMIT_MESSAGE_LEN {
        return Err(VcsError::InvalidMessage(format!(
            "commit message exceeds {MAX_COMMIT_MESSAGE_LEN} characters"
        )));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(VcsError::InvalidMessage(
            "commit message contains disallowed control characters".to_owned(),
        ));
    }
    Ok(trimmed.to_owned())
}

/// Validates an author identifier.
pub fn validate_author(author: &str) -> Result<String, VcsError> {
    let trimmed = author.trim();
    if trimmed.is_empty() {
        return Err(VcsError::InvalidMessage(
            "author must not be empty".to_owned(),
        ));
    }
    if trimmed.chars().count() > MAX_AUTHOR_LEN {
        return Err(VcsError::InvalidMessage(format!(
            "author exceeds {MAX_AUTHOR_LEN} characters"
        )));
    }
    Ok(trimmed.to_owned())
}

/// Creates and persists [`Snapshot`], [`OpsBatch`], and [`Commit`] objects in `store`.
///
/// Validates project invariants, message/author, and ensures all parent commits exist.
pub fn create_commit(
    store: &mut dyn ObjectStore,
    project: &Project,
    input: CreateCommitInput,
) -> Result<CreatedCommit, VcsError> {
    validate_invariants(project).map_err(VcsError::InvariantViolation)?;
    let message = validate_commit_message(&input.message)?;
    let author = validate_author(&input.author)?;

    for parent in &input.parents {
        if !store.contains(parent)? {
            return Err(VcsError::ObjectNotFound(parent.as_str().to_owned()));
        }
    }

    let snapshot = Snapshot::from_project(project.clone());
    let ops_batch = OpsBatch::new(project.schema_version, input.ops);

    let snapshot_id = put_canonical(store, &snapshot)?;
    let ops_id = put_canonical(store, &ops_batch)?;

    let commit = Commit {
        parents: input.parents,
        snapshot_hash: snapshot_id.clone(),
        ops_hash: ops_id.clone(),
        author,
        message,
        engine_version: crate::version().to_owned(),
        schema_version: project.schema_version,
        committed_at_ms: input.committed_at_ms,
    };

    let commit_id = put_canonical(store, &commit)?;

    Ok(CreatedCommit {
        commit_id,
        commit,
        snapshot_id,
        ops_id,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::store::InMemoryObjectStore;
    use ff_timeline::id::ProjectId;
    use ff_timeline::model::{CURRENT_SCHEMA_VERSION, ProjectSettings};
    use std::collections::BTreeMap;

    fn sample_project() -> Project {
        Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_bytes(crate::test_uuidv7_bytes(10)).unwrap(),
            name: "VCS Test".to_owned(),
            assets: BTreeMap::new(),
            sequences: Vec::new(),
            settings: ProjectSettings::default(),
        }
    }

    #[test]
    fn creates_root_and_child_commits() {
        let mut store = InMemoryObjectStore::new();
        let proj = sample_project();

        let root = create_commit(
            &mut store,
            &proj,
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "  Initial version  ".to_owned(),
                committed_at_ms: 1000,
            },
        )
        .unwrap();
        assert_eq!(root.commit.message, "Initial version");
        assert_eq!(root.commit.parents.len(), 0);

        let child = create_commit(
            &mut store,
            &proj,
            CreateCommitInput {
                parents: vec![root.commit_id.clone()],
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "Second version".to_owned(),
                committed_at_ms: 2000,
            },
        )
        .unwrap();
        assert_eq!(child.commit.parents, vec![root.commit_id]);
    }

    #[test]
    fn rejects_empty_or_oversized_message_and_missing_parent() {
        let mut store = InMemoryObjectStore::new();
        let proj = sample_project();

        let err = create_commit(
            &mut store,
            &proj,
            CreateCommitInput {
                parents: Vec::new(),
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "   ".to_owned(),
                committed_at_ms: 1000,
            },
        )
        .unwrap_err();
        assert_eq!(err.code(), "E_VCS_INVALID_MESSAGE");

        let long_msg = "a".repeat(MAX_COMMIT_MESSAGE_LEN + 1);
        let err = validate_commit_message(&long_msg).unwrap_err();
        assert_eq!(err.code(), "E_VCS_INVALID_MESSAGE");

        let missing = ContentId::from_bytes(b"missing-parent");
        let err = create_commit(
            &mut store,
            &proj,
            CreateCommitInput {
                parents: vec![missing],
                ops: Vec::new(),
                author: "local".to_owned(),
                message: "Valid".to_owned(),
                committed_at_ms: 1000,
            },
        )
        .unwrap_err();
        assert_eq!(err.code(), "E_VCS_OBJECT_NOT_FOUND");
    }
}
