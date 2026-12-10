//! Integer tick time model and checked rational conversions.
//!
//! All timeline durations and offsets are represented in [`Tick`]s at a fixed
//! high-resolution rate ([`TICKS_PER_SECOND`] = 705,600,000 Hz, "flicks"), which
//! divides common frame rates (24, 25, 30, 48, 50, 60, 120, 24000/1001,
//! 30000/1001, 60000/1001) and audio sample rates (44.1 kHz, 48 kHz, 96 kHz,
//! 192 kHz) without rounding error.

use core::fmt;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Fixed high-resolution tick rate in ticks per second (705,600,000 Hz).
pub const TICKS_PER_SECOND: i64 = 705_600_000;

/// Errors returned by time and rational arithmetic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
pub enum TimeError {
    /// Denominator of a rational number was zero.
    #[error("rational denominator must not be zero")]
    ZeroDenominator,
    /// Frame rate or sample rate must be strictly positive.
    #[error("rate must be strictly positive")]
    NonPositiveRate,
    /// Arithmetic overflowed `i64` bounds.
    #[error("time arithmetic overflow")]
    Overflow,
}

/// A signed duration or offset measured in [`TICKS_PER_SECOND`] units.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct Tick(pub i64);

impl Tick {
    /// Zero ticks.
    pub const ZERO: Self = Self(0);

    /// Creates a new `Tick` from a raw `i64` tick count.
    #[must_use]
    pub const fn new(ticks: i64) -> Self {
        Self(ticks)
    }

    /// Returns the underlying `i64` tick count.
    #[must_use]
    pub const fn as_i64(self) -> i64 {
        self.0
    }

    /// Returns `true` if `self` is zero.
    #[must_use]
    pub const fn is_zero(self) -> bool {
        self.0 == 0
    }

    /// Returns `true` if `self` is negative.
    #[must_use]
    pub const fn is_negative(self) -> bool {
        self.0 < 0
    }

    /// Checked addition of two `Tick` values.
    pub fn checked_add(self, rhs: Self) -> Result<Self, TimeError> {
        self.0
            .checked_add(rhs.0)
            .map(Self)
            .ok_or(TimeError::Overflow)
    }

    /// Checked subtraction of two `Tick` values.
    pub fn checked_sub(self, rhs: Self) -> Result<Self, TimeError> {
        self.0
            .checked_sub(rhs.0)
            .map(Self)
            .ok_or(TimeError::Overflow)
    }

    /// Checked multiplication by an integer scalar.
    pub fn checked_mul(self, factor: i64) -> Result<Self, TimeError> {
        self.0
            .checked_mul(factor)
            .map(Self)
            .ok_or(TimeError::Overflow)
    }

    /// Checked division by an integer scalar.
    pub fn checked_div(self, divisor: i64) -> Result<Self, TimeError> {
        if divisor == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        self.0
            .checked_div(divisor)
            .map(Self)
            .ok_or(TimeError::Overflow)
    }

    /// Checked negation.
    pub fn checked_neg(self) -> Result<Self, TimeError> {
        self.0.checked_neg().map(Self).ok_or(TimeError::Overflow)
    }
}

impl fmt::Display for Tick {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}t", self.0)
    }
}

/// An exact rational number `num / den` with `den > 0`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Rational {
    /// Numerator.
    pub num: i64,
    /// Denominator (always strictly positive).
    pub den: i64,
}

impl Rational {
    /// Creates a new `Rational`, normalizing a negative denominator into the numerator.
    pub fn new(num: i64, den: i64) -> Result<Self, TimeError> {
        if den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        if den < 0 {
            let n = num.checked_neg().ok_or(TimeError::Overflow)?;
            let d = den.checked_neg().ok_or(TimeError::Overflow)?;
            Ok(Self { num: n, den: d })
        } else {
            Ok(Self { num, den })
        }
    }

    /// Returns the reduced form of this rational number with `den > 0`.
    pub fn reduced(self) -> Result<Self, TimeError> {
        if self.den == 0 {
            return Err(TimeError::ZeroDenominator);
        }
        if self.num == 0 {
            return Ok(Self { num: 0, den: 1 });
        }
        let g = gcd_i128(i128::from(self.num).abs(), i128::from(self.den).abs());
        let n = i64::try_from(i128::from(self.num) / g).map_err(|_| TimeError::Overflow)?;
        let d = i64::try_from(i128::from(self.den) / g).map_err(|_| TimeError::Overflow)?;
        Self::new(n, d)
    }

    /// Returns `true` if the rational is strictly positive.
    #[must_use]
    pub const fn is_positive(self) -> bool {
        self.num > 0 && self.den > 0
    }
}

impl fmt::Display for Rational {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.num, self.den)
    }
}

const fn gcd_i128(mut a: i128, mut b: i128) -> i128 {
    while b != 0 {
        let r = a % b;
        a = b;
        b = r;
    }
    if a == 0 { 1 } else { a }
}

/// Scales `value * mul / den` using `i128` intermediates, truncating toward zero.
fn scale_trunc(value: i64, mul: i64, den: i64) -> Result<i64, TimeError> {
    if den == 0 {
        return Err(TimeError::ZeroDenominator);
    }
    let prod = i128::from(value)
        .checked_mul(i128::from(mul))
        .ok_or(TimeError::Overflow)?;
    let q = prod
        .checked_div(i128::from(den))
        .ok_or(TimeError::Overflow)?;
    i64::try_from(q).map_err(|_| TimeError::Overflow)
}

/// Scales `value * mul / den` using `i128` intermediates, taking the floor.
fn scale_floor(value: i64, mul: i64, den: i64) -> Result<i64, TimeError> {
    if den <= 0 {
        return Err(TimeError::NonPositiveRate);
    }
    let prod = i128::from(value)
        .checked_mul(i128::from(mul))
        .ok_or(TimeError::Overflow)?;
    let q = prod.div_euclid(i128::from(den));
    i64::try_from(q).map_err(|_| TimeError::Overflow)
}

/// Scales `value * mul / den` using `i128` intermediates, rounding half away from zero.
fn scale_round(value: i64, mul: i64, den: i64) -> Result<i64, TimeError> {
    if den <= 0 {
        return Err(TimeError::NonPositiveRate);
    }
    let prod = i128::from(value)
        .checked_mul(i128::from(mul))
        .ok_or(TimeError::Overflow)?;
    let d = i128::from(den);
    let half = d / 2;
    let adjusted = if prod >= 0 {
        prod.checked_add(half).ok_or(TimeError::Overflow)?
    } else {
        prod.checked_sub(half).ok_or(TimeError::Overflow)?
    };
    let q = adjusted.checked_div(d).ok_or(TimeError::Overflow)?;
    i64::try_from(q).map_err(|_| TimeError::Overflow)
}

/// Converts a frame count at `fps` (frames per second) into [`Tick`]s.
///
/// Uses `i128` intermediate math so common rates (24, 30, 60, 24000/1001, etc.)
/// convert without overflow or rounding error.
pub fn frames_to_ticks(frames: i64, fps: Rational) -> Result<Tick, TimeError> {
    if !fps.is_positive() {
        return Err(TimeError::NonPositiveRate);
    }
    let mul = i128::from(fps.den)
        .checked_mul(i128::from(TICKS_PER_SECOND))
        .ok_or(TimeError::Overflow)?;
    let prod = i128::from(frames)
        .checked_mul(mul)
        .ok_or(TimeError::Overflow)?;
    let q = prod
        .checked_div(i128::from(fps.num))
        .ok_or(TimeError::Overflow)?;
    let ticks = i64::try_from(q).map_err(|_| TimeError::Overflow)?;
    Ok(Tick(ticks))
}

/// Converts [`Tick`]s to a frame index at `fps` using floor division.
pub fn ticks_to_frames_floor(ticks: Tick, fps: Rational) -> Result<i64, TimeError> {
    if !fps.is_positive() {
        return Err(TimeError::NonPositiveRate);
    }
    let den = i128::from(fps.den)
        .checked_mul(i128::from(TICKS_PER_SECOND))
        .ok_or(TimeError::Overflow)?;
    let prod = i128::from(ticks.0)
        .checked_mul(i128::from(fps.num))
        .ok_or(TimeError::Overflow)?;
    i64::try_from(prod.div_euclid(den)).map_err(|_| TimeError::Overflow)
}

/// Converts [`Tick`]s to the nearest frame index at `fps` (half away from zero).
pub fn ticks_to_frames_round(ticks: Tick, fps: Rational) -> Result<i64, TimeError> {
    if !fps.is_positive() {
        return Err(TimeError::NonPositiveRate);
    }
    let den = i128::from(fps.den)
        .checked_mul(i128::from(TICKS_PER_SECOND))
        .ok_or(TimeError::Overflow)?;
    let prod = i128::from(ticks.0)
        .checked_mul(i128::from(fps.num))
        .ok_or(TimeError::Overflow)?;
    let half = den / 2;
    let adjusted = if prod >= 0 {
        prod.checked_add(half).ok_or(TimeError::Overflow)?
    } else {
        prod.checked_sub(half).ok_or(TimeError::Overflow)?
    };
    i64::try_from(adjusted / den).map_err(|_| TimeError::Overflow)
}

/// Converts an audio sample count at `sample_rate` Hz into [`Tick`]s.
pub fn samples_to_ticks(samples: i64, sample_rate: i64) -> Result<Tick, TimeError> {
    if sample_rate <= 0 {
        return Err(TimeError::NonPositiveRate);
    }
    scale_trunc(samples, TICKS_PER_SECOND, sample_rate).map(Tick)
}

/// Converts [`Tick`]s into an audio sample count at `sample_rate` Hz (floor).
pub fn ticks_to_samples_floor(ticks: Tick, sample_rate: i64) -> Result<i64, TimeError> {
    if sample_rate <= 0 {
        return Err(TimeError::NonPositiveRate);
    }
    scale_floor(ticks.0, sample_rate, TICKS_PER_SECOND)
}

/// Converts [`Tick`]s into the nearest audio sample count at `sample_rate` Hz.
pub fn ticks_to_samples_round(ticks: Tick, sample_rate: i64) -> Result<i64, TimeError> {
    if sample_rate <= 0 {
        return Err(TimeError::NonPositiveRate);
    }
    scale_round(ticks.0, sample_rate, TICKS_PER_SECOND)
}

/// Converts a source timestamp `pts` expressed in `source_timebase` (seconds per unit)
/// into [`Tick`]s.
pub fn source_pts_to_ticks(pts: i64, source_timebase: Rational) -> Result<Tick, TimeError> {
    if !source_timebase.is_positive() {
        return Err(TimeError::NonPositiveRate);
    }
    let mul = i128::from(source_timebase.num)
        .checked_mul(i128::from(TICKS_PER_SECOND))
        .ok_or(TimeError::Overflow)?;
    let prod = i128::from(pts)
        .checked_mul(mul)
        .ok_or(TimeError::Overflow)?;
    let q = prod
        .checked_div(i128::from(source_timebase.den))
        .ok_or(TimeError::Overflow)?;
    let ticks = i64::try_from(q).map_err(|_| TimeError::Overflow)?;
    Ok(Tick(ticks))
}

/// Converts [`Tick`]s into a source timestamp in `source_timebase` (seconds per unit),
/// rounding to the nearest unit.
pub fn ticks_to_source_pts(ticks: Tick, source_timebase: Rational) -> Result<i64, TimeError> {
    if !source_timebase.is_positive() {
        return Err(TimeError::NonPositiveRate);
    }
    let den = i128::from(source_timebase.num)
        .checked_mul(i128::from(TICKS_PER_SECOND))
        .ok_or(TimeError::Overflow)?;
    let prod = i128::from(ticks.0)
        .checked_mul(i128::from(source_timebase.den))
        .ok_or(TimeError::Overflow)?;
    let half = den / 2;
    let adjusted = if prod >= 0 {
        prod.checked_add(half).ok_or(TimeError::Overflow)?
    } else {
        prod.checked_sub(half).ok_or(TimeError::Overflow)?
    };
    i64::try_from(adjusted / den).map_err(|_| TimeError::Overflow)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn exact_frame_rates_convert_without_remainder() {
        let rates = [
            Rational::new(24, 1).unwrap(),
            Rational::new(25, 1).unwrap(),
            Rational::new(30, 1).unwrap(),
            Rational::new(48, 1).unwrap(),
            Rational::new(50, 1).unwrap(),
            Rational::new(60, 1).unwrap(),
            Rational::new(120, 1).unwrap(),
            Rational::new(24_000, 1001).unwrap(),
            Rational::new(30_000, 1001).unwrap(),
            Rational::new(60_000, 1001).unwrap(),
        ];

        for fps in rates {
            let one_frame = frames_to_ticks(1, fps).unwrap();
            assert!(one_frame.as_i64() > 0);
            assert_eq!(ticks_to_frames_floor(one_frame, fps).unwrap(), 1);
            assert_eq!(ticks_to_frames_round(one_frame, fps).unwrap(), 1);
        }
    }

    #[test]
    fn exact_sample_rates_convert_without_remainder() {
        for rate in [44_100, 48_000, 88_200, 96_000, 192_000] {
            let one_sample = samples_to_ticks(1, rate).unwrap();
            assert_eq!(TICKS_PER_SECOND % rate, 0);
            assert_eq!(ticks_to_samples_floor(one_sample, rate).unwrap(), 1);
            assert_eq!(ticks_to_samples_round(one_sample, rate).unwrap(), 1);
        }
    }

    #[test]
    fn overflow_and_invalid_rates_are_errors() {
        assert_eq!(Rational::new(1, 0), Err(TimeError::ZeroDenominator));
        assert_eq!(
            frames_to_ticks(1, Rational::new(0, 1).unwrap()),
            Err(TimeError::NonPositiveRate)
        );
        assert_eq!(samples_to_ticks(1, 0), Err(TimeError::NonPositiveRate));
        assert_eq!(
            Tick(i64::MAX).checked_add(Tick(1)),
            Err(TimeError::Overflow)
        );
        assert_eq!(
            Tick(i64::MIN).checked_sub(Tick(1)),
            Err(TimeError::Overflow)
        );
        assert_eq!(Tick(10).checked_div(0), Err(TimeError::ZeroDenominator));
        assert_eq!(
            frames_to_ticks(i64::MAX, Rational::new(1, 1).unwrap()),
            Err(TimeError::Overflow)
        );
    }

    #[test]
    fn rational_normalizes_and_reduces() {
        let r = Rational::new(30, -10).unwrap();
        assert_eq!(r.num, -30);
        assert_eq!(r.den, 10);
        assert_eq!(r.reduced().unwrap(), Rational { num: -3, den: 1 });
        assert_eq!(
            Rational::new(0, 5).unwrap().reduced().unwrap(),
            Rational { num: 0, den: 1 }
        );
    }

    proptest! {
        #[test]
        fn frame_roundtrip_is_exact_for_standard_rates(
            frames in -1_000_000_i64..1_000_000_i64,
            rate_idx in 0_usize..7,
        ) {
            let rates = [
                Rational { num: 24, den: 1 },
                Rational { num: 25, den: 1 },
                Rational { num: 30, den: 1 },
                Rational { num: 60, den: 1 },
                Rational { num: 24_000, den: 1001 },
                Rational { num: 30_000, den: 1001 },
                Rational { num: 60_000, den: 1001 },
            ];
            let fps = rates[rate_idx];
            let ticks = frames_to_ticks(frames, fps).unwrap();
            prop_assert_eq!(ticks_to_frames_floor(ticks, fps).unwrap(), frames);
            prop_assert_eq!(ticks_to_frames_round(ticks, fps).unwrap(), frames);
        }

        #[test]
        fn sample_roundtrip_is_exact_for_standard_rates(
            samples in -10_000_000_i64..10_000_000_i64,
            rate_idx in 0_usize..4,
        ) {
            let rates = [44_100_i64, 48_000, 96_000, 192_000];
            let rate = rates[rate_idx];
            let ticks = samples_to_ticks(samples, rate).unwrap();
            prop_assert_eq!(ticks_to_samples_floor(ticks, rate).unwrap(), samples);
            prop_assert_eq!(ticks_to_samples_round(ticks, rate).unwrap(), samples);
        }

        #[test]
        fn source_pts_roundtrip_at_90khz(pts in -10_000_000_i64..10_000_000_i64) {
            let tb = Rational { num: 1, den: 90_000 };
            let ticks = source_pts_to_ticks(pts, tb).unwrap();
            prop_assert_eq!(ticks_to_source_pts(ticks, tb).unwrap(), pts);
        }
    }
}
