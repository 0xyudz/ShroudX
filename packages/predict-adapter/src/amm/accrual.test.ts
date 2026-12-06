/**
 * Conformance tests for time accrual (`dC_t`), tested directly rather than
 * through `quoteAmmSwap`.
 *
 * ## Why a direct suite is required
 *
 * `quoteAmmSwap` rejects a resolved market BEFORE it accrues, so the
 * `market.resolved` no-op guard inside `computeAccrual` is unreachable through
 * the quote path. The same is true of the `totalLpShares == 0` guard. A mutation
 * harness proved this: deleting either guard left the whole quote suite green,
 * because no fixture can reach it.
 *
 * Leaving those guards untested would be dishonest — they are production code
 * whose deletion would silently change behaviour for any caller that accrues
 * outside the swap path. So they are tested here, directly, with hand-built
 * states. These states are **test fixtures**, not synthetic market data: each is
 * a minimal object constructed to reach one guard, and none is presented as a
 * realistic market.
 *
 * ## What is asserted
 *
 * The no-op conditions, the clamp of `now` to `end_ts`, the full-release edge
 * case at expiry, and the invariant that accrual never increases a reserve.
 */
import { describe, expect, it } from "vitest";

import {
  type AccrualResult,
  type MarketFixedState,
  applyAccrual,
  computeAccrual,
  isExpired,
} from "./accrual.js";
import { ZERO, fromInt, gt, lt } from "./fixed.js";
import { lEffective, reservesFromPrice } from "./math.js";

/**
 * A minimal market snapshot for guard testing. Not a realistic market — every
 * field is chosen to reach one specific branch.
 */
function market(overrides: Partial<MarketFixedState> = {}): MarketFixedState {
  return {
    endTs: 1_000_000n,
    lastAccrualTs: 500_000n,
    lZero: fromInt(1_000_000),
    reserveYes: fromInt(400_000),
    reserveNo: fromInt(600_000),
    totalLpShares: fromInt(1_000_000),
    cumYesPerShare: ZERO,
    cumNoPerShare: ZERO,
    resolved: false,
    ...overrides,
  };
}

/** A realistic, internally consistent live market at a mid-life timestamp. */
function liveMarket(): { market: MarketFixedState; now: bigint } {
  const l0 = fromInt(1_000_000_000);
  const duration = 604_800n;
  const endTs = 86_400n + duration;
  const lastAccrualTs = 86_400n;
  const now = 86_400n + duration / 2n;
  // Reserves built at the OLD L_eff, so the state is self-consistent.
  const lEffOld = lEffective(l0, endTs - lastAccrualTs);
  const { x, y } = reservesFromPrice(fromInt(1) / 2n, lEffOld);
  return {
    market: {
      endTs,
      lastAccrualTs,
      lZero: l0,
      reserveYes: x,
      reserveNo: y,
      totalLpShares: fromInt(1_000_000_000),
      cumYesPerShare: ZERO,
      cumNoPerShare: ZERO,
      resolved: false,
    },
    now,
  };
}

describe("computeAccrual no-op guards", () => {
  it("is a no-op for a resolved market", () => {
    // Unreachable through quoteAmmSwap (which rejects resolved markets first), so
    // this is the only place the guard is exercised. Deleting it here would
    // leave the quote suite green — see the module docblock.
    const m = market({ resolved: true });
    const r = computeAccrual(m, 750_000n);
    expect(r.isNoop).toBe(true);
    expect(r.yesReleased).toBe(ZERO);
    expect(r.noReleased).toBe(ZERO);
    expect(r.newReserveYes).toBe(m.reserveYes);
    expect(r.newReserveNo).toBe(m.reserveNo);
    expect(r.newLastAccrualTs).toBe(m.lastAccrualTs);
  });

  it("is a no-op when there are no LP shares", () => {
    const m = market({ totalLpShares: ZERO });
    const r = computeAccrual(m, 750_000n);
    expect(r.isNoop).toBe(true);
    expect(r.newReserveYes).toBe(m.reserveYes);
    expect(r.newLastAccrualTs).toBe(m.lastAccrualTs);
  });

  it("is a no-op when L_0 is zero", () => {
    const m = market({ lZero: ZERO });
    const r = computeAccrual(m, 750_000n);
    expect(r.isNoop).toBe(true);
    expect(r.newReserveYes).toBe(m.reserveYes);
  });

  it("is a no-op when no time has elapsed since the last accrual", () => {
    const m = market();
    const r = computeAccrual(m, m.lastAccrualTs);
    expect(r.isNoop).toBe(true);
    expect(r.newLastAccrualTs).toBe(m.lastAccrualTs);
  });

  it("is a no-op when now is BEFORE the last accrual (dt < 0)", () => {
    // A clock going backwards must not produce a negative release. The shipped
    // code returns a no-op rather than accruing in reverse.
    const m = market();
    const r = computeAccrual(m, m.lastAccrualTs - 1n);
    expect(r.isNoop).toBe(true);
    expect(r.yesReleased).toBe(ZERO);
  });

  it("a no-op reports the market's own values rather than zeros", () => {
    // A no-op must be safe to apply: `applyAccrual` must not zero anything.
    const m = market({ resolved: true });
    const r = computeAccrual(m, 750_000n);
    const applied = applyAccrual(m, r);
    expect(applied.reserveYes).toBe(m.reserveYes);
    expect(applied.reserveNo).toBe(m.reserveNo);
    expect(applied.lastAccrualTs).toBe(m.lastAccrualTs);
  });
});

describe("computeAccrual on a live market", () => {
  it("releases reserves and advances the accrual timestamp", () => {
    const { market: m, now } = liveMarket();
    const r = computeAccrual(m, now);
    expect(r.isNoop).toBe(false);
    expect(r.newLastAccrualTs).toBe(now);
    // L_eff shrank, so both reserves shrink.
    expect(lt(r.newReserveYes, m.reserveYes)).toBe(true);
    expect(lt(r.newReserveNo, m.reserveNo)).toBe(true);
    expect(gt(r.yesReleased, ZERO)).toBe(true);
    expect(gt(r.noReleased, ZERO)).toBe(true);
  });

  it("the released amount is exactly old minus new", () => {
    const { market: m, now } = liveMarket();
    const r = computeAccrual(m, now);
    expect(r.yesReleased).toBe(m.reserveYes - r.newReserveYes);
    expect(r.noReleased).toBe(m.reserveNo - r.newReserveNo);
  });

  it("accrual never increases either reserve, at any timestamp", () => {
    const { market: m } = liveMarket();
    for (let t = m.lastAccrualTs; t <= m.endTs; t += 43_200n) {
      const r = computeAccrual(m, t);
      expect(r.newReserveYes).toBeLessThanOrEqual(m.reserveYes);
      expect(r.newReserveNo).toBeLessThanOrEqual(m.reserveNo);
    }
  });

  it("clamps now to end_ts and releases everything at expiry", () => {
    // Asking to accrue AFTER expiry must behave as if accruing AT expiry: all
    // remaining liquidity is released and the reserves go to zero. Accruing
    // past expiry would otherwise compute a negative remaining time.
    const { market: m } = liveMarket();
    const atExpiry = computeAccrual(m, m.endTs);
    const pastExpiry = computeAccrual(m, m.endTs + 10_000n);
    expect(atExpiry.isNoop).toBe(false);
    expect(atExpiry.newReserveYes).toBe(ZERO);
    expect(atExpiry.newReserveNo).toBe(ZERO);
    expect(atExpiry.yesReleased).toBe(m.reserveYes);
    expect(atExpiry.noReleased).toBe(m.reserveNo);
    expect(atExpiry.newLastAccrualTs).toBe(m.endTs);
    // Clamping means both calls agree exactly.
    expect(pastExpiry).toEqual(atExpiry);
  });

  it("accumulates per-share entitlements rather than overwriting them", () => {
    // A market that already has cum_*_per_share from an earlier accrual must
    // ADD to it. Overwriting would erase LPs' earlier entitlements.
    const { market: m, now } = liveMarket();
    const prior = computeAccrual(m, now);
    const carried = {
      ...m,
      lastAccrualTs: prior.newLastAccrualTs,
      reserveYes: prior.newReserveYes,
      reserveNo: prior.newReserveNo,
      cumYesPerShare: prior.newCumYesPerShare,
      cumNoPerShare: prior.newCumNoPerShare,
    };
    const later = computeAccrual(carried, now + 86_400n);
    // The second accrual adds to the first, so the running total is strictly
    // greater than the first step alone.
    expect(later.newCumYesPerShare).toBeGreaterThan(prior.newCumYesPerShare);
    expect(later.newCumNoPerShare).toBeGreaterThan(prior.newCumNoPerShare);

    // And the increment is exactly the second step's own release, proving it is
    // an accumulation rather than a recomputation from scratch.
    const secondStep = computeAccrual(
      { ...carried, cumYesPerShare: ZERO, cumNoPerShare: ZERO },
      now + 86_400n,
    );
    expect(later.newCumYesPerShare).toBe(prior.newCumYesPerShare + secondStep.newCumYesPerShare);
    expect(later.newCumNoPerShare).toBe(prior.newCumNoPerShare + secondStep.newCumNoPerShare);
  });
});

describe("applyAccrual", () => {
  it("updates exactly the five accrual fields and nothing else", () => {
    const { market: m, now } = liveMarket();
    const r: AccrualResult = computeAccrual(m, now);
    const applied = applyAccrual(m, r);
    expect(applied.reserveYes).toBe(r.newReserveYes);
    expect(applied.reserveNo).toBe(r.newReserveNo);
    expect(applied.cumYesPerShare).toBe(r.newCumYesPerShare);
    expect(applied.cumNoPerShare).toBe(r.newCumNoPerShare);
    expect(applied.lastAccrualTs).toBe(r.newLastAccrualTs);
    // Untouched fields.
    expect(applied.endTs).toBe(m.endTs);
    expect(applied.lZero).toBe(m.lZero);
    expect(applied.totalLpShares).toBe(m.totalLpShares);
    expect(applied.resolved).toBe(m.resolved);
  });

  it("does not mutate its input", () => {
    const { market: m, now } = liveMarket();
    const snapshot = { ...m };
    applyAccrual(m, computeAccrual(m, now));
    expect(m).toEqual(snapshot);
  });
});

describe("isExpired", () => {
  it("is true at and after end_ts, false before", () => {
    const m = market({ endTs: 1_000n });
    expect(isExpired(m, 999n)).toBe(false);
    expect(isExpired(m, 1_000n)).toBe(true);
    expect(isExpired(m, 1_001n)).toBe(true);
  });
});
