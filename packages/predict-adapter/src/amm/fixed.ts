/**
 * `I80F48` fixed-point arithmetic — an exact port of `fixed` 1.28.0 semantics
 * as used by the pinned PREDICT pm-AMM program.
 *
 * ## Why this file exists and why it is this pedantic
 *
 * A quote is only useful if it equals the number the on-chain program will
 * produce. `@pm-amm/sdk@0.2.0` cannot do this: its `estimateSwapOutput` is
 * float64, covers two of the six directions, and is accrual-unaware (R3-05).
 * An exact quote therefore requires reproducing the program's integer
 * arithmetic bit for bit, including its rounding.
 *
 * ## The rounding rules (pinned empirically, not assumed)
 *
 * Revision 5 asserted "`Mul` and `Div` truncate toward zero". That is **half
 * wrong**, and the half that was wrong is the half that matters for negative
 * intermediates. Measured against `fixed` 1.28.0 on operands where the exact
 * result has a nonzero remainder and a negative sign
 * (`.scratch/r5-harness/pm_core/src/bin/rounding_probe.rs`, 8/8 each):
 *
 *   - `Mul` **floors**: `(a * b) >> 48` with an arithmetic shift.
 *   - `Div` **truncates toward zero**: `(a << 48) / b` with `/` semantics.
 *
 * The two differ by exactly one ULP for a negative result with a nonzero
 * remainder. `mulQ48` and `divQ48` below implement each rule separately, and
 * `i80f48.test.ts` pins them against the Rust probe's recorded outputs.
 *
 * ## `mulQ48` is not `(a * b) >> 48`
 *
 * The program's hot path uses a hand-written split multiply (`pm_math.rs`
 * `mul_q48`) that avoids a 256-bit intermediate:
 *
 *     a_hi = a >> 48,  a_lo = a & 0xFFFF_FFFF_FFFF
 *     (ll >> 48) + lh + hl + (hh << 48)
 *
 * Mathematically this equals the full product shifted right by 48, *including*
 * the floor rounding, because every partial product is exact in `i128` and the
 * only truncation is the single `ll >> 48`. It is reproduced verbatim here
 * rather than simplified, so that a future reader comparing this file to the
 * Rust sees the same operations in the same order. The unit test asserts the
 * split form and the direct form agree on every reference vector.
 *
 * ## Why `bigint` and not `number`
 *
 * `I80F48` has 80 integer bits. Values routinely exceed 2^53, so a JS `number`
 * silently loses low bits — and the low bits are the entire quote. Every value
 * here is a `bigint`, and the `f64` boundary is confined to the LUT lookup,
 * which is where the Rust code itself crosses into `f64`.
 */

/** Fractional bits in `I80F48`. */
export const FRAC_BITS = 48n;
/** `1.0` in raw bits. */
export const ONE_BITS = 1n << FRAC_BITS;
/** Mask for the 48 fractional bits. */
const LO_MASK = ONE_BITS - 1n;

/** A typed error, mirroring the program's `PmAmmError` variants used by math. */
export type MathErrorCode = "MathOverflow" | "InvalidDuration" | "InvalidPrice" | "InvalidBudget";

export class MathError extends Error {
  public readonly code: MathErrorCode;
  public constructor(code: MathErrorCode) {
    super(code);
    this.name = "MathError";
    this.code = code;
  }
}

function err(code: MathErrorCode): never {
  throw new MathError(code);
}

/** Wrap raw bits as a fixed-point value. */
export type Fx = bigint;

// ---------------------------------------------------------------------------
// Rounding primitives
// ---------------------------------------------------------------------------

/**
 * Floor division for `bigint`.
 *
 * JS `bigint` `/` truncates toward zero, so this corrects when the signs differ
 * and there is a remainder.
 */
export function floorDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) err("MathOverflow");
  const q = a / b;
  if (a % b !== 0n && a < 0n !== b < 0n) return q - 1n;
  return q;
}

/** Truncating division toward zero — JS `bigint` `/` already does this. */
export function truncDiv(a: bigint, b: bigint): bigint {
  if (b === 0n) err("MathOverflow");
  return a / b;
}

/**
 * `I80F48` multiplication: **floors**.
 *
 * Equivalent to `floorDiv(a * b, 2^48)`, implemented with the program's own
 * split-multiply so the two can be cross-checked.
 */
export function mul(a: Fx, b: Fx): Fx {
  const aHi = a >> FRAC_BITS;
  const aLo = a & LO_MASK;
  const bHi = b >> FRAC_BITS;
  const bLo = b & LO_MASK;
  const ll = aLo * bLo;
  const lh = aLo * bHi;
  const hl = aHi * bLo;
  const hh = aHi * bHi;
  return (ll >> FRAC_BITS) + lh + hl + (hh << FRAC_BITS);
}

/**
 * The direct definition of multiplication. Used only to cross-check `mul`;
 * the hot path uses the split form because that is what the program does.
 */
export function mulDirect(a: Fx, b: Fx): Fx {
  return floorDiv(a * b, ONE_BITS);
}

/** `I80F48` division: **truncates toward zero**. */
export function div(a: Fx, b: Fx): Fx {
  if (b === 0n) err("MathOverflow");
  return (a * ONE_BITS) / b;
}

export function add(a: Fx, b: Fx): Fx {
  return a + b;
}
export function sub(a: Fx, b: Fx): Fx {
  return a - b;
}
/** Negate. Written as `0 - x` to mirror `ZERO - x` in the Rust. */
export function neg(a: Fx): Fx {
  return 0n - a;
}

export function lt(a: Fx, b: Fx): boolean {
  return a < b;
}
export function lte(a: Fx, b: Fx): boolean {
  return a <= b;
}
export function gt(a: Fx, b: Fx): boolean {
  return a > b;
}
export function gte(a: Fx, b: Fx): boolean {
  return a >= b;
}
export function eq(a: Fx, b: Fx): boolean {
  return a === b;
}
export function isZero(a: Fx): boolean {
  return a === 0n;
}

/** `a.max(lo)` */
export function max(a: Fx, lo: Fx): Fx {
  return a > lo ? a : lo;
}
/** `a.min(hi)` */
export function min(a: Fx, hi: Fx): Fx {
  return a < hi ? a : hi;
}

export const ZERO: Fx = 0n;
export const ONE: Fx = ONE_BITS;
export const TWO: Fx = 2n * ONE_BITS;
export const HALF: Fx = ONE_BITS / 2n;

// ---------------------------------------------------------------------------
// Conversions
// ---------------------------------------------------------------------------

/**
 * `I80F48::from_num(f64)` — round to nearest, ties to even, at the 48-bit
 * boundary.
 *
 * This is the conversion the program performs whenever it leaves integer land:
 * `I80F48::from_num(hermite(...))` in both LUT lookups, and
 * `I80F48::from_num(swap_in)` for the swap input.
 *
 * Implemented by decomposing the f64 into sign, exponent and 52-bit mantissa
 * and rounding the exact rational value. Doing it via `BigInt(Math.round(x *
 * 2**48))` would be wrong: `x * 2**48` is itself an f64 and is already rounded,
 * so the tie-to-even decision would be made on a corrupted value.
 */
export function fromF64(x: number): Fx {
  if (!Number.isFinite(x)) err("MathOverflow");
  if (x === 0) return 0n;

  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x, false);
  const hi = view.getUint32(0, false);
  const lo = view.getUint32(4, false);
  const sign = hi >>> 31 === 1 ? -1n : 1n;
  const exponent = (hi >>> 20) & 0x7ff;
  // Subnormals are far below the smallest representable I80F48 fraction here;
  // the program never produces one (values are ~1e-13 at the smallest).
  if (exponent === 0) return 0n;
  const mantissa = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  const significand = mantissa | (1n << 52n);
  const exp = exponent - 1075; // unbiased exponent of the integer significand

  // value = sign * significand * 2^exp; target = round(value * 2^48)
  const shift = exp + 48;
  let magnitude: bigint;
  if (shift >= 0) {
    magnitude = significand << BigInt(shift);
  } else {
    const right = BigInt(-shift);
    const quotient = significand >> right;
    const remainder = significand & ((1n << right) - 1n);
    const half = 1n << (right - 1n);
    // Round half to even.
    if (remainder > half || (remainder === half && (quotient & 1n) === 1n)) {
      magnitude = quotient + 1n;
    } else {
      magnitude = quotient;
    }
  }
  return sign * magnitude;
}

/**
 * `to_num::<f64>()` — round to nearest, ties to even.
 *
 * The Rust side goes through an exact 128-bit to double conversion. For the
 * magnitudes used here the simplest correct construction is to split into a
 * high and low part so that no precision is lost before the addition:
 * `hi = bits >> 48` is exact as an f64 up to 2^53, and the fractional part is
 * added separately.
 */
export function toF64(a: Fx): number {
  const whole = a >> FRAC_BITS;
  const frac = a & LO_MASK;
  // Each conversion is exact for these magnitudes; the sum is then one rounding.
  return Number(whole) + Number(frac) / 2 ** 48;
}

/**
 * `I80F48::from_num(integer)` for a small integer (the program calls this with
 * `swap_in`, `n`, `duration_secs`, `k`).
 *
 * `from_num` on an integer is exact, so this is a plain shift — but it must
 * still be a *single* shift of a bigint, not a float multiply.
 */
export function fromInt(n: bigint | number): Fx {
  const v = typeof n === "bigint" ? n : BigInt(n);
  return v * ONE_BITS;
}

/**
 * `v.max(I80F48::ZERO).to_num::<u64>()` — the exact expression the swap handler
 * uses to turn a curve output into base units.
 *
 * Semantics confirmed against `fixed` 1.28.0: `to_num::<u64>` discards
 * fractional bits by rounding toward −∞ (documented: "Any extra fractional bits
 * are discarded, which rounds towards −∞"), and a negative value does not fit in
 * `u64` at all. The program clamps negatives to zero first, so the observable
 * behaviour is: floor toward −∞, then clamp to ≥ 0.
 *
 * Concretely, for a negative input the clamp yields 0; for a positive
 * fractional input it floors. `i80f48.test.ts` pins this against the Rust dump.
 */
export function toU64AfterMaxZero(a: Fx): bigint {
  if (a <= 0n) return 0n;
  // Arithmetic shift right = floor toward -inf; for a > 0 that is a plain floor.
  return a >> FRAC_BITS;
}

// ---------------------------------------------------------------------------
// The program's named constants, as exact bit patterns
// ---------------------------------------------------------------------------

/**
 * Every `I80F48::lit("...")` in `pm_math.rs`, transcribed as the bit pattern
 * `fixed` 1.28.0 produces.
 *
 * The bit patterns were dumped from Rust (`.scratch/r6-consts.json`), not
 * computed in TypeScript. Recomputing them here with `fromF64` would be wrong
 * for most entries: `lit` parses *decimal text* with round-half-to-even, while
 * `from_num` converts an *f64*. They agree only when the decimal is exactly
 * representable as a binary fraction (0.5, 2, 8, 6, …).
 */
export const LIT = {
  INV_SQRT_2PI: 112292269084889n, // 0.398942280401432677
  SQRT_2: 398065729532861n, // 1.414213562373095048
  PI: 884279719003555n, // 3.141592653589793238
  EXP_LOWER_BOUND: -5629499534213120n, // -20
  EXP_UPPER_BOUND: 5629499534213120n, // 20
  NEWTON_EPSILON: 28n, // 0.0000000000001
  TAIL_CUTOFF: 2251799813685248n, // 8
  Z_SEARCH_MIN: -1688849860263936n, // -6
  Z_SEARCH_MAX: 1688849860263936n, // 6
  Z_CLAMP_LO: -1660702362592870n, // -5.9
  Z_CLAMP_HI: 1660702362592870n, // 5.9
  PRICE_LOWER_BOUND: 28147497671n, // 0.0001
  PRICE_UPPER_BOUND: 281446829212985n, // 0.9999
  NEWTON_SAFE_BOUND: 844424930131968n, // 3.0
  ACKLAM_P_LOW: 6825768185233n, // 0.02425
  LN2: 195103586505167n, // 0.693147180559945309
  /** `I80F48::lit("0.000001")` used as the Newton-refinement guard. */
  PHI_EPSILON: 281474977n, // 0.000001
  /** `I80F48::lit("0.3275911")` — the A&S 7.1.26 erf coefficient p. */
  ERF_P: 92208697243118n, // 0.3275911
} as const;

/** `LUT_Z_MIN`, `LUT_STEP`, `LUT_INV_STEP` as exact f64 (the LUT code is f64). */
export const LUT_N = 2048;
export const LUT_Z_MIN_F64 = -6.0;
export const LUT_STEP_F64 = 5.859375e-3;
export const LUT_INV_STEP_F64 = 1.706666666666667e2;
