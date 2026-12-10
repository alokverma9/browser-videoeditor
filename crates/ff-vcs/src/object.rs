//! Content-addressed VCS objects: [`Snapshot`], [`OpsBatch`], and [`Commit`].

use ff_timeline::canonical::{ContentId, hash_canonical, to_canonical_bytes};
use ff_timeline::model::Project;
use ff_timeline::ops::Op;
use serde::{Deserialize, Serialize};

use crate::error::VcsError;

/// Kind tag for VCS objects stored in [`crate::store::ObjectStore`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ObjectKind {
    /// Full canonical project snapshot.
    Snapshot,
    /// Canonical list of edit operations.
    OpsBatch,
    /// Immutable commit metadata pointing to parents, snapshot, and ops.
    Commit,
}

/// Full project snapshot stored as a content-addressed object.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    /// Schema version of the contained project.
    pub schema_version: u32,
    /// Complete deterministic project state.
    pub project: Project,
}

impl Snapshot {
    /// Creates a [`Snapshot`] from a [`Project`].
    #[must_use]
    pub const fn from_project(project: Project) -> Self {
        Self {
            schema_version: project.schema_version,
            project,
        }
    }

    /// Encodes the snapshot to RFC 8785 JCS canonical bytes.
    pub fn to_canonical_bytes(&self) -> Result<Vec<u8>, VcsError> {
        Ok(to_canonical_bytes(self)?)
    }

    /// Computes the SHA-256 [`ContentId`] of this snapshot.
    pub fn content_id(&self) -> Result<ContentId, VcsError> {
        Ok(hash_canonical(self)?)
    }

    /// Decodes a [`Snapshot`] from JSON bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, VcsError> {
        Ok(serde_json::from_slice(bytes)?)
    }
}

/// Canonical batch of edit operations associated with a commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpsBatch {
    /// Schema version of the operations.
    pub schema_version: u32,
    /// Ordered list of operations.
    pub ops: Vec<Op>,
}

impl OpsBatch {
    /// Creates a new [`OpsBatch`].
    #[must_use]
    pub const fn new(schema_version: u32, ops: Vec<Op>) -> Self {
        Self {
            schema_version,
            ops,
        }
    }

    /// Encodes the ops batch to RFC 8785 JCS canonical bytes.
    pub fn to_canonical_bytes(&self) -> Result<Vec<u8>, VcsError> {
        Ok(to_canonical_bytes(self)?)
    }

    /// Computes the SHA-256 [`ContentId`] of this ops batch.
    pub fn content_id(&self) -> Result<ContentId, VcsError> {
        Ok(hash_canonical(self)?)
    }

    /// Decodes an [`OpsBatch`] from JSON bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, VcsError> {
        Ok(serde_json::from_slice(bytes)?)
    }
}

/// Immutable commit object linking parents, snapshot, and ops batch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Commit {
    /// Parent commit content IDs (empty for root commit, 1 for normal, 2 for merge).
    pub parents: Vec<ContentId>,
    /// Content ID of the [`Snapshot`] object.
    pub snapshot_hash: ContentId,
    /// Content ID of the [`OpsBatch`] object.
    pub ops_hash: ContentId,
    /// Author identifier (local user or user ID).
    pub author: String,
    /// Human-readable commit message.
    pub message: String,
    /// Engine crate version that produced this commit.
    pub engine_version: String,
    /// Project schema version at commit time.
    pub schema_version: u32,
    /// Unix epoch timestamp in milliseconds.
    pub committed_at_ms: i64,
}

impl Commit {
    /// Encodes the commit to RFC 8785 JCS canonical bytes.
    pub fn to_canonical_bytes(&self) -> Result<Vec<u8>, VcsError> {
        Ok(to_canonical_bytes(self)?)
    }

    /// Computes the SHA-256 [`ContentId`] of this commit.
    pub fn content_id(&self) -> Result<ContentId, VcsError> {
        Ok(hash_canonical(self)?)
    }

    /// Decodes a [`Commit`] from JSON bytes.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, VcsError> {
        Ok(serde_json::from_slice(bytes)?)
    }
}

/// Unified enum over all VCS object variants.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "data", rename_all = "snake_case")]
pub enum VcsObject {
    /// Project snapshot object.
    Snapshot(Snapshot),
    /// Operation batch object.
    OpsBatch(OpsBatch),
    /// Commit metadata object.
    Commit(Commit),
}

impl VcsObject {
    /// Returns the [`ObjectKind`] of this object.
    #[must_use]
    pub const fn kind(&self) -> ObjectKind {
        match self {
            Self::Snapshot(_) => ObjectKind::Snapshot,
            Self::OpsBatch(_) => ObjectKind::OpsBatch,
            Self::Commit(_) => ObjectKind::Commit,
        }
    }

    /// Encodes the inner object to canonical JCS bytes.
    pub fn to_canonical_bytes(&self) -> Result<Vec<u8>, VcsError> {
        match self {
            Self::Snapshot(s) => s.to_canonical_bytes(),
            Self::OpsBatch(o) => o.to_canonical_bytes(),
            Self::Commit(c) => c.to_canonical_bytes(),
        }
    }

    /// Computes the SHA-256 [`ContentId`] of the inner object.
    pub fn content_id(&self) -> Result<ContentId, VcsError> {
        match self {
            Self::Snapshot(s) => s.content_id(),
            Self::OpsBatch(o) => o.content_id(),
            Self::Commit(c) => c.content_id(),
        }
    }
}
