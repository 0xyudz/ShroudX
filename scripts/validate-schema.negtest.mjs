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
  withMutation("drop executions_one_blocking_per_intent", (s) =>
    s.replace(
      /CREATE UNIQUE INDEX executions_one_blocking_per_intent[\s\S]*?;\n/,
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

// --- Revision 4 controls (R4-01 … R4-09) -------------------------------------

// N-16. THE R4-03 CONTROL: drop the single blocking index. A `CONFIRMED` execution
//       then no longer blocks a new `BUILDING` row via the index, and the
//       "no new BUILDING after CONFIRMED" assertion must fail.
cases.push(
  withMutation("N-16 drop executions_one_blocking_per_intent", (s) =>
    s.replace(
      /CREATE UNIQUE INDEX executions_one_blocking_per_intent[\s\S]*?;\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-17. Drop the insert-time blocking trigger while KEEPING the index. The index
//       cannot see a `FAILED` row inserted after `CONFIRMED` (FAILED is outside the
//       indexed set), so only this control proves the trigger is load-bearing
//       independently of the index.
cases.push(
  withMutation("N-17 drop executions_block_after_success trigger", (s) =>
    s.replace(
      /CREATE TRIGGER executions_block_after_success\n {2}BEFORE INSERT ON executions\n {2}FOR EACH ROW EXECUTE FUNCTION executions_block_after_success\(\);\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-18. THE R4-01 CONTROL: restore revision 3's unconditional R8 delete. R8 then
//       destroys (or fails on) the RFQ a receipt is verified against.
cases.push(
  withMutation("N-18 restore unconditional R8 delete", (s) =>
    s.replace(
      /DELETE FROM rfq_sessions s\n WHERE s\.opened_at < now\(\) - interval '1 year'\n {3}AND NOT EXISTS \(SELECT 1 FROM routing_decisions d WHERE d\.rfq_id = s\.id\)\n {3}AND NOT EXISTS \(SELECT 1 FROM routing_decision_legs l WHERE l\.rfq_id = s\.id\)\n {3}AND NOT EXISTS \(SELECT 1 FROM executions e\n {21}JOIN routing_decisions d2 ON d2\.id = e\.routing_decision_id\n {20}WHERE d2\.rfq_id = s\.id\);/,
      "DELETE FROM rfq_sessions s WHERE s.opened_at < now() - interval '1 year';",
    ),
  ),
);

// N-19. Remove the archive-before-delete INSERT. The delete then has nothing to
//       find, so the aged events survive — and the "archived then deleted"
//       assertion must fail. This is the control that makes "archive first" a
//       tested ordering rather than a comment.
cases.push(
  withMutation("N-19 drop the domain_events archive INSERT", (s) =>
    s.replace(
      /INSERT INTO domain_events_archive \(id, type, aggregate, aggregate_id, payload, created_at\)\nSELECT id, type, aggregate, aggregate_id, payload, created_at\n {2}FROM domain_events\n WHERE created_at < now\(\) - interval '1 year'\nON CONFLICT \(id\) DO NOTHING;\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-20. Remove the per-row archive-existence guard from the R9 delete. Deletion
//       then outruns archival: an aged unarchived event is destroyed, which is the
//       exact failure R4-04 asked to be made impossible.
cases.push(
  withMutation("N-20 drop the R9 archive-existence delete guard", (s) =>
    s.replace(
      /DELETE FROM domain_events e\n WHERE e\.created_at < now\(\) - interval '1 year'\n {3}AND EXISTS \(SELECT 1 FROM domain_events_archive a WHERE a\.id = e\.id\);/,
      "DELETE FROM domain_events e WHERE e.created_at < now() - interval '1 year';",
    ),
  ),
);

// N-21. Drop the execution -> decision same-intent composite FK. An execution can
//       then settle a decision belonging to a different intent (R4-05).
cases.push(
  withMutation("N-21 drop the executions same-intent composite FK", (s) =>
    s.replace(
      / {2}-- R4-05: the decision must belong to the same intent as this execution\.\n {2}FOREIGN KEY \(routing_decision_id, intent_id\)\n {4}REFERENCES routing_decisions \(id, intent_id\),\n/,
      "",
    ),
  ),
);

// N-22. Drop the decision -> RFQ same-intent composite FK. A decision can then name
//       any RFQ, so the quote set it was computed over is unprovable (R4-05).
cases.push(
  withMutation("N-22 drop the routing_decisions -> rfq_sessions composite FK", (s) =>
    s.replace(
      / {2}FOREIGN KEY \(rfq_id, intent_id\)\n {4}REFERENCES rfq_sessions \(id, intent_id\),\n/,
      "",
    ),
  ),
);

// N-23. Weaken the leg -> quote composite FK to quote_id alone. A leg can then
//       reference a quote from a different RFQ, so "this leg used this quote"
//       stops being provable (R4-05). The FK is weakened rather than removed so the
//       mutant still parses: a control that fails on a syntax error proves nothing.
cases.push(
  withMutation("N-23 weaken the leg -> quote composite FK", (s) =>
    s.replace(
      / {2}FOREIGN KEY \(quote_id, rfq_id, mm_id\)\n {4}REFERENCES quotes \(id, rfq_id, mm_id\)\n/,
      "  FOREIGN KEY (quote_id) REFERENCES quotes (id)\n",
    ),
  ),
);

// N-24. Drop the SELECTED-quote requirement on legs. A superseded quote can then be
//       bound by a leg, which is a price the trader was never quoted (R4-05/R4-09).
cases.push(
  withMutation("N-24 drop the routing_leg_quote_selected trigger", (s) =>
    s.replace(
      /CREATE TRIGGER routing_leg_quote_selected\n {2}BEFORE INSERT ON routing_decision_legs\n {2}FOR EACH ROW EXECUTE FUNCTION routing_leg_requires_selected_quote\(\);\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-25. Drop the execution identity immutability trigger. An execution can then be
//       rebound to a different quote after the fact (R4-05).
cases.push(
  withMutation("N-25 drop executions_identity_immutable trigger", (s) =>
    s.replace(
      /CREATE TRIGGER executions_identity_immutable\n {2}BEFORE UPDATE ON executions\n {2}FOR EACH ROW EXECUTE FUNCTION executions_identity_immutable\(\);\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-26. Drop the ALL_OR_NOTHING exact-size CHECK. A quote signed as all-or-nothing
//       can then authorise a partial fill — the R4-09 defect verbatim.
cases.push(
  withMutation("N-26 drop the ALL_OR_NOTHING exact-size CHECK", (s) =>
    s.replace(
      / {2}CHECK \(fill_mode <> 'ALL_OR_NOTHING'\n {9}OR \(in_amount_raw = max_in_raw AND min_fill_in_raw = max_in_raw\)\),\n/,
      "",
    ),
  ),
);

// N-27. Drop the PARTIAL_LINEAR rational-output CHECK. The quoted output is then
//       unrelated to the signed rate, so any prorated fill passes (R4-09).
cases.push(
  withMutation("N-27 drop the PARTIAL_LINEAR rational-output CHECK", (s) =>
    s.replace(
      / {2}CHECK \(fill_mode <> 'PARTIAL_LINEAR'\n {9}OR out_amount_raw =\n {12}floor\(in_amount_raw::numeric \* price_num \/ price_den\)::bigint\),\n/,
      "",
    ),
  ),
);

// N-28. Drop the quote terms immutability trigger. A SELECTED quote's signed price
//       can then be rewritten in place (R4-09).
cases.push(
  withMutation("N-28 drop quotes_terms_immutable trigger", (s) =>
    s.replace(
      /CREATE TRIGGER quotes_terms_immutable\n {2}BEFORE UPDATE ON quotes\n {2}FOR EACH ROW EXECUTE FUNCTION quotes_terms_immutable\(\);\n/,
      "-- removed by negative control\n",
    ),
  ),
);

// N-29. Drop the commitment shape CHECKs that bind public_terms to the columns.
//       The retained preimage then need not match the retained digests, so
//       post-retention verification becomes unprovable (R4-02).
cases.push(
  withMutation("N-29 drop the intent_commitments public_terms binding CHECKs", (s) =>
    s
      .replace(
        / {2}CHECK \(public_terms \? 'domain' AND public_terms \? 'intent_id'\n {9}AND public_terms \? 'market_id' AND public_terms \? 'outcome'\n {9}AND public_terms \? 'side' AND public_terms \? 'expires_at'\n {9}AND public_terms \? 'amount_commitment'\n {9}AND public_terms \? 'mm_allowlist_hash'\),\n/,
        "",
      )
      .replace(/ {2}CHECK \(public_terms->>'amount_commitment' = amount_commitment\),\n/, ""),
  ),
);

// N-30. Drop the archive append-only triggers. Cold storage then becomes mutable,
//       so "archived" stops meaning "retained" (R4-04).
cases.push(
  withMutation("N-30 drop the archive append-only triggers", (s) =>
    s
      .replace(
        /CREATE TRIGGER domain_events_archive_append_only\n {2}BEFORE UPDATE OR DELETE ON domain_events_archive\n {2}FOR EACH ROW EXECUTE FUNCTION reject_mutation\(\);\n/,
        "",
      )
      .replace(
        /CREATE TRIGGER audit_events_archive_append_only\n {2}BEFORE UPDATE OR DELETE ON audit_events_archive\n {2}FOR EACH ROW EXECUTE FUNCTION reject_mutation\(\);\n/,
        "",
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
