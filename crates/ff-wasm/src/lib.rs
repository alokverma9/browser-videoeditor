#![forbid(unsafe_code)]
//! WebAssembly facade for the `FrameForge` engine.

use wasm_bindgen::prelude::wasm_bindgen;

/// Returns the engine version string for health checks.
#[wasm_bindgen]
#[must_use]
pub fn ping() -> String {
    format!("frameforge-engine/{}", env!("CARGO_PKG_VERSION"))
}

#[cfg(test)]
mod tests {
    use super::ping;

    #[test]
    fn ping_returns_engine_prefix() {
        assert!(ping().starts_with("frameforge-engine/"));
    }
}
