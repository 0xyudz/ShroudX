/**
 * The pm-AMM normal-distribution math: LUT interpolation, `exp`, `ln`, `sqrt`,
 * `erf`, `Phi`, and the pool functions.
 *
 * Every function here is a line-by-line port of
 * `sparkfun-labs/pm-amm@d5b407b6/.../pm_math.rs`, and the comment above each one
 * names the Rust function it mirrors. The Rust source is the normative
 * definition; this file is not a re-derivation.
 *
 * ## The two distinct paths, and why both exist
 *
 * The program computes `Phi` and `phi` in two completely different ways, and a
 * port that uses one for both will be wrong:
 *
 *   - **The swap hot path** (`xyFromUFast`, `priceNew`) uses `phiLut`/`cdfLut`:
 *     cubic Hermite interpolation over 2049 sampled f64 points.
 *   - **The calibration path** (`reservesFromPrice`, used by accrual and by
 *     market seeding) uses `capitalPhiFixed`/`phiFixed`: the A&S 7.1.26 `erf`
 *     approximation with a Taylor `exp`.
 *
 * They agree to about 1e-9 but are not bit-identical, so the choice is
 * observable in the output. `accrual.ts` calls the erf path; `swap.ts` calls the
 * LUT path. That split is preserved exactly.
 *
 * ## The f64 boundary
 *
 * The LUT code operates in f64: `z.to_num::<f64>()`, interpolate, then
 * `I80F48::from_num(...)`. Both crossings round to nearest-even. `fixed.ts`
 * implements those conversions exactly, so the f64 round trip is reproduced
 * rather than approximated. This matters: the Hermite result is a sum of
 * products of f64 values, and its low bits depend on the order of operations.
 */
import {
  type Fx,
  HALF,
  LIT,
  LUT_INV_STEP_F64,
  LUT_N,
  LUT_STEP_F64,
  LUT_Z_MIN_F64,
  MathError,
  ONE,
  TWO,
  ZERO,
  add,
  div,
  eq,
  fromF64,
  fromInt,
  gt,
  gte,
  lt,
  lte,
  max,
  min,
  mul,
  neg,
  sub,
  toF64,
} from "./fixed.js";
import { CDF_LUT, PHI_LUT } from "./lut-data.js";

function err(code: "MathOverflow" | "InvalidDuration" | "InvalidPrice"): never {
  throw new MathError(code);
}

// ---------------------------------------------------------------------------
// LUT interpolation — the swap hot path
// ---------------------------------------------------------------------------

/**
 * Cubic Hermite basis interpolation.
 *
 * Mirrors `lut.rs::hermite`. Evaluation order is preserved because f64 addition
 * is not associative and the result is then rounded into I80F48.
 */
function hermite(f0: number, f1: number, d0: number, d1: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2.0 * t3 - 3.0 * t2 + 1.0) * f0 +
    (t3 - 2.0 * t2 + t) * d0 +
    (-2.0 * t3 + 3.0 * t2) * f1 +
    (t3 - t2) * d1
  );
}

/**
 * `phi_lut(z)` — cubic Hermite lookup for the standard normal PDF.
 *
 * Mirrors `lut.rs::phi_lut`. Note the clamp to `[-6, 6]` (not to the ±5.9
 * `Z_CLAMP_*` used by the swap directions — those clamp the *argument*, this
 * clamps inside the lookup).
 */
export function phiLut(z: Fx): Fx {
  const zF = toF64(z);
  const zC = Math.min(Math.max(zF, LUT_Z_MIN_F64), -LUT_Z_MIN_F64);
  const idxF = (zC - LUT_Z_MIN_F64) * LUT_INV_STEP_F64;
  // `idx_f as usize` truncates toward zero; idxF >= 0 here so it is a floor.
  const i = Math.min(Math.trunc(idxF), LUT_N - 1);
  const t = idxF - i;

  const z0 = LUT_Z_MIN_F64 + i * LUT_STEP_F64;
  const z1 = z0 + LUT_STEP_F64;

  const f0 = PHI_LUT[i] as number;
  const f1 = PHI_LUT[i + 1] as number;
  // phi'(z) * h = -z * phi(z) * h
  const d0 = -z0 * f0 * LUT_STEP_F64;
  const d1 = -z1 * f1 * LUT_STEP_F64;

  // `.max(0.0)` before conversion, exactly as upstream.
  return fromF64(Math.max(hermite(f0, f1, d0, d1, t), 0.0));
}

/**
 * `cdf_lut(z)` — cubic Hermite lookup for the standard normal CDF.
 *
 * Mirrors `lut.rs::cdf_lut`. The two saturating branches return exact ZERO and
 * ONE rather than the table endpoints, which is observable at |z| >= 6.
 */
export function cdfLut(z: Fx): Fx {
  const zF = toF64(z);
  if (zF <= LUT_Z_MIN_F64) return ZERO;
  if (zF >= -LUT_Z_MIN_F64) return ONE;

  const idxF = (zF - LUT_Z_MIN_F64) * LUT_INV_STEP_F64;
  const i = Math.min(Math.trunc(idxF), LUT_N - 1);
  const t = idxF - i;

  const f0 = CDF_LUT[i] as number;
  const f1 = CDF_LUT[i + 1] as number;
  // Phi'(z) * h = phi(z) * h
  const d0 = (PHI_LUT[i] as number) * LUT_STEP_F64;
  const d1 = (PHI_LUT[i + 1] as number) * LUT_STEP_F64;

  return fromF64(hermite(f0, f1, d0, d1, t));
}

// ---------------------------------------------------------------------------
// Primitives — the erf path
// ---------------------------------------------------------------------------

/**
 * `exp_fixed(x)` — Taylor series with range reduction.
 *
 * Mirrors `pm_math.rs::exp_fixed`. The early-exit test is
 * `term > ZERO - NEWTON_EPSILON && term < NEWTON_EPSILON`, i.e. `|term| < 1e-13`.
 */
export function expFixed(x: Fx): Fx {
  if (lt(x, LIT.EXP_LOWER_BOUND)) return ZERO;
  if (gt(x, LIT.EXP_UPPER_BOUND)) err("MathOverflow");

  let k = 0;
  let r = x;
  while (gt(r, ONE) || lt(r, neg(ONE))) {
    r = div(r, TWO);
    k += 1;
    if (k > 30) err("MathOverflow");
  }

  let term = ONE;
  let sum = ONE;
  for (let n = 1; n <= 12; n++) {
    term = div(mul(term, r), fromInt(n));
    sum = add(sum, term);
    if (gt(term, neg(LIT.NEWTON_EPSILON)) && lt(term, LIT.NEWTON_EPSILON)) break;
  }

  for (let i = 0; i < k; i++) sum = mul(sum, sum);
  return sum;
}

/**
 * `sqrt_fixed(x)` — Newton's method with a bit-level initial guess.
 *
 * Mirrors `pm_math.rs::sqrt_fixed`. The guess and the convergence test are
 * reproduced exactly; changing either changes the result by ULPs.
 */
export function sqrtFixed(x: Fx): Fx {
  if (lt(x, ZERO)) err("MathOverflow");
  if (eq(x, ZERO)) return ZERO;

  let guess = (x >> 1n) + (1n << 47n);
  if (lte(guess, ZERO)) guess = ONE;

  for (let i = 0; i < 20; i++) {
    const next = div(add(guess, div(x, guess)), TWO);
    const diff = gt(next, guess) ? sub(next, guess) : sub(guess, next);
    if (lt(diff, LIT.NEWTON_EPSILON)) return next;
    guess = next;
  }
  return guess;
}

/**
 * `ln_fixed(x)` — `2*atanh((x-1)/(x+1))` after range reduction.
 *
 * Mirrors `pm_math.rs::ln_fixed`.
 */
export function lnFixed(x: Fx): Fx {
  if (lte(x, ZERO)) err("MathOverflow");

  let val = x;
  let k = 0;
  for (let i = 0; i < 50; i++) {
    if (lte(val, TWO)) break;
    val = div(val, TWO);
    k += 1;
  }
  for (let i = 0; i < 50; i++) {
    if (gte(val, HALF)) break;
    val = mul(val, TWO);
    k -= 1;
  }

  const t = div(sub(val, ONE), add(val, ONE));
  const t2 = mul(t, t);
  let sum = t;
  let power = t;
  for (let n = 3; n <= 21; n += 2) {
    power = mul(power, t2);
    sum = add(sum, div(power, fromInt(n)));
  }
  sum = mul(sum, TWO);

  return add(sum, mul(LIT.LN2, fromInt(k)));
}

/**
 * `erf_fixed(x)` — Abramowitz & Stegun 7.1.26, max error 1.5e-7.
 *
 * Mirrors `pm_math.rs::erf_fixed`.
 */
export function erfFixed(x: Fx): Fx {
  const isNeg = lt(x, ZERO);
  const ax = isNeg ? neg(x) : x;

  const p = LIT.ERF_P;
  const a1 = 71728153473386n; // 0.254829592
  const a2 = -80078712139858n; // -0.284496736
  const a3 = 400092399644181n; // 1.421413741
  const a4 = -409025932956868n; // -1.453152027
  const a5 = 298759068408339n; // 1.061405429

  const t = div(ONE, add(ONE, mul(p, ax)));
  const t2 = mul(t, t);
  const t3 = mul(t2, t);
  const t4 = mul(t3, t);
  const t5 = mul(t4, t);

  const poly = add(add(add(mul(a1, t), mul(a2, t2)), add(mul(a3, t3), mul(a4, t4))), mul(a5, t5));
  const expNeg = expFixed(neg(mul(ax, ax)));
  const result = sub(ONE, mul(poly, expNeg));
  return isNeg ? neg(result) : result;
}

/**
 * `phi_fixed(z)` — `(1/sqrt(2*pi)) * exp(-z^2/2)`, zero beyond |z| > 8.
 *
 * Mirrors `pm_math.rs::phi_fixed`.
 */
export function phiFixed(z: Fx): Fx {
  if (gt(z, LIT.TAIL_CUTOFF) || lt(z, neg(LIT.TAIL_CUTOFF))) return ZERO;
  const negHalfZ2 = neg(div(mul(z, z), TWO));
  const e = expFixed(negHalfZ2);
  return mul(LIT.INV_SQRT_2PI, e);
}

/**
 * `capital_phi_fixed(z)` — the standard normal CDF via `erf`.
 *
 * Mirrors `pm_math.rs::capital_phi_fixed`. Returns exact ZERO/ONE beyond ±8.
 */
export function capitalPhiFixed(z: Fx): Fx {
  if (lt(z, neg(LIT.TAIL_CUTOFF))) return ZERO;
  if (gt(z, LIT.TAIL_CUTOFF)) return ONE;
  const arg = div(z, LIT.SQRT_2);
  const erfVal = erfFixed(arg);
  return mul(HALF, add(ONE, erfVal));
}

/**
 * `capital_phi_inv_fixed(p)` — inverse CDF, Acklam + 2 Newton refinements.
 *
 * Mirrors `pm_math.rs::capital_phi_inv_fixed`.
 */
export function capitalPhiInvFixed(p: Fx): Fx {
  if (lt(p, LIT.PRICE_LOWER_BOUND) || gt(p, LIT.PRICE_UPPER_BOUND)) err("InvalidPrice");

  const pLow = LIT.ACKLAM_P_LOW;
  const pHigh = sub(ONE, pLow);

  let result: Fx;
  if (lt(p, pLow)) {
    const q = sqrtFixed(neg(mul(TWO, lnFixed(p))));
    result = acklamTail(q);
  } else if (gt(p, pHigh)) {
    const q = sqrtFixed(neg(mul(TWO, lnFixed(sub(ONE, p)))));
    result = neg(acklamTail(q));
  } else {
    const q = sub(p, HALF);
    const r = mul(q, q);
    result = acklamCentral(q, r);
  }

  for (let i = 0; i < 2; i++) {
    const phiR = phiFixed(result);
    if (lt(phiR, LIT.PHI_EPSILON)) break;
    const cdfR = capitalPhiFixed(result);
    result = sub(result, div(sub(cdfR, p), phiR));
  }
  return result;
}

// Acklam coefficients, as exact I80F48 bit patterns dumped from Rust
// (`.scratch/r6-coeffs.json`). Transcribing the decimal text and re-parsing it
// in TypeScript would be a second implementation of the decimal parser.
const A1 = -11173664380422731n; // -39.69683028665376
const A2 = 62190797908352216n; // 220.9460984245205
const A3 = -77666971051866516n; // -275.9285104469687
const A4 = 38944244984578263n; // 138.357751867269
const A5 = -8631373321505741n; // -30.66479806614716
const A6 = 705553136020111n; // 2.506628277459239
const B1 = -15333658640517513n; // -54.47609879822406
const B2 = 45482369666388922n; // 161.5858368580409
const B3 = -43825366729934478n; // -155.6989798598866
const B4 = 18802897707837176n; // 66.80131188771972
const B5 = -3738179530800147n; // -13.28068155288572
const C1 = -2191252858029n; // -0.007784894002430293
const C2 = -90746535518727n; // -0.3223964580411365
const C3 = -675753380152043n; // -2.400758277161838
const C4 = -717685907130179n; // -2.549732539343734
const C5 = 1231358487335794n; // 4.374664141464968
const C6 = 827019638602228n; // 2.938163982698783
const D1 = 2191197043402n; // 0.007784695709041462
const D2 = 90766427644942n; // 0.3224671290700398
const D3 = 688244074306755n; // 2.445134137142996
const D4 = 1056772090672675n; // 3.754408661907416

/** Mirrors `pm_math.rs::_acklam_central`. */
function acklamCentral(q: Fx, r: Fx): Fx {
  // (((((a1*r + a2)*r + a3)*r + a4)*r + a5)*r + a6) * q
  let n = add(mul(A1, r), A2);
  n = add(mul(n, r), A3);
  n = add(mul(n, r), A4);
  n = add(mul(n, r), A5);
  n = add(mul(n, r), A6);
  n = mul(n, q);

  // ((((b1*r + b2)*r + b3)*r + b4)*r + b5)*r + 1
  let d = add(mul(B1, r), B2);
  d = add(mul(d, r), B3);
  d = add(mul(d, r), B4);
  d = add(mul(d, r), B5);
  d = add(mul(d, r), ONE);

  return div(n, d);
}

/** Mirrors `pm_math.rs::_acklam_tail`. */
function acklamTail(q: Fx): Fx {
  // ((((c1*q + c2)*q + c3)*q + c4)*q + c5)*q + c6
  let n = add(mul(C1, q), C2);
  n = add(mul(n, q), C3);
  n = add(mul(n, q), C4);
  n = add(mul(n, q), C5);
  n = add(mul(n, q), C6);

  // (((d1*q + d2)*q + d3)*q + d4)*q + 1
  let d = add(mul(D1, q), D2);
  d = add(mul(d, q), D3);
  d = add(mul(d, q), D4);
  d = add(mul(d, q), ONE);

  return div(n, d);
}

// ---------------------------------------------------------------------------
// Pool functions
// ---------------------------------------------------------------------------

/**
 * `l_effective(l_zero, time_remaining_secs)` — `L_eff = L_0 * sqrt(T - t)`.
 *
 * Mirrors `pm_math.rs::l_effective`. A non-positive remaining time is an error,
 * not a zero.
 */
export function lEffective(lZero: Fx, timeRemainingSecs: bigint): Fx {
  if (timeRemainingSecs <= 0n) err("InvalidDuration");
  const t = fromInt(timeRemainingSecs);
  const sqrtT = sqrtFixed(t);
  return mul(lZero, sqrtT);
}

/**
 * `reserves_from_price(price, l_eff)` — the erf/`Phi_inv` path.
 *
 * Mirrors `pm_math.rs::reserves_from_price`. Used by accrual, never by the swap
 * hot path.
 */
export function reservesFromPrice(price: Fx, lEff: Fx): { x: Fx; y: Fx } {
  const u = capitalPhiInvFixed(price);
  const phiU = phiFixed(u);
  const up = mul(u, price);
  const x = mul(lEff, sub(add(up, phiU), u));
  const y = mul(lEff, add(up, phiU));
  return { x, y };
}

/**
 * `price_from_reserves(x, y, l_eff)` — `Phi((y - x) / L_eff)`, erf path.
 *
 * Mirrors `pm_math.rs::price_from_reserves`.
 */
export function priceFromReserves(x: Fx, y: Fx, lEff: Fx): Fx {
  const z = div(sub(y, x), lEff);
  return capitalPhiFixed(z);
}

/** Re-exported so callers can clamp without importing `fixed.js` directly. */
export { max, min };
