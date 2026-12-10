//! Fixed-point numeric types for persisted timeline properties.
//!
//! No floating-point values are ever persisted or hashed (ADR-0006).
//! The only `f64` boundary is [`Ppm::from_f64_lossy`] / [`MilliDb::from_f64_lossy`]
//! (and their `to_f64` display counterparts), used exclusively by UI code.

use core::fmt;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Scale factor for parts-per-million (`1.0` = `1_000_000`).
pub const PPM_SCALE: i32 = 1_000_000;

/// Scale factor for milli-decibels (`1.0 dB` = `1_000` milli-dB).
pub const MILLI_DB_PER_DB: i32 = 1_000;

/// Errors returned when converting or operating on fixed-point values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum FixedError {
    /// Floating-point input was `NaN` or infinite.
    #[error("floating-point value must be finite")]
    NonFinite,
    /// Value exceeded the representable `i32` or domain range.
    #[error("fixed-point value out of range")]
    OutOfRange,
}

/// Fixed-point ratio in parts-per-million (`1_000_000` = `1.0` / `100%`).
///
/// Used for opacity, normalized coordinates, scale factors, crop insets, and
/// rotation (in micro-degrees or ppm of a turn, depending on the field).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct Ppm(pub i32);

impl Ppm {
    /// `0.0` (0%).
    pub const ZERO: Self = Self(0);
    /// `0.5` (50%).
    pub const HALF: Self = Self(500_000);
    /// `1.0` (100%).
    pub const ONE: Self = Self(PPM_SCALE);

    /// Creates a `Ppm` from a raw parts-per-million integer.
    #[must_use]
    pub const fn new(raw: i32) -> Self {
        Self(raw)
    }

    /// Returns the raw parts-per-million integer.
    #[must_use]
    pub const fn as_i32(self) -> i32 {
        self.0
    }

    /// Clamps `self` to `[min, max]`.
    #[must_use]
    pub const fn clamped(self, min: Self, max: Self) -> Self {
        if self.0 < min.0 {
            min
        } else if self.0 > max.0 {
            max
        } else {
            self
        }
    }

    /// Checked addition.
    pub fn checked_add(self, rhs: Self) -> Result<Self, FixedError> {
        self.0
            .checked_add(rhs.0)
            .map(Self)
            .ok_or(FixedError::OutOfRange)
    }

    /// Checked subtraction.
    pub fn checked_sub(self, rhs: Self) -> Result<Self, FixedError> {
        self.0
            .checked_sub(rhs.0)
            .map(Self)
            .ok_or(FixedError::OutOfRange)
    }

    /// Multiplies two `Ppm` values, dividing by [`PPM_SCALE`] with `i64` intermediate math.
    pub fn checked_mul(self, rhs: Self) -> Result<Self, FixedError> {
        let prod = i64::from(self.0) * i64::from(rhs.0);
        let scaled = prod / i64::from(PPM_SCALE);
        i32::try_from(scaled)
            .map(Self)
            .map_err(|_| FixedError::OutOfRange)
    }

    /// **UI boundary only:** converts a normalized `f64` (`1.0` = 100%) to [`Ppm`].
    ///
    /// Rejects `NaN`, infinities, and values outside `i32` range.
    #[allow(clippy::cast_possible_truncation)]
    pub fn from_f64_lossy(value: f64) -> Result<Self, FixedError> {
        if !value.is_finite() {
            return Err(FixedError::NonFinite);
        }
        let scaled = (value * f64::from(PPM_SCALE)).round();
        if scaled < f64::from(i32::MIN) || scaled > f64::from(i32::MAX) {
            return Err(FixedError::OutOfRange);
        }
        Ok(Self(scaled as i32))
    }

    /// **UI boundary only:** converts [`Ppm`] to a normalized `f64` for display.
    #[must_use]
    pub fn to_f64(self) -> f64 {
        f64::from(self.0) / f64::from(PPM_SCALE)
    }
}

impl fmt::Display for Ppm {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}ppm", self.0)
    }
}

/// Fixed-point audio gain in milli-decibels (`0` = `0.0 dB` unity gain).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct MilliDb(pub i32);

impl MilliDb {
    /// Unity gain (`0.0 dB`).
    pub const ZERO: Self = Self(0);
    /// Practical silence floor (`-96.0 dB`).
    pub const SILENCE: Self = Self(-96_000);
    /// Default maximum boost (`+24.0 dB`).
    pub const MAX_BOOST: Self = Self(24_000);

    /// Creates a `MilliDb` from a raw milli-decibel integer.
    #[must_use]
    pub const fn new(raw: i32) -> Self {
        Self(raw)
    }

    /// Returns the raw milli-decibel integer.
    #[must_use]
    pub const fn as_i32(self) -> i32 {
        self.0
    }

    /// Checked addition.
    pub fn checked_add(self, rhs: Self) -> Result<Self, FixedError> {
        self.0
            .checked_add(rhs.0)
            .map(Self)
            .ok_or(FixedError::OutOfRange)
    }

    /// Checked subtraction.
    pub fn checked_sub(self, rhs: Self) -> Result<Self, FixedError> {
        self.0
            .checked_sub(rhs.0)
            .map(Self)
            .ok_or(FixedError::OutOfRange)
    }

    /// **UI boundary only:** converts decibels (`f64`) to [`MilliDb`].
    ///
    /// Rejects `NaN`, infinities, and values outside `i32` range.
    #[allow(clippy::cast_possible_truncation)]
    pub fn from_f64_lossy(db: f64) -> Result<Self, FixedError> {
        if !db.is_finite() {
            return Err(FixedError::NonFinite);
        }
        let scaled = (db * f64::from(MILLI_DB_PER_DB)).round();
        if scaled < f64::from(i32::MIN) || scaled > f64::from(i32::MAX) {
            return Err(FixedError::OutOfRange);
        }
        Ok(Self(scaled as i32))
    }

    /// **UI boundary only:** converts [`MilliDb`] to decibels (`f64`) for display.
    #[must_use]
    pub fn to_f64(self) -> f64 {
        f64::from(self.0) / f64::from(MILLI_DB_PER_DB)
    }
}

impl fmt::Display for MilliDb {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}mdB", self.0)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn ppm_constants_and_math() {
        assert_eq!(Ppm::ONE.as_i32(), 1_000_000);
        assert_eq!(Ppm::HALF.checked_mul(Ppm::HALF).unwrap(), Ppm::new(250_000));
        assert_eq!(Ppm::new(-5).clamped(Ppm::ZERO, Ppm::ONE), Ppm::ZERO);
        assert_eq!(Ppm::new(2_000_000).clamped(Ppm::ZERO, Ppm::ONE), Ppm::ONE);
        assert_eq!(Ppm::from_f64_lossy(0.75).unwrap(), Ppm::new(750_000));
        assert_eq!(Ppm::from_f64_lossy(f64::NAN), Err(FixedError::NonFinite));
        assert_eq!(
            Ppm::from_f64_lossy(f64::INFINITY),
            Err(FixedError::NonFinite)
        );
        assert_eq!(Ppm::from_f64_lossy(1.0e10), Err(FixedError::OutOfRange));
    }

    #[test]
    fn milli_db_conversions_and_bounds() {
        assert_eq!(MilliDb::from_f64_lossy(-6.5).unwrap(), MilliDb::new(-6_500));
        assert_eq!(MilliDb::new(-6_500).to_f64(), -6.5);
        assert_eq!(
            MilliDb::from_f64_lossy(f64::NEG_INFINITY),
            Err(FixedError::NonFinite)
        );
        assert_eq!(
            MilliDb::new(i32::MAX).checked_add(MilliDb::new(1)),
            Err(FixedError::OutOfRange)
        );
    }

    proptest! {
        #[test]
        fn ppm_f64_roundtrip_within_one_ppm(raw in -10_000_000_i32..=10_000_000_i32) {
            let p = Ppm::new(raw);
            let roundtrip = Ppm::from_f64_lossy(p.to_f64()).unwrap();
            prop_assert!((roundtrip.as_i32() - raw).abs() <= 1);
        }

        #[test]
        fn milli_db_f64_roundtrip_exact(raw in -120_000_i32..=48_000_i32) {
            let db = MilliDb::new(raw);
            let roundtrip = MilliDb::from_f64_lossy(db.to_f64()).unwrap();
            prop_assert_eq!(roundtrip, db);
        }
    }
}
