//! RFC 8785 JSON Canonicalization Scheme (JCS) encoding and SHA-256 content IDs.
//!
//! Every content-addressed object in `FrameForge` is serialized to canonical JCS
//! UTF-8 bytes and hashed with SHA-256 to produce `sha256:<64 lowercase hex>`.

use core::fmt;
use core::str::FromStr;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use sha2::{Digest, Sha256};
use thiserror::Error;

/// Prefix for all content-addressed identifiers.
pub const CONTENT_ID_PREFIX: &str = "sha256:";

/// Errors returned by canonical encoding or content ID parsing.
#[derive(Debug, Error)]
pub enum CanonicalError {
    /// Serialization to canonical JSON failed.
    #[error("canonical JSON serialization error: {0}")]
    Serialize(#[from] serde_json::Error),
    /// Content ID string did not match `sha256:<64 lowercase hex>`.
    #[error("invalid content ID (expected sha256:<64 lowercase hex>)")]
    InvalidContentId,
}

/// Content-addressed identifier in `sha256:<64 lowercase hex>` format.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ContentId(String);

impl ContentId {
    /// Computes the SHA-256 [`ContentId`] of raw bytes.
    #[must_use]
    pub fn from_bytes(bytes: &[u8]) -> Self {
        let digest = Sha256::digest(bytes);
        let mut out = String::with_capacity(CONTENT_ID_PREFIX.len() + 64);
        out.push_str(CONTENT_ID_PREFIX);
        for byte in digest {
            use core::fmt::Write as _;
            let _ = write!(out, "{byte:02x}");
        }
        Self(out)
    }

    /// Parses and validates a `sha256:<64 lowercase hex>` string.
    pub fn parse(s: &str) -> Result<Self, CanonicalError> {
        let Some(hex_part) = s.strip_prefix(CONTENT_ID_PREFIX) else {
            return Err(CanonicalError::InvalidContentId);
        };
        if hex_part.len() != 64
            || !hex_part
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            return Err(CanonicalError::InvalidContentId);
        }
        Ok(Self(s.to_owned()))
    }

    /// Returns the full `sha256:<hex>` string slice.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Returns the 64-character lowercase hex digest without the `sha256:` prefix.
    #[must_use]
    pub fn hex_digest(&self) -> &str {
        self.0.strip_prefix(CONTENT_ID_PREFIX).unwrap_or(&self.0)
    }
}

impl fmt::Display for ContentId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl FromStr for ContentId {
    type Err = CanonicalError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl Serialize for ContentId {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for ContentId {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let s = String::deserialize(deserializer)?;
        Self::parse(&s).map_err(serde::de::Error::custom)
    }
}

/// Encodes `value` to RFC 8785 JCS canonical UTF-8 bytes.
pub fn to_canonical_bytes<T: Serialize>(value: &T) -> Result<Vec<u8>, CanonicalError> {
    Ok(serde_json_canonicalizer::to_vec(value)?)
}

/// Encodes `value` to an RFC 8785 JCS canonical UTF-8 string.
pub fn to_canonical_string<T: Serialize>(value: &T) -> Result<String, CanonicalError> {
    Ok(serde_json_canonicalizer::to_string(value)?)
}

/// Encodes `value` with RFC 8785 JCS and hashes the canonical bytes with SHA-256.
pub fn hash_canonical<T: Serialize>(value: &T) -> Result<ContentId, CanonicalError> {
    let bytes = to_canonical_bytes(value)?;
    Ok(ContentId::from_bytes(&bytes))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::id::{AssetId, ItemId, ProjectId, SequenceId, TrackId};
    use crate::model::{
        AssetKind, AssetRef, CURRENT_SCHEMA_VERSION, Clip, ClipProps, Item, Project,
        ProjectSettings, Sequence, SourceRange, Track, TrackFlags, TrackKind,
    };
    use crate::time::{Rational, TICKS_PER_SECOND, Tick};
    use serde_json::json;
    use std::collections::BTreeMap;

    #[test]
    fn content_id_parse_and_reject_invalid() {
        let cid = ContentId::from_bytes(b"hello");
        assert_eq!(
            cid.as_str(),
            "sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(ContentId::parse(cid.as_str()).unwrap(), cid);
        assert!(ContentId::parse("md5:1234").is_err());
        assert!(ContentId::parse("sha256:UPPERCASE").is_err());
        assert!(ContentId::parse("sha256:abcd").is_err());
    }

    #[test]
    fn jcs_sorts_object_keys_deterministically() {
        let a = json!({ "z": 1, "a": { "d": true, "b": "hi" } });
        let b = json!({ "a": { "b": "hi", "d": true }, "z": 1 });
        assert_eq!(
            to_canonical_string(&a).unwrap(),
            r#"{"a":{"b":"hi","d":true},"z":1}"#
        );
        assert_eq!(hash_canonical(&a).unwrap(), hash_canonical(&b).unwrap());
    }

    #[test]
    fn golden_hash_vectors_match() {
        let raw = include_str!("../../../fixtures/hash-vectors.json");
        let doc: serde_json::Value = serde_json::from_str(raw).unwrap();
        let vectors = doc["vectors"].as_array().unwrap();
        assert_ne!(vectors.len(), 0);

        for vec_entry in vectors {
            let name = vec_entry["name"].as_str().unwrap();
            let input = &vec_entry["input"];
            let expected_canonical = vec_entry["canonical"].as_str().unwrap();
            let expected_hash = vec_entry["sha256"].as_str().unwrap();

            let actual_canonical = to_canonical_string(input).unwrap();
            let actual_hash = hash_canonical(input).unwrap();

            assert_eq!(
                actual_canonical, expected_canonical,
                "vector {name} canonical"
            );
            assert_eq!(actual_hash.as_str(), expected_hash, "vector {name} sha256");
        }
    }

    #[test]
    fn sample_project_hashes_deterministically() {
        let asset_id = AssetId::from_test_seed(1);
        let seq_id = SequenceId::from_test_seed(2);
        let mut assets = BTreeMap::new();
        assets.insert(
            asset_id,
            AssetRef {
                id: asset_id,
                kind: AssetKind::VideoAudio,
                duration: Some(Tick(10 * TICKS_PER_SECOND)),
                source_timebase: Some(Rational {
                    num: 1,
                    den: 90_000,
                }),
                width: Some(1920),
                height: Some(1080),
                content_hash: None,
                missing: false,
            },
        );
        let project = Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_test_seed(1),
            name: "Golden".to_owned(),
            assets,
            sequences: vec![Sequence {
                id: seq_id,
                name: "Main".to_owned(),
                timebase: Rational { num: 30, den: 1 },
                width: 1920,
                height: 1080,
                tracks: vec![Track {
                    id: TrackId::from_test_seed(3),
                    kind: TrackKind::Video,
                    name: "V1".to_owned(),
                    items: vec![Item::Clip(Clip {
                        id: ItemId::from_test_seed(4),
                        asset_id,
                        source_range: SourceRange {
                            start: Tick::ZERO,
                            end: Tick(2 * TICKS_PER_SECOND),
                        },
                        duration: Tick(2 * TICKS_PER_SECOND),
                        linked_to: None,
                        props: ClipProps::default(),
                    })],
                    transitions: Vec::new(),
                    flags: TrackFlags::default(),
                }],
            }],
            settings: ProjectSettings {
                default_sequence_id: Some(seq_id),
                audio_sample_rate: 48_000,
            },
        };

        let h1 = hash_canonical(&project).unwrap();
        let h2 = hash_canonical(&project).unwrap();
        assert_eq!(h1, h2);
    }
}
