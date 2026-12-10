//! Error taxonomy for timeline edit operations.

use thiserror::Error;

use crate::invariants::Violation;

/// Error returned when validating or applying an [`crate::ops::Op`] batch.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum OpError {
    /// An empty op batch was submitted.
    #[error("op batch must not be empty")]
    EmptyBatch,

    /// Target sequence does not exist.
    #[error("sequence not found: {0}")]
    SequenceNotFound(String),

    /// Sequence with the given ID already exists.
    #[error("sequence already exists: {0}")]
    SequenceAlreadyExists(String),

    /// Target track does not exist.
    #[error("track not found: {0}")]
    TrackNotFound(String),

    /// Track with the given ID already exists.
    #[error("track already exists: {0}")]
    TrackAlreadyExists(String),

    /// Track kind does not match the operation's requirements.
    #[error("track kind mismatch: {0}")]
    TrackKindMismatch(String),

    /// Target item does not exist on the track.
    #[error("item not found: {0}")]
    ItemNotFound(String),

    /// Item with the given ID already exists.
    #[error("item already exists: {0}")]
    ItemAlreadyExists(String),

    /// Index is out of bounds for the target collection.
    #[error("index {index} out of bounds (len {len})")]
    IndexOutOfBounds {
        /// Requested index.
        index: usize,
        /// Current collection length.
        len: usize,
    },

    /// Duration is zero, negative, or exceeds limits.
    #[error("invalid duration: {0}")]
    InvalidDuration(String),

    /// Split point is not strictly inside the item.
    #[error("invalid split point: {0}")]
    InvalidSplitPoint(String),

    /// Items cannot be merged (not adjacent, different sources, or not contiguous).
    #[error("cannot merge items: {0}")]
    CannotMerge(String),

    /// Trim or source range exceeds asset/source bounds.
    #[error("source range out of bounds: {0}")]
    SourceOutOfBounds(String),

    /// Target effect does not exist on the clip.
    #[error("effect not found: {0}")]
    EffectNotFound(String),

    /// Effect with the given ID already exists on the clip.
    #[error("effect already exists: {0}")]
    EffectAlreadyExists(String),

    /// Target caption does not exist on the track.
    #[error("caption not found: {0}")]
    CaptionNotFound(String),

    /// Caption with the given ID already exists on the track.
    #[error("caption already exists: {0}")]
    CaptionAlreadyExists(String),

    /// Transition endpoints are not adjacent items on the track.
    #[error("transition items are not adjacent: {0}")]
    TransitionNotAdjacent(String),

    /// Property target is incompatible with the property path.
    #[error("invalid property target: {0}")]
    InvalidPropTarget(String),

    /// Property value is out of range or wrong type for the property path.
    #[error("invalid property value: {0}")]
    InvalidPropValue(String),

    /// Checked tick or fixed-point arithmetic overflowed.
    #[error("arithmetic overflow: {0}")]
    ArithmeticOverflow(String),

    /// Resulting project state violated one or more model invariants.
    #[error("invariant violation: {0:?}")]
    InvariantViolation(Vec<Violation>),
}

impl OpError {
    /// Returns the stable machine-readable error code for this error.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::EmptyBatch => "OP_EMPTY_BATCH",
            Self::SequenceNotFound(_) => "OP_SEQUENCE_NOT_FOUND",
            Self::SequenceAlreadyExists(_) => "OP_SEQUENCE_ALREADY_EXISTS",
            Self::TrackNotFound(_) => "OP_TRACK_NOT_FOUND",
            Self::TrackAlreadyExists(_) => "OP_TRACK_ALREADY_EXISTS",
            Self::TrackKindMismatch(_) => "OP_TRACK_KIND_MISMATCH",
            Self::ItemNotFound(_) => "OP_ITEM_NOT_FOUND",
            Self::ItemAlreadyExists(_) => "OP_ITEM_ALREADY_EXISTS",
            Self::IndexOutOfBounds { .. } => "OP_INDEX_OUT_OF_BOUNDS",
            Self::InvalidDuration(_) => "OP_INVALID_DURATION",
            Self::InvalidSplitPoint(_) => "OP_INVALID_SPLIT_POINT",
            Self::CannotMerge(_) => "OP_CANNOT_MERGE",
            Self::SourceOutOfBounds(_) => "OP_SOURCE_OUT_OF_BOUNDS",
            Self::EffectNotFound(_) => "OP_EFFECT_NOT_FOUND",
            Self::EffectAlreadyExists(_) => "OP_EFFECT_ALREADY_EXISTS",
            Self::CaptionNotFound(_) => "OP_CAPTION_NOT_FOUND",
            Self::CaptionAlreadyExists(_) => "OP_CAPTION_ALREADY_EXISTS",
            Self::TransitionNotAdjacent(_) => "OP_TRANSITION_NOT_ADJACENT",
            Self::InvalidPropTarget(_) => "OP_INVALID_PROP_TARGET",
            Self::InvalidPropValue(_) => "OP_INVALID_PROP_VALUE",
            Self::ArithmeticOverflow(_) => "OP_ARITHMETIC_OVERFLOW",
            Self::InvariantViolation(_) => "OP_INVARIANT_VIOLATION",
        }
    }
}
