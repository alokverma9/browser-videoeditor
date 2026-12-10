//! Thin WASM bindings for `ff-vcs` commit bundle preparation and structural diffing.

use ff_timeline::canonical::ContentId;
use ff_timeline::model::Project;
use ff_timeline::ops::Op;
use ff_vcs::commit::{validate_author, validate_commit_message};
use ff_vcs::diff::{aggregate_diff, diff_projects};
use ff_vcs::object::{Commit, OpsBatch, Snapshot};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

use crate::error::WasmError;

/// Input payload for preparing a canonical VCS commit bundle.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareCommitInput {
    /// Parent commit hashes (`sha256:<hex>`).
    pub parents: Vec<String>,
    /// Edit operations included since the parent commit.
    pub ops: Vec<Op>,
    /// Author identifier.
    pub author: String,
    /// Commit message.
    pub message: String,
    /// Unix epoch timestamp in milliseconds.
    pub committed_at_ms: i64,
}

/// Canonical commit bundle ready for the OPFS + IDB commit protocol.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedCommitBundle {
    /// Content ID of the commit.
    pub commit_hash: String,
    /// Content ID of the snapshot.
    pub snapshot_hash: String,
    /// Content ID of the ops batch.
    pub ops_hash: String,
    /// Canonical JCS JSON string of the snapshot object.
    pub snapshot_json: String,
    /// Canonical JCS JSON string of the ops batch object.
    pub ops_json: String,
    /// Canonical JCS JSON string of the commit object.
    pub commit_json: String,
    /// Validated, trimmed commit message.
    pub message: String,
    /// Validated, trimmed author.
    pub author: String,
    /// Engine version string.
    pub engine_version: String,
    /// Project schema version.
    pub schema_version: u32,
}

/// Builds a canonical [`PreparedCommitBundle`] from a [`Project`] and [`PrepareCommitInput`].
pub fn prepare_commit_bundle_internal(
    project: &Project,
    input_json: &str,
) -> Result<String, WasmError> {
    let input: PrepareCommitInput =
        serde_json::from_str(input_json).map_err(|e| WasmError::new("E_JSON", e.to_string()))?;

    let message = validate_commit_message(&input.message)
        .map_err(|e| WasmError::new(e.code(), e.to_string()))?;
    let author =
        validate_author(&input.author).map_err(|e| WasmError::new(e.code(), e.to_string()))?;

    let mut parents = Vec::with_capacity(input.parents.len());
    for p in &input.parents {
        parents.push(
            ContentId::parse(p)
                .map_err(|e| WasmError::new("E_VCS_INVALID_PARENT", e.to_string()))?,
        );
    }

    let snapshot = Snapshot::from_project(project.clone());
    let ops_batch = OpsBatch::new(project.schema_version, input.ops);

    let snapshot_bytes = snapshot
        .to_canonical_bytes()
        .map_err(|e| WasmError::new(e.code(), e.to_string()))?;
    let ops_bytes = ops_batch
        .to_canonical_bytes()
        .map_err(|e| WasmError::new(e.code(), e.to_string()))?;

    let snapshot_id = ContentId::from_bytes(&snapshot_bytes);
    let ops_id = ContentId::from_bytes(&ops_bytes);

    let commit = Commit {
        parents,
        snapshot_hash: snapshot_id.clone(),
        ops_hash: ops_id.clone(),
        author: author.clone(),
        message: message.clone(),
        engine_version: ff_vcs::version().to_owned(),
        schema_version: project.schema_version,
        committed_at_ms: input.committed_at_ms,
    };

    let commit_bytes = commit
        .to_canonical_bytes()
        .map_err(|e| WasmError::new(e.code(), e.to_string()))?;
    let commit_id = ContentId::from_bytes(&commit_bytes);

    let bundle = PreparedCommitBundle {
        commit_hash: commit_id.as_str().to_owned(),
        snapshot_hash: snapshot_id.as_str().to_owned(),
        ops_hash: ops_id.as_str().to_owned(),
        snapshot_json: String::from_utf8(snapshot_bytes)
            .map_err(|e| WasmError::new("E_VCS_CANONICAL", e.to_string()))?,
        ops_json: String::from_utf8(ops_bytes)
            .map_err(|e| WasmError::new("E_VCS_CANONICAL", e.to_string()))?,
        commit_json: String::from_utf8(commit_bytes)
            .map_err(|e| WasmError::new("E_VCS_CANONICAL", e.to_string()))?,
        message,
        author,
        engine_version: commit.engine_version,
        schema_version: commit.schema_version,
    };

    serde_json::to_string(&bundle).map_err(|e| WasmError::new("E_JSON", e.to_string()))
}

/// Computes a structural diff summary between two serialized [`Snapshot`] or [`Project`] JSON strings.
#[wasm_bindgen(js_name = diffSnapshots)]
pub fn diff_snapshots(
    before_json: &str,
    after_json: &str,
    threshold: usize,
) -> Result<String, JsValue> {
    diff_snapshots_internal(before_json, after_json, threshold).map_err(|e| e.into_js_value())
}

fn decode_project_or_snapshot(json_str: &str) -> Result<Project, WasmError> {
    if let Ok(snap) = serde_json::from_str::<Snapshot>(json_str) {
        return Ok(snap.project);
    }
    serde_json::from_str::<Project>(json_str).map_err(|e| WasmError::new("E_JSON", e.to_string()))
}

fn diff_snapshots_internal(
    before_json: &str,
    after_json: &str,
    threshold: usize,
) -> Result<String, WasmError> {
    let before = decode_project_or_snapshot(before_json)?;
    let after = decode_project_or_snapshot(after_json)?;
    let diff = diff_projects(&before, &after);
    let summary = aggregate_diff(&diff, threshold);
    serde_json::to_string(&summary).map_err(|e| WasmError::new("E_JSON", e.to_string()))
}
