/**
 * Time accrual: how reserves shrink as expiry approaches.
 *
 * Ported line by line from `accrual.rs::compute_accrual` at
 * `sparkfun-labs/pm-amm@d5b407b6dbb83272e7dcd5b767270d5fd64786f1`.
 *
 * ## Why a quote cannot skip this
 *
 * `L_eff = L_0 * sqrt(T - t)` decreases with time. At a constant price the
 * reserves scale with `L_eff`, so the same input trades against a smaller pool
 * later in the market's life. A quote computed from the stored reserves without
 * first accruing them to `now` is wrong by an amount that grows with the gap
 * between `last_accrual_ts` and `now`. This is exactly what the SDK's
 * `estimateSwapOutput` cannot do (R3-05), and why it is not a substitute.
 *
 * ## The five no-op conditions, in order
 *
 * `compute_accrual` returns a no-op when the market is resolved, has no LP
 * shares, has no `L_0`, or when `dt <= 0` after clamping `now` to `end_ts`. A
 * port that reorders these can divide by zero or accrue a resolved market.
 *
 * ## The expiry branch
 *
 * When `t_rem_new <= 0` the market has expired: ALL remaining reserves are
 * released to LPs and the new reserves are zero. The handler then rejects the
 * swap because `end_ts - now <= 0`, but the accrual still happens first, so a
 * quote must model it to report the same intermediate state.
 */
import { type Fx, LIT, ZERO, add, div, eq, gt, lte, max, min, sub } from "./fixed.js";
import { lEffective, priceFromReserves, reservesFromPrice } from "./math.js";

/** The market state the accrual function reads. All fixed-point values are raw bits. */
export interface MarketFixedState {
  readonly endTs: bigint;
  readonly lastAccrualTs: bigint;
  readonly lZero: Fx;
  readonly reserveYes: Fx;
  readonly reserveNo: Fx;
  readonly totalLpShares: Fx;
  readonly cumYesPerShare: Fx;
  readonly cumNoPerShare: Fx;
  readonly resolved: boolean;
}

/** The result of an accrual computation. */
export interface AccrualResult {
  readonly isNoop: boolean;
  readonly yesReleased: Fx;
  readonly noReleased: Fx;
  readonly newReserveYes: Fx;
  readonly newReserveNo: Fx;
  readonly newCumYesPerShare: Fx;
  readonly newCumNoPerShare: Fx;
  readonly newLastAccrualTs: bigint;
}

function noop(market: MarketFixedState): AccrualResult {
  return {
    isNoop: true,
    yesReleased: ZERO,
    noReleased: ZERO,
    newReserveYes: market.reserveYes,
    newReserveNo: market.reserveNo,
    newCumYesPerShare: market.cumYesPerShare,
    newCumNoPerShare: market.cumNoPerShare,
    newLastAccrualTs: market.lastAccrualTs,
  };
}

/**
 * `compute_accrual(market, now)`.
 *
 * Mirrors `accrual.rs::compute_accrual` exactly, including the order of the
 * early returns.
 */
export function computeAccrual(market: MarketFixedState, now: bigint): AccrualResult {
  if (market.resolved) return noop(market);
  if (eq(market.totalLpShares, ZERO)) return noop(market);
  if (eq(market.lZero, ZERO)) return noop(market);

  // Clamp now to end_ts: cannot accrue past expiration.
  const clampedNow = now < market.endTs ? now : market.endTs;

  const dt = clampedNow - market.lastAccrualTs;
  if (dt <= 0n) return noop(market);

  const tRemOld = market.endTs - market.lastAccrualTs;
  const tRemNew = market.endTs - clampedNow;

  // Edge case: at expiration, all remaining liquidity is released.
  if (tRemNew <= 0n) {
    const xOld = market.reserveYes;
    const yOld = market.reserveNo;
    const yesPerShare = div(xOld, market.totalLpShares);
    const noPerShare = div(yOld, market.totalLpShares);
    return {
      isNoop: false,
      yesReleased: xOld,
      noReleased: yOld,
      newReserveYes: ZERO,
      newReserveNo: ZERO,
      newCumYesPerShare: add(market.cumYesPerShare, yesPerShare),
      newCumNoPerShare: add(market.cumNoPerShare, noPerShare),
      newLastAccrualTs: clampedNow,
    };
  }

  const lEffOld = lEffective(market.lZero, tRemOld);
  const lEffNew = lEffective(market.lZero, tRemNew);

  const xOld = market.reserveYes;
  const yOld = market.reserveNo;
  const rawPrice = priceFromReserves(xOld, yOld, lEffOld);

  // Clamp the price into the range Phi_inv accepts.
  const price = max(min(rawPrice, LIT.PRICE_UPPER_BOUND), LIT.PRICE_LOWER_BOUND);

  const { x: xNew, y: yNew } = reservesFromPrice(price, lEffNew);

  // Released amounts are always >= 0 because L_eff decreased, but the program
  // clamps anyway; reproduce the clamp rather than assume it is redundant.
  const yesReleased = max(sub(xOld, xNew), ZERO);
  const noReleased = max(sub(yOld, yNew), ZERO);

  const yesPerShare = div(yesReleased, market.totalLpShares);
  const noPerShare = div(noReleased, market.totalLpShares);

  return {
    isNoop: false,
    yesReleased,
    noReleased,
    newReserveYes: xNew,
    newReserveNo: yNew,
    newCumYesPerShare: add(market.cumYesPerShare, yesPerShare),
    newCumNoPerShare: add(market.cumNoPerShare, noPerShare),
    newLastAccrualTs: clampedNow,
  };
}

/**
 * Apply an accrual result to the state, mirroring `accrual.rs::apply_accrual`.
 *
 * The only fields a quote cares about are the reserves and the accrual
 * timestamp, but the cumulative per-share fields are carried so the result can
 * be compared field by field against the reference generator.
 */
export function applyAccrual(market: MarketFixedState, result: AccrualResult): MarketFixedState {
  return {
    ...market,
    reserveYes: result.newReserveYes,
    reserveNo: result.newReserveNo,
    cumYesPerShare: result.newCumYesPerShare,
    cumNoPerShare: result.newCumNoPerShare,
    lastAccrualTs: result.newLastAccrualTs,
  };
}

/** True when the market has no time left at `now`. */
export function isExpired(market: MarketFixedState, now: bigint): boolean {
  return lte(market.endTs - now, 0n);
}

/** Re-exported for callers that need to compare against a strict positivity test. */
export { gt };
