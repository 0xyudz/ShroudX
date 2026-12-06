/**
 * Negative control for the WS-A commitment conformance suite.
 *
 * WHY THIS EXISTS
 * A green test suite proves nothing about its own sensitivity. Revision 5's
 * R5-D-03 was precisely a gate that *passed* while the formula underneath it
 * was wrong: `scripts/validate-schema.mjs` recomputed the outer digest over
 * hardcoded inner digests, so a broken inner formula was invisible. The gate
 * was executed and green. It was still blind.
 *
 * HOW IT WORKS
 * This script performs real mutation testing. For each mutant it:
 *
 *   1. copies `packages/crypto/src/{commitment,independent-verifier,commitment.test}.ts`
 *      into a throwaway `__mut/` directory inside the package (so Node module
 *      resolution finds `@noble/hashes` exactly as production does);
 *   2. applies ONE textual mutation to the copied `commitment.ts`;
 *   3. runs the REAL conformance suite against the mutant with vitest;
 *   4. requires the run to FAIL, and requires a SPECIFIC named test to fail.
 *
 * A mutant that survives — the suite still passes — is reported as a hole in
 * the suite, and this script exits non-zero.
 *
 * WHY A SPECIFIC NAMED TEST
 * Requiring only "non-zero exit" would be satisfied by a syntax error, an
 * import failure, or a crash. Each mutant therefore names the test that must
 * catch it, and the name is matched against the failing-test output. This is
 * the difference between "the suite failed" and "the suite detected this".
 *
 * CLEANUP
 * The `__mut/` directory is removed in a `finally` block, and its absence is
 * re-asserted at the end. It lives under `src/` only for module resolution and
 * never exists while any other gate runs.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const SRC = join(ROOT, "packages", "crypto", "src");
const MUT = join(SRC, "__mut");

const COPIED = ["commitment.ts", "independent-verifier.ts", "commitment.test.ts"];

/**
 * Each mutant names the exact test expected to detect it.
 *
 * The mutations are not arbitrary: each one is a plausible implementation
 * error, and most of them are defects this project has actually shipped or
 * nearly shipped in an earlier revision.
 */
const MUTANTS = [
  {
    name: "hist-separator (the R5-D-01 defect itself)",
    find: "export const SEPARATOR = 0x00;",
    replace: "export const SEPARATOR = 0x7c;",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "amount-preimage-omits-intent-id",
    find: "    utf8ToBytes(intentId),\n    Uint8Array.of(SEPARATOR),\n    utf8ToBytes(inRaw),",
    replace: "    utf8ToBytes(inRaw),",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "amount-preimage-omits-min-out",
    find: "    utf8ToBytes(inRaw),\n    Uint8Array.of(SEPARATOR),\n    utf8ToBytes(minOut),",
    replace: "    utf8ToBytes(inRaw),",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "salt-hashed-as-hex-text-instead-of-raw-bytes",
    find: "    validatedSalt,\n    Uint8Array.of(SEPARATOR),\n    termsBytes,",
    replace:
      "    utf8ToBytes(bytesToHex(validatedSalt)),\n    Uint8Array.of(SEPARATOR),\n    termsBytes,",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "term-key-order-swapped",
    find: '  "outcome",\n  "side",',
    replace: '  "side",\n  "outcome",',
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "allowlist-join-uses-wrong-delimiter",
    find: 'utf8ToBytes(sorted.join(",")),',
    replace: 'utf8ToBytes(sorted.join(";")),',
    caughtBy: "the allowlist delimiter is a literal comma, proven on a multi-id set",
  },
  {
    name: "outer-preimage-drops-domain-prefix",
    find: "    utf8ToBytes(COMMITMENT_DOMAIN),\n    Uint8Array.of(SEPARATOR),\n    validatedSalt,",
    replace: "    validatedSalt,",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "outer-digest-uppercased",
    find: "  return bytesToHex(sha256(preimage)) as DigestHex;\n}\n\n// ---------------------------------------------------------------------------\n// 5. One-call derivation",
    replace:
      "  return bytesToHex(sha256(preimage)).toUpperCase() as DigestHex;\n}\n\n// ---------------------------------------------------------------------------\n// 5. One-call derivation",
    caughtBy: "reproduces the three published-equivalent digests bit-exactly",
  },
  {
    name: "verify-inner-check-always-true (the R5-D-03 blind spot)",
    find: "      eq(amountCommitment, input.expected.amountCommitment),\n      eq(amountCommitment, input.expected.amountCommitment)",
    replace: "      true,\n      eq(amountCommitment, input.expected.amountCommitment)",
    caughtBy: "tampered inner digest is detected even though the outer would match it",
  },
  {
    name: "allowlist-silently-deduplicates-instead-of-rejecting",
    find: '    if (seen.has(id)) fail("DUPLICATE_MM_ID", "mm_allowlist");\n    seen.add(id);',
    replace: "    seen.add(id);",
    caughtBy: "duplicate market maker id is rejected, not silently deduplicated",
  },
  {
    name: "non-ascii-guard-removed",
    find: '  if (!PRINTABLE_ASCII_RE.test(value)) fail("NON_ASCII_TERM", field);',
    replace: "  void value;\n  void field;",
    caughtBy: "non-ASCII and control characters in a term are rejected",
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
    const f = /^FAIL\s+.*?\s>\s.*?\s>\s(.*)$/.exec(raw);
    if (f) names.push(f[1].trim());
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
    [vitestBin, "run", "packages/crypto/src/__mut/commitment.test.ts"],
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
    const path = join(MUT, "commitment.ts");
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
console.log("\ncommitment conformance — mutation control\n");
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
