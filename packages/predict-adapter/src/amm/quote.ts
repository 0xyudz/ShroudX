/**
 * The top-level quote: accrual, then curve, then fee and unit conversion.
 *
 * This is the single entry point a caller should use. It composes the three
 * phases **in the order the on-chain handler performs them**, because the order
 * is observable:
 *
 *   1. `swap.rs` validates `amount_in > 0`, derives `fee_in`, and requires
 *      `swap_in > 0`. It does this BEFORE accrual, so a non-positive amount is
 *      rejected regardless of market state.
 *   2. `swap.rs` requires `!resolved` and `l_zero > 0`, then calls
 *      `accrue_first`. Accrual therefore sees the pre-swap reserves, and the
 *      swap trades against the ACCRUED reserves, not the stored ones.
 *   3. Only after accrual does the handler require `end_ts - now > 0`, so an
 *      expired market still accrues (releasing all reserves) and is then
 *      rejected.
 *
 * A quote engine that reorders these produces a different answer, so the
 * sequence below is deliberate and each guard names the line it mirrors.
 *
 * ## What this module does NOT do
 *
 * It does not sign, submit, route, split, or settle anything. It computes a
 * number from a market snapshot the caller supplies and returns it, or returns
 * a typed rejection. There is no RPC call, no wallet, no transaction, and no
 * state mutation. Nothing here invents market state.
 *
 * ## What "bit-exact" means here
 *
 * Every intermediate is an `I80F48` raw bit pattern. The reference vectors in
 * `__fixtures__/amm-reference-vectors.json` record the bit pattern of every
 * intermediate, not a decimal rendering, so agreement is exact rather than
 * approximate. Agreement with those vectors means agreement with a **native
 * execution of the pinned upstream Rust math** — not with the deployed BPF
 * program. See `docs/37_PREDICT_AMM_QUOTE_ENGINE_IMPLEMENTATION.md` §5 for the
 * precise evidence class and its limits.
 */
import {
  type AccrualResult,
  type MarketFixedState,
  applyAccrual,
  computeAccrual,
} from "./accrual.js";
import { type Fx, ZERO, div, eq, fromInt, lte } from "./fixed.js";
import { capitalPhiFixed, lEffective } from "./math.js";
import {
  type Direction,
  type SwapAmounts,
  type SwapRejection,
  applyFeesAndConvert,
  computeSwapOutput,
  feeOf,
  isUsdcIn,
} from "./swap.js";

/** The caller's request. The market snapshot is supplied, never fetched. */
export interface QuoteRequest {
  readonly market: MarketFixedState;
  /** Unix timestamp the quote is evaluated at. Supplied, never read from a clock. */
  readonly now: bigint;
  readonly direction: Direction;
  /** Gross input in raw base units. For USDC-in this includes the fee. */
  readonly amountInRaw: bigint;
}

/** A successful quote, carrying every intermediate so it can be audited. */
export interface QuoteSuccess {
  readonly ok: true;
  readonly direction: Direction;
  readonly amountInRaw: bigint;
  /** `L_eff = L_0 * sqrt(end_ts - now)` at the quote time. */
  readonly lEff: Fx;
  /** The accrual that was applied before the swap. */
  readonly accrual: AccrualResult;
  /** Reserves the swap actually traded against (post-accrual). */
  readonly accruedReserveYes: Fx;
  readonly accruedReserveNo: Fx;
  /** Fee and net trade amounts, in raw base units. */
  readonly feeInRaw: bigint;
  readonly swapInRaw: bigint;
  /** Curve result, in `I80F48` bits. */
  readonly xNew: Fx;
  readonly yNew: Fx;
  readonly priceNew: Fx;
  /** The gross curve output truncated to `u64`, and the net the user receives. */
  readonly outputU64: bigint;
  readonly feeOutRaw: bigint;
  readonly userReceivesRaw: bigint;
}

/** A rejected quote. `reason` is a typed code, never a formatted message. */
export interface QuoteRejection {
  readonly ok: false;
  readonly reason: SwapRejection;
  /**
   * The accrual that ran before the rejection, when one did.
   *
   * This field exists because guard ORDER is otherwise unobservable on the
   * rejection path. The shipped handler accrues BEFORE it checks expiry, so an
   * expired market still releases its reserves and then rejects. Without
   * carrying the accrual here, a port that checked expiry first would produce
   * an identical rejection and the difference could not be tested.
   *
   * It is `null` for rejections that happen before accrual runs (a zero amount,
   * a resolved market, zero liquidity), which is itself an assertion about
   * ordering.
   */
  readonly accrual: AccrualResult | null;
}

export type QuoteResult = QuoteSuccess | QuoteRejection;

function reject(reason: SwapRejection, accrual: AccrualResult | null = null): QuoteRejection {
  return { ok: false, reason, accrual };
}

/**
 * Compute a quote, or explain why the shipped program would reject the swap.
 *
 * The guards run in the shipped handler's order. That is observable in the
 * rejection cases: a zero amount on an expired market reports `ZERO_AMOUNT`,
 * not `MARKET_EXPIRED`, because `amount_in > 0` is checked first on-chain.
 */
export function quoteAmmSwap(request: QuoteRequest): QuoteResult {
  const { market, now, direction, amountInRaw } = request;

  // swap.rs:125 — `require!(amount_in > 0)`.
  if (amountInRaw <= 0n) return reject("ZERO_AMOUNT");

  // swap.rs:128-134 — fee on the USDC input, then `require!(swap_in > 0)`.
  // At a 2% rate with a floor, `fee_of(n) < n` for every n > 0, so this guard
  // cannot trip in practice. It is retained because the on-chain code has it
  // and a quote must agree on rejection, not merely on success.
  const feeInRaw = isUsdcIn(direction) ? feeOf(amountInRaw) : 0n;
  const swapInRaw = amountInRaw - feeInRaw;
  if (swapInRaw <= 0n) return reject("SWAP_IN_ZERO_AFTER_FEE");

  // swap.rs:143-144 — resolved and liquidity guards, before accrual.
  if (market.resolved) return reject("MARKET_RESOLVED");
  if (eq(market.lZero, ZERO)) return reject("ZERO_L_ZERO");

  // swap.rs:145 — accrue FIRST, against the stored reserves.
  const accrual = computeAccrual(market, now);
  const accrued = applyAccrual(market, accrual);

  // swap.rs:147-148 — expiry is checked AFTER accrual. The accrual is carried
  // on the rejection so the ordering is observable to a caller and to a test.
  if (lte(market.endTs - now, 0n)) return reject("MARKET_EXPIRED", accrual);

  // swap.rs:150 — `L_eff` from the unchanged `l_zero` and the remaining time.
  const lEff = lEffective(market.lZero, market.endTs - now);

  // swap.rs:152-159 — the curve, on the ACCRUED reserves.
  const curve = computeSwapOutput(
    accrued.reserveYes,
    accrued.reserveNo,
    lEff,
    fromInt(swapInRaw),
    direction,
  );

  // swap.rs:161-171 — truncate to u64, reject a zero output, apply the output
  // fee. `applyFeesAndConvert` recomputes `fee_in` from `amountInRaw` rather
  // than trusting the value above, so the two can never disagree.
  const amounts: SwapAmounts = applyFeesAndConvert(direction, amountInRaw, curve);
  if (amounts.outputU64 === 0n) return reject("ZERO_OUTPUT");

  return {
    ok: true,
    direction,
    amountInRaw,
    lEff,
    accrual,
    accruedReserveYes: accrued.reserveYes,
    accruedReserveNo: accrued.reserveNo,
    feeInRaw: amounts.feeInRaw,
    swapInRaw: amounts.swapInRaw,
    xNew: curve.xNew,
    yNew: curve.yNew,
    priceNew: curve.priceNew,
    outputU64: amounts.outputU64,
    feeOutRaw: amounts.feeOutRaw,
    userReceivesRaw: amounts.userReceivesRaw,
  };
}

/**
 * The marginal price implied by a pair of reserves: `P = Phi((y - x) / L_eff)`.
 *
 * Mirrors `pm_math.rs::price_from_reserves`, which uses the `erf` path. This is
 * the calibration function, not the swap hot path — the swap uses `cdfLut`.
 * The two differ by ~1e-9 and the difference is observable, so the choice is
 * made explicitly here rather than left to whichever helper is nearest.
 *
 * Named `impliedPriceFromReserves` rather than `priceFromReserves` because
 * `math.ts` already exports a function of that name with the same semantics;
 * re-exporting both from the barrel would be ambiguous. This one takes the same
 * arguments and delegates, so the two cannot drift.
 */
export function impliedPriceFromReserves(x: Fx, y: Fx, lEff: Fx): Fx {
  // `div` truncates toward zero, matching `I80F48`'s `Div`. Using the raw
  // bigint operator would give the same answer here, but routing through `div`
  // keeps the division semantics in one place and adds the zero-divisor guard.
  return capitalPhiFixed(div(y - x, lEff));
}
