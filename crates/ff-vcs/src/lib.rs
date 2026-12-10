#![forbid(unsafe_code)]
//! Content-addressed version control core for `FrameForge` timelines.

pub mod commit;
pub mod diff;
pub mod error;
pub mod gc;
pub mod history;
pub mod object;
pub mod refs;
pub mod store;

/// Returns the crate version string.
#[must_use]
pub const fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
pub(crate) fn test_uuidv7_bytes(n: u64) -> [u8; 16] {
    let mut b = [0_u8; 16];
    b[8..16].copy_from_slice(&n.to_be_bytes());
    b[6] = 0x70;
    b[8] = (b[8] & 0x3f) | 0x80;
    b
}

#[cfg(test)]
mod tests {
    use super::version;

    #[test]
    fn version_is_non_empty() {
        assert_ne!(version(), "");
    }
}
