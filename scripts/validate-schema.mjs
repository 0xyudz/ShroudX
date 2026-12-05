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
  process.exit(1);
}

// --- Structural verification -------------------------------------------------
const tables = await db.query(
  `SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public' ORDER BY table_name`,
);
console.log(`\ntables created (${tables.rows.length}):`);
console.log("  " + tables.rows.map((r) => r.table_name).join(", "));

const fks = await db.query(
  `SELECT tc.table_name, kcu.column_name, ccu.table_name AS foreign_table
   FROM information_schema.table_constraints tc
   JOIN information_schema.key_column_usage kcu
     ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
   JOIN information_schema.constraint_column_usage ccu
     ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
   WHERE tc.constraint_type = 'FOREIGN KEY'
   ORDER BY tc.table_name, kcu.column_name`,
);
console.log(`\nforeign keys (${fks.rows.length}):`);
for (const r of fks.rows) console.log(`  ${r.table_name}.${r.column_name} -> ${r.foreign_table}`);

const checks = await db.query(
  `SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
   WHERE contype = 'c' ORDER BY 1, 2`,
);
console.log(`\ncheck constraints (${checks.rows.length}):`);

const idx = await db.query(
  `SELECT tablename, indexname FROM pg_indexes
   WHERE schemaname='public' AND indexname IN (
     'quotes_one_live_per_mm_rfq','routing_decisions_one_live',
     'routing_decision_legs_one_amm','executions_one_unresolved_per_intent',
     'executions_one_confirmed_per_intent','executions_one_per_quote')
   ORDER BY indexname`,
);
console.log(`\ncritical partial unique indexes (${idx.rows.length}):`);
for (const r of idx.rows) console.log(`  ${r.tablename}: ${r.indexname}`);

const trg = await db.query(
  `SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`,
);
console.log(`\ntransition triggers (${trg.rows.length}):`);
for (const r of trg.rows) console.log(`  ${r.tbl}: ${r.tgname}`);

// --- Behavioural verification -------------------------------------------------
console.log("\n--- invariant behaviour ---");

let pass = 0;
let fail = 0;

/**
 * An UPDATE that matches zero rows "succeeds" in Postgres and proves nothing.
 * Every assertion that mutates must first prove the target row exists, so a
 * typo'd id cannot masquerade as a passing invariant.
 */
async function rowExists(table, id) {
  const r = await db.query(`SELECT 1 AS n FROM ${table} WHERE id = $1`, [id]);
  return r.rows.length > 0;
}

async function expectReject(label, sql, target) {
  if (target && !(await rowExists(target.table, target.id))) {
    console.log(`  x ${label}: FIXTURE MISSING ${target.table}.id=${target.id}`);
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
  if (target && !(await rowExists(target.table, target.id))) {
    console.log(`  x ${label}: FIXTURE MISSING ${target.table}.id=${target.id}`);
    fail++;
    return;
  }
  try {
    await db.exec(sql);
    console.log(`  + ${label}: accepted`);
    pass++;
  } catch (error) {
    console.log(`  x ${label}: REJECTED -> ${String(error.message).split("\n")[0].slice(0, 100)}`);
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
const R1 = "00000000-0000-0000-0000-0000000000b1";
const Q1 = "00000000-0000-0000-0000-0000000000c1";
const Q2 = "00000000-0000-0000-0000-0000000000c2";
const Q3 = "00000000-0000-0000-0000-0000000000c3";
const D1 = "00000000-0000-0000-0000-0000000000d1";
const D2 = "00000000-0000-0000-0000-0000000000d2";
const E1 = "00000000-0000-0000-0000-0000000000e1";
const E2 = "00000000-0000-0000-0000-0000000000e2";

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
  VALUES ('${I1}','c1','${U1}','w','1','yes','buy',now() + interval '1 hour','SUBMITTED'),
         ('${I2}','c2','${U1}','w','1','no','sell',now() + interval '1 hour','SUBMITTED'),
         ('${I3}','c3','${U1}','w','1','yes','buy',now() + interval '1 hour','SUBMITTED');

  INSERT INTO intent_secrets (intent_id, ciphertext, nonce, key_version, commitment_salt)
  VALUES ('${I1}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1, decode(repeat('ab',32),'hex')),
         ('${I2}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1, decode(repeat('cd',32),'hex')),
         ('${I3}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1, decode(repeat('ef',32),'hex'));

  INSERT INTO market_makers (id, display_name, signing_pubkey, status)
  VALUES ('${M1}','mm1','pk1','ACTIVE');

  INSERT INTO rfq_sessions (id, intent_id, state, amm_baseline_out_raw, amm_quote_json,
                            baseline_market_id, baseline_slot, closes_at)
  VALUES ('${R1}','${I1}','OPEN', 1000, '{}'::jsonb, '1', 100, now() + interval '30 seconds');
`);

// 1. Baseline is mandatory (C1): NULL must be unrepresentable.
await expectReject(
  "rfq_session with NULL amm_baseline_out_raw",
  `INSERT INTO rfq_sessions (id, intent_id, state, amm_baseline_out_raw, amm_quote_json,
                             baseline_market_id, baseline_slot, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b9','${I2}','OPEN', NULL, '{}'::jsonb,
           '1', 100, now() + interval '30 seconds');`,
);

// 2. A zero baseline must be unrepresentable (positive-amount constraint).
await expectReject(
  "rfq_session with zero baseline",
  `INSERT INTO rfq_sessions (id, intent_id, state, amm_baseline_out_raw, amm_quote_json,
                             baseline_market_id, baseline_slot, closes_at)
   VALUES ('00000000-0000-0000-0000-0000000000b8','${I2}','OPEN', 0, '{}'::jsonb,
           '1', 100, now() + interval '30 seconds');`,
);

// 3. Versioned quotes: v1 and v2 for the same (rfq, mm) must both be storable.
await expectAccept(
  "quote v1 for (rfq, mm)",
  `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, expires_at, nonce, signature, state, verified_at)
   VALUES ('${Q1}','${R1}','${M1}',1,'usdcToYes',1000,960,'ALL_OR_NOTHING',1000,
           now() + interval '20 seconds','n1','s1','VALID', now());`,
);
// The MM improves its price. v2 arrives RECEIVED while v1 is still VALID — this is
// exactly what UNIQUE(rfq_id, mm_id) made impossible.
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

await expectAccept(
  "execution 1 (AMM-only, mm_quote_id NULL) BUILDING",
  `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, plan_json, unsigned_tx_b64)
   VALUES ('${E1}','${I2}','${D3}',NULL,'idem-1','BUILDING','{}'::jsonb,'tx1');`,
);
await expectReject(
  "second unresolved AMM-only execution for the same intent",
  `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, plan_json, unsigned_tx_b64)
   VALUES ('${E2}','${I2}','${D3}',NULL,'idem-2','BUILDING','{}'::jsonb,'tx2');`,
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
                           state, plan_json, unsigned_tx_b64)
   VALUES ('${E2}','${I2}','${D3}',NULL,'idem-3','BUILDING','{}'::jsonb,'tx3');`,
);
await expectReject(
  "UNKNOWN -> BUILDING retry transition",
  `UPDATE executions SET state='BUILDING' WHERE id='${E1}';`,
  { table: "executions", id: E1 },
);

// 18. Idempotency key must be unique.
await expectReject(
  "duplicate idempotency_key",
  `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, plan_json, unsigned_tx_b64)
   VALUES ('${E2}','${I3}','${D4}',NULL,'idem-1','BUILDING','{}'::jsonb,'tx4');`,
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
   VALUES ('00000000-0000-0000-0000-0000000000f1','${E1}','c1','1','sig-no-legs',
           100,0,0,now());`,
);
await expectReject(
  "receipt with amm_in but no amm_out",
  `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, fee_raw,
                         price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f2','${E1}','c1','1','sig-half-amm',
           100,NULL,100,0,0,now());`,
);

// 22. AMM receipt (E1, now CONFIRMED).
await expectAccept(
  "receipt with an AMM leg and no MM leg",
  `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, fee_raw,
                         price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-0000000000f4','${E1}','c1','1','sig-amm-only',
           100,110,100,2,10,now());`,
);

// 23. MM-only receipt MUST be accepted (the case the original schema forbade).
//     It needs its own execution: receipts.execution_id is UNIQUE.
await expectAccept(
  "MM-only execution confirmed (I3, own decision)",
  `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, plan_json, unsigned_tx_b64)
   VALUES ('${E2}','${I3}','${D4}',NULL,'idem-mm','BUILDING','{}'::jsonb,'txmm');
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
   VALUES ('00000000-0000-0000-0000-0000000000f3','${E2}','c1','1','sig-mm-only',
           NULL,NULL,100,100,110,0,10,now());`,
);

// 23. Receipt verifications are append-only and may repeat.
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

// 24. One confirmed execution per intent. confirmed_at and tx_signature are
//     supplied so the CHECK constraints cannot be the cause — the only possible
//     violation is executions_one_confirmed_per_intent.
await expectReject(
  "second CONFIRMED execution for the same intent",
  `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, plan_json, unsigned_tx_b64, confirmed_at, tx_signature)
   VALUES ('00000000-0000-0000-0000-0000000000e9','${I2}','${D3}',NULL,'idem-9',
           'CONFIRMED','{}'::jsonb,'tx9', now(), 'sig-9');`,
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

// 26. unsigned_tx_b64 cannot be nulled without recording the purge.
await expectReject(
  "unsigned_tx_b64 nulled without tx_purged_at",
  `UPDATE executions SET unsigned_tx_b64=NULL WHERE id='${E1}';`,
);
await expectAccept(
  "unsigned_tx_b64 purge recorded",
  `UPDATE executions SET unsigned_tx_b64=NULL, tx_purged_at=now() WHERE id='${E1}';`,
);

// 27. Transition table must contain no self-edges (identity is handled separately).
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

// 28. Every terminal state must have zero outgoing edges.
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

const ok = fail === 0;
console.log(`\n${pass} passed, ${fail} failed`);
console.log(`${ok ? "PASS" : "FAIL"}: P2 schema applies and its invariants behave as documented.`);

// Do NOT call process.exit() here. PGlite's WASM runtime holds live libuv async
// handles; forcing exit mid-teardown trips an assertion in libuv on Windows
// (src/win/async.c:94) and masks the real result with exit code 0xC0000409.
// Setting exitCode and letting the event loop drain is the reliable form.
await db.close();
process.exitCode = ok ? 0 : 1;
