//! Atomic timeline engine: clone → apply → validate invariants → swap.

use serde::{Deserialize, Serialize};

use crate::apply::apply_op;
use crate::canonical::{ContentId, hash_canonical};
use crate::error::OpError;
use crate::invariants::validate_invariants;
use crate::model::Project;
use crate::ops::Op;

/// Result of atomically applying an [`Op`] batch to an [`Engine`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Patch {
    /// Operations that were applied.
    pub ops: Vec<Op>,
    /// Pure inverse operations (applying these in order restores the prior state).
    pub inverse: Vec<Op>,
    /// Canonical SHA-256 hash of the resulting [`Project`] state.
    pub state_hash: ContentId,
    /// Canonical SHA-256 hash of the applied [`Op`] batch.
    pub ops_hash: ContentId,
}

/// Deterministic, atomic timeline editing engine.
#[derive(Debug, Clone)]
pub struct Engine {
    state: Project,
}

impl Engine {
    /// Creates a new [`Engine`] from a [`Project`], validating all invariants.
    pub fn new(project: Project) -> Result<Self, OpError> {
        validate_invariants(&project).map_err(OpError::InvariantViolation)?;
        Ok(Self { state: project })
    }

    /// Returns a read-only reference to the current [`Project`] state.
    #[must_use]
    pub const fn project(&self) -> &Project {
        &self.state
    }

    /// Returns the canonical [`ContentId`] hash of the current [`Project`] state.
    pub fn state_hash(&self) -> Result<ContentId, OpError> {
        hash_canonical(&self.state).map_err(|e| OpError::ArithmeticOverflow(e.to_string()))
    }

    /// Atomically applies a batch of [`Op`]s: clone → apply → validate → swap.
    ///
    /// If any op or invariant check fails, the engine state is left unchanged.
    pub fn apply(&mut self, batch: Vec<Op>) -> Result<Patch, OpError> {
        if batch.is_empty() {
            return Err(OpError::EmptyBatch);
        }

        let mut next = self.state.clone();
        let mut inverse_segments: Vec<Vec<Op>> = Vec::with_capacity(batch.len());

        for op in &batch {
            let inv = apply_op(&mut next, op)?;
            inverse_segments.push(inv);
        }

        validate_invariants(&next).map_err(OpError::InvariantViolation)?;

        // Reverse the per-op inverse segments so undoing runs last-op-first.
        let mut inverse = Vec::new();
        for seg in inverse_segments.into_iter().rev() {
            inverse.extend(seg);
        }

        let state_hash =
            hash_canonical(&next).map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
        let ops_hash =
            hash_canonical(&batch).map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;

        self.state = next;

        Ok(Patch {
            ops: batch,
            inverse,
            state_hash,
            ops_hash,
        })
    }
}
