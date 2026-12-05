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

// --- Revision 3 controls (R3-02 … R3-06) -------------------------------------

// N-09. THE R3-03 CONTROL: revert to revision 2's schema — a single nullable
//       unsigned_tx_b64 with `CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at
//       IS NOT NULL)`. This is a CONSISTENT revert: every DDL reference to
//       tx_state goes, so the blocks still apply and the failure is an assertion
//       failure (initial BUILDING unrepresentable), not a syntax error.
//       A control that fails because the DDL will not parse proves nothing.
cases.push(
  withMutation("N-09 revert to nullable tx + NOT NULL-or-purged CHECK", (s) =>
    s
      .replace(
        / {2}tx_state {14}text NOT NULL DEFAULT 'NOT_BUILT'\n {26}CHECK \(tx_state IN \('NOT_BUILT','BUILT','PURGED'\)\),\n/,
        "",
      )
      .replace(
        / {2}-- tx_state . \(unsigned_tx_b64, tx_purged_at\): exactly one of three cases holds\.\n/,
        "  CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL),\n",
      )
      .replace(
        / {2}-- These three CHECKs are mutually exclusive and jointly exhaustive, so an\n {2}-- inconsistent combination is unrepresentable rather than merely undocumented\.\n/,
        "",
      )
      .replace(
        / {2}CHECK \(\(tx_state = 'NOT_BUILT'\) = \(unsigned_tx_b64 IS NULL AND tx_purged_at IS NULL\)\),\n {2}CHECK \(\(tx_state = 'BUILT'\) {5}= \(unsigned_tx_b64 IS NOT NULL AND tx_purged_at IS NULL\)\),\n {2}CHECK \(\(tx_state = 'PURGED'\) {4}= \(unsigned_tx_b64 IS NULL AND tx_purged_at IS NOT NULL\)\),\n/,
        "",
      )
      .replace(
        / {2}-- A transaction may only be purged once the execution is terminal\. An UNKNOWN\n {2}-- execution's artifact is evidence and must survive \(.{0,40}\n/,
        "",
      )
      .replace(/ {2}CHECK \(tx_state <> 'PURGED' OR terminal_at IS NOT NULL\),\n/, "")
      .replace(
        / {2}-- No state that requires a signed message may be entered without a built tx\.\n {2}-- Stated as an allow-list of the only two states that can legitimately precede a\n {2}-- build: the initial BUILDING row, and a pre-build FAILED\. Every other state\n {2}-- implies a message existed \(EXPIRED is only reachable from AWAITING_\* \/ SUBMITTED,\n {2}-- per the transition table in .2\.12\), so it cannot coexist with NOT_BUILT\.\n {2}CHECK \(tx_state <> 'NOT_BUILT' OR state IN \('BUILDING','FAILED'\)\),\n/,
        "",
      )
      .replace(/CREATE INDEX ON executions \(tx_state\) WHERE tx_state <> 'BUILT';\n/, "")
      .replace(
        /UPDATE executions SET unsigned_tx_b64 = NULL, tx_state = 'PURGED', tx_purged_at = now\(\)\n WHERE tx_state = 'BUILT'\n {3}AND terminal_at IS NOT NULL\n {3}AND terminal_at < now\(\) - interval '90 days';/,
        "UPDATE executions SET unsigned_tx_b64 = NULL, tx_purged_at = now()\n WHERE unsigned_tx_b64 IS NOT NULL\n   AND terminal_at IS NOT NULL\n   AND terminal_at < now() - interval '90 days';",
      )
      .replace(
        /GRANT UPDATE \(unsigned_tx_b64, tx_state, tx_purged_at, plan_json, plan_purged_at,\n {14}error_detail, error_purged_at\) ON executions TO shroudx_retention;/,
        "GRANT UPDATE (unsigned_tx_b64, tx_purged_at, plan_json, plan_purged_at,\n              error_detail, error_purged_at) ON executions TO shroudx_retention;",
      ),
  ),
);

// N-10. Keep tx_state but drop the pairing CHECKs. The column then says nothing
//       enforceable, and the exhaustive (state, tx_state) matrix must fail.
cases.push(
  withMutation("N-10 drop the tx_state <-> unsigned_tx_b64 pairing CHECKs", (s) =>
    s.replace(
      / {2}CHECK \(\(tx_state = 'NOT_BUILT'\) = \(unsigned_tx_b64 IS NULL AND tx_purged_at IS NULL\)\),\n {2}CHECK \(\(tx_state = 'BUILT'\) {5}= \(unsigned_tx_b64 IS NOT NULL AND tx_purged_at IS NULL\)\),\n {2}CHECK \(\(tx_state = 'PURGED'\) {4}= \(unsigned_tx_b64 IS NULL AND tx_purged_at IS NOT NULL\)\),\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-11. THE R3-02 CONTROL: add the DELETE the review was worried about. The
//       standard retention job must not be able to remove the commitment salt.
cases.push(
  withMutation("N-11 add DELETE FROM intent_commitments to the retention job", (s) =>
    s.replace(
      /-- R10\/R11: intent_commitments, receipts and receipt_verifications are permanent\./,
      "DELETE FROM intent_commitments;\n-- R10/R11: intent_commitments, receipts and receipt_verifications are permanent.",
    ),
  ),
);

// N-12. Drop the receipts append-only trigger. Append-only then reverts to being
//       a grant convention, which is what check C rejected.
cases.push(
  withMutation("N-12 drop the receipts append-only trigger", (s) =>
    s.replace(
      /CREATE TRIGGER receipts_append_only\n {2}BEFORE UPDATE OR DELETE ON receipts\n {2}FOR EACH ROW EXECUTE FUNCTION reject_mutation\(\);\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-13. Drop the wallet half-purge CHECK. `owner_wallet = NULL` then becomes
//       indistinguishable from silent data loss (R3-04).
cases.push(
  withMutation("N-13 drop the owner_wallet purge pairing CHECKs", (s) =>
    s
      .replace(/ {2}CHECK \(wallet_purged_at IS NOT NULL OR owner_wallet IS NOT NULL\),\n/, "")
      .replace(/ {2}CHECK \(wallet_purged_at IS NULL OR owner_wallet IS NULL\),\n/, ""),
  ),
);

// N-14. Drop the baseline payload/reason pairing. "We have a baseline" and "we do
//       not" become indistinguishable — the exact conflation R3-05 named.
cases.push(
  withMutation("N-14 drop the baseline_state payload/reason pairing", (s) =>
    s
      .replace(
        / {2}CHECK \(\(baseline_state IN \('AVAILABLE','STALE'\)\)\n {9}= \(amm_baseline_out_raw IS NOT NULL\n {12}AND amm_quote_json IS NOT NULL\n {12}AND baseline_market_id IS NOT NULL\n {12}AND baseline_slot IS NOT NULL\n {12}AND baseline_computed_at IS NOT NULL\)\),\n/,
        "",
      )
      .replace(
        / {2}CHECK \(\(baseline_state IN \('STALE','UNAVAILABLE'\)\) = \(baseline_reason IS NOT NULL\)\),\n/,
        "",
      ),
  ),
);

// N-15. Rename a partial unique index. This control exists because the validator used to
//       DISCOVER indexes from a hardcoded name list, so a rename silently reduced the count
//       from 7 to 6 and printed "6" as though that were the schema's total. Nothing failed.
//       The indexes are now asserted individually by name, so a rename must be a named failure.
cases.push(
  withMutation("N-15 rename a partial unique index", (s) =>
    s.replace(
      "CREATE UNIQUE INDEX quotes_one_pending_per_mm_rfq",
      "CREATE UNIQUE INDEX quotes_one_pending_per_mm_rfq_renamed",
    ),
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
  } else {
    // A control that "passes" because the mutant's DDL no longer parses is not
    // evidence: it proves the document is brittle, not that the validator tests
    // the invariant. Every mutant must fail with an ASSERTION failure, so record
    // which assertion actually fired and flag any block-level parse failure.
    const parseFail = /block \d+: FAILED/.test(c.out);
    const failedAssertions = c.out
      .split("\n")
      .filter((l) => l.trim().startsWith("x "))
      .map((l) => l.trim().replace(/^x /, ""));
    if (parseFail) {
      failed++;
      console.log(`        WRONG REASON: the mutant's DDL did not parse`);
    } else if (failedAssertions.length === 0) {
      failed++;
      console.log(`        WRONG REASON: no assertion failed (exit came from elsewhere)`);
    } else {
      console.log(`        broke: ${failedAssertions[0].slice(0, 110)}`);
    }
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
