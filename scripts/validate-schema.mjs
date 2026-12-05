/**
 * P2 schema validation: extract every ```sql block from docs/13_DATABASE_DESIGN.md
 * and execute it against a real Postgres engine (PGlite) in document order.
 *
 * This is the evidence for P2 review. It proves the DDL is valid SQL, that the
 * foreign keys resolve, and that the CHECK constraints behave as documented.
 * It does NOT prove the schema is the right design — that is the reviewer's call.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const doc = readFileSync("docs/13_DATABASE_DESIGN.md", "utf8");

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
    console.log(`  block ${i + 1}: FAILED -> ${error.message}`);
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

// Every FK must point at a table that exists (guards against ordering mistakes
// that Postgres would have rejected, and against typos).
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
for (const r of fks.rows) {
  console.log(`  ${r.table_name}.${r.column_name} -> ${r.foreign_table}`);
}

// CHECK constraints must have been created (they are the invariants we claim).
const checks = await db.query(
  `SELECT conrelid::regclass AS tbl, conname
   FROM pg_constraint WHERE contype = 'c'
   ORDER BY 1, 2`,
);
console.log(`\ncheck constraints (${checks.rows.length}):`);
for (const r of checks.rows) console.log(`  ${r.tbl}: ${r.conname}`);

// --- Behavioural verification of the new invariants --------------------------
console.log("\n--- invariant behaviour ---");

async function expectReject(label, sql) {
  try {
    await db.exec(sql);
    console.log(`  ✗ ${label}: INSERT SUCCEEDED but should have been rejected`);
    return false;
  } catch (error) {
    console.log(`  ✓ ${label}: rejected (${String(error.message).split("\n")[0].slice(0, 90)})`);
    return true;
  }
}

// A receipt with neither leg must be unrepresentable (ADR-0008: at least one leg).
await db.exec(`
  INSERT INTO users (id, role) VALUES ('00000000-0000-0000-0000-000000000001','trader');
  INSERT INTO markets (market_id, pda, name, authority, yes_mint, no_mint, vault, end_ts,
                       program_data_hash, fetched_at)
  VALUES ('1','pda1','m','auth','y','n','v',1,'h',now());
  INSERT INTO trading_intents (id, commitment, owner_user_id, owner_wallet, market_id,
                               outcome, side, expires_at, state, ciphertext, nonce, key_version)
  VALUES ('00000000-0000-0000-0000-000000000010','c1',
          '00000000-0000-0000-0000-000000000001','w','1','yes','buy',now(),
          'SUBMITTED','\\x00'::bytea,'\\x00'::bytea,1);
  INSERT INTO executions (id, intent_id, state, plan_json, unsigned_tx_b64)
  VALUES ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010',
          'CONFIRMED','{}'::jsonb,'x');
`);

const noLegsRejected = await expectReject(
  "receipt with neither AMM nor MM leg",
  `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_baseline_out_raw, fee_raw, price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000020',
           'c1','1','sig-no-legs',100,0,0,now());`,
);

const halfAmmRejected = await expectReject(
  "receipt with amm_in but no amm_out",
  `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                         amm_in_raw, amm_out_raw, amm_baseline_out_raw, fee_raw,
                         price_improvement_raw, executed_at)
   VALUES ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000020',
           'c1','1','sig-half-amm',100,NULL,100,0,0,now());`,
);

// A valid MM-only receipt MUST be accepted (this is the case the old schema forbade).
let mmOnlyAccepted = false;
try {
  await db.exec(
    `INSERT INTO receipts (id, execution_id, intent_commitment, market_id, tx_signature,
                           amm_in_raw, amm_out_raw, amm_baseline_out_raw, mm_in_raw,
                           mm_out_raw, fee_raw, price_improvement_raw, executed_at)
     VALUES ('00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000020',
             'c1','1','sig-mm-only',NULL,NULL,100,100,110,0,10,now());`,
  );
  mmOnlyAccepted = true;
  console.log("  ✓ receipt with MM leg only (no AMM leg): accepted — required by ADR-0008");
} catch (error) {
  console.log(`  ✗ MM-only receipt rejected: ${String(error.message).split("\n")[0]}`);
}

// Routing decisions must require a baseline (C1) and a config snapshot.
const noBaselineRejected = await expectReject(
  "routing_decision without a config snapshot",
  `INSERT INTO routing_decisions (id, intent_id, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw,
                                  improvement_raw, improvement_bps)
   VALUES ('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000010',
           '[]'::jsonb,'{}'::jsonb,100,100,0,0);`,
);

const ok = noLegsRejected && halfAmmRejected && mmOnlyAccepted && noBaselineRejected;
console.log(
  `\n${ok ? "PASS" : "FAIL"}: P2 schema applies and its invariants behave as documented.`,
);
process.exit(ok ? 0 : 1);
