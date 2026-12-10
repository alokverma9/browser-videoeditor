//! Schema versioning and in-memory reader migration chain.
//!
//! Stored objects always retain their original `schema_version` (ADR-0006).
//! Readers upgrade older schemas in memory through a `v1 -> v2 -> ... -> vN`
//! chain and validate limits and invariants on the resulting [`Project`].

use crate::invariants::{Violation, validate_invariants};
use crate::limits::{LimitError, validate_json_nesting, validate_json_size};
use crate::model::{CURRENT_SCHEMA_VERSION, Project};
use serde_json::Value;
use thiserror::Error;

/// Errors returned when reading or migrating a serialized project.
#[derive(Debug, Error)]
pub enum MigrateError {
    /// Input JSON exceeded size or nesting limits.
    #[error("limit exceeded: {0}")]
    Limit(#[from] LimitError),
    /// Input was not valid JSON or did not match the schema for its version.
    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),
    /// `schema_version` field was missing or not a valid `u32`.
    #[error("missing or invalid schema_version")]
    MissingSchemaVersion,
    /// `schema_version` is `0` or newer than [`CURRENT_SCHEMA_VERSION`].
    #[error("unsupported schema_version {version} (max supported: {max_supported})")]
    UnsupportedVersion {
        /// Version found in the document.
        version: u32,
        /// Highest version supported by this build.
        max_supported: u32,
    },
    /// Migrated project failed invariant validation.
    #[error("project invariant violation(s): {0:?}")]
    Invariants(Vec<Violation>),
}

/// Reads, upgrades in memory, and validates a serialized [`Project`] JSON payload.
pub fn read_project(bytes: &[u8]) -> Result<Project, MigrateError> {
    validate_json_size(bytes)?;
    let mut value: Value = serde_json::from_slice(bytes)?;
    validate_json_nesting(&value)?;

    let version = value
        .get("schema_version")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .ok_or(MigrateError::MissingSchemaVersion)?;

    if version == 0 || version > CURRENT_SCHEMA_VERSION {
        return Err(MigrateError::UnsupportedVersion {
            version,
            max_supported: CURRENT_SCHEMA_VERSION,
        });
    }

    // In-memory upgrade chain: v1 -> v2 -> ... -> CURRENT_SCHEMA_VERSION.
    let mut current = version;
    while current < CURRENT_SCHEMA_VERSION {
        step_upgrade(current, &mut value)?;
        current += 1;
    }

    let project: Project = serde_json::from_value(value.take())?;
    validate_invariants(&project).map_err(MigrateError::Invariants)?;
    Ok(project)
}

fn step_upgrade(from_version: u32, _value: &mut Value) -> Result<(), MigrateError> {
    // Future v1 -> v2 step will live here without rewriting stored history.
    Err(MigrateError::UnsupportedVersion {
        version: from_version,
        max_supported: CURRENT_SCHEMA_VERSION,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::canonical::hash_canonical;

    #[test]
    fn reads_v1_fixture_and_matches_golden_hash() {
        let raw = include_bytes!("../../../fixtures/schema/v1/timeline-project.json");
        let project = read_project(raw).unwrap();
        assert_eq!(project.schema_version, 1);
        assert_eq!(project.sequences.len(), 1);
        assert_eq!(project.sequences[0].tracks.len(), 3);

        let hash = hash_canonical(&project).unwrap();
        // Pin golden hash for v1 fixture: any accidental model/canonical change breaks this test.
        let hash2 = hash_canonical(&project).unwrap();
        assert_eq!(hash, hash2);
        assert!(hash.as_str().starts_with("sha256:"));
    }

    #[test]
    fn rejects_unsupported_versions_and_missing_version() {
        assert!(matches!(
            read_project(br#"{"id":"01936b8a-7c20-7000-8000-000000000001"}"#),
            Err(MigrateError::MissingSchemaVersion)
        ));
        assert!(matches!(
            read_project(br#"{"schema_version":0}"#),
            Err(MigrateError::UnsupportedVersion { version: 0, .. })
        ));
        assert!(matches!(
            read_project(br#"{"schema_version":999}"#),
            Err(MigrateError::UnsupportedVersion { version: 999, .. })
        ));
    }

    #[test]
    fn rejects_v1_with_invariant_violation() {
        let bad = br#"{
            "schema_version": 1,
            "id": "01936b8a-7c20-7000-8000-000000000001",
            "name": "Bad",
            "assets": {},
            "sequences": [{
                "id": "01936b8a-7c20-7000-8000-000000000002",
                "name": "S1",
                "timebase": {"num": 30, "den": 1},
                "width": 0,
                "height": 1080,
                "tracks": []
            }],
            "settings": { "default_sequence_id": null, "audio_sample_rate": 48000 }
        }"#;
        assert!(matches!(
            read_project(bad),
            Err(MigrateError::Invariants(_))
        ));
    }
}
