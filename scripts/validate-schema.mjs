/**
 * P2 schema validation: extract every ```sql block from docs/13_DATABASE_DESIGN.md
 * and execute it against a real Postgres engine (PGlite) in document order.
 *
 * This is the evidence for P2 review. It proves the DDL is valid SQL, that the
 * foreign keys resolve, and that the CHECK constraints / partial unique indexes /
 * transition trigger behave as documented. It does NOT prove the schema is the
 * right design — that is the reviewer's call.
 *
 * Every assertion below corresponds to a specific architecture-review finding.
 *
 * Usage: node scripts/validate-schema.mjs [path-to-doc]
 * The optional path exists so the negative-control harness can validate a
 * mutated COPY without ever touching the tracked document.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const DOC = process.argv[2] ?? "docs/13_DATABASE_DESIGN.md";
const doc = readFileSync(DOC, "utf8");
console.log(`document: ${DOC}`);

/** Pull out every fenced sql block, in order. */
function sqlBlocks(text) {
  const blocks = [];
  const re = /```sql\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) blocks.push(m[1]);
  return blocks;
}

const blocks = sqlBlocks(doc);
console.log(`found ${blocks.length} sql block(s)\n`);

const db = new PGlite();

let failures = 0;
for (let i = 0; i < blocks.length; i++) {
  try {
    await db.exec(blocks[i]);
    console.log(`  block ${i + 1}: OK`);
  } catch (error) {
    failures++;
    console.log(`  block ${i + 1}: FAILED -> ${String(error.message).split("\n")[0]}`);
  }
}

if (failures > 0) {
  console.log(`\n${failures} block(s) failed to apply.`);
  // Same teardown rule as the bottom of this file: never process.exit() while
  // PGlite's WASM runtime holds libuv handles. On Windows that trips an assertion
  // in src/win/async.c:94 and replaces the real exit code with 0xC0000409, which
  // would make a DDL parse failure indistinguishable from a crash.
  await db.close();
  process.exitCode = 1;
} else {
  // An exception escaping runAssertions() means a FIXTURE statement referenced
  // something the mutant schema does not have (e.g. negative control N-09 removes
  // `tx_state`, so the aged-retention fixture's INSERT cannot name it). Without
  // this catch the throw escapes into PGlite's teardown and Windows reports
  // 0xC0000409 instead of a clean 1 — and the negative-control harness, which
  // judges a mutant by its exit code, would then be scoring a crash as a pass.
  // An aborted run is a FAILED run, and it must say so in the assertion channel.
  try {
    await runAssertions();
  } catch (error) {
    console.log(
      `  x validator aborted before completing its assertions: ${String(error.message).split("\n")[0]}`,
    );
    await db.close();
    process.exitCode = 1;
  }
}

async function runAssertions() {
  let pass = 0;
  let fail = 0;

  // --- Structural verification -------------------------------------------------
  const tables = await db.query(
    `SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public' ORDER BY table_name`,
  );
  console.log(`\ntables created (${tables.rows.length}):`);
  console.log("  " + tables.rows.map((r) => r.table_name).join(", "));

  // Count FK CONSTRAINTS, not join rows. The previous query joined key_column_usage
  // against constraint_column_usage, which fans out one row per column pair — so a
  // composite FK counted twice and the printed total (26) did not match the number of
  // foreign keys in the schema (23). A count that is not the count it claims to be is
  // worse than no count, because it is quoted verbatim in the review package.
  const fks = await db.query(
    `SELECT c.conname, c.conrelid::regclass AS tbl
   FROM pg_constraint c
   WHERE c.contype = 'f'
   ORDER BY 2, 1`,
  );
  console.log(`\nforeign keys (${fks.rows.length}):`);
  for (const r of fks.rows) console.log(`  ${r.tbl}: ${r.conname}`);

  const checks = await db.query(
    `SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
   WHERE contype = 'c' ORDER BY 1, 2`,
  );
  console.log(`\ncheck constraints (${checks.rows.length}):`);

  // Discover partial unique indexes by PROPERTY, not by a hardcoded name list.
  // The list form silently tolerated a rename: it named `quotes_one_live_per_mm_rfq`,
  // which revision 2 split into `quotes_one_active_per_mm_rfq` + `quotes_one_pending_per_mm_rfq`,
  // so the query returned 5 of 6 and printed "5" as if that were the schema's total.
  // Nothing asserted the count, so a missing index looked like a smaller number.
  const idx = await db.query(
    `SELECT c.relname AS indexname, i.indrelid::regclass AS tbl
   FROM pg_index i
   JOIN pg_class c ON c.oid = i.indexrelid
   JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE s.nspname = 'public' AND i.indisunique AND i.indpred IS NOT NULL
   ORDER BY 2, 1`,
  );
  console.log(`\npartial unique indexes (${idx.rows.length}):`);
  for (const r of idx.rows) console.log(`  ${r.tbl}: ${r.indexname}`);

  const trg = await db.query(
    `SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`,
  );
  console.log(`\ntransition triggers (${trg.rows.length}):`);
  for (const r of trg.rows) console.log(`  ${r.tbl}: ${r.tgname}`);

  // --- Behavioural verification -------------------------------------------------
  console.log("\n--- invariant behaviour ---");

  /**
   * An UPDATE that matches zero rows "succeeds" in Postgres and proves nothing.
   * Every assertion that mutates must first prove the target row exists, so a
   * typo'd id cannot masquerade as a passing invariant.
   *
   * `key` defaults to `id` but is overridable because not every table is keyed on
   * `id` — `intent_commitments` is keyed on `intent_id`, and silently querying the
   * wrong column would have made those assertions vacuous.
   */
  async function rowExists(table, key, id) {
    const r = await db.query(`SELECT 1 AS n FROM ${table} WHERE ${key} = $1`, [id]);
    return r.rows.length > 0;
  }

  async function expectReject(label, sql, target) {
    if (target && !(await rowExists(target.table, target.key ?? "id", target.id))) {
      console.log(
        `  x ${label}: FIXTURE MISSING ${target.table}.${target.key ?? "id"}=${target.id}`,
      );
      fail++;
      return;
    }
    try {
      await db.exec(sql);
      console.log(`  x ${label}: SUCCEEDED but should have been rejected`);
      fail++;
    } catch (error) {
      console.log(`  + ${label}: rejected (${String(error.message).split("\n")[0].slice(0, 78)})`);
      pass++;
    }
  }

  async function expectAccept(label, sql, target) {
    if (target && !(await rowExists(target.table, target.key ?? "id", target.id))) {
      console.log(
        `  x ${label}: FIXTURE MISSING ${target.table}.${target.key ?? "id"}=${target.id}`,
      );
      fail++;
      return;
    }
    try {
      await db.exec(sql);
      console.log(`  + ${label}: accepted`);
      pass++;
    } catch (error) {
      console.log(
        `  x ${label}: REJECTED -> ${String(error.message).split("\n")[0].slice(0, 100)}`,
      );
      fail++;
    }
  }

  // --- Fixtures ----------------------------------------------------------------
  const U1 = "00000000-0000-0000-0000-000000000001";
  const U2 = "00000000-0000-0000-0000-000000000002";
  const M1 = "00000000-0000-0000-0000-0000000000a1";
  const I1 = "00000000-0000-0000-0000-000000000010";
  const I2 = "00000000-0000-0000-0000-000000000011";
  const I3 = "00000000-0000-0000-0000-000000000012";
  const I4 = "00000000-0000-0000-0000-000000000013";
  const R1 = "00000000-0000-0000-0000-0000000000b1";
  const Q1 = "00000000-0000-0000-0000-0000000000c1";
  const Q2 = "00000000-0000-0000-0000-0000000000c2";
  const Q3 = "00000000-0000-0000-0000-0000000000c3";
  const D1 = "00000000-0000-0000-0000-0000000000d1";
  const D2 = "00000000-0000-0000-0000-0000000000d2";
  const E1 = "00000000-0000-0000-0000-0000000000e1";
  const E2 = "00000000-0000-0000-0000-0000000000e2";

  // A syntactically valid base58-shaped wallet (44 chars) so the length CHECK passes.
  const W1 = "7xBof5ADwU75DQU9MarHyRi4WEJ74on13SRUbNCM5ce";

  await db.exec(`
  INSERT INTO users (id, role) VALUES ('${U1}','trader'), ('${U2}','operator');
  INSERT INTO markets (market_id, pda, name, authority, yes_mint, no_mint, vault, end_ts,
                       program_data_hash, fetched_at)
  VALUES ('1','pda1','m','auth','y','n','v',1,'h',now());
  INSERT INTO market_state_snapshots
    (market_id, slot, last_accrual_ts, reserve_yes_raw, reserve_no_raw, l_zero_raw,
     l_eff_i80f48, program_data_hash)
  VALUES ('1', 100, 1700000000, 1000000, 1000000, 500000, '0.000000000000000000', 'h');

  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I1}',repeat('1',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED'),
         ('${I2}',repeat('2',64),'${U1}','${W1}','1','no','sell',now() + interval '1 hour','SUBMITTED'),
         ('${I3}',repeat('3',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED'),
         ('${I4}',repeat('4',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED');

  -- R3-02: the ciphertext table no longer holds the salt; the salt lives in
  -- intent_commitments, which has no delete path.
  INSERT INTO intent_secrets (intent_id, ciphertext, nonce, key_version)
  VALUES ('${I1}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1),
         ('${I2}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1),
         ('${I3}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1),
         ('${I4}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1);

  INSERT INTO intent_commitments (intent_id, commitment_salt, commitment)
  VALUES ('${I1}', decode(repeat('ab',32),'hex'), repeat('1', 64)),
         ('${I2}', decode(repeat('cd',32),'hex'), repeat('2', 64)),
         ('${I3}', decode(repeat('ef',32),'hex'), repeat('3', 64)),
         ('${I4}', decode(repeat('12',32),'hex'), repeat('4', 64));

  INSERT INTO market_makers (id, display_name, signing_pubkey, status)
  VALUES ('${M1}','mm1','pk1','ACTIVE');

  -- R3-05: the baseline is now an explicit state, so an RFQ can open without one.
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R1}','${I1}','OPEN','AVAILABLE', 1000, '{}'::jsonb, '1', 100, now(),
          now() + interval '30 seconds');
`);

  // 0a. R3-05: an RFQ with NO baseline must be storable (baseline_state = 'PENDING').
  //     This is the state the system is actually in while OQ-1 is open. Revision 2's
  //     `amm_baseline_out_raw NOT NULL` made it unrepresentable.
  await expectAccept(
    "R3-05: RFQ opens with baseline_state='PENDING' and no baseline payload",
    `INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, baseline_reason, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b7','${I4}','OPEN','UNAVAILABLE',
           'QUOTE_PRIMITIVE_UNAVAILABLE', now() + interval '30 seconds');`,
  );

  // 0b. R3-05: a baseline value without baseline_state='AVAILABLE' must be rejected —
  //     otherwise "we have a baseline" and "we do not" become indistinguishable.
  await expectReject(
    "R3-05: baseline payload present but baseline_state='PENDING'",
    `INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                             amm_quote_json, baseline_market_id, baseline_slot,
                             baseline_computed_at, baseline_reason, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b6','${I2}','OPEN','PENDING', 1000,
           '{}'::jsonb, '1', 100, now(), 'MARKET_STATE_UNAVAILABLE',
           now() + interval '30 seconds');`,
  );

  // 0c. R3-05: a non-AVAILABLE baseline must carry a typed reason.
  await expectReject(
    "R3-05: baseline_state='UNAVAILABLE' without a reason",
    `INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b5','${I3}','OPEN','UNAVAILABLE',
           now() + interval '30 seconds');`,
  );

  // 1. Baseline is mandatory for a ROUTE (C1): a routing decision cannot exist
  //    without a baseline value, unlike an RFQ which may legitimately not have one yet.
  await expectReject(
    "routing decision with NULL amm_baseline_out_raw (C1)",
    `INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000d0','${I2}',1,'[]'::jsonb,'{}'::jsonb,
           1000,NULL,0,0,'{}'::jsonb);`,
  );

  // 2. A zero baseline must be unrepresentable (positive-amount constraint).
  await expectReject(
    "rfq_session with zero baseline",
    `INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                             amm_quote_json, baseline_market_id, baseline_slot,
                             baseline_computed_at, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b8','${I2}','OPEN','AVAILABLE', 0, '{}'::jsonb,
           '1', 100, now(), now() + interval '30 seconds');`,
  );

  // 3. Versioned quotes: v1 and v2 for the same (rfq, mm) must both be storable.
  await expectAccept(
    "quote v1 for (rfq, mm)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state, verified_at)
   VALUES ('${Q1}','${R1}','${M1}',1,'usdcToYes',1000,960,'ALL_OR_NOTHING',1000,
           now() + interval '20 seconds','n1','s1','VALID', now());`,
  );
  await expectAccept(
    "quote v2 arrives while v1 is still VALID — versioning replaces UNIQUE(rfq_id, mm_id)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state)
   VALUES ('${Q2}','${R1}','${M1}',2,'usdcToYes',1000,970,'ALL_OR_NOTHING',1000,
           now() + interval '20 seconds','n2','s2','RECEIVED');`,
  );
  // Promoting v2 supersedes v1 — the transition the state machine must permit.
  // Order matters: the partial unique index is checked per statement, so v1 must
  // leave the ACTIVE set before v2 can enter it.
  await expectAccept(
    "v1 superseded then v2 promoted (explicit SUPERSEDED state)",
    `UPDATE quotes SET state='SUPERSEDED', superseded_by='${Q2}' WHERE id='${Q1}';
   UPDATE quotes SET state='VALID', verified_at=now() WHERE id='${Q2}';`,
    { table: "quotes", id: Q1 },
  );

  // A third revision: v3 arrives RECEIVED (its own index bucket), v2 is superseded
  // pointing at v3, then v3 is promoted. This is why `quotes` can keep a
  // superseded_by self-FK while routing_decisions cannot.
  await expectAccept(
    "v3 arrives RECEIVED while v2 is VALID",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state)
   VALUES ('${Q3}','${R1}','${M1}',3,'usdcToYes',1000,975,'ALL_OR_NOTHING',1000,
           now() + interval '20 seconds','n3','s3','RECEIVED');`,
  );
  await expectAccept(
    "v2 superseded by v3, then v3 promoted",
    `UPDATE quotes SET state='SUPERSEDED', superseded_by='${Q3}' WHERE id='${Q2}';
   UPDATE quotes SET state='VALID', verified_at=now() WHERE id='${Q3}';`,
    { table: "quotes", id: Q2 },
  );

  // 4. Duplicate version must be rejected. State is REJECTED so that neither
  //    partial index can be the cause — the only possible violation is
  //    UNIQUE(rfq_id, mm_id, version).
  await expectReject(
    "duplicate (rfq, mm, version)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state,
                       rejection_code)
   VALUES ('00000000-0000-0000-0000-0000000000cf','${R1}','${M1}',3,'usdcToYes',1000,976,
           'ALL_OR_NOTHING',1000, now() + interval '20 seconds','ncf','scf','REJECTED','DUP');`,
  );

  // 5. Two simultaneously-active quotes for the same (rfq, mm) must be impossible.
  await expectReject(
    "second ACTIVE quote for same (rfq, mm)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state, verified_at)
   VALUES ('00000000-0000-0000-0000-0000000000ce','${R1}','${M1}',4,'usdcToYes',1000,980,
           'ALL_OR_NOTHING',1000, now() + interval '20 seconds','nce','sce','VALID', now());`,
  );

  // 6. SUPERSEDED requires superseded_by. Use Q1 (superseded, still exists) — a
  //    fresh quote with no successor is the case under test.
  await expectReject(
    "SUPERSEDED quote without superseded_by",
    `UPDATE quotes SET state='SUPERSEDED', superseded_by=NULL WHERE id='${Q2}';`,
    { table: "quotes", id: Q2 },
  );

  // 7. PARTIAL_LINEAR requires price_num/price_den.
  await expectReject(
    "PARTIAL_LINEAR without price terms",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000c9','${R1}','${M1}',4,'usdcToYes',1000,960,
           'PARTIAL_LINEAR',1000, now() + interval '20 seconds','n9','s9','RECEIVED');`,
  );

  // 8. ALL_OR_NOTHING must NOT carry price terms.
  await expectReject(
    "ALL_OR_NOTHING carrying price terms",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, price_num, price_den, expires_at, nonce,
                       signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000c8','${R1}','${M1}',5,'usdcToYes',1000,960,
           'ALL_OR_NOTHING',1000, 96, 100, now() + interval '20 seconds','n8','s8','RECEIVED');`,
  );

  // 9. min_fill > max_in must be rejected.
  await expectReject(
    "min_fill_in_raw > max_in_raw",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000c7','${R1}','${M1}',6,'usdcToYes',1000,960,
           'ALL_OR_NOTHING',1000, 5000, now() + interval '20 seconds','n7','s7','RECEIVED');`,
  );

  // 10. A quote whose in_amount exceeds its own max_in is incoherent.
  await expectReject(
    "in_amount_raw > max_in_raw",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000c6','${R1}','${M1}',7,'usdcToYes',5000,960,
           'ALL_OR_NOTHING',1000, now() + interval '20 seconds','n6','s6','RECEIVED');`,
  );

  // 11. Routing decisions: append-only attempts. Two attempts for one intent must coexist.
  await expectAccept(
    "routing decision attempt 1",
    `INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('${D1}','${I1}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);`,
  );
  // Re-route: attempt 1 goes stale and is superseded, then attempt 2 is appended.
  await expectAccept(
    "routing decision attempt 2 appended after attempt 1 is superseded",
    `UPDATE routing_decisions SET superseded_at=now() WHERE id='${D1}';
   INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('${D2}','${I1}',2,'[]'::jsonb,'{}'::jsonb,1050,1000,50,500,'{}'::jsonb);`,
    { table: "routing_decisions", id: D1 },
  );

  // 12. A second *live* decision for the same intent must be impossible.
  await expectReject(
    "second live routing decision for same intent",
    `INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000d9','${I1}',3,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb);`,
  );

  // 13. Duplicate attempt number must be rejected. superseded_at is set so the
  //     only possible violation is UNIQUE(intent_id, attempt).
  await expectReject(
    "duplicate (intent_id, attempt)",
    `INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot, superseded_at)
   VALUES ('00000000-0000-0000-0000-0000000000d8','${I1}',2,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb, now());`,
  );

  // 14. improvement_raw must be internally consistent.
  await expectReject(
    "routing decision with inconsistent improvement_raw",
    `INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot, superseded_at)
   VALUES ('00000000-0000-0000-0000-0000000000d7','${I1}',4,'[]'::jsonb,'{}'::jsonb,
           1050,1000,9999,500,'{}'::jsonb, now());`,
  );

  // 15. Decision legs: at most one AMM leg.
  await expectAccept(
    "decision leg: amm",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',0,'amm',NULL,500,520);`,
  );
  await expectReject(
    "second amm leg on the same decision",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',1,'amm',NULL,500,520);`,
  );
  await expectReject(
    "mm leg without a quote_id",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',2,'mm',NULL,500,520);`,
  );
  await expectAccept(
    "decision leg: mm bound to an exact quote_id",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',1,'mm','${Q1}',500,530);`,
  );

  // 16. Executions: the UNIQUE(quote_id) failure mode. Two AMM-only executions
  //     (mm_quote_id NULL) for one intent must NOT both be unresolved.
  //     I2 gets its own decision so the rejection is the partial unique index,
  //     not a missing FK.
  await db.exec(`
  INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000d3','${I2}',1,'[]'::jsonb,'{}'::jsonb,
          1000,1000,0,0,'{}'::jsonb);
  INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000d4','${I3}',1,'[]'::jsonb,'{}'::jsonb,
          1000,1000,0,0,'{}'::jsonb);
`);
  const D3 = "00000000-0000-0000-0000-0000000000d3";
  const D4 = "00000000-0000-0000-0000-0000000000d4";

  // 28. R3-03, THE CORE ASSERTION: a legitimate initial `BUILDING` row — one whose
  //     transaction has not been constructed yet — must be storable.
  //     Revision 2's `CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL)`
  //     rejected exactly this row, which made the first state of the execution
  //     lifecycle unreachable.
  await expectAccept(
    "R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E1}','${I2}','${D3}',NULL,'idem-1','BUILDING','NOT_BUILT','{}'::jsonb);`,
  );

  // 29. R3-03: a state that requires a signed message cannot be entered while no
  //     transaction exists. Without this, `AWAITING_TRADER_SIG` could name a
  //     signature over nothing.
  await expectReject(
    "R3-03: BUILDING -> AWAITING_TRADER_SIG while tx_state='NOT_BUILT'",
    `UPDATE executions SET state='AWAITING_TRADER_SIG' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );

  // The builder now writes the transaction. This is the only way to leave NOT_BUILT.
  await expectAccept(
    "R3-03: builder persists the tx (tx_state NOT_BUILT -> BUILT)",
    `UPDATE executions SET unsigned_tx_b64='tx1', tx_state='BUILT' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );

  await expectReject(
    "second unresolved AMM-only execution for the same intent",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E2}','${I2}','${D3}',NULL,'idem-2','BUILDING','NOT_BUILT','{}'::jsonb);`,
  );

  // 17. Retry while UNKNOWN must be blocked.
  await expectAccept(
    "execution 1 -> AWAITING_TRADER_SIG -> SUBMITTED -> UNKNOWN",
    `UPDATE executions SET state='AWAITING_TRADER_SIG' WHERE id='${E1}';
   UPDATE executions SET state='SUBMITTED' WHERE id='${E1}';
   UPDATE executions SET state='UNKNOWN' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );
  await expectReject(
    "new execution while previous is UNKNOWN",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E2}','${I2}','${D3}',NULL,'idem-3','BUILDING','NOT_BUILT','{}'::jsonb);`,
  );
  await expectReject(
    "UNKNOWN -> BUILDING retry transition",
    `UPDATE executions SET state='BUILDING' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );

  // 18. Idempotency key must be unique. I3 has no execution, so the only possible
  //     violation is UNIQUE(idempotency_key) — not the unresolved partial index.
  await expectReject(
    "duplicate idempotency_key",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('00000000-0000-0000-0000-0000000000e3','${I3}','${D4}',NULL,'idem-1',
           'BUILDING','NOT_BUILT','{}'::jsonb);`,
  );

  // 19. Illegal transition: SETTLED is not reachable directly from SUBMITTED.
  await expectReject(
    "illegal intent transition SUBMITTED -> SETTLED",
    `UPDATE intents SET state='SETTLED', terminal_at=now() WHERE id='${I1}';`,
    { table: "intents", id: I1 },
  );

  // 20. Legal transition: SUBMITTED -> RFQ_OPEN.
  await expectAccept(
    "legal intent transition SUBMITTED -> RFQ_OPEN",
    `UPDATE intents SET state='RFQ_OPEN' WHERE id='${I1}';`,
    { table: "intents", id: I1 },
  );

  // 21. Receipt: neither leg is unrepresentable. E1 is in UNKNOWN, so this also
  //     exercises the reconciliation path UNKNOWN -> CONFIRMED (the only way out
  //     of UNKNOWN besides FAILED).
  await expectAccept(
    "reconcile UNKNOWN -> CONFIRMED (needed for receipt FK)",
    `UPDATE executions SET state='CONFIRMED', terminal_at=now(), confirmed_at=now(),
                         tx_signature='sig-1' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );
  await expectReject(
    "receipt with neither AMM nor MM leg",
    `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_baseline_out_raw, fee_raw, price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f1','${E1}',repeat('1',64),'1','sig-no-legs',
           100,0,0,now());`,
  );
  await expectReject(
    "receipt with amm_in but no amm_out",
    `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, fee_raw,
                         price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f2','${E1}',repeat('1',64),'1','sig-half-amm',
           100,NULL,100,0,0,now());`,
  );

  // 22. AMM receipt (E1, now CONFIRMED).
  await expectAccept(
    "receipt with an AMM leg and no MM leg",
    `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, fee_raw,
                         price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f4','${E1}',repeat('1',64),'1','sig-amm-only',
           100,110,100,2,10,now());`,
  );

  // 23. MM-only receipt MUST be accepted (the case the original schema forbade).
  //     It needs its own execution: receipts.execution_id is UNIQUE.
  await expectAccept(
    "MM-only execution confirmed (I3, own decision)",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E2}','${I3}','${D4}',NULL,'idem-mm','BUILDING','NOT_BUILT','{}'::jsonb);
   UPDATE executions SET unsigned_tx_b64='txmm', tx_state='BUILT' WHERE id='${E2}';
   UPDATE executions SET state='AWAITING_TRADER_SIG' WHERE id='${E2}';
   UPDATE executions SET state='SUBMITTED' WHERE id='${E2}';
   UPDATE executions SET state='CONFIRMED', terminal_at=now(), confirmed_at=now(),
                         tx_signature='sig-mm' WHERE id='${E2}';`,
  );
  await expectAccept(
    "receipt with MM leg only (no AMM leg) — ADR-0008 C4",
    `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, mm_in_raw,
                         mm_out_raw, fee_raw, price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f3','${E2}',repeat('1',64),'1','sig-mm-only',
           NULL,NULL,100,100,110,0,10,now());`,
  );

  // 23b. Receipt verifications are append-only and may repeat.
  await expectAccept(
    "first receipt verification",
    `INSERT INTO receipt_verifications (id, receipt_id, seq, status, evidence_json,
                                      verifier_version, checked_slot)
   VALUES ('00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-0000000000f3',
           1,'VERIFIED','{}'::jsonb,'v1',100);`,
  );
  await expectAccept(
    "re-verification appends seq 2 (receipts never mutated)",
    `INSERT INTO receipt_verifications (id, receipt_id, seq, status, evidence_json,
                                      verifier_version, checked_slot)
   VALUES ('00000000-0000-0000-0000-0000000000a6','00000000-0000-0000-0000-0000000000f3',
           2,'FAILED','{}'::jsonb,'v1',101);`,
  );
  await expectReject(
    "duplicate (receipt_id, seq)",
    `INSERT INTO receipt_verifications (id, receipt_id, seq, status, evidence_json,
                                      verifier_version)
   VALUES ('00000000-0000-0000-0000-0000000000a7','00000000-0000-0000-0000-0000000000f3',
           2,'VERIFIED','{}'::jsonb,'v1');`,
  );

  // 24. One confirmed execution per intent. tx_state, confirmed_at and tx_signature
  //     are all supplied so no CHECK can be the cause — the only possible violation
  //     is executions_one_confirmed_per_intent.
  await expectReject(
    "second CONFIRMED execution for the same intent",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json, unsigned_tx_b64, terminal_at,
                           confirmed_at, tx_signature)
   VALUES ('00000000-0000-0000-0000-0000000000e9','${I2}','${D3}',NULL,'idem-9',
           'CONFIRMED','BUILT','{}'::jsonb,'tx9', now(), now(), 'sig-9');`,
  );

  // 25. Retention: intent_secrets can be purged while the intent row survives.
  await expectAccept(
    "purge intent_secrets without destroying the intent or its FKs",
    `DELETE FROM intent_secrets WHERE intent_id='${I3}';`,
  );
  await expectAccept(
    "intent mirrors can be purged once explicitly flagged",
    `UPDATE intents SET outcome=NULL, side=NULL, expires_at=NULL, mirrors_purged_at=now()
    WHERE id='${I3}';`,
  );
  await expectReject(
    "mirrors cannot be nulled without setting mirrors_purged_at",
    `UPDATE intents SET outcome=NULL WHERE id='${I2}';`,
  );

  // 31. R3-04: owner_wallet purge, and the two half-purge states it must forbid.
  await expectReject(
    "R3-04: owner_wallet nulled without wallet_purged_at",
    `UPDATE intents SET owner_wallet=NULL WHERE id='${I2}';`,
    { table: "intents", id: I2 },
  );
  await expectReject(
    "R3-04: wallet_purged_at set while owner_wallet is still present",
    `UPDATE intents SET wallet_purged_at=now() WHERE id='${I4}';`,
    { table: "intents", id: I4 },
  );
  await expectAccept(
    "R3-04: owner_wallet purge with its marker (the documented retention statement)",
    `UPDATE intents SET owner_wallet=NULL, wallet_purged_at=now(), updated_at=now()
    WHERE id='${I3}';`,
    { table: "intents", id: I3 },
  );
  const walletGone = await db.query(
    `SELECT owner_wallet IS NULL AS purged, wallet_purged_at IS NOT NULL AS marked,
          owner_user_id IS NOT NULL AS user_kept, commitment IS NOT NULL AS commitment_kept
     FROM intents WHERE id = $1`,
    [I3],
  );
  if (
    walletGone.rows[0].purged &&
    walletGone.rows[0].marked &&
    walletGone.rows[0].user_kept &&
    walletGone.rows[0].commitment_kept
  ) {
    console.log("  + R3-04: purge removes only the wallet; owner_user_id and commitment survive");
    pass++;
  } else {
    console.log(`  x R3-04: purge side effects wrong: ${JSON.stringify(walletGone.rows[0])}`);
    fail++;
  }

  // 32. R3-02, THE CORE ASSERTION: run the ACTUAL retention job from the document
  //     (§2.14.1, between the RETENTION_JOB markers) against a terminal, aged intent,
  //     and prove the commitment salt survives while the ciphertext is destroyed.
  //     Testing a hand-written DELETE here would prove nothing about the shipped job.
  const I7 = "00000000-0000-0000-0000-000000000017";
  const D7 = "00000000-0000-0000-0000-0000000000d7";
  const E7 = "00000000-0000-0000-0000-0000000000e7";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state, terminal_at, created_at)
  VALUES ('${I7}', repeat('7',64),'${U1}','${W1}','1','yes','buy',
          now() - interval '200 days','SETTLED', now() - interval '100 days',
          now() - interval '200 days');
  INSERT INTO intent_secrets (intent_id, ciphertext, nonce, key_version)
  VALUES ('${I7}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1);
  INSERT INTO intent_commitments (intent_id, commitment_salt, commitment)
  VALUES ('${I7}', decode(repeat('77',32),'hex'), repeat('7',64));
  INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D7}','${I7}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
  INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                          state, tx_state, plan_json, unsigned_tx_b64, terminal_at,
                          confirmed_at, tx_signature)
  VALUES ('${E7}','${I7}','${D7}',NULL,'idem-7','CONFIRMED','BUILT','{"plan":1}'::jsonb,
          'tx7', now() - interval '100 days', now() - interval '100 days', 'sig-7');
`);

  const jobMatch = doc.match(/-- RETENTION_JOB_BEGIN[\s\S]*?-- RETENTION_JOB_END/);
  if (!jobMatch) {
    console.log("  x R3-02: retention job block not found in the document");
    fail++;
  } else {
    try {
      await db.exec(jobMatch[0]);
      console.log("  + R3-02: the shipped retention job executes against aged terminal data");
      pass++;
    } catch (error) {
      console.log(`  x R3-02: retention job failed -> ${String(error.message).split("\n")[0]}`);
      fail++;
    }
  }

  const afterJob = await db.query(
    `SELECT
     (SELECT count(*) FROM intent_secrets WHERE intent_id = $1)::int      AS ciphertext_rows,
     (SELECT octet_length(commitment_salt) FROM intent_commitments
       WHERE intent_id = $1)                                              AS salt_len,
     (SELECT owner_wallet IS NULL AND wallet_purged_at IS NOT NULL
        FROM intents WHERE id = $1)                                       AS wallet_purged,
     (SELECT outcome IS NULL AND mirrors_purged_at IS NOT NULL
        FROM intents WHERE id = $1)                                       AS mirrors_purged,
     (SELECT tx_state = 'PURGED' AND tx_purged_at IS NOT NULL
               AND tx_signature IS NOT NULL
        FROM executions WHERE intent_id = $1)                             AS tx_purged_sig_kept,
     -- A confirmed execution's plan is permanent: the purge must NOT have touched it.
     (SELECT plan_json IS NOT NULL AND plan_purged_at IS NULL
        FROM executions WHERE intent_id = $1)                             AS confirmed_plan_kept`,
    [I7],
  );
  const j = afterJob.rows[0];
  if (
    j.ciphertext_rows === 0 &&
    j.salt_len === 32 &&
    j.wallet_purged === true &&
    j.mirrors_purged === true &&
    j.tx_purged_sig_kept === true &&
    j.confirmed_plan_kept === true
  ) {
    console.log(
      "  + R3-02/04: after the real job — ciphertext gone, salt intact (32 B), wallet+mirrors purged, tx purged but signature kept, confirmed plan kept",
    );
    pass++;
  } else {
    console.log(`  x retention job produced the wrong end state: ${JSON.stringify(j)}`);
    fail++;
  }

  // The salt is still readable, and still sufficient to recompute the commitment.
  // (Recomputation itself needs the terms, which the verifier takes from the receipt;
  // this asserts the salt is the surviving input, not that the hash matches.)
  const saltStillUsable = await db.query(
    `SELECT encode(commitment_salt,'hex') = repeat('77',32) AS salt_unchanged,
          commitment = repeat('7',64) AS commitment_unchanged
     FROM intent_commitments WHERE intent_id = $1`,
    [I7],
  );
  if (saltStillUsable.rows[0]?.salt_unchanged && saltStillUsable.rows[0]?.commitment_unchanged) {
    console.log("  + R3-02: the salt is byte-identical after the retention job ran");
    pass++;
  } else {
    console.log(`  x R3-02: salt changed or vanished: ${JSON.stringify(saltStillUsable.rows)}`);
    fail++;
  }

  // 32b. The purge assertion above is only meaningful if the job WOULD have deleted
  //      the ciphertext. Prove the fixture was in scope by checking the row existed
  //      before the job ran (it did — it was inserted above) and that the job's own
  //      predicate matches it.
  const inScope = await db.query(
    `SELECT count(*)::int AS n FROM intents
    WHERE id = $1 AND terminal_at IS NOT NULL
      AND terminal_at < now() - interval '90 days'`,
    [I7],
  );
  if (inScope.rows[0].n === 1) {
    console.log("  + R3-02: the aged fixture is genuinely in the retention job's scope");
    pass++;
  } else {
    console.log("  x R3-02: aged fixture was NOT in scope — the purge assertion is vacuous");
    fail++;
  }

  // The two copies of the commitment must agree, so a divergence is detectable.
  const commitmentMismatch = await db.query(
    `SELECT count(*)::int AS n
     FROM intent_commitments c JOIN intents i ON i.id = c.intent_id
    WHERE c.commitment <> i.commitment`,
  );
  if (commitmentMismatch.rows[0].n === 0) {
    console.log(
      "  + intent_commitments.commitment agrees with intents.commitment for every intent",
    );
    pass++;
  } else {
    console.log(`  x ${commitmentMismatch.rows[0].n} commitment copy/copies disagree`);
    fail++;
  }

  // 33. R3-02: the permanent table is immutable — an UPDATE is rejected by trigger,
  //     not merely by a missing grant.
  await expectReject(
    "R3-02: UPDATE on intent_commitments rejected (append-only trigger)",
    `UPDATE intent_commitments SET commitment_salt = decode(repeat('ff',32),'hex')
    WHERE intent_id='${I3}';`,
    { table: "intent_commitments", key: "intent_id", id: I3 },
  );
  await expectReject(
    "R3-02: DELETE on intent_commitments rejected (this is what the retention job must never do)",
    `DELETE FROM intent_commitments WHERE intent_id='${I3}';`,
    { table: "intent_commitments", key: "intent_id", id: I3 },
  );

  // 34. Check C: receipts and receipt_verifications are append-only by trigger.
  await expectReject(
    "receipts UPDATE rejected (append-only trigger, not merely a grant)",
    `UPDATE receipts SET price_improvement_raw = 999
    WHERE id='00000000-0000-0000-0000-0000000000f4';`,
    { table: "receipts", id: "00000000-0000-0000-0000-0000000000f4" },
  );
  await expectReject(
    "receipts DELETE rejected (append-only trigger)",
    `DELETE FROM receipts WHERE id='00000000-0000-0000-0000-0000000000f4';`,
    { table: "receipts", id: "00000000-0000-0000-0000-0000000000f4" },
  );
  await expectReject(
    "receipt_verifications UPDATE rejected (append-only trigger)",
    `UPDATE receipt_verifications SET status='VERIFIED'
    WHERE id='00000000-0000-0000-0000-0000000000a6';`,
    { table: "receipt_verifications", id: "00000000-0000-0000-0000-0000000000a6" },
  );

  // 35. R3-02: the retention role's grant set is executable, and provably excludes
  //     the permanent tables. Privilege introspection, not prose.
  const priv = await db.query(`SELECT
  has_table_privilege('shroudx_retention','intent_commitments','DELETE')  AS commit_del,
  has_table_privilege('shroudx_retention','intent_commitments','UPDATE')  AS commit_upd,
  has_table_privilege('shroudx_retention','intent_commitments','SELECT')  AS commit_sel,
  has_table_privilege('shroudx_retention','receipts','DELETE')            AS receipt_del,
  has_table_privilege('shroudx_retention','receipts','UPDATE')            AS receipt_upd,
  has_table_privilege('shroudx_retention','receipt_verifications','DELETE') AS rv_del,
  has_table_privilege('shroudx_retention','state_transitions','DELETE')   AS st_del,
  has_table_privilege('shroudx_retention','intent_secrets','DELETE')      AS secret_del,
  has_column_privilege('shroudx_retention','intents','owner_wallet','UPDATE') AS intents_wallet_upd,
  has_column_privilege('shroudx_retention','intents','commitment','UPDATE')   AS intents_commit_upd,
  has_column_privilege('shroudx_retention','executions','tx_signature','UPDATE') AS exec_sig_upd`);
  const p = priv.rows[0];
  if (
    p.commit_del === false &&
    p.commit_upd === false &&
    p.commit_sel === false &&
    p.receipt_del === false &&
    p.receipt_upd === false &&
    p.rv_del === false &&
    p.st_del === false &&
    p.secret_del === true &&
    p.intents_wallet_upd === true &&
    p.intents_commit_upd === false &&
    p.exec_sig_upd === false
  ) {
    console.log(
      "  + R3-02: retention role has NO privilege on permanent tables, and cannot touch commitment/tx_signature",
    );
    pass++;
  } else {
    console.log(`  x retention role privilege set is wrong: ${JSON.stringify(p)}`);
    fail++;
  }

  // 30. R3-03: the exhaustive (state, tx_state) matrix from §2.10.2. Every pair is
  //     attempted; acceptance is compared against the documented table. The row is
  //     deleted between attempts so the partial unique indexes can never be the
  //     reason a pair is rejected.
  const I5 = "00000000-0000-0000-0000-000000000014";
  const D5 = "00000000-0000-0000-0000-0000000000d5";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I5}',repeat('5',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED');
  INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D5}','${I5}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
`);

  // §2.10.2, transcribed. true = the pair must be accepted.
  const TX_MATRIX = {
    BUILDING: { NOT_BUILT: true, BUILT: true, PURGED: false },
    AWAITING_MM_SIG: { NOT_BUILT: false, BUILT: true, PURGED: false },
    AWAITING_TRADER_SIG: { NOT_BUILT: false, BUILT: true, PURGED: false },
    SUBMITTED: { NOT_BUILT: false, BUILT: true, PURGED: false },
    UNKNOWN: { NOT_BUILT: false, BUILT: true, PURGED: false },
    CONFIRMED: { NOT_BUILT: false, BUILT: true, PURGED: true },
    EXPIRED: { NOT_BUILT: false, BUILT: true, PURGED: true },
    FAILED: { NOT_BUILT: true, BUILT: true, PURGED: true },
  };
  const TERMINAL = new Set(["CONFIRMED", "EXPIRED", "FAILED"]);

  /** Build a valid UUID from a small integer, so fixtures cannot be malformed. */
  function uuid(n) {
    return `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
  }

  let matrixBad = 0;
  let matrixCells = 0;
  for (const [state, row] of Object.entries(TX_MATRIX)) {
    for (const [txState, mustAccept] of Object.entries(row)) {
      matrixCells++;
      const id = uuid(0x7a000 + matrixCells);
      await db.exec(`DELETE FROM executions WHERE id = '${id}'`);

      const terminal = TERMINAL.has(state) ? "now()" : "NULL";
      const confirmed = state === "CONFIRMED" ? `now(), 'sig-mx-${matrixCells}'` : `NULL, NULL`;
      const unsignedTx = txState === "BUILT" ? `'tx-mx-${matrixCells}'` : "NULL";
      const purgedAt = txState === "PURGED" ? "now()" : "NULL";

      let accepted;
      try {
        await db.exec(`INSERT INTO executions
        (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key, state, tx_state,
         plan_json, unsigned_tx_b64, tx_purged_at, terminal_at, confirmed_at, tx_signature)
        VALUES ('${id}','${I5}','${D5}',NULL,'idem-mx-${matrixCells}','${state}','${txState}',
                '{}'::jsonb, ${unsignedTx}, ${purgedAt}, ${terminal}, ${confirmed});`);
        accepted = true;
      } catch {
        accepted = false;
      }
      await db.exec(`DELETE FROM executions WHERE id = '${id}'`);

      if (accepted !== mustAccept) {
        console.log(
          `  x (state=${state}, tx_state=${txState}): ${accepted ? "accepted" : "rejected"}, documented ${mustAccept ? "accepted" : "rejected"}`,
        );
        matrixBad++;
      }
    }
  }
  if (matrixBad === 0) {
    console.log(
      `  + R3-03: all ${matrixCells} (state, tx_state) pairs match the documented matrix`,
    );
    pass++;
  } else {
    fail++;
  }

  // 37. R3-05: baseline availability pairing, all four states. Payload presence is
  //     tied to AVAILABLE/STALE, reason presence to STALE/UNAVAILABLE.
  const baselineCases = [
    // [baseline_state, payload, reason, mustAccept]
    ["PENDING", false, null, true],
    ["PENDING", true, null, false],
    ["PENDING", false, "MARKET_STATE_UNAVAILABLE", false],
    ["AVAILABLE", true, null, true],
    ["AVAILABLE", false, null, false],
    ["AVAILABLE", true, "BASELINE_STALE", false],
    ["STALE", true, "BASELINE_STALE", true],
    ["STALE", true, null, false],
    ["STALE", false, "BASELINE_STALE", false],
    ["STALE", true, "MARKET_STATE_UNAVAILABLE", false],
    ["UNAVAILABLE", false, "QUOTE_PRIMITIVE_UNAVAILABLE", true],
    ["UNAVAILABLE", false, null, false],
    ["UNAVAILABLE", true, "QUOTE_PRIMITIVE_UNAVAILABLE", false],
  ];
  let baselineBad = 0;
  let baselineN = 0;
  for (const [state, payload, reason, mustAccept] of baselineCases) {
    baselineN++;
    const id = uuid(0x7b000 + baselineN);
    await db.exec(`DELETE FROM rfq_sessions WHERE id = '${id}'`);
    const payloadSql = payload
      ? `1000, '{}'::jsonb, '1', 100, now()`
      : `NULL, NULL, NULL, NULL, NULL`;
    const reasonSql = reason ? `'${reason}'` : "NULL";
    let accepted;
    try {
      await db.exec(`INSERT INTO rfq_sessions
      (id, intent_id, state, baseline_state, amm_baseline_out_raw, amm_quote_json,
       baseline_market_id, baseline_slot, baseline_computed_at, baseline_reason, closes_at)
      VALUES ('${id}','${I5}','OPEN','${state}', ${payloadSql}, ${reasonSql},
              now() + interval '30 seconds');`);
      accepted = true;
    } catch {
      accepted = false;
    }
    await db.exec(`DELETE FROM rfq_sessions WHERE id = '${id}'`);
    if (accepted !== mustAccept) {
      console.log(
        `  x baseline_state=${state} payload=${payload} reason=${reason}: ${accepted ? "accepted" : "rejected"}, documented ${mustAccept ? "accepted" : "rejected"}`,
      );
      baselineBad++;
    }
  }
  if (baselineBad === 0) {
    console.log(
      `  + R3-05: all ${baselineN} baseline_state/payload/reason combinations match §2.7.1`,
    );
    pass++;
  } else {
    fail++;
  }

  // 26. unsigned_tx_b64 cannot be nulled without moving tx_state to PURGED, and a
  //     purge must record its marker. E1 is CONFIRMED, so it is eligible.
  await expectReject(
    "R3-03: unsigned_tx_b64 nulled without tx_state='PURGED'",
    `UPDATE executions SET unsigned_tx_b64=NULL WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );
  await expectReject(
    "R3-03: tx_state='PURGED' without tx_purged_at",
    `UPDATE executions SET unsigned_tx_b64=NULL, tx_state='PURGED' WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );
  await expectAccept(
    "R3-03: transaction purged with tx_state and marker moved together",
    `UPDATE executions SET unsigned_tx_b64=NULL, tx_state='PURGED', tx_purged_at=now()
    WHERE id='${E1}';`,
    { table: "executions", id: E1 },
  );

  // 27. An UNKNOWN execution's artifact is evidence and may never be purged.
  //     Build a second intent's UNKNOWN execution, then attempt the purge.
  const I6 = "00000000-0000-0000-0000-000000000015";
  const D6 = "00000000-0000-0000-0000-0000000000d6";
  const E6 = "00000000-0000-0000-0000-0000000000e6";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I6}',repeat('6',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED');
  INSERT INTO routing_decisions (id, intent_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D6}','${I6}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
  INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                          state, tx_state, plan_json)
  VALUES ('${E6}','${I6}','${D6}',NULL,'idem-6','BUILDING','NOT_BUILT','{}'::jsonb);
  UPDATE executions SET unsigned_tx_b64='tx6', tx_state='BUILT' WHERE id='${E6}';
  UPDATE executions SET state='AWAITING_TRADER_SIG' WHERE id='${E6}';
  UPDATE executions SET state='SUBMITTED' WHERE id='${E6}';
  UPDATE executions SET state='UNKNOWN' WHERE id='${E6}';
`);
  await expectReject(
    "R3-03: UNKNOWN execution's transaction can never be purged (artifact is evidence)",
    `UPDATE executions SET unsigned_tx_b64=NULL, tx_state='PURGED', tx_purged_at=now()
    WHERE id='${E6}';`,
    { table: "executions", id: E6 },
  );

  // 39. Transition table must contain no self-edges (identity is handled separately).
  const selfEdges = await db.query(
    `SELECT count(*)::int AS n FROM state_transitions WHERE from_state = to_state`,
  );
  if (selfEdges.rows[0].n === 0) {
    console.log("  + state_transitions has no self-edges (identity handled in trigger)");
    pass++;
  } else {
    console.log(`  x state_transitions contains ${selfEdges.rows[0].n} self-edge(s)`);
    fail++;
  }

  // 40. Every terminal state must have zero outgoing edges.
  const terminalLeaks = await db.query(
    `SELECT entity, from_state FROM state_transitions
    WHERE from_state IN ('SETTLED','CANCELLED','REJECTED','SUPERSEDED','CONFIRMED','EXPIRED','FAILED')
    GROUP BY entity, from_state`,
  );
  if (terminalLeaks.rows.length === 0) {
    console.log("  + no outgoing edges from terminal states");
    pass++;
  } else {
    console.log(`  x terminal states have outgoing edges: ${JSON.stringify(terminalLeaks.rows)}`);
    fail++;
  }

  // 41-47. Every partial unique index the review depends on must be present BY NAME.
  // These are asserted last, deliberately: assertion numbers are cited by label in
  // TESTING_STATUS.md, and inserting assertions in the middle silently renumbers every
  // later one — the exact rot that made revision 2's numeric citations unreadable.
  // A rename or a dropped index is now a named failure, not a smaller count.
  const REQUIRED_PARTIAL_UNIQUE = [
    "quotes_one_active_per_mm_rfq",
    "quotes_one_pending_per_mm_rfq",
    "routing_decisions_one_live",
    "routing_decision_legs_one_amm",
    "executions_one_unresolved_per_intent",
    "executions_one_confirmed_per_intent",
    "executions_one_per_quote",
  ];
  const indexNames = new Set(idx.rows.map((r) => r.indexname));
  for (const name of REQUIRED_PARTIAL_UNIQUE) {
    if (indexNames.has(name)) {
      console.log(`  + partial unique index present: ${name}`);
      pass++;
    } else {
      console.log(`  x partial unique index MISSING: ${name}`);
      fail++;
    }
  }

  const ok = fail === 0;
  console.log(`\n${pass} passed, ${fail} failed`);
  console.log(
    `${ok ? "PASS" : "FAIL"}: P2 schema applies and its invariants behave as documented.`,
  );

  // Do NOT call process.exit() here. PGlite's WASM runtime holds live libuv async
  // handles; forcing exit mid-teardown trips an assertion in libuv on Windows
  // (src/win/async.c:94) and masks the real result with exit code 0xC0000409.
  // Setting exitCode and letting the event loop drain is the reliable form.
  await db.close();
  process.exitCode = ok ? 0 : 1;
} // end runAssertions()
