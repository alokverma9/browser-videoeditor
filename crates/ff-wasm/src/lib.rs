#![forbid(unsafe_code)]
//! WebAssembly facade for the `FrameForge` engine.
//!
//! This crate is intentionally thin: all timeline, op, and invariant logic
//! lives in `ff-timeline`.

pub mod error;
pub mod vcs;
pub mod view;

use std::sync::Once;

use ff_timeline::engine::Engine as CoreEngine;
use ff_timeline::history::History;
use ff_timeline::id::ProjectId;
use ff_timeline::migrate::read_project;
use ff_timeline::ops::Op;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

use crate::error::WasmError;
use crate::view::{EnginePatchResult, build_project_view, empty_project};

static PANIC_HOOK_INIT: Once = Once::new();

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn error(msg: &str);
}

fn log_panic(msg: &str) {
    #[cfg(target_arch = "wasm32")]
    error(msg);
    #[cfg(not(target_arch = "wasm32"))]
    eprintln!("{msg}");
}

/// Installs a one-time panic hook that logs panic details to `console.error`.
#[wasm_bindgen(js_name = initPanicHook)]
pub fn init_panic_hook() {
    PANIC_HOOK_INIT.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            log_panic(&format!("frameforge-engine panic: {info}"));
        }));
    });
}

/// Returns the engine version string for health checks.
#[wasm_bindgen]
#[must_use]
pub fn ping() -> String {
    format!("frameforge-engine/{}", env!("CARGO_PKG_VERSION"))
}

/// WebAssembly handle wrapping [`CoreEngine`] and [`History`].
#[wasm_bindgen(js_name = Engine)]
pub struct WasmEngine {
    inner: CoreEngine,
    history: History,
    revision: u64,
}

#[wasm_bindgen(js_class = Engine)]
impl WasmEngine {
    /// Creates an [`Engine`](WasmEngine) from a serialized [`Project`](ff_timeline::model::Project) JSON string.
    #[wasm_bindgen(constructor)]
    pub fn new(project_json: &str) -> Result<Self, JsValue> {
        init_panic_hook();
        Self::from_project_json_internal(project_json).map_err(|e| e.into_js_value())
    }

    /// Creates an empty v1 [`Engine`](WasmEngine) with the given `UUIDv7` project ID and name.
    #[wasm_bindgen(js_name = createEmpty)]
    pub fn create_empty(project_id: &str, name: &str) -> Result<Self, JsValue> {
        init_panic_hook();
        Self::create_empty_internal(project_id, name).map_err(|e| e.into_js_value())
    }

    /// Applies an array of `Op`s (JSON) atomically, returning a serialized [`EnginePatchResult`].
    #[wasm_bindgen]
    pub fn dispatch(
        &mut self,
        ops_json: &str,
        coalesce_key: Option<String>,
    ) -> Result<String, JsValue> {
        self.dispatch_internal(ops_json, coalesce_key)
            .map_err(|e| e.into_js_value())
    }

    /// Undoes the most recent op batch, returning a serialized [`EnginePatchResult`].
    #[wasm_bindgen]
    pub fn undo(&mut self) -> Result<String, JsValue> {
        self.undo_internal().map_err(|e| e.into_js_value())
    }

    /// Redoes the most recently undone op batch, returning a serialized [`EnginePatchResult`].
    #[wasm_bindgen]
    pub fn redo(&mut self) -> Result<String, JsValue> {
        self.redo_internal().map_err(|e| e.into_js_value())
    }

    /// Returns the current [`ProjectView`](crate::view::ProjectView) serialized as JSON.
    #[wasm_bindgen]
    pub fn view(&self) -> Result<String, JsValue> {
        self.view_internal().map_err(|e| e.into_js_value())
    }

    /// Returns the canonical SHA-256 content hash of the current project state.
    #[wasm_bindgen(js_name = stateHash)]
    pub fn state_hash(&self) -> Result<String, JsValue> {
        self.state_hash_internal().map_err(|e| e.into_js_value())
    }

    /// Exports the current project state as canonical JSON for checkpoints.
    #[wasm_bindgen(js_name = exportSnapshot)]
    pub fn export_snapshot(&self) -> Result<String, JsValue> {
        self.export_snapshot_internal()
            .map_err(|e| e.into_js_value())
    }

    /// Replays a persisted WAL op batch onto the engine without pushing undo history.
    #[wasm_bindgen(js_name = applyReplay)]
    pub fn apply_replay(&mut self, ops_json: &str) -> Result<String, JsValue> {
        self.apply_replay_internal(ops_json)
            .map_err(|e| e.into_js_value())
    }

    /// Returns `true` if at least one undo step is available.
    #[wasm_bindgen(js_name = canUndo)]
    #[must_use]
    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    /// Returns `true` if at least one redo step is available.
    #[wasm_bindgen(js_name = canRedo)]
    #[must_use]
    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }

    /// Prepares a canonical VCS commit bundle from the current engine state.
    #[wasm_bindgen(js_name = prepareCommitBundle)]
    pub fn prepare_commit_bundle(&self, input_json: &str) -> Result<String, JsValue> {
        vcs::prepare_commit_bundle_internal(self.inner.project(), input_json)
            .map_err(|e| e.into_js_value())
    }
}

impl WasmEngine {
    fn from_project_json_internal(project_json: &str) -> Result<Self, WasmError> {
        let project = read_project(project_json.as_bytes())?;
        let inner = CoreEngine::new(project)?;
        Ok(Self {
            inner,
            history: History::new(),
            revision: 0,
        })
    }

    fn create_empty_internal(project_id: &str, name: &str) -> Result<Self, WasmError> {
        let id: ProjectId = project_id.parse()?;
        let project = empty_project(id, name.to_owned());
        let inner = CoreEngine::new(project)?;
        Ok(Self {
            inner,
            history: History::new(),
            revision: 0,
        })
    }

    fn dispatch_internal(
        &mut self,
        ops_json: &str,
        coalesce_key: Option<String>,
    ) -> Result<String, WasmError> {
        let ops: Vec<Op> = serde_json::from_str(ops_json)?;
        let patch = self.history.apply(&mut self.inner, ops, coalesce_key)?;
        self.revision = self.revision.saturating_add(1);
        let view = build_project_view(&self.inner, &self.history, self.revision)?;
        let result = EnginePatchResult {
            changed: true,
            ops_hash: Some(patch.ops_hash.as_str().to_owned()),
            view,
        };
        Ok(serde_json::to_string(&result)?)
    }

    fn undo_internal(&mut self) -> Result<String, WasmError> {
        let patch = self.history.undo(&mut self.inner)?;
        let changed = patch.is_some();
        if changed {
            self.revision = self.revision.saturating_add(1);
        }
        let view = build_project_view(&self.inner, &self.history, self.revision)?;
        let result = EnginePatchResult {
            changed,
            ops_hash: patch.map(|p| p.ops_hash.as_str().to_owned()),
            view,
        };
        Ok(serde_json::to_string(&result)?)
    }

    fn redo_internal(&mut self) -> Result<String, WasmError> {
        let patch = self.history.redo(&mut self.inner)?;
        let changed = patch.is_some();
        if changed {
            self.revision = self.revision.saturating_add(1);
        }
        let view = build_project_view(&self.inner, &self.history, self.revision)?;
        let result = EnginePatchResult {
            changed,
            ops_hash: patch.map(|p| p.ops_hash.as_str().to_owned()),
            view,
        };
        Ok(serde_json::to_string(&result)?)
    }

    fn view_internal(&self) -> Result<String, WasmError> {
        let view = build_project_view(&self.inner, &self.history, self.revision)?;
        Ok(serde_json::to_string(&view)?)
    }

    fn state_hash_internal(&self) -> Result<String, WasmError> {
        Ok(self.inner.state_hash()?.as_str().to_owned())
    }

    fn export_snapshot_internal(&self) -> Result<String, WasmError> {
        let bytes =
            ff_timeline::canonical::to_canonical_bytes(self.inner.project()).map_err(|e| {
                WasmError {
                    code: "SERIALIZE_ERROR",
                    message: e.to_string(),
                }
            })?;
        String::from_utf8(bytes).map_err(|e| WasmError {
            code: "SERIALIZE_ERROR",
            message: e.to_string(),
        })
    }

    fn apply_replay_internal(&mut self, ops_json: &str) -> Result<String, WasmError> {
        let ops: Vec<Op> = serde_json::from_str(ops_json)?;
        let patch = self.inner.apply(ops)?;
        self.revision = self.revision.saturating_add(1);
        let view = build_project_view(&self.inner, &self.history, self.revision)?;
        let result = EnginePatchResult {
            changed: true,
            ops_hash: Some(patch.ops_hash.as_str().to_owned()),
            view,
        };
        Ok(serde_json::to_string(&result)?)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const PROJECT_ID: &str = "0193a1f2-0000-7000-8000-000000000001";
    const SEQ_ID: &str = "0193a1f2-0000-7000-8000-000000000002";
    const TRACK_ID: &str = "0193a1f2-0000-7000-8000-000000000003";
    const GAP_ID: &str = "0193a1f2-0000-7000-8000-000000000004";

    #[test]
    fn ping_returns_engine_prefix() {
        assert!(ping().starts_with("frameforge-engine/"));
    }

    #[test]
    fn create_empty_dispatch_undo_redo_cycle() {
        let mut engine = WasmEngine::create_empty_internal(PROJECT_ID, "Demo").unwrap();
        let initial_hash = engine.state_hash_internal().unwrap();
        assert!(!engine.can_undo());
        assert!(!engine.can_redo());

        let ops_json = format!(
            r#"[
                {{"op":"create_sequence","seq_id":"{SEQ_ID}","settings":{{"name":"Main","timebase":{{"num":30,"den":1}},"width":1920,"height":1080}}}},
                {{"op":"add_track","seq_id":"{SEQ_ID}","track_id":"{TRACK_ID}","kind":"video","name":"V1","index":0}},
                {{"op":"insert_gap","seq_id":"{SEQ_ID}","track_id":"{TRACK_ID}","index":0,"gap_id":"{GAP_ID}","duration":705600000}}
            ]"#
        );

        let patch_json = engine.dispatch_internal(&ops_json, None).unwrap();
        let patch: serde_json::Value = serde_json::from_str(&patch_json).unwrap();
        assert_eq!(patch["changed"], true);
        assert_eq!(patch["view"]["revision"], 1);
        assert_eq!(patch["view"]["sequences"][0]["duration"], 705_600_000);
        assert_eq!(
            patch["view"]["sequences"][0]["tracks"][0]["items"][0]["start"],
            0
        );
        assert!(engine.can_undo());
        assert!(!engine.can_redo());

        let undo_json = engine.undo_internal().unwrap();
        let undo_val: serde_json::Value = serde_json::from_str(&undo_json).unwrap();
        assert_eq!(undo_val["changed"], true);
        assert_eq!(undo_val["view"]["revision"], 2);
        assert_eq!(undo_val["view"]["stateHash"], initial_hash);
        assert!(!engine.can_undo());
        assert!(engine.can_redo());

        let redo_json = engine.redo_internal().unwrap();
        let redo_val: serde_json::Value = serde_json::from_str(&redo_json).unwrap();
        assert_eq!(redo_val["changed"], true);
        assert_eq!(redo_val["view"]["sequences"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn dispatch_error_maps_to_stable_code_and_preserves_state() {
        let mut engine = WasmEngine::create_empty_internal(PROJECT_ID, "Demo").unwrap();
        let err = engine.dispatch_internal("[]", None).unwrap_err();
        assert_eq!(err.code, "OP_EMPTY_BATCH");

        let bad_json = engine.dispatch_internal("{not json", None).unwrap_err();
        assert_eq!(bad_json.code, "INVALID_JSON");

        let bad_id = WasmEngine::create_empty_internal("not-a-uuid", "Demo")
            .err()
            .unwrap();
        assert_eq!(bad_id.code, "INVALID_ID");
    }

    #[test]
    fn export_snapshot_and_apply_replay_match_state_hash() {
        let mut engine = WasmEngine::create_empty_internal(PROJECT_ID, "Demo").unwrap();
        let snap0 = engine.export_snapshot_internal().unwrap();
        let ops_json = format!(
            r#"[
                {{"op":"create_sequence","seq_id":"{SEQ_ID}","settings":{{"name":"Main","timebase":{{"num":30,"den":1}},"width":1920,"height":1080}}}},
                {{"op":"add_track","seq_id":"{SEQ_ID}","track_id":"{TRACK_ID}","kind":"video","name":"V1","index":0}}
            ]"#
        );
        engine.dispatch_internal(&ops_json, None).unwrap();
        let expected_hash = engine.state_hash_internal().unwrap();

        let mut recovered = WasmEngine::from_project_json_internal(&snap0).unwrap();
        recovered.apply_replay_internal(&ops_json).unwrap();
        assert_eq!(recovered.state_hash_internal().unwrap(), expected_hash);
    }
}
