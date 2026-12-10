//! Structured error types with stable error codes for `ff-vcs`.

use ff_timeline::canonical::CanonicalError;
use ff_timeline::error::OpError;
use ff_timeline::invariants::Violation;
use thiserror::Error;

/// Errors returned by `ff-vcs` operations.
#[derive(Debug, Error)]
pub enum VcsError {
    /// Content-addressed object was not found in the store.
    #[error("object not found: {0}")]
    ObjectNotFound(String),

    /// Stored object bytes did not match the expected SHA-256 content ID.
    #[error("content hash mismatch: expected {expected}, got {actual}")]
    HashMismatch {
        /// Expected content ID.
        expected: String,
        /// Actual computed content ID.
        actual: String,
    },

    /// Canonical serialization or deserialization failed.
    #[error("canonical encoding error: {0}")]
    Canonical(String),

    /// Commit message failed validation.
    #[error("invalid commit message: {0}")]
    InvalidMessage(String),

    /// Ref name failed validation.
    #[error("invalid ref name: {0}")]
    InvalidRefName(String),

    /// Ref compare-and-swap failed due to version mismatch.
    #[error("ref conflict on {name}: expected version {expected:?}, actual {actual:?}")]
    RefConflict {
        /// Ref name.
        name: String,
        /// Expected version.
        expected: Option<u64>,
        /// Actual stored version.
        actual: Option<u64>,
    },

    /// Ref was not found.
    #[error("ref not found: {0}")]
    RefNotFound(String),

    /// Timeline invariant validation failed.
    #[error("timeline invariant violation: {0:?}")]
    InvariantViolation(Vec<Violation>),

    /// Timeline op error (e.g. during revert).
    #[error("timeline op error: {0}")]
    Op(#[from] OpError),

    /// Underlying object or ref store I/O error.
    #[error("storage error: {0}")]
    Storage(String),
}

impl VcsError {
    /// Returns a stable machine-readable error code.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::ObjectNotFound(_) => "E_VCS_OBJECT_NOT_FOUND",
            Self::HashMismatch { .. } => "E_VCS_HASH_MISMATCH",
            Self::Canonical(_) => "E_VCS_CANONICAL",
            Self::InvalidMessage(_) => "E_VCS_INVALID_MESSAGE",
            Self::InvalidRefName(_) => "E_VCS_INVALID_REF_NAME",
            Self::RefConflict { .. } => "E_VCS_REF_CONFLICT",
            Self::RefNotFound(_) => "E_VCS_REF_NOT_FOUND",
            Self::InvariantViolation(_) => "E_VCS_INVARIANT",
            Self::Op(_) => "E_VCS_OP",
            Self::Storage(_) => "E_VCS_STORAGE",
        }
    }
}

impl From<CanonicalError> for VcsError {
    fn from(err: CanonicalError) -> Self {
        Self::Canonical(err.to_string())
    }
}

impl From<serde_json::Error> for VcsError {
    fn from(err: serde_json::Error) -> Self {
        Self::Canonical(err.to_string())
    }
}
