/**
 * The pm-AMM swap curve: the two solvers, the six directions, and the fee.
 *
 * Ported line by line from `pm_math.rs::compute_swap_output` and
 * `instructions/swap.rs::handler` at
 * `sparkfun-labs/pm-amm@d5b407b6dbb83272e7dcd5b767270d5fd64786f1`.
 *
 * ## The two solvers have OPPOSITE comparison senses
 *
 * This is the single easiest thing to get wrong, and getting it wrong yields a
 * quote that looks plausible and is wrong:
 *
 *   - `findXFromY` solves for x given a target y. `x` is DECREASING in `u`, so
 *     it narrows with `if (xMid > xTarget) lo = mid; else hi = mid;`
 *   - `findYFromX` solves for y given a target x. `y` is INCREASING in `u`, so
 *     it narrows with `if (yMid < yTarget) lo = mid; else hi = mid;`
 *
 * Both use 6 bisections, then either 3 Newton steps (when `|u| < 3`) or 14 more
 * bisections. The Newton derivative differs too: `dy/du = L*Phi(u)` versus
 * `dx/du = L*(Phi(u) - 1)`.
 *
 * ## Two directions never call a solver
 *
 * `YesToUsdc` and `NoToUsdc` compute the new `z` directly, clamp it to ±5.9, and
 * evaluate `xyFromUFast` once. They do not search. A port that "helpfully" uses
 * the solver for all six directions will disagree on these two.
 *
 * ## The fee
 *
 * 2% (`SWAP_FEE_BPS = 200`) is taken on the USDC leg only, and where it is
 * taken depends on the direction:
 *
 *   - USDC in  (`UsdcToYes`, `UsdcToNo`): fee is skimmed off the INPUT, and only
 *     the net amount trades. `swap_in = amount_in - fee_in`.
 *   - USDC out (`YesToUsdc`, `NoToUsdc`): the curve produces a GROSS output and
 *     the fee is skimmed off that. The user receives `gross - fee_out`.
 *   - YES <-> NO: no USDC leg, no fee.
 *
 * `fee_of` is `floor(amount * 200 / 10000)` on `u128`, i.e. `floor(amount/50)`.
 * It is computed in `bigint` so no amount can overflow.
 */
import {
  type Fx,
  LIT,
  ONE,
  TWO,
  ZERO,
  add,
  div,
  gt,
  lt,
  max,
  min,
  mul,
  neg,
  sub,
  toU64AfterMaxZero,
} from "./fixed.js";
import { cdfLut, phiLut } from "./math.js";

/** The protocol trading fee in basis points (2%). */
export const SWAP_FEE_BPS = 200n;
const BPS_DENOMINATOR = 10_000n;

/** The six swap directions, named exactly as the API names them. */
export type Direction = "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc" | "yesToNo" | "noToYes";

/** Which token side an amount refers to. */
export type Side = "yes" | "no" | "usdc";

/** The (input, output) side pair for each direction. */
export const DIRECTION_SIDES: Readonly<Record<Direction, readonly [Side, Side]>> = {
  usdcToYes: ["usdc", "yes"],
  usdcToNo: ["usdc", "no"],
  yesToUsdc: ["yes", "usdc"],
  noToUsdc: ["no", "usdc"],
  yesToNo: ["yes", "no"],
  noToYes: ["no", "yes"],
};

export function isUsdcIn(d: Direction): boolean {
  return d === "usdcToYes" || d === "usdcToNo";
}
export function isUsdcOut(d: Direction): boolean {
  return d === "yesToUsdc" || d === "noToUsdc";
}

/**
 * `swap.rs::fee_of` — `floor(amount * 200 / 10000)`.
 *
 * The Rust computes this in `u128` and narrows back to `u64`. `bigint` has no
 * overflow, so the only thing that must be preserved is the floor.
 */
export function feeOf(amount: bigint): bigint {
  return (amount * SWAP_FEE_BPS) / BPS_DENOMINATOR;
}

/** Compute `(x, y)` from `u` and `L_eff` — mirrors `xy_from_u_fast`. */
export function xyFromUFast(u: Fx, lEff: Fx): { x: Fx; y: Fx } {
  const phiU = phiLut(u);
  const cdfU = cdfLut(u);
  // base = u * Phi(u) + phi(u)
  const base = add(mul(u, cdfU), phiU);
  // x = L * (base - u),  y = L * base
  const x = mul(lEff, sub(base, u));
  const y = mul(lEff, base);
  return { x, y };
}

/**
 * `find_x_from_y(y_target, l_eff)` — solve for x.
 *
 * Mirrors `pm_math.rs::find_x_from_y`. `x` is DECREASING in `u`, hence the
 * inverted comparison. The initial 6 bisections always run; the refinement is
 * Newton inside |u| < 3 and 14 further bisections outside it.
 */
export function findXFromY(yTarget: Fx, lEff: Fx): Fx {
  let lo: Fx = LIT.Z_SEARCH_MIN;
  let hi: Fx = LIT.Z_SEARCH_MAX;
  for (let i = 0; i < 6; i++) {
    const mid = div(add(lo, hi), TWO);
    const { y: yMid } = xyFromUFast(mid, lEff);
    if (lt(yMid, yTarget)) lo = mid;
    else hi = mid;
  }
  let u = div(add(lo, hi), TWO);

  if (gt(u, neg(LIT.NEWTON_SAFE_BOUND)) && lt(u, LIT.NEWTON_SAFE_BOUND)) {
    for (let i = 0; i < 3; i++) {
      const { y: yU } = xyFromUFast(u, lEff);
      const fPrime = mul(lEff, cdfLut(u));
      u = sub(u, div(sub(yU, yTarget), fPrime));
      u = max(min(u, LIT.Z_SEARCH_MAX), LIT.Z_SEARCH_MIN);
    }
  } else {
    for (let i = 0; i < 14; i++) {
      const mid = div(add(lo, hi), TWO);
      const { y: yMid } = xyFromUFast(mid, lEff);
      if (lt(yMid, yTarget)) lo = mid;
      else hi = mid;
    }
    u = div(add(lo, hi), TWO);
  }

  return xyFromUFast(u, lEff).x;
}

/**
 * `find_y_from_x(x_target, l_eff)` — solve for y.
 *
 * Mirrors `pm_math.rs::find_y_from_x`. `y` is INCREASING in `u`, hence the
 * opposite comparison from `findXFromY`.
 */
export function findYFromX(xTarget: Fx, lEff: Fx): Fx {
  let lo: Fx = LIT.Z_SEARCH_MIN;
  let hi: Fx = LIT.Z_SEARCH_MAX;
  for (let i = 0; i < 6; i++) {
    const mid = div(add(lo, hi), TWO);
    const { x: xMid } = xyFromUFast(mid, lEff);
    if (gt(xMid, xTarget)) lo = mid;
    else hi = mid;
  }
  let u = div(add(lo, hi), TWO);

  if (gt(u, neg(LIT.NEWTON_SAFE_BOUND)) && lt(u, LIT.NEWTON_SAFE_BOUND)) {
    for (let i = 0; i < 3; i++) {
      const { x: xU } = xyFromUFast(u, lEff);
      // dx/du = L * (Phi(u) - 1)
      const fPrime = mul(lEff, sub(cdfLut(u), ONE));
      u = sub(u, div(sub(xU, xTarget), fPrime));
      u = max(min(u, LIT.Z_SEARCH_MAX), LIT.Z_SEARCH_MIN);
    }
  } else {
    for (let i = 0; i < 14; i++) {
      const mid = div(add(lo, hi), TWO);
      const { x: xMid } = xyFromUFast(mid, lEff);
      if (gt(xMid, xTarget)) lo = mid;
      else hi = mid;
    }
    u = div(add(lo, hi), TWO);
  }

  return xyFromUFast(u, lEff).y;
}

/** The curve result, before any fee or unit conversion. */
export interface SwapCurveResult {
  readonly output: Fx;
  readonly xNew: Fx;
  readonly yNew: Fx;
  readonly priceNew: Fx;
}

/**
 * `compute_swap_output` — the curve, for all six directions.
 *
 * Mirrors `pm_math.rs::compute_swap_output`. `deltaIn` is the amount that
 * actually trades on the curve (net of any USDC-in fee).
 */
export function computeSwapOutput(
  x: Fx,
  y: Fx,
  lEff: Fx,
  deltaIn: Fx,
  direction: Direction,
): SwapCurveResult {
  let output: Fx;
  let xNew: Fx;
  let yNew: Fx;

  switch (direction) {
    case "usdcToYes": {
      const yn = add(y, deltaIn);
      const xn = findXFromY(yn, lEff);
      output = add(deltaIn, sub(x, xn));
      xNew = xn;
      yNew = yn;
      break;
    }
    case "usdcToNo": {
      const xn = add(x, deltaIn);
      const yn = findYFromX(xn, lEff);
      output = add(deltaIn, sub(y, yn));
      xNew = xn;
      yNew = yn;
      break;
    }
    case "yesToUsdc": {
      // new_z IS Phi_inv(P_new); use the LUT directly.
      const newZ = max(min(div(sub(sub(y, x), deltaIn), lEff), LIT.Z_CLAMP_HI), LIT.Z_CLAMP_LO);
      const xy = xyFromUFast(newZ, lEff);
      output = sub(y, xy.y);
      xNew = xy.x;
      yNew = xy.y;
      break;
    }
    case "noToUsdc": {
      const newZ = max(min(div(add(sub(y, x), deltaIn), lEff), LIT.Z_CLAMP_HI), LIT.Z_CLAMP_LO);
      const xy = xyFromUFast(newZ, lEff);
      output = sub(x, xy.x);
      xNew = xy.x;
      yNew = xy.y;
      break;
    }
    case "yesToNo": {
      const xn = add(x, deltaIn);
      const yn = findYFromX(xn, lEff);
      output = sub(y, yn);
      xNew = xn;
      yNew = yn;
      break;
    }
    case "noToYes": {
      const yn = add(y, deltaIn);
      const xn = findXFromY(yn, lEff);
      output = sub(x, xn);
      xNew = xn;
      yNew = yn;
      break;
    }
  }

  // Use the LUT CDF for the new price — mirrors the program.
  const zNew = div(sub(yNew, xNew), lEff);
  const priceNew = cdfLut(zNew);

  return { output, xNew, yNew, priceNew };
}

/**
 * The reason a swap would be rejected. Mirrors the handler's guards, in the
 * order the handler checks them.
 */
export type SwapRejection =
  | "ZERO_AMOUNT"
  | "SWAP_IN_ZERO_AFTER_FEE"
  | "MARKET_RESOLVED"
  | "ZERO_L_ZERO"
  | "MARKET_EXPIRED"
  | "ZERO_OUTPUT";

/**
 * The handler's post-curve arithmetic, for one direction.
 *
 * Mirrors `swap.rs::handler` after `compute_swap_output`:
 *   `output_u64 = result.output.max(0).to_num::<u64>()`
 *   `fee_out    = usdc_out ? fee_of(output_u64) : 0`
 *   `user_receives = output_u64 - fee_out` (saturating)
 *
 * Returns the exact base-unit numbers. `feeIn` and `swapIn` are also returned
 * because the caller must be able to show the user where their money went.
 */
export interface SwapAmounts {
  readonly feeInRaw: bigint;
  readonly swapInRaw: bigint;
  readonly outputU64: bigint;
  readonly feeOutRaw: bigint;
  readonly userReceivesRaw: bigint;
}

/**
 * Apply the fee and unit conversion to a curve result.
 *
 * `amountIn` is the raw base-unit input the user specified; `feeIn` is derived
 * from it (not passed in) so the two can never disagree.
 */
export function applyFeesAndConvert(
  direction: Direction,
  amountIn: bigint,
  curve: SwapCurveResult,
): SwapAmounts {
  const feeInRaw = isUsdcIn(direction) ? feeOf(amountIn) : 0n;
  const swapInRaw = amountIn - feeInRaw;
  const outputU64 = toU64AfterMaxZero(curve.output);
  const feeOutRaw = isUsdcOut(direction) ? feeOf(outputU64) : 0n;
  // `saturating_sub` — fee can never exceed output, but mirror the guard.
  const userReceivesRaw = outputU64 > feeOutRaw ? outputU64 - feeOutRaw : 0n;
  return { feeInRaw, swapInRaw, outputU64, feeOutRaw, userReceivesRaw };
}

/** Re-export the zero constant so callers can compare without importing fixed. */
export { ZERO };
