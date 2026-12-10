//! Structured error mapping for the WebAssembly boundary.

use ff_timeline::error::OpError;
use ff_timeline::id::IdError;
use ff_timeline::migrate::MigrateError;
use ff_timeline::time::TimeError;
use serde::Serialize;
use wasm_bindgen::JsValue;

/// Machine-readable error payload serialized across the WASM boundary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WasmError {
    /// Stable error code (e.g., `OP_TRACK_NOT_FOUND`, `INVALID_JSON`).
    pub code: &'static str,
    /// Human-readable error detail.
    pub message: String,
}

impl WasmError {
    /// Creates a new [`WasmError`].
    #[must_use]
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    /// Serializes this error to a JSON string.
    #[must_use]
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| {
            r#"{"code":"INTERNAL_ERROR","message":"failed to serialize error"}"#.to_owned()
        })
    }

    /// Converts this error into a [`JsValue`] containing its JSON representation.
    #[must_use]
    pub fn into_js_value(&self) -> JsValue {
        JsValue::from_str(&self.to_json())
    }
}

impl From<OpError> for WasmError {
    fn from(err: OpError) -> Self {
        Self::new(err.code(), err.to_string())
    }
}

impl From<MigrateError> for WasmError {
    fn from(err: MigrateError) -> Self {
        let code = match &err {
            MigrateError::Limit(_) => "LIMIT_EXCEEDED",
            MigrateError::Json(_) => "INVALID_JSON",
            MigrateError::MissingSchemaVersion => "MISSING_SCHEMA_VERSION",
            MigrateError::UnsupportedVersion { .. } => "UNSUPPORTED_SCHEMA_VERSION",
            MigrateError::Invariants(_) => "INVARIANT_VIOLATION",
        };
        Self::new(code, err.to_string())
    }
}

impl From<serde_json::Error> for WasmError {
    fn from(err: serde_json::Error) -> Self {
        Self::new("INVALID_JSON", err.to_string())
    }
}

impl From<IdError> for WasmError {
    fn from(err: IdError) -> Self {
        Self::new("INVALID_ID", err.to_string())
    }
}

impl From<TimeError> for WasmError {
    fn from(err: TimeError) -> Self {
        Self::new("ARITHMETIC_OVERFLOW", err.to_string())
    }
}
