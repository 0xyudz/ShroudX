/**
 * Negative control for scripts/validate-schema.mjs.
 *
 * The schema validator is the evidence that the P2 invariants hold. A validator
 * that has never been observed to fail is not evidence. This harness mutates a
 * COPY of the schema document in targeted ways and asserts the validator rejects
 * each one.
 *
 * Each mutation removes exactly one review-mandated guarantee, so a passing
 * control proves the validator is actually testing that guarantee.
 *
 * The tracked document is never written to: the validator takes a path argument,
 * so a crash cannot leave the source corrupted.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

const DOC = "docs/13_DATABASE_DESIGN.md";
const SCRATCH = ".scratch/schema-negtest";
const MUTANT = `${SCRATCH}/mutant.md`;

mkdirSync(SCRATCH, { recursive: true });

/** Run the validator against a given document; returns exit code + output. */
function runValidator(path = DOC) {
  const r = spawnSync(process.execPath, ["scripts/validate-schema.mjs", path], {
    encoding: "utf8",
  });
  return {
    code: r.status === null ? 1 : r.status,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
  };
}

const ORIGINAL = readFileSync(DOC, "utf8");

function withMutation(name, mutate) {
  const mutated = mutate(ORIGINAL);
  if (mutated === ORIGINAL) {
    return { name, code: -1, out: "MUTATION DID NOT APPLY (pattern not found)" };
  }
  writeFileSync(MUTANT, mutated);
  return { name, ...runValidator(MUTANT) };
}

const cases = [];

// 1. Remove the partial unique index that prevents a second unresolved execution.
//    This is the exact defect the review found in UNIQUE(quote_id).
cases.push(
  withMutation("drop executions_one_unresolved_per_intent", (s) =>
    s.replace(
      /CREATE UNIQUE INDEX executions_one_unresolved_per_intent[\s\S]*?;\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// 2. Remove the transition trigger — proves the trigger, not the CHECK, is load-bearing.
cases.push(
  withMutation("drop the intent transition trigger", (s) =>
    s.replace(
      /CREATE TRIGGER intents_state_guard BEFORE UPDATE ON intents[\s\S]*?;\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// 3. Relax the receipt "at least one leg" invariant. It is enforced twice (a leg
//    must consume input and produce output), so the control removes both — the
//    guarantee, not one of its two enforcements.
cases.push(
  withMutation("drop the receipt at-least-one-leg CHECKs", (s) =>
    s
      .replace(
        /CHECK \(amm_in_raw IS NOT NULL OR mm_out_raw > 0\),\n/,
        "-- removed by negative control\n",
      )
      .replace(
        /CHECK \(amm_in_raw IS NOT NULL OR mm_in_raw > 0\),\n/,
        "-- removed by negative control\n",
      ),
  ),
);

// 4. Remove the versioning constraint on quotes.
cases.push(
  withMutation("drop UNIQUE(rfq_id, mm_id, version)", (s) =>
    s.replace(/UNIQUE \(rfq_id, mm_id, version\),\n/, "-- removed by negative control\n"),
  ),
);

// 5. Remove the live-routing-decision partial index (re-route would be unbounded).
cases.push(
  withMutation("drop routing_decisions_one_live", (s) =>
    s.replace(
      /CREATE UNIQUE INDEX routing_decisions_one_live[\s\S]*?;\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// 6. Make the intent mirrors NOT NULL again — retention becomes inexecutable,
//    so the purge assertion must fail.
cases.push(
  withMutation("make intent mirrors NOT NULL (retention breaks)", (s) =>
    s
      .replace(
        / {2}outcome {10}text CHECK \(outcome IN \('yes','no'\)\),/,
        "  outcome          text NOT NULL CHECK (outcome IN ('yes','no')),",
      )
      .replace(
        / {2}side {13}text CHECK \(side IN \('buy','sell'\)\),/,
        "  side             text NOT NULL CHECK (side IN ('buy','sell')),",
      )
      .replace(/ {2}expires_at {7}timestamptz,\n/, "  expires_at       timestamptz NOT NULL,\n"),
  ),
);

// 7. Remove the UNKNOWN retry guard from the transition table — the retry-while-
//    unknown assertion must fail.
cases.push(
  withMutation("allow UNKNOWN -> BUILDING retry", (s) =>
    s.replace(
      / {2}\('executions','UNKNOWN','FAILED'\);/,
      "  ('executions','UNKNOWN','FAILED'),\n  ('executions','UNKNOWN','BUILDING');",
    ),
  ),
);

// 8. Remove the idempotency uniqueness.
cases.push(
  withMutation("drop UNIQUE(idempotency_key)", (s) =>
    s.replace(/ {2}UNIQUE \(idempotency_key\),\n/, "-- removed by negative control\n"),
  ),
);

// --- Report -------------------------------------------------------------------
let failed = 0;
for (const c of cases) {
  // Every mutation must make the validator exit non-zero.
  const ok = c.code !== 0;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name.padEnd(46)} exit=${c.code} (want non-zero)`);
  if (!ok) {
    const tail = c.out.trim().split("\n").slice(-2).join(" | ");
    console.log(`        ${tail.slice(0, 120)}`);
  }
}

// The unmutated document must still pass — otherwise every control above is vacuous.
const baseline = runValidator();
const baselineOk = baseline.code === 0;
if (!baselineOk) failed++;
console.log(
  `${baselineOk ? "PASS" : "FAIL"}  ${"unmutated schema still passes".padEnd(46)} exit=${baseline.code} (want 0)`,
);

rmSync(SCRATCH, { recursive: true, force: true });

console.log(
  `\n${failed === 0 ? "PASS" : "FAIL"}: ${cases.length + 1 - failed}/${cases.length + 1} schema negative controls behaved correctly.`,
);
process.exitCode = failed === 0 ? 0 : 1;
