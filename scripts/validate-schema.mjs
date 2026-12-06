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
import { createHash } from "node:crypto";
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

  // R4-02: `intent_commitments` now carries the complete public preimage. These
  // helpers keep the fixtures honest: the shape CHECKs require the duplicated
  // fields to agree, so a typo in one copy fails the insert rather than silently
  // creating an unverifiable row.
  function publicTerms(intentId, amountCommitment, mmHash) {
    return JSON.stringify({
      domain: "shroudx.intent.commitment.v1",
      intent_id: intentId,
      market_id: "1",
      outcome: "yes",
      side: "buy",
      expires_at: "2027-01-01T00:00:00Z",
      amount_commitment: amountCommitment,
      mm_allowlist_hash: mmHash,
    });
  }

  /** A full `intent_commitments` tuple: (intent_id, salt, digest, json, amount, mm). */
  function commitmentRow(intentId, saltHex, digest, amountCommitment, mmHash) {
    const json = publicTerms(intentId, amountCommitment, mmHash).replace(/'/g, "''");
    return `('${intentId}', decode('${saltHex}','hex'), '${digest}', '${json}'::jsonb, '${amountCommitment}', '${mmHash}')`;
  }

  // R4-02: the canonical preimage, implemented exactly as 08_PRIVACY_MODEL.md §4.3
  // specifies. It is rebuilt from the FIELDS, never from JSON.stringify(object):
  // Postgres jsonb reorders keys, so serialisation order must be a property of the
  // spec, not of whatever object happened to be in memory.
  //
  // R6 REPAIR (R5-D-03). In Revision 5 this block only ever hashed the OUTER
  // preimage, and the two inner digests were supplied as the hardcoded constants
  // G_AMOUNT / G_MM. So a wrong inner formula was structurally invisible: the
  // gate recomputed SHA-256 over whatever inner strings it was handed and
  // compared that to a constant derived from the same strings. The gate was
  // green and blind. The functions below now compute BOTH inner digests from
  // their own preimages, so the assertion exercises the whole formula.
  const TERM_KEYS = [
    "domain",
    "intent_id",
    "market_id",
    "outcome",
    "side",
    "expires_at",
    "amount_commitment",
    "mm_allowlist_hash",
  ];

  function canonicalTerms(obj) {
    return (
      "{" +
      TERM_KEYS.map((k) => `${JSON.stringify(k)}:${JSON.stringify(String(obj[k]))}`).join(",") +
      "}"
    );
  }

  /**
   * Inner amount commitment, from its preimage (§4.3.1):
   *   DOMAIN ‖ sep ‖ intent_id ‖ sep ‖ in_amount_raw ‖ sep ‖ min_out_raw
   *
   * `sep` is a parameter ONLY so the historical-defect regression below can
   * reproduce the superseded 0x7c variant. Production callers never pass it.
   */
  function computeAmountCommitment(intentId, inAmountRaw, minOutRaw, sep = 0x00) {
    const s = Buffer.from([sep]);
    const preimage = Buffer.concat([
      Buffer.from("shroudx.intent.amount.v1", "utf8"),
      s,
      Buffer.from(String(intentId), "utf8"),
      s,
      Buffer.from(String(inAmountRaw), "utf8"),
      s,
      Buffer.from(String(minOutRaw), "utf8"),
    ]);
    return createHash("sha256").update(preimage).digest("hex");
  }

  /** Inner allowlist commitment, from its preimage (§4.3.1). */
  function computeMmAllowlistHash(mmIds, sep = 0x00) {
    const s = Buffer.from([sep]);
    const joined = [...mmIds].sort().join(",");
    const preimage = Buffer.concat([
      Buffer.from("shroudx.intent.mm_allowlist.v1", "utf8"),
      s,
      Buffer.from(joined, "utf8"),
    ]);
    return createHash("sha256").update(preimage).digest("hex");
  }

  function recomputeCommitment(termsOrJson, saltHex, sep = 0x00) {
    const terms = typeof termsOrJson === "string" ? JSON.parse(termsOrJson) : termsOrJson;
    const preimage = Buffer.concat([
      Buffer.from("shroudx.intent.commitment.v1", "utf8"),
      Buffer.from([sep]),
      Buffer.from(saltHex, "hex"),
      Buffer.from([sep]),
      Buffer.from(canonicalTerms(terms), "utf8"),
    ]);
    return createHash("sha256").update(preimage).digest("hex");
  }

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

  INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                  public_terms, amount_commitment, mm_allowlist_hash)
  VALUES ${commitmentRow(I1, "ab".repeat(32), "1".repeat(64), "a".repeat(64), "b".repeat(64))},
         ${commitmentRow(I2, "cd".repeat(32), "2".repeat(64), "c".repeat(64), "d".repeat(64))},
         ${commitmentRow(I3, "ef".repeat(32), "3".repeat(64), "e".repeat(64), "f".repeat(64))},
         ${commitmentRow(I4, "12".repeat(32), "4".repeat(64), "1".repeat(64), "2".repeat(64))};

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

  // R4-05: a routing decision now names the RFQ it was computed for, so every
  // intent used by a decision needs one. I2 and I3 had no RFQ until now; creating
  // them here (after the negative baseline cases above) keeps those cases failing
  // for the CHECK they target, not for a duplicate `intent_id`.
  const R2 = "00000000-0000-0000-0000-0000000000b2";
  const R3 = "00000000-0000-0000-0000-0000000000b3";
  await db.exec(`
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R2}','${I2}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds'),
         ('${R3}','${I3}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds');
  `);

  // 1. Baseline is mandatory for a ROUTE (C1): a routing decision cannot exist
  //    without a baseline value, unlike an RFQ which may legitimately not have one yet.
  await expectReject(
    "routing decision with NULL amm_baseline_out_raw (C1)",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000d0','${I2}','${R2}',1,'[]'::jsonb,'{}'::jsonb,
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
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature,
                       state, verified_at)
   VALUES ('${Q1}','${R1}','${M1}',1,'usdcToYes',1000,960,'ALL_OR_NOTHING',1000,1000,
           now() + interval '20 seconds','n1','s1','VALID', now());`,
  );
  await expectAccept(
    "quote v2 arrives while v1 is still VALID — versioning replaces UNIQUE(rfq_id, mm_id)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state)
   VALUES ('${Q2}','${R1}','${M1}',2,'usdcToYes',1000,970,'ALL_OR_NOTHING',1000,1000,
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
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state)
   VALUES ('${Q3}','${R1}','${M1}',3,'usdcToYes',1000,975,'ALL_OR_NOTHING',1000,1000,
           now() + interval '20 seconds','n3','s3','RECEIVED');`,
  );
  await expectAccept(
    "v2 superseded by v3, then v3 promoted",
    `UPDATE quotes SET state='SUPERSEDED', superseded_by='${Q3}' WHERE id='${Q2}';
   UPDATE quotes SET state='VALID', verified_at=now() WHERE id='${Q3}';
   -- R4-05/R4-09: the router SELECTS one quote. Only a SELECTED quote may be
   -- bound by a decision leg or an execution, so the fixture selects v3.
   UPDATE quotes SET state='SELECTED' WHERE id='${Q3}';`,
    { table: "quotes", id: Q2 },
  );

  // 4. Duplicate version must be rejected. State is REJECTED so that neither
  //    partial index can be the cause — the only possible violation is
  //    UNIQUE(rfq_id, mm_id, version).
  await expectReject(
    "duplicate (rfq, mm, version)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state,
                       rejection_code)
   VALUES ('00000000-0000-0000-0000-0000000000cf','${R1}','${M1}',3,'usdcToYes',1000,976,
           'ALL_OR_NOTHING',1000,1000, now() + interval '20 seconds','ncf','scf','REJECTED','DUP');`,
  );

  // 5. Two simultaneously-active quotes for the same (rfq, mm) must be impossible.
  await expectReject(
    "second ACTIVE quote for same (rfq, mm)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature,
                       state, verified_at)
   VALUES ('00000000-0000-0000-0000-0000000000ce','${R1}','${M1}',4,'usdcToYes',1000,980,
           'ALL_OR_NOTHING',1000,1000, now() + interval '20 seconds','nce','sce','VALID', now());`,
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
                       fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den, expires_at,
                       nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000c8','${R1}','${M1}',5,'usdcToYes',1000,960,
           'ALL_OR_NOTHING',1000, 1000, 96, 100, now() + interval '20 seconds','n8','s8','RECEIVED');`,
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
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('${D1}','${I1}','${R1}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);`,
  );
  // Re-route: attempt 1 goes stale and is superseded, then attempt 2 is appended.
  await expectAccept(
    "routing decision attempt 2 appended after attempt 1 is superseded",
    `UPDATE routing_decisions SET superseded_at=now() WHERE id='${D1}';
   INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('${D2}','${I1}','${R1}',2,'[]'::jsonb,'{}'::jsonb,1050,1000,50,500,'{}'::jsonb);`,
    { table: "routing_decisions", id: D1 },
  );

  // 12. A second *live* decision for the same intent must be impossible.
  await expectReject(
    "second live routing decision for same intent",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000d9','${I1}','${R1}',3,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb);`,
  );

  // 13. Duplicate attempt number must be rejected. superseded_at is set so the
  //     only possible violation is UNIQUE(intent_id, attempt).
  await expectReject(
    "duplicate (intent_id, attempt)",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot, superseded_at)
   VALUES ('00000000-0000-0000-0000-0000000000d8','${I1}','${R1}',2,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb, now());`,
  );

  // 14. improvement_raw must be internally consistent.
  await expectReject(
    "routing decision with inconsistent improvement_raw",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                  objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                  improvement_bps, config_snapshot, superseded_at)
   VALUES ('00000000-0000-0000-0000-0000000000d7','${I1}','${R1}',4,'[]'::jsonb,'{}'::jsonb,
           1050,1000,9999,500,'{}'::jsonb, now());`,
  );

  // 15. Decision legs: at most one AMM leg.
  await expectAccept(
    "decision leg: amm",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',0,'amm',NULL,'${I1}','${R1}',NULL,500,520);`,
  );
  await expectReject(
    "second amm leg on the same decision",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',1,'amm',NULL,'${I1}','${R1}',NULL,500,520);`,
  );
  await expectReject(
    "mm leg without a quote_id",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',2,'mm',NULL,'${I1}','${R1}','${M1}',500,520);`,
  );
  await expectAccept(
    "decision leg: mm bound to an exact quote_id",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',1,'mm','${Q3}','${I1}','${R1}','${M1}',500,530);`,
  );

  // 16. Executions: the UNIQUE(quote_id) failure mode. Two AMM-only executions
  //     (mm_quote_id NULL) for one intent must NOT both be unresolved.
  //     I2 gets its own decision so the rejection is the partial unique index,
  //     not a missing FK.
  await db.exec(`
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000d3','${I2}','${R2}',1,'[]'::jsonb,'{}'::jsonb,
          1000,1000,0,0,'{}'::jsonb);
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('00000000-0000-0000-0000-0000000000d4','${I3}','${R3}',1,'[]'::jsonb,'{}'::jsonb,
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
  const R7 = "00000000-0000-0000-0000-0000000000ba";
  const Q7 = "00000000-0000-0000-0000-0000000000ca";
  const D7 = "00000000-0000-0000-0000-0000000000d7";
  const E7 = "00000000-0000-0000-0000-0000000000e7";

  // R4-01: an aged RFQ that IS referenced by a decision, a leg and an execution —
  // R8 must retain it — and an aged RFQ that is NOT referenced, which R8 must prune.
  const IU = "00000000-0000-0000-0000-000000000018";
  const RU = "00000000-0000-0000-0000-0000000000bb";
  const QU = "00000000-0000-0000-0000-0000000000cb";

  // R4-02 golden vector. The same constants are published in
  // 08_PRIVACY_MODEL.md §4.3.5 and 34_COMMITMENT_CANONICALIZATION_REPAIR.md §3.
  //
  // CORRECTED IN REVISION 6 (R5-D-01 / OQ-12). Revision 5's G_AMOUNT/G_MM were
  // the published inner digests, which reproduce only with a 0x7c separator —
  // the formula in §4.3.1 mandates 0x00. The published pair was therefore not
  // the output of the formula it was documented under. The values below are
  // the formula-consistent ones (every preimage uses 0x00). The superseded
  // pair is retained as a LABELLED regression fixture so the defect stays
  // detectable rather than merely fixed.
  const GB9 = "00000000-0000-0000-0000-0000000000b9";
  const G_SALT = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
  const G_IN_RAW = "1000000";
  const G_MIN_OUT = "950000";
  const G_MM_IDS = ["00000000-0000-0000-0000-0000000000a1"];
  const G_AMOUNT = "7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7";
  const G_MM = "f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e";
  const G_COMMITMENT = "fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0";
  // Superseded values from Revision 5 — expected fixture values only, never
  // computed from the implementation under test.
  //
  // NOTE the asymmetry, which is the whole point of R5-D-01: G_HIST_AMOUNT and
  // G_HIST_MM use 0x7c at their INNER boundaries, but G_HIST_COMMITMENT was
  // always an outer 0x00 digest — it is the 0x00 outer over those 0x7c inners.
  // So it is a MIXED artifact, not a uniformly historical one. It is the value a
  // caller gets by fixing the outer rule and forgetting the inner ones, which is
  // exactly the state this gate must refuse.
  const G_HIST_AMOUNT = "03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93";
  const G_HIST_MM = "c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984";
  const G_HIST_COMMITMENT = "d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5";

  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state, terminal_at, created_at)
  VALUES ('${I7}', repeat('7',64),'${U1}','${W1}','1','yes','buy',
          now() - interval '200 days','SETTLED', now() - interval '100 days',
          now() - interval '200 days');
  INSERT INTO intent_secrets (intent_id, ciphertext, nonce, key_version)
  VALUES ('${I7}','\\x00'::bytea, decode(repeat('00',24),'hex'), 1);
  INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                  public_terms, amount_commitment, mm_allowlist_hash)
  VALUES ${commitmentRow(I7, "77".repeat(32), "7".repeat(64), "7".repeat(64), "8".repeat(64))};

  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, opened_at, closes_at)
  VALUES ('${R7}','${I7}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() - interval '400 days', now() - interval '399 days');

  INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                      fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature,
                      state, verified_at, received_at)
  VALUES ('${Q7}','${R7}','${M1}',1,'usdcToYes',1000,960,'ALL_OR_NOTHING',1000,1000,
          now() - interval '400 days' + interval '20 seconds','n7','s7','SELECTED', now(),
          now() - interval '400 days');

  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D7}','${I7}','${R7}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);

  INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                     intent_id, rfq_id, mm_id,
                                     in_amount_raw, out_amount_raw)
  VALUES ('${D7}',0,'mm','${Q7}','${I7}','${R7}','${M1}',500,480);

  INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                          state, tx_state, plan_json, unsigned_tx_b64, terminal_at,
                          confirmed_at, tx_signature)
  VALUES ('${E7}','${I7}','${D7}','${Q7}','idem-7','CONFIRMED','BUILT','{"plan":1}'::jsonb,
          'tx7', now() - interval '100 days', now() - interval '100 days', 'sig-7');

  -- R4-01 negative fixture: aged, never routed. R8 must delete it and its quote.
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state, terminal_at, created_at)
  VALUES ('${IU}', repeat('8',64),'${U1}','${W1}','1','yes','buy',
          now() - interval '200 days','FAILED', now() - interval '100 days',
          now() - interval '200 days');
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, opened_at, closes_at)
  VALUES ('${RU}','${IU}','CLOSED','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() - interval '400 days', now() - interval '399 days');
  INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                      fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature,
                      state, received_at)
  VALUES ('${QU}','${RU}','${M1}',1,'usdcToYes',1000,960,'ALL_OR_NOTHING',1000,1000,
          now() - interval '400 days' + interval '20 seconds','nu','su','RECEIVED',
          now() - interval '400 days');

  -- R4-02 golden vector, aged so the retention job purges the intents mirrors.
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state, terminal_at, created_at)
  VALUES ('${GB9}', '${G_COMMITMENT}','${U1}','${W1}','1','yes','buy',
          '2027-01-01T00:00:00Z','SETTLED', now() - interval '100 days',
          now() - interval '200 days');
  INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                  public_terms, amount_commitment, mm_allowlist_hash)
  VALUES ${commitmentRow(GB9, G_SALT, G_COMMITMENT, G_AMOUNT, G_MM)};

  -- R4-04 fixtures: aged events must be archived then deleted; a fresh one must survive.
  INSERT INTO domain_events (id, type, aggregate, aggregate_id, payload, created_at)
  VALUES (9001,'intent.settled','intent','${I7}','{"k":1}'::jsonb, now() - interval '400 days'),
         (9002,'intent.failed','intent','${IU}','{"k":2}'::jsonb, now() - interval '400 days'),
         (9003,'intent.settled','intent','${GB9}','{"k":3}'::jsonb, now());
  INSERT INTO audit_events (id, actor_type, action, metadata, created_at)
  VALUES (8001,'system','retention.test','{}'::jsonb, now() - interval '400 days'),
         (8002,'system','retention.test','{}'::jsonb, now() - interval '400 days'),
         (8003,'system','retention.test','{}'::jsonb, now());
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
  const R5 = "00000000-0000-0000-0000-0000000000b4";
  const D5 = "00000000-0000-0000-0000-0000000000d5";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I5}',repeat('5',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED');
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R5}','${I5}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds');
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D5}','${I5}','${R5}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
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
  //     A dedicated intent, because `rfq_sessions.intent_id` is UNIQUE and I5 already
  //     owns the RFQ its routing decision names.
  const I5B = "00000000-0000-0000-0000-000000000019";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I5B}',repeat('9',64),'${U1}','${W1}','1','yes','buy',
          now() + interval '1 hour','SUBMITTED');
  `);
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
      VALUES ('${id}','${I5B}','OPEN','${state}', ${payloadSql}, ${reasonSql},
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
  const R6 = "00000000-0000-0000-0000-0000000000b5";
  const D6 = "00000000-0000-0000-0000-0000000000d6";
  const E6 = "00000000-0000-0000-0000-0000000000e6";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I6}',repeat('6',64),'${U1}','${W1}','1','yes','buy',now() + interval '1 hour','SUBMITTED');
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R6}','${I6}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds');
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D6}','${I6}','${R6}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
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

  // =====================================================================================
  // Revision 4 assertions (R4-01 … R4-09). Each one is a claim the review asked to be
  // proven rather than asserted, and each has a matching negative control in
  // scripts/validate-schema.negtest.mjs.
  // =====================================================================================

  // --- R4-01: R8 must prune unreferenced RFQs and retain referenced ones --------------
  // The retention job ran above against two aged RFQs: R7 (referenced by a decision, a
  // leg and a CONFIRMED execution) and RU (never routed). Deleting R7 would have
  // destroyed the quote a receipt is verified against; deleting RU is correct pruning.
  const r8 = await db.query(
    `SELECT
       (SELECT count(*) FROM rfq_sessions WHERE id = $1)::int            AS referenced_rfq,
       (SELECT count(*) FROM quotes WHERE id = $2)::int                  AS referenced_quote,
       (SELECT count(*) FROM routing_decision_legs
         WHERE decision_id = $3 AND quote_id = $2)::int                  AS referenced_leg,
       (SELECT count(*) FROM executions WHERE id = $4)::int              AS referenced_exec,
       (SELECT count(*) FROM rfq_sessions WHERE id = $5)::int            AS pruned_rfq,
       (SELECT count(*) FROM quotes WHERE id = $6)::int                  AS pruned_quote`,
    [R7, Q7, D7, E7, RU, QU],
  );
  const r8r = r8.rows[0];
  if (
    r8r.referenced_rfq === 1 &&
    r8r.referenced_quote === 1 &&
    r8r.referenced_leg === 1 &&
    r8r.referenced_exec === 1 &&
    r8r.pruned_rfq === 0 &&
    r8r.pruned_quote === 0
  ) {
    console.log(
      "  + R4-01: R8 retained the referenced RFQ + quote + leg + execution, and pruned the unreferenced aged RFQ + quote",
    );
    pass++;
  } else {
    console.log(`  x R4-01: R8 retention outcome wrong: ${JSON.stringify(r8r)}`);
    fail++;
  }

  // The retained row must still be *usable as evidence*, not merely present: the leg
  // must still resolve to a quote whose signed terms are intact.
  const r8Evidence = await db.query(
    `SELECT l.quote_id = $1 AS leg_points_at_quote,
            q.price_num IS NOT DISTINCT FROM NULL AS quote_terms_nullable,
            q.in_amount_raw = 1000 AS quote_amount_intact,
            q.state = 'SELECTED' AS quote_still_selected
       FROM routing_decision_legs l JOIN quotes q ON q.id = l.quote_id
      WHERE l.decision_id = $2`,
    [Q7, D7],
  );
  if (
    r8Evidence.rows[0]?.leg_points_at_quote === true &&
    r8Evidence.rows[0]?.quote_amount_intact === true &&
    r8Evidence.rows[0]?.quote_still_selected === true
  ) {
    console.log("  + R4-01: the retained leg still resolves to its quote and terms");
    pass++;
  } else {
    console.log(
      `  x R4-01: retained evidence is not resolvable: ${JSON.stringify(r8Evidence.rows)}`,
    );
    fail++;
  }

  // --- R4-02: the canonical commitment, recomputed from retained fields --------------
  //
  // This block is the R5-D-03 repair. Three things are asserted, in order of
  // increasing strength:
  //
  //   1. both INNER digests recompute from their own preimages, and match both
  //      the retained columns and the published constants;
  //   2. the OUTER digest recomputes over the *recomputed* inners, not over the
  //      retained strings — so a wrong inner formula cannot hide behind a
  //      consistent outer hash;
  //   3. the historical 0x7c variant still reproduces the superseded constants,
  //      proving the defect is understood rather than merely overwritten.
  const golden = await db.query(
    `SELECT encode(commitment_salt,'hex') AS salt_hex,
            commitment, public_terms, amount_commitment, mm_allowlist_hash
       FROM intent_commitments WHERE intent_id = $1`,
    [GB9],
  );
  const g = golden.rows[0];

  // (1) inner digests from preimages
  const gAmount = computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT);
  const gMm = computeMmAllowlistHash(G_MM_IDS);
  if (g && gAmount === G_AMOUNT && gMm === G_MM) {
    console.log(
      "  + R4-02: both inner digests recompute from their preimages and match the published constants",
    );
    pass++;
  } else {
    console.log(
      `  x R4-02: inner digest mismatch — amount ${gAmount} (want ${G_AMOUNT}), allowlist ${gMm} (want ${G_MM})`,
    );
    fail++;
  }

  // The golden vector has exactly ONE market maker, so it cannot distinguish the
  // allowlist delimiter: `[a].join(",")` and `[a].join(";")` are both `a`. The
  // assertion below pins the delimiter on a multi-id set, assembling the
  // preimage by hand so it does not depend on the helper under test.
  {
    const ids = [
      "00000000-0000-0000-0000-0000000000a1",
      "00000000-0000-0000-0000-0000000000a2",
      "00000000-0000-0000-0000-0000000000a3",
    ];
    const expectedPreimage = Buffer.concat([
      Buffer.from("shroudx.intent.mm_allowlist.v1", "utf8"),
      Buffer.from([0x00]),
      Buffer.from(`${ids[0]},${ids[1]},${ids[2]}`, "utf8"),
    ]);
    const expected = createHash("sha256").update(expectedPreimage).digest("hex");
    // Feed them shuffled: sorted order is part of the contract.
    const computed = computeMmAllowlistHash([ids[2], ids[0], ids[1]]);
    // The byte between the first and second id really is 0x2c (',').
    const commaIndex = "shroudx.intent.mm_allowlist.v1".length + 1 + ids[0].length;
    if (computed === expected && expectedPreimage[commaIndex] === 0x2c) {
      console.log(
        "  + R4-02: allowlist delimiter is a literal 0x2c comma, proven on a three-id set",
      );
      pass++;
    } else {
      console.log(
        `  x R4-02: allowlist delimiter is not a comma — computed ${computed}, want ${expected}`,
      );
      fail++;
    }
  }

  // The retained columns must agree with the recomputed inners. A row whose
  // inner columns disagree with its own preimage is corrupt, not merely stale.
  if (
    g &&
    g.amount_commitment === gAmount &&
    g.mm_allowlist_hash === gMm &&
    g.public_terms.amount_commitment === gAmount &&
    g.public_terms.mm_allowlist_hash === gMm
  ) {
    console.log("  + R4-02: retained inner columns agree with the recomputed inners");
    pass++;
  } else {
    console.log(
      `  x R4-02: retained inner columns disagree with their preimages: ${JSON.stringify(
        g && {
          column_amount: g.amount_commitment,
          recomputed_amount: gAmount,
          column_mm: g.mm_allowlist_hash,
          recomputed_mm: gMm,
        },
      )}`,
    );
    fail++;
  }

  // (2) outer digest over the RECOMPUTED inners. This is the assertion that was
  // structurally blind in Revision 5.
  const gTerms = g
    ? { ...g.public_terms, amount_commitment: gAmount, mm_allowlist_hash: gMm }
    : null;
  const gRecomputed = gTerms ? recomputeCommitment(gTerms, g.salt_hex) : null;
  if (g && gRecomputed === G_COMMITMENT && g.commitment === G_COMMITMENT) {
    console.log(
      "  + R4-02: golden vector reproduces — SHA-256(domain‖0x00‖salt‖0x00‖canonical_json) matches the published digest",
    );
    pass++;
  } else {
    console.log(
      `  x R4-02: golden vector mismatch — published ${G_COMMITMENT}, row ${g?.commitment}, recomputed ${gRecomputed}`,
    );
    fail++;
  }

  // (3) historical regression: the superseded vector must still be reproducible
  // under the superseded separator, or this repair cannot be shown to be a
  // repair of a specific known defect.
  //
  // Length assertions first: a hand-transcribed digest that lost two characters
  // still prints as a plausible-looking hex string and would make this
  // comparison fail with no useful message. Pinning the length converts a
  // silent transcription slip into a named error.
  for (const [label, value] of [
    ["G_AMOUNT", G_AMOUNT],
    ["G_MM", G_MM],
    ["G_COMMITMENT", G_COMMITMENT],
    ["G_HIST_AMOUNT", G_HIST_AMOUNT],
    ["G_HIST_MM", G_HIST_MM],
    ["G_HIST_COMMITMENT", G_HIST_COMMITMENT],
  ]) {
    if (value.length !== 64 || !/^[0-9a-f]{64}$/.test(value)) {
      console.log(`  x R4-02: ${label} is not a 64-character lowercase hex digest`);
      fail++;
    }
  }
  const histAmount = computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT, 0x7c);
  const histMm = computeMmAllowlistHash(G_MM_IDS, 0x7c);
  const histJson = canonicalTerms({
    domain: "shroudx.intent.commitment.v1",
    intent_id: GB9,
    market_id: "1",
    outcome: "yes",
    side: "buy",
    expires_at: "2027-01-01T00:00:00Z",
    amount_commitment: histAmount,
    mm_allowlist_hash: histMm,
  });
  const histOuter = createHash("sha256")
    .update(
      Buffer.concat([
        Buffer.from("shroudx.intent.commitment.v1", "utf8"),
        Buffer.from([0x00]),
        Buffer.from(G_SALT, "hex"),
        Buffer.from([0x00]),
        Buffer.from(histJson, "utf8"),
      ]),
    )
    .digest("hex");
  if (
    histAmount === G_HIST_AMOUNT &&
    histMm === G_HIST_MM &&
    histOuter === G_HIST_COMMITMENT &&
    gRecomputed !== G_HIST_COMMITMENT
  ) {
    console.log(
      "  + R4-02: the superseded vector is reproduced exactly (0x7c inners under a 0x00 outer), and the corrected vector differs from it",
    );
    pass++;
  } else {
    console.log(
      `  x R4-02: historical regression fixture does not reproduce: ${histAmount} / ${histMm} / ${histOuter}`,
    );
    fail++;
  }

  // (3b) All four outer/inner separator combinations must be DISTINCT.
  //
  // This is the assertion R5-D-03 lacked. In Revision 5 the gate recomputed the
  // outer digest over hardcoded inner constants, so it could not tell a mixed
  // artifact (correct outer, defective inner) from a correct one. Computing all
  // four and requiring pairwise distinctness makes "the inners were actually
  // used" a property of the gate rather than a hope. If a future edit made any
  // inner separator parameter be ignored, two of these would collide.
  const outerCombos = {
    "0x00/0x00": recomputeCommitment(
      {
        domain: "shroudx.intent.commitment.v1",
        intent_id: GB9,
        market_id: "1",
        outcome: "yes",
        side: "buy",
        expires_at: "2027-01-01T00:00:00Z",
        amount_commitment: computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT, 0x00),
        mm_allowlist_hash: computeMmAllowlistHash(G_MM_IDS, 0x00),
      },
      G_SALT,
      0x00,
    ),
    "0x00/0x7c": recomputeCommitment(
      {
        domain: "shroudx.intent.commitment.v1",
        intent_id: GB9,
        market_id: "1",
        outcome: "yes",
        side: "buy",
        expires_at: "2027-01-01T00:00:00Z",
        amount_commitment: computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT, 0x7c),
        mm_allowlist_hash: computeMmAllowlistHash(G_MM_IDS, 0x7c),
      },
      G_SALT,
      0x00,
    ),
    "0x7c/0x00": recomputeCommitment(
      {
        domain: "shroudx.intent.commitment.v1",
        intent_id: GB9,
        market_id: "1",
        outcome: "yes",
        side: "buy",
        expires_at: "2027-01-01T00:00:00Z",
        amount_commitment: computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT, 0x00),
        mm_allowlist_hash: computeMmAllowlistHash(G_MM_IDS, 0x00),
      },
      G_SALT,
      0x7c,
    ),
    "0x7c/0x7c": recomputeCommitment(
      {
        domain: "shroudx.intent.commitment.v1",
        intent_id: GB9,
        market_id: "1",
        outcome: "yes",
        side: "buy",
        expires_at: "2027-01-01T00:00:00Z",
        amount_commitment: computeAmountCommitment(GB9, G_IN_RAW, G_MIN_OUT, 0x7c),
        mm_allowlist_hash: computeMmAllowlistHash(G_MM_IDS, 0x7c),
      },
      G_SALT,
      0x7c,
    ),
  };
  const comboValues = Object.values(outerCombos);
  const allDistinct = new Set(comboValues).size === 4;
  if (
    allDistinct &&
    outerCombos["0x00/0x00"] === G_COMMITMENT &&
    outerCombos["0x00/0x7c"] === G_HIST_COMMITMENT
  ) {
    console.log(
      "  + R4-02: all four separator combinations are pairwise distinct, and the mixed one is pinned to the published value",
    );
    pass++;
  } else {
    console.log(
      `  x R4-02: separator combinations are not distinct or are mislabelled: ${JSON.stringify(outerCombos)}`,
    );
    fail++;
  }

  // Independent path: the same terms serialised from a differently-ordered object must
  // yield the same digest. This is what makes "canonical" mean something.
  // `gTerms` carries the RECOMPUTED inner digests, so this test cannot pass by
  // inheriting a stale retained value.
  const gObj = gTerms ?? {};
  const reordered = {
    mm_allowlist_hash: gObj.mm_allowlist_hash,
    amount_commitment: gObj.amount_commitment,
    expires_at: gObj.expires_at,
    side: gObj.side,
    outcome: gObj.outcome,
    market_id: gObj.market_id,
    intent_id: gObj.intent_id,
    domain: gObj.domain,
  };
  const gReordered = g ? recomputeCommitment(reordered, g.salt_hex) : null;
  if (gReordered === G_COMMITMENT) {
    console.log("  + R4-02: identical digest via an independently-ordered terms object");
    pass++;
  } else {
    console.log(`  x R4-02: digest depends on key order: ${gReordered}`);
    fail++;
  }

  // One-byte mutation of each preimage component must change the digest.
  const mutations = [
    ["salt", () => recomputeCommitment(gObj, "ff" + g.salt_hex.slice(2))],
    ["outcome", () => recomputeCommitment({ ...gObj, outcome: "no" }, g.salt_hex)],
    ["side", () => recomputeCommitment({ ...gObj, side: "sell" }, g.salt_hex)],
    ["market_id", () => recomputeCommitment({ ...gObj, market_id: "2" }, g.salt_hex)],
    [
      "expires_at",
      () => recomputeCommitment({ ...gObj, expires_at: "2027-01-01T00:00:01Z" }, g.salt_hex),
    ],
    [
      "amount_commitment",
      () => recomputeCommitment({ ...gObj, amount_commitment: "0".repeat(64) }, g.salt_hex),
    ],
    [
      "mm_allowlist_hash",
      () => recomputeCommitment({ ...gObj, mm_allowlist_hash: "0".repeat(64) }, g.salt_hex),
    ],
    ["intent_id", () => recomputeCommitment({ ...gObj, intent_id: IU }, g.salt_hex)],
  ];
  const unchanged = mutations.filter(([, fn]) => fn() === G_COMMITMENT).map(([n]) => n);
  if (g && unchanged.length === 0) {
    console.log(
      `  + R4-02: all ${mutations.length} preimage components are binding (no mutation collides)`,
    );
    pass++;
  } else {
    console.log(`  x R4-02: these mutations did NOT change the digest: ${unchanged.join(", ")}`);
    fail++;
  }

  // Historical verification AFTER retention: the intents mirrors are purged for GB9, so
  // the only surviving inputs are the intent_commitments row. Verification must still work.
  const postRetention = await db.query(
    `SELECT i.outcome IS NULL AND i.mirrors_purged_at IS NOT NULL AS mirrors_purged,
            c.public_terms IS NOT NULL AS terms_retained,
            c.commitment AS digest
       FROM intents i JOIN intent_commitments c ON c.intent_id = i.id
      WHERE i.id = $1`,
    [GB9],
  );
  const pr = postRetention.rows[0];
  const prRecomputed = pr ? recomputeCommitment(gObj, g.salt_hex) : null;
  if (pr?.mirrors_purged === true && pr?.terms_retained === true && prRecomputed === pr.digest) {
    console.log(
      "  + R4-02: commitment recomputes from retained public_terms after the retention job purged the intent mirrors",
    );
    pass++;
  } else {
    console.log(`  x R4-02: post-retention verification failed: ${JSON.stringify(pr)}`);
    fail++;
  }

  // The retained preimage must be internally consistent, or "recompute from retained
  // fields" is unprovable. These are the shape CHECKs that make it so.
  const I9 = "00000000-0000-0000-0000-00000000001b";
  const R9 = "00000000-0000-0000-0000-0000000000bd";
  const M2 = "00000000-0000-0000-0000-0000000000a2";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I9}',repeat('b',64),'${U1}','${W1}','1','yes','buy',
          now() + interval '1 hour','SUBMITTED');
  INSERT INTO market_makers (id, display_name, signing_pubkey, status)
  VALUES ('${M2}','mm2','pk2','ACTIVE');
  `);
  await expectReject(
    "R4-02: public_terms.amount_commitment disagreeing with the column is rejected",
    `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                    public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ('${I9}', decode('${"11".repeat(32)}','hex'), '${"a".repeat(64)}',
           '${JSON.stringify({
             domain: "shroudx.intent.commitment.v1",
             intent_id: I9,
             market_id: "1",
             outcome: "yes",
             side: "buy",
             expires_at: "2027-01-01T00:00:00Z",
             amount_commitment: "b".repeat(64),
             mm_allowlist_hash: "c".repeat(64),
           })}'::jsonb, '${"a".repeat(64)}', '${"c".repeat(64)}');`,
  );
  await expectReject(
    "R4-02: public_terms.intent_id disagreeing with the row is rejected",
    `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                    public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ('${I9}', decode('${"11".repeat(32)}','hex'), '${"a".repeat(64)}',
           '${JSON.stringify({
             domain: "shroudx.intent.commitment.v1",
             intent_id: I2,
             market_id: "1",
             outcome: "yes",
             side: "buy",
             expires_at: "2027-01-01T00:00:00Z",
             amount_commitment: "a".repeat(64),
             mm_allowlist_hash: "c".repeat(64),
           })}'::jsonb, '${"a".repeat(64)}', '${"c".repeat(64)}');`,
  );
  await expectReject(
    "R4-02: public_terms missing a required preimage key is rejected",
    `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                    public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ('${I9}', decode('${"11".repeat(32)}','hex'), '${"a".repeat(64)}',
           '{"domain":"shroudx.intent.commitment.v1","intent_id":"${I9}"}'::jsonb,
           '${"a".repeat(64)}', '${"c".repeat(64)}');`,
  );
  await expectReject(
    "R4-02: public_terms with a foreign domain is rejected",
    `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                    public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ('${I9}', decode('${"11".repeat(32)}','hex'), '${"a".repeat(64)}',
           '${JSON.stringify({
             domain: "shroudx.intent.commitment.v2",
             intent_id: I9,
             market_id: "1",
             outcome: "yes",
             side: "buy",
             expires_at: "2027-01-01T00:00:00Z",
             amount_commitment: "a".repeat(64),
             mm_allowlist_hash: "c".repeat(64),
           })}'::jsonb, '${"a".repeat(64)}', '${"c".repeat(64)}');`,
  );
  // And the control for all four: a fully consistent row is accepted.
  await expectAccept(
    "R4-02: a fully consistent intent_commitments row is accepted (control)",
    `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                    public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ${commitmentRow(I9, "11".repeat(32), "a".repeat(64), "a".repeat(64), "c".repeat(64))};`,
  );

  // The salt must never be published in a receipt. Scan every receipt's full row text.
  const saltLeak = await db.query(
    `SELECT count(*)::int AS n FROM receipts
      WHERE position($1 in (to_jsonb(receipts)::text)) > 0`,
    [g ? g.salt_hex : G_SALT],
  );
  if (saltLeak.rows[0].n === 0) {
    console.log("  + R4-02: no receipt row contains the commitment salt");
    pass++;
  } else {
    console.log(`  x R4-02: ${saltLeak.rows[0].n} receipt(s) contain the commitment salt`);
    fail++;
  }

  // --- R4-03: success blocks every later attempt; definitive failure does not ---------
  const I8 = "00000000-0000-0000-0000-00000000001a";
  const R8B = "00000000-0000-0000-0000-0000000000bc";
  const D8 = "00000000-0000-0000-0000-0000000000d8";
  const E8A = "00000000-0000-0000-0000-0000000000e8";
  const E8B = "00000000-0000-0000-0000-0000000000e9";
  const E8C = "00000000-0000-0000-0000-0000000000ea";
  await db.exec(`
  INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                       outcome, side, expires_at, state)
  VALUES ('${I8}',repeat('a',64),'${U1}','${W1}','1','yes','buy',
          now() + interval '1 hour','SUBMITTED');
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R8B}','${I8}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds');
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D8}','${I8}','${R8B}',1,'[]'::jsonb,'{}'::jsonb,1000,1000,0,0,'{}'::jsonb);
  -- A definitive failure.
  INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                          state, tx_state, plan_json, terminal_at, error_code)
  VALUES ('${E8A}','${I8}','${D8}',NULL,'idem-8a','FAILED','NOT_BUILT','{}'::jsonb, now(), 'BUILD_FAILED');
  `);

  // Legitimate retry after a DEFINITIVE failure must still be allowed.
  await expectAccept(
    "R4-03: a retry is permitted after a definitive FAILED execution",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E8B}','${I8}','${D8}',NULL,'idem-8b','BUILDING','NOT_BUILT','{}'::jsonb);`,
  );

  // Drive the retry to CONFIRMED, then prove no third attempt is possible.
  await db.exec(`
  UPDATE executions SET unsigned_tx_b64='tx8b', tx_state='BUILT' WHERE id='${E8B}';
  UPDATE executions SET state='AWAITING_TRADER_SIG' WHERE id='${E8B}';
  UPDATE executions SET state='SUBMITTED' WHERE id='${E8B}';
  UPDATE executions SET state='CONFIRMED', terminal_at=now(), confirmed_at=now(),
                        tx_signature='sig-8b' WHERE id='${E8B}';
  `);
  await expectReject(
    "R4-03: no new BUILDING execution after a CONFIRMED settlement",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('${E8C}','${I8}','${D8}',NULL,'idem-8c','BUILDING','NOT_BUILT','{}'::jsonb);`,
  );
  // The partial index alone would not catch this: FAILED is outside the indexed set. The
  // BEFORE INSERT trigger must, or a "failure" row could be appended after success.
  await expectReject(
    "R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index)",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json, terminal_at, error_code)
   VALUES ('${E8C}','${I8}','${D8}',NULL,'idem-8c','FAILED','NOT_BUILT','{}'::jsonb, now(), 'X');`,
  );
  const blockingSet = await db.query(
    `SELECT state FROM executions WHERE intent_id = $1 ORDER BY created_at`,
    [I8],
  );
  if (blockingSet.rows.map((r) => r.state).join(",") === "FAILED,CONFIRMED") {
    console.log("  + R4-03: exactly one FAILED and one CONFIRMED execution exist; no third row");
    pass++;
  } else {
    console.log(`  x R4-03: unexpected execution set: ${JSON.stringify(blockingSet.rows)}`);
    fail++;
  }

  // --- R4-04: archive-then-delete, guard, idempotency, watermark boundary ------------
  const archived = await db.query(
    `SELECT
       (SELECT count(*) FROM domain_events_archive WHERE id IN (9001,9002))::int AS aged_archived,
       (SELECT count(*) FROM domain_events WHERE id IN (9001,9002))::int         AS aged_remaining,
       (SELECT count(*) FROM domain_events WHERE id = 9003)::int                 AS fresh_remaining,
       (SELECT count(*) FROM domain_events_archive WHERE id = 9003)::int         AS fresh_archived,
       (SELECT count(*) FROM audit_events_archive WHERE id IN (8001,8002))::int  AS audit_archived,
       (SELECT count(*) FROM audit_events WHERE id IN (8001,8002))::int          AS audit_remaining,
       (SELECT count(*) FROM audit_events WHERE id = 8003)::int                  AS audit_fresh_remaining`,
  );
  const a = archived.rows[0];
  if (
    a.aged_archived === 2 &&
    a.aged_remaining === 0 &&
    a.fresh_remaining === 1 &&
    a.fresh_archived === 0 &&
    a.audit_archived === 2 &&
    a.audit_remaining === 0 &&
    a.audit_fresh_remaining === 1
  ) {
    console.log(
      "  + R4-04: aged events archived then deleted; the fresh event is neither archived nor deleted",
    );
    pass++;
  } else {
    console.log(`  x R4-04: archive/delete outcome wrong: ${JSON.stringify(a)}`);
    fail++;
  }

  const watermark = await db.query(
    `SELECT stream, archived_high_id FROM retention_watermarks ORDER BY stream`,
  );
  const wm = Object.fromEntries(watermark.rows.map((r) => [r.stream, Number(r.archived_high_id)]));
  if (wm.domain_events >= 9002 && wm.audit_events >= 8002) {
    console.log(
      `  + R4-04: watermarks advanced (domain_events=${wm.domain_events}, audit_events=${wm.audit_events})`,
    );
    pass++;
  } else {
    console.log(`  x R4-04: watermark not advanced: ${JSON.stringify(wm)}`);
    fail++;
  }

  // The delete guard must be load-bearing: an aged event that was never archived must
  // survive even when the delete statement is executed directly.
  const deleteBlock = doc.match(/-- R9_DELETE_DOMAIN_BEGIN[\s\S]*?-- R9_DELETE_DOMAIN_END/);
  if (!deleteBlock) {
    console.log("  x R4-04: R9 delete block markers not found in the document");
    fail++;
  } else {
    await db.exec(
      `INSERT INTO domain_events (id, type, aggregate, aggregate_id, payload, created_at)
       VALUES (9005,'intent.unarchived','intent','${I8}','{}'::jsonb, now() - interval '400 days')`,
    );
    await db.exec(deleteBlock[0]);
    const guarded = await db.query(`SELECT count(*)::int AS n FROM domain_events WHERE id = 9005`);
    if (guarded.rows[0].n === 1) {
      console.log(
        "  + R4-04: the R9 DELETE refuses an unarchived aged event (archive EXISTS guard)",
      );
      pass++;
    } else {
      console.log("  x R4-04: an unarchived event was deleted — the guard is not enforced");
      fail++;
    }
  }

  // Re-running the whole job must be idempotent and must now archive+delete 9005.
  if (jobMatch) {
    let rerunOk = true;
    let rerunErr = "";
    try {
      await db.exec(jobMatch[0]);
    } catch (error) {
      rerunOk = false;
      rerunErr = String(error.message).split("\n")[0];
    }
    const rerun = await db.query(
      `SELECT (SELECT count(*) FROM domain_events_archive WHERE id = 9005)::int AS archived,
              (SELECT count(*) FROM domain_events WHERE id = 9005)::int         AS remaining,
              (SELECT count(*) FROM domain_events_archive WHERE id IN (9001,9002))::int AS dupes`,
    );
    const rr = rerun.rows[0];
    if (rerunOk && rr.archived === 1 && rr.remaining === 0 && rr.dupes === 2) {
      console.log(
        "  + R4-04: a second run is idempotent — no duplicate archive rows, and the unarchived event is now archived then deleted",
      );
      pass++;
    } else {
      console.log(
        `  x R4-04: second run not idempotent: ok=${rerunOk} ${rerunErr} ${JSON.stringify(rr)}`,
      );
      fail++;
    }
  }

  // Archive tables are append-only: cold storage cannot be rewritten or purged.
  await expectReject(
    "R4-04: UPDATE on domain_events_archive rejected (append-only trigger)",
    `UPDATE domain_events_archive SET payload='{}'::jsonb WHERE id=9001;`,
  );
  await expectReject(
    "R4-04: DELETE on audit_events_archive rejected (append-only trigger)",
    `DELETE FROM audit_events_archive WHERE id=8001;`,
  );

  // --- R4-05: cross-intent, cross-RFQ and superseded-quote bindings ------------------
  await expectReject(
    "R4-05: execution whose decision belongs to a different intent",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('00000000-0000-0000-0000-0000000000eb','${I4}','${D2}',NULL,'idem-x1',
           'BUILDING','NOT_BUILT','{}'::jsonb);`,
  );
  // A dedicated intent, so the ONLY possible violation is the composite FK: no live
  // decision, no attempt collision, and the RFQ exists but belongs to another intent.
  await db.exec(`
  INSERT INTO rfq_sessions (id, intent_id, state, baseline_state, amm_baseline_out_raw,
                            amm_quote_json, baseline_market_id, baseline_slot,
                            baseline_computed_at, closes_at)
  VALUES ('${R9}','${I9}','OPEN','AVAILABLE',1000,'{}'::jsonb,'1',100,now(),
          now() + interval '30 seconds');
  `);
  await expectReject(
    "R4-05: routing decision naming an RFQ that belongs to a different intent",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json,
                                   chosen_plan_json, objective_value_raw, amm_baseline_out_raw,
                                   improvement_raw, improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000db','${I9}','${R3}',1,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb);`,
  );
  // Control for the assertion above: identical row with the intent's OWN RFQ is accepted,
  // so the rejection is attributable to the RFQ/intent mismatch and nothing else.
  await expectAccept(
    "R4-05: the same decision with its own RFQ is accepted (control for the assertion above)",
    `INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json,
                                   chosen_plan_json, objective_value_raw, amm_baseline_out_raw,
                                   improvement_raw, improvement_bps, config_snapshot)
   VALUES ('00000000-0000-0000-0000-0000000000db','${I9}','${R9}',1,'[]'::jsonb,'{}'::jsonb,
           1000,1000,0,0,'{}'::jsonb);`,
  );
  await expectReject(
    "R4-05: leg whose quote belongs to a different RFQ",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',5,'mm','${Q7}','${I1}','${R1}','${M1}',500,480);`,
  );
  await expectReject(
    "R4-05: leg binding a SUPERSEDED quote (trigger requires SELECTED)",
    `INSERT INTO routing_decision_legs (decision_id, leg_index, kind, quote_id,
                                      intent_id, rfq_id, mm_id,
                                      in_amount_raw, out_amount_raw)
   VALUES ('${D2}',6,'mm','${Q2}','${I1}','${R1}','${M1}',500,480);`,
  );

  const D9 = "00000000-0000-0000-0000-0000000000dc";
  await db.exec(`
  INSERT INTO routing_decisions (id, intent_id, rfq_id, attempt, candidates_json, chosen_plan_json,
                                 objective_value_raw, amm_baseline_out_raw, improvement_raw,
                                 improvement_bps, config_snapshot)
  VALUES ('${D9}','${I4}','00000000-0000-0000-0000-0000000000b7',1,'[]'::jsonb,'{}'::jsonb,
          1000,1000,0,0,'{}'::jsonb);
  `);
  await expectReject(
    "R4-05: execution binding an MM quote that is not a leg of its own decision",
    `INSERT INTO executions (id, intent_id, routing_decision_id, mm_quote_id, idempotency_key,
                           state, tx_state, plan_json)
   VALUES ('00000000-0000-0000-0000-0000000000ec','${I4}','${D9}','${Q3}','idem-x2',
           'BUILDING','NOT_BUILT','{}'::jsonb);`,
  );
  await expectReject(
    "R4-05: an execution's quote cannot be rebound after the fact",
    `UPDATE executions SET mm_quote_id = NULL WHERE id='${E7}';`,
    { table: "executions", id: E7 },
  );
  await expectReject(
    "R4-05: an execution's intent cannot be rebound after the fact",
    `UPDATE executions SET intent_id='${I8}' WHERE id='${E7}';`,
    { table: "executions", id: E7 },
  );

  // --- R4-09: the signed fill contract is enforced arithmetic ------------------------
  // PARTIAL_LINEAR at 96/100 with floor rounding.
  await expectAccept(
    "R4-09: PARTIAL_LINEAR out = floor(in * num / den) accepted",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den,
                       expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000cc','${R1}','${M1}',20,'usdcToYes',1000,960,
           'PARTIAL_LINEAR',10000,100, 96, 100, now() + interval '20 seconds','n20','s20','RECEIVED');
   UPDATE quotes SET state='REJECTED', rejection_code='VECTOR' WHERE id='00000000-0000-0000-0000-0000000000cc';`,
  );
  await expectReject(
    "R4-09: PARTIAL_LINEAR out = floor(in*num/den) + 1 rejected",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den,
                       expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000cd','${R1}','${M1}',21,'usdcToYes',1000,961,
           'PARTIAL_LINEAR',10000,100, 96, 100, now() + interval '20 seconds','n21','s21','RECEIVED');`,
  );
  // Exact rational boundary: 3 * 1/3 = 1 exactly; FLOOR and CEIL differ at 4 * 1/3.
  await expectAccept(
    "R4-09: rounding vector in=3 num=1 den=3 -> out=1 (exact) accepted",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den,
                       expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000d1','${R1}','${M1}',22,'usdcToYes',3,1,
           'PARTIAL_LINEAR',10,0, 1, 3, now() + interval '20 seconds','n22','s22','RECEIVED');
   UPDATE quotes SET state='REJECTED', rejection_code='VECTOR' WHERE id='00000000-0000-0000-0000-0000000000d1';`,
  );
  await expectReject(
    "R4-09: rounding vector in=4 num=1 den=3 -> out=2 (ceiling) rejected; FLOOR is 1",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den,
                       expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000d2','${R1}','${M1}',23,'usdcToYes',4,2,
           'PARTIAL_LINEAR',10,0, 1, 3, now() + interval '20 seconds','n23','s23','RECEIVED');`,
  );
  await expectReject(
    "R4-09: ALL_OR_NOTHING with min_fill_in_raw < max_in_raw (would authorise a partial fill)",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000d3','${R1}','${M1}',24,'usdcToYes',1000,960,
           'ALL_OR_NOTHING',1000,500, now() + interval '20 seconds','n24','s24','RECEIVED');`,
  );
  await expectReject(
    "R4-09: ALL_OR_NOTHING whose in_amount_raw is below max_in_raw",
    `INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                       fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature, state)
   VALUES ('00000000-0000-0000-0000-0000000000d4','${R1}','${M1}',25,'usdcToYes',900,960,
           'ALL_OR_NOTHING',1000,1000, now() + interval '20 seconds','n25','s25','RECEIVED');`,
  );
  // A selected quote's signed terms cannot be rewritten.
  await expectReject(
    "R4-09: a SELECTED quote's price cannot be mutated",
    `UPDATE quotes SET price_num=1, price_den=2 WHERE id='${Q3}';`,
    { table: "quotes", id: Q3 },
  );
  await expectReject(
    "R4-09: a SELECTED quote's max_in_raw cannot be mutated",
    `UPDATE quotes SET max_in_raw=99999 WHERE id='${Q3}';`,
    { table: "quotes", id: Q3 },
  );
  // Freezing must apply from VALID, not only from SELECTED: a quote that is VALID can
  // still be chosen later, so its terms must already be frozen. M2 is used because M1
  // already holds the single ACTIVE quote for this RFQ.
  await db.exec(`
  INSERT INTO quotes (id, rfq_id, mm_id, version, direction, in_amount_raw, out_amount_raw,
                      fill_mode, max_in_raw, min_fill_in_raw, expires_at, nonce, signature,
                      state, verified_at)
  VALUES ('00000000-0000-0000-0000-0000000000de','${R1}','${M2}',1,'usdcToYes',1000,960,
          'ALL_OR_NOTHING',1000,1000, now() + interval '20 seconds','n30','s30','VALID', now());
  `);
  await expectReject(
    "R4-09: a VALID quote's signed rate cannot be mutated",
    `UPDATE quotes SET out_amount_raw=999, price_num=1, price_den=1, fill_mode='PARTIAL_LINEAR'
      WHERE id='00000000-0000-0000-0000-0000000000de';`,
    { table: "quotes", id: "00000000-0000-0000-0000-0000000000de" },
  );
  await expectReject(
    "R4-09: a VALID quote's expiry cannot be extended",
    `UPDATE quotes SET expires_at = now() + interval '10 years'
      WHERE id='00000000-0000-0000-0000-0000000000de';`,
    { table: "quotes", id: "00000000-0000-0000-0000-0000000000de" },
  );
  // And the control: a permitted state-only update on that same VALID row still works.
  await expectAccept(
    "R4-09: a state-only update on a VALID quote is still permitted (control)",
    `UPDATE quotes SET state='SUPERSEDED', superseded_by='${Q3}'
      WHERE id='00000000-0000-0000-0000-0000000000de';`,
    { table: "quotes", id: "00000000-0000-0000-0000-0000000000de" },
  );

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
    "executions_one_blocking_per_intent",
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
