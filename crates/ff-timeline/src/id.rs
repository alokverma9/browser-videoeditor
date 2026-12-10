//! Typed `UUIDv7` identifiers for timeline entities.
//!
//! All IDs are minted by the caller outside the engine and passed in through
//! operations (ADR-0005). This crate contains no random number generator.

use core::fmt;
use core::str::FromStr;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use thiserror::Error;
use uuid::Uuid;

/// Errors returned when parsing or validating a `UUIDv7` identifier.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum IdError {
    /// The input string is not a valid UUID.
    #[error("invalid UUID syntax")]
    InvalidSyntax,
    /// The UUID is not version 7 (RFC 9562) with RFC 4122 variant.
    #[error("expected `UUIDv7` (version 7, RFC 4122 variant)")]
    NotUuidV7,
}

fn validate_v7(uuid: Uuid) -> Result<Uuid, IdError> {
    let bytes = uuid.as_bytes();
    let version = bytes[6] >> 4;
    let variant = bytes[8] >> 6;
    if version != 7 || variant != 2 {
        return Err(IdError::NotUuidV7);
    }
    Ok(uuid)
}

macro_rules! define_id {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(Uuid);

        impl $name {
            /// Wraps an existing [`Uuid`], verifying that it is `UUIDv7`.
            pub fn from_uuid(uuid: Uuid) -> Result<Self, IdError> {
                validate_v7(uuid).map(Self)
            }

            /// Wraps raw 16 bytes, verifying that they encode a `UUIDv7`.
            pub fn from_bytes(bytes: [u8; 16]) -> Result<Self, IdError> {
                Self::from_uuid(Uuid::from_bytes(bytes))
            }

            /// Returns the underlying [`Uuid`].
            #[must_use]
            pub const fn as_uuid(self) -> Uuid {
                self.0
            }

            /// Returns the raw 16-byte representation.
            #[must_use]
            pub const fn as_bytes(&self) -> &[u8; 16] {
                self.0.as_bytes()
            }

            /// Deterministic test-only constructor from an integer seed.
            #[cfg(test)]
            #[must_use]
            pub const fn from_test_seed(seed: u64) -> Self {
                let mut bytes = [0_u8; 16];
                let s = seed.to_be_bytes();
                bytes[0] = s[0];
                bytes[1] = s[1];
                bytes[2] = s[2];
                bytes[3] = s[3];
                bytes[4] = s[4];
                bytes[5] = s[5];
                bytes[6] = 0x70 | (s[6] & 0x0F);
                bytes[7] = s[7];
                bytes[8] = 0x80 | (s[0] & 0x3F);
                bytes[9] = s[1];
                bytes[10] = s[2];
                bytes[11] = s[3];
                bytes[12] = s[4];
                bytes[13] = s[5];
                bytes[14] = s[6];
                bytes[15] = s[7];
                Self(Uuid::from_bytes(bytes))
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                self.0.fmt(f)
            }
        }

        impl FromStr for $name {
            type Err = IdError;

            fn from_str(s: &str) -> Result<Self, Self::Err> {
                let uuid = Uuid::parse_str(s).map_err(|_| IdError::InvalidSyntax)?;
                Self::from_uuid(uuid)
            }
        }

        impl Serialize for $name {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                self.0.serialize(serializer)
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let uuid = Uuid::deserialize(deserializer)?;
                Self::from_uuid(uuid).map_err(serde::de::Error::custom)
            }
        }
    };
}

define_id!(
    /// Unique identifier for a `Project`.
    ProjectId
);
define_id!(
    /// Unique identifier for a `Sequence`.
    SequenceId
);
define_id!(
    /// Unique identifier for a `Track`.
    TrackId
);
define_id!(
    /// Unique identifier for a timeline `Item` (clip or gap).
    ItemId
);
define_id!(
    /// Unique identifier for a media `AssetRef`.
    AssetId
);
define_id!(
    /// Unique identifier for an effect attached to a clip.
    EffectId
);
define_id!(
    /// Unique identifier for a transition between items.
    TransitionId
);
define_id!(
    /// Unique identifier for a caption item or cue.
    CaptionId
);

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_and_format_valid_uuidv7() {
        let raw = "01936b8a-7c20-7000-8000-000000000001";
        let id: ProjectId = raw.parse().unwrap();
        assert_eq!(id.to_string(), raw);
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, format!("\"{raw}\""));
        let roundtrip: ProjectId = serde_json::from_str(&json).unwrap();
        assert_eq!(roundtrip, id);
    }

    #[test]
    fn rejects_non_v7_and_invalid_uuids() {
        let v4 = "550e8400-e29b-41d4-a716-446655440000";
        assert_eq!(v4.parse::<SequenceId>(), Err(IdError::NotUuidV7));
        assert_eq!("not-a-uuid".parse::<TrackId>(), Err(IdError::InvalidSyntax));
        assert_eq!(Uuid::nil().as_bytes().to_owned(), [0_u8; 16]);
        assert_eq!(ItemId::from_bytes([0_u8; 16]), Err(IdError::NotUuidV7));
        let json_v4 = format!("\"{v4}\"");
        assert!(serde_json::from_str::<AssetId>(&json_v4).is_err());
    }

    #[test]
    fn deterministic_test_seed_is_valid_v7() {
        let id = ItemId::from_test_seed(42);
        let s = id.to_string();
        assert_eq!(s.parse::<ItemId>().unwrap(), id);
    }
}
