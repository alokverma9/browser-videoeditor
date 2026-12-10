#![forbid(unsafe_code)]
//! Deterministic timeline model, edit operations, and history for `FrameForge`.

pub mod canonical;
pub mod fixed;
pub mod id;
pub mod invariants;
pub mod limits;
pub mod migrate;
pub mod model;
pub mod time;

/// Returns the crate version string.
#[must_use]
pub const fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::version;

    #[test]
    fn version_is_non_empty() {
        assert_ne!(version(), "");
    }
}
