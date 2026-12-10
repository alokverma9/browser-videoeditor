//! Undo/redo history stack with batch coalescing and redo invalidation.

use crate::canonical::hash_canonical;
use crate::engine::{Engine, Patch};
use crate::error::OpError;
use crate::ops::Op;

#[derive(Debug, Clone)]
struct HistoryEntry {
    patch: Patch,
    coalesce_key: Option<String>,
}

/// Undo/redo stack for [`Engine`] operations.
///
/// Each applied batch is one undo entry. Adjacent batches with the same
/// `coalesce_key` (e.g., slider drags) are merged into a single undo step.
/// Applying a new batch invalidates the redo stack.
#[derive(Debug, Clone, Default)]
pub struct History {
    undo_stack: Vec<HistoryEntry>,
    redo_stack: Vec<HistoryEntry>,
}

impl History {
    /// Creates an empty [`History`] stack.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
        }
    }

    /// Returns `true` if there is at least one entry to undo.
    #[must_use]
    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    /// Returns `true` if there is at least one entry to redo.
    #[must_use]
    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    /// Number of entries on the undo stack.
    #[must_use]
    pub fn undo_len(&self) -> usize {
        self.undo_stack.len()
    }

    /// Number of entries on the redo stack.
    #[must_use]
    pub fn redo_len(&self) -> usize {
        self.redo_stack.len()
    }

    /// Applies `batch` to `engine`, records it on the undo stack, and clears redo.
    ///
    /// If `coalesce_key` is `Some(k)` and matches the top undo entry's key,
    /// the two batches are merged into one undo entry.
    pub fn apply(
        &mut self,
        engine: &mut Engine,
        batch: Vec<Op>,
        coalesce_key: Option<String>,
    ) -> Result<Patch, OpError> {
        let patch = engine.apply(batch)?;
        self.redo_stack.clear();

        if let (Some(key), Some(last)) = (&coalesce_key, self.undo_stack.last_mut())
            && last.coalesce_key.as_deref() == Some(key.as_str())
        {
            last.patch.ops.extend(patch.ops.clone());
            let mut combined_inv = patch.inverse.clone();
            combined_inv.extend(std::mem::take(&mut last.patch.inverse));
            last.patch.inverse = combined_inv;
            last.patch.state_hash = patch.state_hash.clone();
            last.patch.ops_hash = hash_canonical(&last.patch.ops)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            return Ok(patch);
        }

        self.undo_stack.push(HistoryEntry {
            patch: patch.clone(),
            coalesce_key,
        });
        Ok(patch)
    }

    /// Undoes the most recent batch, returning the inverse [`Patch`] if any.
    pub fn undo(&mut self, engine: &mut Engine) -> Result<Option<Patch>, OpError> {
        let Some(entry) = self.undo_stack.pop() else {
            return Ok(None);
        };
        let undo_patch = engine.apply(entry.patch.inverse.clone())?;
        self.redo_stack.push(entry);
        Ok(Some(undo_patch))
    }

    /// Redoes the most recently undone batch, returning the [`Patch`] if any.
    pub fn redo(&mut self, engine: &mut Engine) -> Result<Option<Patch>, OpError> {
        let Some(entry) = self.redo_stack.pop() else {
            return Ok(None);
        };
        let redo_patch = engine.apply(entry.patch.ops.clone())?;
        self.undo_stack.push(entry);
        Ok(Some(redo_patch))
    }
}
