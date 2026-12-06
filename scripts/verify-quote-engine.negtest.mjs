/**
 * Negative control for the WS-C quote engine conformance suite.
 *
 * WHY THIS EXISTS
 * A green suite proves nothing about its own sensitivity. Revision 6's whole
 * point was that a gate can execute, be green, and still be blind: R5-D-03 was
 * a schema gate that recomputed an outer digest over hardcoded inner digests,
 * so a broken inner formula was invisible. The same failure is available here.
 * The 1314 reference vectors are only evidence if a wrong implementation would
 * FAIL them, so this script proves that by building wrong implementations.
 *
 * HOW IT WORKS
 * Real mutation testing. For each mutant it:
 *
 *   1. copies `packages/predict-adapter/src/amm/*` into a throwaway `__mut/`
 *      directory inside `src/amm/` (so relative imports resolve exactly as
 *      production does);
 *   2. copies the fixture directory alongside it, because `quote.test.ts`
 *      resolves `__fixtures__` relative to its own location;
 *   3. applies ONE textual mutation to one copied source file;
 *   4. runs the REAL `quote.test.ts` against the mutant with vitest;
 *   5. requires the run to FAIL, and requires a SPECIFIC named test to fail.
 *
 * A mutant that survives — the suite still passes — is reported as a hole, and
 * this script exits non-zero.
 *
 * WHY A SPECIFIC NAMED TEST
 * Requiring only "non-zero exit" would be satisfied by a syntax error, an
 * import failure, or a crash. Each mutant names the test that must catch it,
 * and the name is matched against the failing-test output. That is the
 * difference between "the suite failed" and "the suite detected this".
 *
 * WHY THESE MUTANTS
 * Each one is a plausible transcription error, and most are errors this project
 * actually made or nearly made while writing the port:
 *
 *   - `mul` flooring vs truncating (Revision 5 shipped the wrong claim),
 *   - the two solvers' opposite comparison senses (easy to copy-paste wrong),
 *   - which side of the swap pays the fee,
 *   - accrual running before vs after the swap,
 *   - the guard order that determines WHICH rejection is reported.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const SRC = join(ROOT, "packages", "predict-adapter", "src", "amm");
const MUT = join(SRC, "__mut");

const COPIED = [
  "fixed.ts",
  "math.ts",
  "lut-data.ts",
  "swap.ts",
  "accrual.ts",
  "quote.ts",
  "fixed.test.ts",
  "math.test.ts",
  "accrual.test.ts",
  "quote.test.ts",
];

/**
 * Each mutant names the exact test expected to detect it.
 *
 * `file` is the copied file to mutate; `find` must appear exactly once.
 */
const MUTANTS = [
  {
    name: "mul-truncates-instead-of-flooring (the R5 rounding error)",
    file: "fixed.ts",
    find: "  return floorDiv(a * b, ONE_BITS);",
    replace: "  return truncDiv(a * b, ONE_BITS);",
    caughtBy: "the split multiply agrees with the direct floor definition",
  },
  {
    name: "div-floors-instead-of-truncating",
    file: "fixed.ts",
    find: "  return (a * ONE_BITS) / b;",
    replace: "  return floorDiv(a * ONE_BITS, b);",
    caughtBy: "div truncates: one ULP above the flooring answer",
  },
  {
    name: "to-u64-rounds-instead-of-truncating",
    file: "fixed.ts",
    find: "  return a >> FRAC_BITS;",
    replace: "  return (a + HALF) >> FRAC_BITS;",
    caughtBy: "floors rather than rounding, matching to_num::<u64>",
  },
  {
    name: "findXFromY-comparison-inverted",
    file: "swap.ts",
    find: "    if (lt(yMid, yTarget)) lo = mid;\n    else hi = mid;\n  }\n  let u = div(add(lo, hi), TWO);\n\n  if (gt(u, neg(LIT.NEWTON_SAFE_BOUND)) && lt(u, LIT.NEWTON_SAFE_BOUND)) {\n    for (let i = 0; i < 3; i++) {\n      const { y: yU } = xyFromUFast(u, lEff);",
    replace:
      "    if (gt(yMid, yTarget)) lo = mid;\n    else hi = mid;\n  }\n  let u = div(add(lo, hi), TWO);\n\n  if (gt(u, neg(LIT.NEWTON_SAFE_BOUND)) && lt(u, LIT.NEWTON_SAFE_BOUND)) {\n    for (let i = 0; i < 3; i++) {\n      const { y: yU } = xyFromUFast(u, lEff);",
    caughtBy: "every quote succeeds and is bit-exact",
  },
  {
    name: "findYFromX-comparison-inverted",
    file: "swap.ts",
    find: "    if (gt(xMid, xTarget)) lo = mid;\n    else hi = mid;\n  }\n  let u = div(add(lo, hi), TWO);",
    replace:
      "    if (lt(xMid, xTarget)) lo = mid;\n    else hi = mid;\n  }\n  let u = div(add(lo, hi), TWO);",
    caughtBy: "every quote succeeds and is bit-exact",
  },
  {
    name: "fee-charged-on-output-for-usdc-in",
    file: "swap.ts",
    find: "  const feeOutRaw = isUsdcOut(direction) ? feeOf(outputU64) : 0n;",
    replace: "  const feeOutRaw = isUsdcIn(direction) ? feeOf(outputU64) : 0n;",
    caughtBy: "USDC-out swaps pay a fee on output; YES<->NO pay none",
  },
  {
    name: "fee-omitted-on-usdc-in",
    file: "swap.ts",
    find: "  const feeInRaw = isUsdcIn(direction) ? feeOf(amountIn) : 0n;",
    replace: "  const feeInRaw = 0n;",
    caughtBy: "USDC-in swaps pay a fee on input; the other four do not",
  },
  {
    name: "fee-denominator-off-by-a-power-of-ten",
    file: "swap.ts",
    find: "  return (amount * SWAP_FEE_BPS) / BPS_DENOMINATOR;",
    replace: "  return (amount * SWAP_FEE_BPS) / (BPS_DENOMINATOR * 10n);",
    caughtBy: "USDC-in swaps pay a fee on input; the other four do not",
  },
  {
    name: "swap-trades-stored-reserves-instead-of-accrued",
    file: "quote.ts",
    find: "    accrued.reserveYes,\n    accrued.reserveNo,",
    replace: "    market.reserveYes,\n    market.reserveNo,",
    caughtBy: "every quote succeeds and is bit-exact",
  },
  {
    name: "expiry-checked-before-accrual",
    file: "quote.ts",
    find: '  // swap.rs:145 — accrue FIRST, against the stored reserves.\n  const accrual = computeAccrual(market, now);\n  const accrued = applyAccrual(market, accrual);\n\n  // swap.rs:147-148 — expiry is checked AFTER accrual. The accrual is carried\n  // on the rejection so the ordering is observable to a caller and to a test.\n  if (lte(market.endTs - now, 0n)) return reject("MARKET_EXPIRED", accrual);',
    replace:
      '  // MUTANT: expiry checked before accrual, so the rejection carries no accrual.\n  if (lte(market.endTs - now, 0n)) return reject("MARKET_EXPIRED");\n\n  const accrual = computeAccrual(market, now);\n  const accrued = applyAccrual(market, accrual);',
    caughtBy: "accrual runs BEFORE the expiry guard, so an expired market still accrues",
  },
  {
    name: "resolved-check-moved-after-accrual",
    file: "quote.ts",
    find: '  if (market.resolved) return reject("MARKET_RESOLVED");\n  if (eq(market.lZero, ZERO)) return reject("ZERO_L_ZERO");',
    replace: '  if (eq(market.lZero, ZERO)) return reject("ZERO_L_ZERO");',
    caughtBy: "a resolved market is reported as resolved",
  },
  {
    name: "zero-output-check-removed",
    file: "quote.ts",
    find: '  if (amounts.outputU64 === 0n) return reject("ZERO_OUTPUT");',
    replace: "  // MUTANT: no zero-output guard.",
    caughtBy: "a dust input that truncates to zero output is ZERO_OUTPUT",
  },
  {
    name: "accrual-noop-guard-on-resolved-removed",
    file: "accrual.ts",
    find: "  if (market.resolved) return noop(market);",
    replace: "  // MUTANT: resolved guard removed.",
    caughtBy: "is a no-op for a resolved market",
  },
  {
    name: "lut-phi-saturates-to-zero-beyond-grid",
    file: "math.ts",
    find: "export function phiLut(z: Fx): Fx {",
    replace:
      "export function phiLut(z: Fx): Fx {\n  // MUTANT: saturate instead of clamping.\n  if (gt(z, LIT.Z_SEARCH_MAX) || lt(z, LIT.Z_SEARCH_MIN)) return ZERO;",
    caughtBy: "phiLut clamps its argument to [-6, 6] rather than saturating to zero",
  },
  {
    name: "cdf-lut-saturates-at-table-endpoint-instead-of-exactly",
    file: "math.ts",
    find: "export function cdfLut(z: Fx): Fx {",
    replace:
      "export function cdfLut(z: Fx): Fx {\n  // MUTANT: clamp into the grid instead of returning exact ZERO/ONE.\n  if (gt(z, LIT.Z_SEARCH_MAX)) return fromF64(CDF_LUT[CDF_LUT.length - 1] as number);\n  if (lt(z, LIT.Z_SEARCH_MIN)) return fromF64(CDF_LUT[0] as number);",
    caughtBy: "cdfLut saturates to exact 0 and 1 beyond the grid",
  },
  {
    name: "exp-taylor-loop-terminates-one-term-early",
    file: "math.ts",
    find: "  for (let n = 1; n <= 12; n++) {",
    replace: "  for (let n = 1; n <= 11; n++) {",
    caughtBy: "exp(-281474976710656)",
  },
  {
    name: "acklam-upper-tail-sign-not-negated",
    file: "math.ts",
    find: "    result = neg(acklamTail(q));",
    replace: "    result = acklamTail(q);",
    caughtBy: "Phi_inv(281193501733945)",
  },
  {
    name: "newton-refinement-iteration-count-changed",
    file: "math.ts",
    find: "  for (let i = 0; i < 2; i++) {\n    const phiR = phiFixed(result);",
    replace: "  for (let i = 0; i < 1; i++) {\n    const phiR = phiFixed(result);",
    caughtBy: "Phi_inv(0.5) is 1.25e-9, not 0",
  },
];

/** Strip ANSI SGR sequences so matching works with or without a TTY. */
function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

/** Test names the runner reported as failing. */
function failingTestNames(out) {
  const names = [];
  for (const raw of stripAnsi(out).split(/\r?\n/)) {
    const m = /^\s*\u00d7\s+(.*?)(?:\s+\d+ms)?\s*$/.exec(raw);
    if (m) names.push(m[1].trim());
    // The FAIL header carries the full describe path; keep the last segment.
    const f = /^FAIL\s+(.*)$/.exec(raw);
    if (f) {
      const parts = f[1].split(" > ");
      names.push(parts[parts.length - 1].trim());
    }
  }
  return names;
}

function cleanup() {
  if (existsSync(MUT)) rmSync(MUT, { recursive: true, force: true });
}

function prepare() {
  cleanup();
  mkdirSync(MUT, { recursive: true });
  for (const f of COPIED) copyFileSync(join(SRC, f), join(MUT, f));
  // quote.test.ts resolves `__fixtures__` next to itself.
  mkdirSync(join(MUT, "__fixtures__"), { recursive: true });
  for (const f of ["amm-reference-vectors.json", "amm-rejection-vectors.json"]) {
    copyFileSync(join(SRC, "__fixtures__", f), join(MUT, "__fixtures__", f));
  }
}

function runSuite() {
  // Invoke vitest's JS entry point through the current Node binary rather than
  // through a shell: `shell: true` with an args array is deprecated and would
  // let a path with spaces break the command.
  const vitestBin = join(ROOT, "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(vitestBin)) {
    throw new Error(`vitest entry point not found at ${vitestBin}`);
  }
  const result = spawnSync(
    process.execPath,
    [
      vitestBin,
      "run",
      "packages/predict-adapter/src/amm/__mut/fixed.test.ts",
      "packages/predict-adapter/src/amm/__mut/math.test.ts",
      "packages/predict-adapter/src/amm/__mut/accrual.test.ts",
      "packages/predict-adapter/src/amm/__mut/quote.test.ts",
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1", CI: "1", FORCE_COLOR: "0" },
    },
  );
  return {
    code: result.status === null ? 1 : result.status,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

const results = [];
let survived = 0;
let crashed = 0;
let applied = 0;

try {
  // Baseline: the unmutated copy must pass. Without this, a mutant "failing"
  // could simply mean the harness itself is broken.
  prepare();
  const baseline = runSuite();
  const baselineOk = baseline.code === 0;
  results.push({
    mutant: "(baseline, no mutation)",
    expected: "suite passes",
    observed: baselineOk ? "passed" : `FAILED (exit ${baseline.code})`,
    verdict: baselineOk ? "ok" : "HARNESS BROKEN",
  });
  if (!baselineOk) {
    console.log(stripAnsi(baseline.out).split(/\r?\n/).slice(-40).join("\n"));
    throw new Error("baseline run of the unmutated copy failed; cannot trust any mutant result");
  }

  for (const mutant of MUTANTS) {
    prepare();
    const path = join(MUT, mutant.file);
    const original = readFileSync(path, "utf8");
    if (!original.includes(mutant.find)) {
      results.push({
        mutant: mutant.name,
        expected: "mutation applies",
        observed: "PATTERN NOT FOUND",
        verdict: "STALE CONTROL",
      });
      continue;
    }
    // Replace exactly one occurrence: a mutation that silently applies in
    // several places is not the mutation that was reviewed.
    const occurrences = original.split(mutant.find).length - 1;
    if (occurrences !== 1) {
      results.push({
        mutant: mutant.name,
        expected: "exactly one occurrence",
        observed: `${occurrences} occurrences`,
        verdict: "AMBIGUOUS CONTROL",
      });
      continue;
    }
    writeFileSync(path, original.replace(mutant.find, mutant.replace));
    applied++;

    const run = runSuite();
    const names = failingTestNames(run.out);
    const detected = names.some((n) => n.includes(mutant.caughtBy));

    if (run.code === 0) {
      survived++;
      results.push({
        mutant: mutant.name,
        expected: `caught by "${mutant.caughtBy}"`,
        observed: "suite PASSED — mutant survived",
        verdict: "HOLE IN SUITE",
      });
    } else if (!detected) {
      // Non-zero exit with the wrong reason means the mutant may have been
      // caught by an unrelated crash. That is not evidence of coverage.
      crashed++;
      results.push({
        mutant: mutant.name,
        expected: `caught by "${mutant.caughtBy}"`,
        observed: `failed, but not by that test (${names.slice(0, 3).join("; ") || "no named test"})`,
        verdict: "WRONG REASON",
      });
    } else {
      results.push({
        mutant: mutant.name,
        expected: `caught by "${mutant.caughtBy}"`,
        observed: "caught",
        verdict: "ok",
      });
    }
  }
} finally {
  cleanup();
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const width = Math.max(...results.map((r) => r.mutant.length));
console.log("\nquote engine conformance — mutation control\n");
for (const r of results) {
  console.log(`  ${r.verdict === "ok" ? "+" : "x"} ${r.mutant.padEnd(width)}  ${r.verdict}`);
}

const mutants = MUTANTS.length;
const ok = results.filter((r) => r.verdict === "ok").length - 1; // minus baseline
console.log("");
console.log(`  mutants applied      : ${applied}/${mutants}`);
console.log(`  mutants caught       : ${ok}/${mutants}`);
console.log(`  mutants survived     : ${survived}`);
console.log(`  failed for wrong reason: ${crashed}`);
console.log(`  scratch dir removed  : ${!existsSync(MUT)}`);
console.log("");

const failures =
  survived +
  crashed +
  (applied !== mutants ? 1 : 0) +
  (ok !== mutants ? 1 : 0) +
  (existsSync(MUT) ? 1 : 0);
if (failures > 0) {
  console.log("  RESULT: FAIL — the conformance suite does not detect every mutation");
  process.exit(1);
}
console.log("  RESULT: PASS — every mutation is detected by its named test");
