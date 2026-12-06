/**
 * Conformance tests for the quote engine, driven entirely by committed fixtures.
 *
 * ## Where the expected values come from
 *
 * `__fixtures__/amm-reference-vectors.json` and
 * `__fixtures__/amm-rejection-vectors.json` are **test fixtures**, not inputs to
 * the implementation. They were produced by executing the pinned upstream Rust
 * (`sparkfun-labs/pm-amm@d5b407b6dbb83272e7dcd5b767270d5fd64786f1`, `fixed`
 * 1.28.0) via `.scratch/r5-harness/pm_core/src/bin/gen_vectors.rs` and
 * `gen_rejects.rs`. Every expected value is a raw `I80F48` bit pattern or an
 * exact integer, so agreement is bit-exact rather than approximate.
 *
 * No expected value in this file was produced by the TypeScript engine under
 * test. That would make the suite a tautology: it would pass for any
 * implementation, including a wrong one.
 *
 * ## What the fixtures cover
 *
 *   - 960 `deterministic`: 6 directions x 9 amounts x 4 price/liquidity states
 *     x 5 accrual ages, market live.
 *   - 180 `deterministic-accrual`: markets with stale `last_accrual_ts`, where
 *     accrual releases reserves before the swap.
 *   - 54 `deterministic-fee-boundary`: amounts at and around the 50-raw-unit
 *     point where the 2% fee floor starts to bite.
 *   - 120 `random`: seeded pseudo-random states (seed recorded in the fixture).
 *   - 8 rejection cases with an explicit `expected_reason`, including two that
 *     MUST succeed (so a port that rejects everything cannot pass).
 *
 * ## What this does NOT prove
 *
 * Agreement with a native execution of the pinned source is not agreement with
 * the deployed BPF program, which has a different bytecode hash. There is no
 * simulation, no transaction, no signature. See
 * `docs/37_PREDICT_AMM_QUOTE_ENGINE_IMPLEMENTATION.md` §5.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { Direction } from "./swap.js";
import { quoteAmmSwap } from "./quote.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__");

interface ReferenceVector {
  readonly id: string;
  readonly family: string;
  readonly direction: Direction;
  readonly end_ts: number;
  readonly now: number;
  readonly last_accrual_ts: number;
  readonly amount_in_raw: number;
  readonly l_zero_bits: string;
  readonly reserve_yes_bits: string;
  readonly reserve_no_bits: string;
  readonly total_lp_shares_bits: string;
  readonly resolved: boolean;
  readonly expected: Record<string, unknown>;
}

interface RejectionVector {
  readonly label: string;
  readonly direction: Direction;
  readonly end_ts: number;
  readonly now: number;
  readonly last_accrual_ts: number;
  readonly amount_in_raw: number;
  readonly l_zero_bits: string;
  readonly reserve_yes_bits: string;
  readonly reserve_no_bits: string;
  readonly total_lp_shares_bits: string;
  readonly resolved: boolean;
  readonly expected_reason: string | null;
}

interface ReferenceFixture {
  readonly provenance: {
    readonly repository: string;
    readonly commit: string;
    readonly fixed: string;
    readonly generator: string;
    readonly note: string;
  };
  readonly deterministic: ReferenceVector[];
  readonly random: ReferenceVector[];
  readonly random_seed: string;
  readonly deterministic_count: number;
  readonly random_count: number;
  readonly lut: unknown[];
  readonly arith: unknown[];
}

const reference = JSON.parse(
  readFileSync(join(FIXTURES, "amm-reference-vectors.json"), "utf8"),
) as ReferenceFixture;

const rejections = JSON.parse(
  readFileSync(join(FIXTURES, "amm-rejection-vectors.json"), "utf8"),
) as RejectionVector[];

/** Build a quote request from a fixture row. Nothing is invented here. */
function requestFrom(v: {
  readonly end_ts: number;
  readonly now: number;
  readonly last_accrual_ts: number;
  readonly amount_in_raw: number;
  readonly l_zero_bits: string;
  readonly reserve_yes_bits: string;
  readonly reserve_no_bits: string;
  readonly total_lp_shares_bits: string;
  readonly resolved: boolean;
  readonly direction: Direction;
}) {
  return {
    market: {
      endTs: BigInt(v.end_ts),
      lastAccrualTs: BigInt(v.last_accrual_ts),
      lZero: BigInt(v.l_zero_bits),
      reserveYes: BigInt(v.reserve_yes_bits),
      reserveNo: BigInt(v.reserve_no_bits),
      totalLpShares: BigInt(v.total_lp_shares_bits),
      cumYesPerShare: 0n,
      cumNoPerShare: 0n,
      resolved: v.resolved,
    },
    now: BigInt(v.now),
    direction: v.direction,
    amountInRaw: BigInt(v.amount_in_raw),
  };
}

/**
 * Compare a successful quote against the fixture's expected record.
 *
 * The mapping is explicit rather than reflective: each fixture key is paired
 * with the field it constrains, so a renamed or dropped field is a compile
 * error rather than a silently skipped assertion.
 */
function compareToExpected(
  result: Extract<ReturnType<typeof quoteAmmSwap>, { ok: true }>,
  expected: Record<string, unknown>,
): string[] {
  const problems: string[] = [];
  const check = (key: string, actual: bigint | boolean | string) => {
    if (!(key in expected)) {
      problems.push(`fixture is missing expected.${key}`);
      return;
    }
    const want = expected[key];
    const a = typeof actual === "bigint" ? actual.toString() : String(actual);
    const w = typeof want === "boolean" ? String(want) : String(want);
    if (a !== w) problems.push(`${key}: got ${a}, want ${w}`);
  };

  check("l_eff_bits", result.lEff);
  check("accrual_is_noop", result.accrual.isNoop);
  check("accrued_reserve_yes_bits", result.accruedReserveYes);
  check("accrued_reserve_no_bits", result.accruedReserveNo);
  check("accrual_yes_released_bits", result.accrual.yesReleased);
  check("accrual_no_released_bits", result.accrual.noReleased);
  check("accrual_last_ts", result.accrual.newLastAccrualTs);
  check("fee_in_raw", result.feeInRaw);
  check("swap_in_raw", result.swapInRaw);
  check("output_u64", result.outputU64);
  check("x_new_bits", result.xNew);
  check("y_new_bits", result.yNew);
  check("price_new_bits", result.priceNew);
  check("fee_out_raw", result.feeOutRaw);
  check("user_receives_raw", result.userReceivesRaw);
  return problems;
}

// ---------------------------------------------------------------------------
// The full reference suite
// ---------------------------------------------------------------------------

const ALL_QUOTES: ReferenceVector[] = [...reference.deterministic, ...reference.random];

describe("quote engine reference suite", () => {
  it("the fixture is the pinned one and is internally consistent", () => {
    // Guards against the fixture being regenerated against a different source
    // pin, or being edited by hand.
    expect(reference.provenance.repository).toBe("sparkfun-labs/pm-amm");
    expect(reference.provenance.commit).toBe("d5b407b6dbb83272e7dcd5b767270d5fd64786f1");
    expect(reference.provenance.fixed).toBe("1.28.0");
    expect(reference.provenance.generator).toContain("gen_vectors.rs");
    expect(reference.provenance.note).toContain("Not BPF");
    expect(ALL_QUOTES.length).toBe(1314);
    expect(reference.deterministic_count).toBe(1194);
    expect(reference.random_count).toBe(120);
    const families = new Map<string, number>();
    for (const v of reference.deterministic) {
      families.set(v.family, (families.get(v.family) ?? 0) + 1);
    }
    expect(Object.fromEntries(families)).toEqual({
      deterministic: 960,
      "deterministic-accrual": 180,
      "deterministic-fee-boundary": 54,
    });
    expect(reference.random.length).toBe(120);
    // The random family is seeded, so it is reproducible rather than arbitrary.
    expect(reference.random_seed).toBe("6001137004157622273");
    // Every quote vector must be for a live market; otherwise it would be
    // rejected and the expected record would be meaningless.
    for (const v of ALL_QUOTES) {
      expect(v.end_ts - v.now, `${v.id} must have a live market`).toBeGreaterThan(0);
    }
    // All six directions are represented.
    expect(new Set(ALL_QUOTES.map((v) => v.direction)).size).toBe(6);
  });

  it("every quote succeeds and is bit-exact", () => {
    const failures: string[] = [];
    for (const v of ALL_QUOTES) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) {
        failures.push(`${v.id}: rejected ${result.reason}`);
        continue;
      }
      const problems = compareToExpected(result, v.expected);
      if (problems.length > 0) {
        failures.push(`${v.id} (${v.family}/${v.direction}): ${problems.join("; ")}`);
      }
    }
    // Report a bounded sample so a systematic break is readable.
    expect(failures.slice(0, 10)).toEqual([]);
    expect(failures).toHaveLength(0);
  });

  it("covers all six directions with bit-exact agreement", () => {
    // Per-direction sub-suites, so a defect confined to one direction (the two
    // solver-based directions are the risky ones) is named directly.
    const directions: Direction[] = [
      "usdcToYes",
      "usdcToNo",
      "yesToUsdc",
      "noToUsdc",
      "yesToNo",
      "noToYes",
    ];
    for (const direction of directions) {
      const subset = ALL_QUOTES.filter((v) => v.direction === direction);
      expect(subset.length, `${direction} has vectors`).toBeGreaterThan(0);
      const failures: string[] = [];
      for (const v of subset) {
        const result = quoteAmmSwap(requestFrom(v));
        if (!result.ok) {
          failures.push(`${v.id}: rejected ${result.reason}`);
          continue;
        }
        const problems = compareToExpected(result, v.expected);
        if (problems.length > 0) failures.push(`${v.id}: ${problems.join("; ")}`);
      }
      expect(failures.slice(0, 5), direction).toEqual([]);
      expect(failures, direction).toHaveLength(0);
    }
  });

  it("the solver-based directions are exercised, not just the LUT directions", () => {
    // YesToNo / NoToYes go through find_x_from_y / find_y_from_x rather than
    // the LUT fast path. If the fixture ever stopped covering them, the suite
    // would still pass while missing the riskiest code.
    for (const direction of ["yesToNo", "noToYes"] as const) {
      const subset = ALL_QUOTES.filter((v) => v.direction === direction);
      expect(subset.length, `${direction} vectors`).toBeGreaterThan(100);
    }
  });

  it("accrual-active vectors actually release reserves", () => {
    // A fixture where every accrual were a no-op would not test accrual at all.
    // At least some vectors must report a non-noop accrual and positive release.
    const accrualVectors = ALL_QUOTES.filter((v) => v.family === "deterministic-accrual");
    expect(accrualVectors.length).toBe(180);
    let nonNoop = 0;
    let released = 0;
    for (const v of accrualVectors) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) continue;
      if (!result.accrual.isNoop) nonNoop++;
      if (result.accrual.yesReleased > 0n || result.accrual.noReleased > 0n) released++;
    }
    expect(nonNoop).toBeGreaterThan(0);
    expect(released).toBeGreaterThan(0);
  });

  it("fee-boundary vectors straddle the 2% floor", () => {
    // The floor is floor(amount * 200 / 10000), which is zero below 50 and
    // starts biting at 50. The fixture's amounts are 49..151 precisely so the
    // boundary is covered; assert the fixture still does that.
    const feeVectors = ALL_QUOTES.filter((v) => v.family === "deterministic-fee-boundary");
    expect(feeVectors.length).toBe(54);
    const amounts = new Set(feeVectors.map((v) => v.amount_in_raw));
    for (const a of [49, 50, 51, 99, 100, 101, 149, 150, 151]) {
      expect(amounts.has(a), `amount ${a} is covered`).toBe(true);
    }
    // And the fee really is zero at 49 and nonzero at 50 for a USDC-in swap.
    const at49 = feeVectors.find((v) => v.amount_in_raw === 49 && v.direction === "usdcToYes");
    const at50 = feeVectors.find((v) => v.amount_in_raw === 50 && v.direction === "usdcToYes");
    expect(at49?.expected["fee_in_raw"]).toBe(0);
    expect(at50?.expected["fee_in_raw"]).toBe(1);
  });

  it("no two vectors are duplicates", () => {
    // A fixture with repeated rows would inflate the count without adding
    // coverage, which is exactly the kind of thing that makes a suite look
    // stronger than it is.
    expect(new Set(ALL_QUOTES.map((v) => v.id)).size).toBe(ALL_QUOTES.length);
  });
});

// ---------------------------------------------------------------------------
// Rejection cases
// ---------------------------------------------------------------------------

describe("rejection vectors", () => {
  it("the fixture has both rejections and successes", () => {
    expect(rejections).toHaveLength(8);
    const successes = rejections.filter((r) => r.expected_reason === null);
    expect(successes.length).toBe(2);
    // The reasons must be a spread, not eight copies of one guard.
    const reasons = new Set(rejections.map((r) => r.expected_reason).filter((r) => r !== null));
    expect(reasons.size).toBeGreaterThanOrEqual(4);
  });

  it("each case matches its expected outcome and reason", () => {
    const failures: string[] = [];
    for (const c of rejections) {
      const result = quoteAmmSwap(requestFrom(c));
      if (c.expected_reason === null) {
        if (!result.ok) failures.push(`${c.label}: over-rejected with ${result.reason}`);
        continue;
      }
      if (result.ok) {
        failures.push(`${c.label}: accepted, expected ${c.expected_reason}`);
      } else if (result.reason !== c.expected_reason) {
        failures.push(`${c.label}: rejected with ${result.reason}, expected ${c.expected_reason}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("a zero amount is reported before the market state is examined", () => {
    // Guard order is observable. The zero-amount case runs on an expired market
    // and must still say ZERO_AMOUNT, because `amount_in > 0` is the first
    // require! in the shipped handler.
    const zero = rejections.find((r) => r.expected_reason === "ZERO_AMOUNT");
    expect(zero).toBeDefined();
    const result = quoteAmmSwap(requestFrom(zero as RejectionVector));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("ZERO_AMOUNT");
  });

  it("an expired market is reported as expired, not as a liquidity failure", () => {
    const expired = rejections.find(
      (r) => r.expected_reason === "MARKET_EXPIRED" && r.amount_in_raw === 100_000_000,
    );
    expect(expired).toBeDefined();
    const result = quoteAmmSwap(requestFrom(expired as RejectionVector));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("MARKET_EXPIRED");
  });

  it("accrual runs BEFORE the expiry guard, so an expired market still accrues", () => {
    // This is the only place guard ORDER is observable on the rejection path.
    // The shipped handler accrues first (swap.rs:145) and checks expiry second
    // (swap.rs:147). A port that swapped those two lines would return the same
    // reason, so the rejection carries the accrual it performed. For the
    // "stale and expired" case the market is a full day stale AND expired, so
    // the accrual must be non-noop with the reserves fully released.
    const stale = rejections.find((r) => r.label === "stale and expired");
    expect(stale).toBeDefined();
    const result = quoteAmmSwap(requestFrom(stale as RejectionVector));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("MARKET_EXPIRED");
    // If the port had checked expiry first, accrual would be null here.
    expect(result.accrual).not.toBeNull();
    expect(result.accrual?.isNoop).toBe(false);
    // At/after expiry everything is released.
    expect(result.accrual?.newReserveYes).toBe(0n);
    expect(result.accrual?.newReserveNo).toBe(0n);
    expect(result.accrual?.yesReleased).toBe(BigInt(stale?.reserve_yes_bits as string));
    expect(result.accrual?.noReleased).toBe(BigInt(stale?.reserve_no_bits as string));
  });

  it("rejections that happen before accrual carry no accrual", () => {
    // The complement of the test above: these guards fire before swap.rs:145,
    // so the rejection must not claim to have accrued anything.
    for (const reason of ["ZERO_AMOUNT", "MARKET_RESOLVED", "ZERO_L_ZERO"]) {
      const c = rejections.find((r) => r.expected_reason === reason);
      expect(c, `fixture has a ${reason} case`).toBeDefined();
      const result = quoteAmmSwap(requestFrom(c as RejectionVector));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe(reason);
        expect(result.accrual, `${reason} must reject before accrual`).toBeNull();
      }
    }
  });

  it("a resolved market is reported as resolved", () => {
    const resolved = rejections.find((r) => r.expected_reason === "MARKET_RESOLVED");
    expect(resolved).toBeDefined();
    const result = quoteAmmSwap(requestFrom(resolved as RejectionVector));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("MARKET_RESOLVED");
  });

  it("zero liquidity is reported as ZERO_L_ZERO", () => {
    const zeroL = rejections.find((r) => r.expected_reason === "ZERO_L_ZERO");
    expect(zeroL).toBeDefined();
    const result = quoteAmmSwap(requestFrom(zeroL as RejectionVector));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("ZERO_L_ZERO");
  });

  it("a dust input that truncates to zero output is ZERO_OUTPUT", () => {
    const dust = rejections.find((r) => r.expected_reason === "ZERO_OUTPUT");
    expect(dust).toBeDefined();
    const result = quoteAmmSwap(requestFrom(dust as RejectionVector));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("ZERO_OUTPUT");
  });
});

// ---------------------------------------------------------------------------
// Properties that must hold across the whole fixture, independent of it
// ---------------------------------------------------------------------------

describe("invariants independent of the fixture", () => {
  it("accrued reserves are never larger than the stored reserves", () => {
    // Accrual only ever releases tokens (L_eff decreases), so the reserves can
    // only shrink. If this ever failed, the sign of the release would be wrong
    // even where the bit patterns happened to match.
    for (const v of ALL_QUOTES) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) continue;
      expect(result.accruedReserveYes).toBeLessThanOrEqual(BigInt(v.reserve_yes_bits));
      expect(result.accruedReserveNo).toBeLessThanOrEqual(BigInt(v.reserve_no_bits));
    }
  });

  it("userReceivesRaw is outputU64 minus the output fee", () => {
    for (const v of ALL_QUOTES) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) continue;
      expect(result.userReceivesRaw).toBe(result.outputU64 - result.feeOutRaw);
    }
  });

  it("USDC-in swaps pay a fee on input; the other four do not", () => {
    for (const v of ALL_QUOTES) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) continue;
      if (v.direction === "usdcToYes" || v.direction === "usdcToNo") {
        expect(result.feeInRaw).toBe((BigInt(v.amount_in_raw) * 200n) / 10000n);
        expect(result.swapInRaw).toBe(BigInt(v.amount_in_raw) - result.feeInRaw);
      } else {
        expect(result.feeInRaw).toBe(0n);
        expect(result.swapInRaw).toBe(BigInt(v.amount_in_raw));
      }
    }
  });

  it("USDC-out swaps pay a fee on output; YES<->NO pay none", () => {
    for (const v of ALL_QUOTES) {
      const result = quoteAmmSwap(requestFrom(v));
      if (!result.ok) continue;
      if (v.direction === "yesToUsdc" || v.direction === "noToUsdc") {
        expect(result.feeOutRaw).toBe((result.outputU64 * 200n) / 10000n);
      } else {
        expect(result.feeOutRaw).toBe(0n);
      }
    }
  });

  it("the quote is a pure function of its inputs", () => {
    // No clock, no RPC, no mutation. Calling twice must give the same answer,
    // and the market object must be unchanged (it is a frozen snapshot).
    const v = ALL_QUOTES[0] as ReferenceVector;
    const req = requestFrom(v);
    const snapshot = JSON.stringify(req.market, (_k, val) =>
      typeof val === "bigint" ? val.toString() : val,
    );
    const a = quoteAmmSwap(req);
    const b = quoteAmmSwap(req);
    expect(JSON.stringify(a, (_k, val) => (typeof val === "bigint" ? val.toString() : val))).toBe(
      JSON.stringify(b, (_k, val) => (typeof val === "bigint" ? val.toString() : val)),
    );
    expect(
      JSON.stringify(req.market, (_k, val) => (typeof val === "bigint" ? val.toString() : val)),
    ).toBe(snapshot);
  });

  it("a larger input never yields a smaller output, within one direction", () => {
    // Monotonicity of the curve. Checked on a monotone run of amounts for a
    // fixed state, which is how a caller would actually probe it.
    const base = ALL_QUOTES.find(
      (v) => v.direction === "usdcToYes" && v.family === "deterministic",
    ) as ReferenceVector;
    let previous = -1n;
    for (const amount of [1000n, 10_000n, 100_000n, 1_000_000n, 10_000_000n]) {
      const result = quoteAmmSwap({ ...requestFrom(base), amountInRaw: amount });
      if (!result.ok) continue;
      expect(result.userReceivesRaw).toBeGreaterThanOrEqual(previous);
      previous = result.userReceivesRaw;
    }
    expect(previous).toBeGreaterThan(0n);
  });
});
