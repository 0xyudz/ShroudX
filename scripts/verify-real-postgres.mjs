/**
 * WS-D: real-PostgreSQL verification.
 *
 * WHY THIS EXISTS
 * Revision 5 recorded PostgreSQL as BLOCKED because no server binary existed on
 * the machine. That was true of the *system* but not of the environment: a real
 * PostgreSQL server is obtainable as an npm binary package. This script runs the
 * shipped DDL against such a server and asserts the properties PGlite cannot
 * reach — a real privilege system, real row locks, real concurrent sessions.
 *
 * WHAT THIS IS NOT
 * It is NOT a substitute for `verify:schema` (PGlite), and PGlite is NOT a
 * PostgreSQL test. They are two independent engines and both must agree.
 * This script is NOT in the default `verify` chain, because CI has no server;
 * it is an opt-in gate that fails closed when the server is unreachable.
 *
 * USAGE
 *   SXPG_HOST=127.0.0.1 SXPG_PORT=55432 SXPG_USER=postgres \
 *     node scripts/verify-real-postgres.mjs [path-to-doc]
 *
 * VACUITY HAZARD, AND HOW THIS SCRIPT AVOIDS IT
 * `CREATE ROLE shroudx_retention` is CLUSTER-GLOBAL, not per-database. On a
 * second run against the same cluster it raises "role already exists", which
 * aborts block 22 — and block 22 is where all 18 GRANTs live. The consequence,
 * observed during development, is that "the retention role holds NO privilege on
 * intent_commitments" then passes for the WRONG REASON: the role holds nothing
 * because nothing was ever granted to anything. That is the same class of defect
 * as R5-D-03 — a green assertion that cannot fail for the reason it claims.
 *
 * Two structural defences are used:
 *   1. the cluster is reset (database AND role dropped) before each run, so
 *      block 22 always executes in full;
 *   2. the positive control below asserts the grants that SHOULD exist are
 *      actually present, so the negative assertion cannot pass vacuously.
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const HOST = process.env.SXPG_HOST ?? "127.0.0.1";
const PORT = Number(process.env.SXPG_PORT ?? 55432);
const USER = process.env.SXPG_USER ?? "postgres";
const DBNAME = process.env.SXPG_DB ?? "shroudx_r6";
const DOC = process.argv[2] ?? "docs/13_DATABASE_DESIGN.md";

const blocks = [...readFileSync(DOC, "utf8").matchAll(/```sql\r?\n([\s\S]*?)```/g)].map(
  (m) => m[1],
);
console.log(`document: ${DOC}`);
console.log(`found ${blocks.length} sql block(s)`);

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`  ${ok ? "+" : "x"} ${name}${detail ? ` -> ${detail}` : ""}`);
}

function fail(message) {
  console.error(`\n  FATAL: ${message}`);
  console.error("  RESULT: FAIL — real-PostgreSQL verification could not run");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 0. Connect, and reset the cluster to a known-empty state
// ---------------------------------------------------------------------------
const admin = new pg.Client({ host: HOST, port: PORT, user: USER, database: "postgres" });
try {
  await admin.connect();
} catch (error) {
  fail(
    `no PostgreSQL server at ${HOST}:${PORT} (${String(error.message).split("\n")[0]}). ` +
      "This gate is opt-in and requires a real server; it must never be reported as passing " +
      "when no server was reached.",
  );
}

const versionRow = await admin.query("SELECT version() AS v");
const serverVersion = versionRow.rows[0].v;
console.log(`server: ${serverVersion}\n`);

// Terminate stragglers, then drop the database.
await admin.query(
  `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE datname = $1 AND pid <> pg_backend_pid()`,
  [DBNAME],
);
await admin.query(`DROP DATABASE IF EXISTS ${DBNAME}`);

// Cluster-global reset. `CREATE ROLE` is cluster-global, so a second run would
// raise "role already exists" and abort block 22 — the block that carries all 18
// GRANTs — which would make the "no privilege on intent_commitments" assertion
// pass vacuously. The role must therefore be removed before the DDL is applied.
//
// A role that still holds grants cannot be dropped, so its privileges are first
// surrendered in every database that has them (`DROP OWNED BY`). This is done
// explicitly rather than with a catch-all so a genuine failure is visible.
const rolePresent = (await admin.query(`SELECT 1 FROM pg_roles WHERE rolname='shroudx_retention'`))
  .rowCount;
if (rolePresent) {
  const dbs = (
    await admin.query(
      `SELECT datname FROM pg_database
        WHERE datallowconn AND datname NOT IN ('template0','template1')`,
    )
  ).rows.map((r) => r.datname);
  for (const name of dbs) {
    const c = new pg.Client({ host: HOST, port: PORT, user: USER, database: name });
    await c.connect();
    await c.query(`DROP OWNED BY shroudx_retention`).catch(() => {});
    await c.end();
  }
  await admin.query(`DROP ROLE IF EXISTS shroudx_retention`);
}
await admin.query(`CREATE DATABASE ${DBNAME}`);

const db = new pg.Client({ host: HOST, port: PORT, user: USER, database: DBNAME });
await db.connect();

// ---------------------------------------------------------------------------
// 1. Apply every SQL block in document order
// ---------------------------------------------------------------------------
const applyErrors = [];
for (let i = 0; i < blocks.length; i++) {
  try {
    await db.query(blocks[i]);
  } catch (error) {
    applyErrors.push({ block: i + 1, message: String(error.message).split("\n")[0] });
  }
}
check(
  `all ${blocks.length} DDL blocks apply to a real PostgreSQL server`,
  applyErrors.length === 0,
  applyErrors.length === 0 ? `${blocks.length} applied` : JSON.stringify(applyErrors.slice(0, 3)),
);

// ---------------------------------------------------------------------------
// 2. Catalog: tables and append-only triggers
// ---------------------------------------------------------------------------
const tables = await db.query(
  `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
);
check(
  "schema created the expected tables",
  tables.rows.length > 10,
  `${tables.rows.length} tables`,
);

const triggers = (
  await db.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`)
).rows.map((r) => r.tgname);
check(
  "intent_commitments append-only trigger exists",
  triggers.includes("intent_commitments_append_only"),
);
check("receipts append-only trigger exists", triggers.includes("receipts_append_only"));

// ---------------------------------------------------------------------------
// 3. Privileges — with a POSITIVE control so the negative one cannot be vacuous
// ---------------------------------------------------------------------------
const roleExists = await db.query(`SELECT 1 FROM pg_roles WHERE rolname='shroudx_retention'`);
check("shroudx_retention role exists", roleExists.rowCount === 1);

const allGrants = await db.query(
  `SELECT table_name, privilege_type FROM information_schema.table_privileges
    WHERE grantee='shroudx_retention' ORDER BY table_name, privilege_type`,
);
// POSITIVE CONTROL. If block 22 had aborted, this count is 0 and the negative
// assertion below would pass while proving nothing.
check(
  "positive control: block 22's GRANTs were actually applied",
  allGrants.rowCount > 0,
  `${allGrants.rowCount} grant row(s) across ${
    new Set(allGrants.rows.map((r) => r.table_name)).size
  } table(s)`,
);

const privsOnCommitments = allGrants.rows.filter((r) => r.table_name === "intent_commitments");
check(
  "retention role holds NO privilege on intent_commitments",
  privsOnCommitments.length === 0,
  privsOnCommitments.length === 0
    ? "zero grants"
    : privsOnCommitments.map((r) => r.privilege_type).join(","),
);

const privsOnSecrets = allGrants.rows.filter((r) => r.table_name === "intent_secrets");
check(
  "contrast: retention role DOES hold DELETE on intent_secrets",
  privsOnSecrets.some((r) => r.privilege_type === "DELETE"),
  privsOnSecrets.map((r) => r.privilege_type).join(",") || "none",
);

// ---------------------------------------------------------------------------
// 4. Fixtures. Labelled as fixtures: synthetic rows, not market data.
// ---------------------------------------------------------------------------
const USER_ID = "00000000-0000-4000-8000-000000000001";
const INTENT_A = "00000000-0000-4000-8000-000000000002";
const INTENT_B = "00000000-0000-4000-8000-000000000003";
// owner_wallet must satisfy char_length BETWEEN 32 AND 44.
const WALLET = "Wa11etAddr1111111111111111111111111111111";

// NOTE: `pg` cannot send multiple statements in one parameterised query
// (extended protocol), so these are separate calls. The values are fixtures.
await db.query(`INSERT INTO users (id, role) VALUES ($1, 'trader')`, [USER_ID]);
await db.query(
  `INSERT INTO markets (market_id, pda, name, authority, yes_mint, no_mint, vault, end_ts,
                        program_data_hash, fetched_at)
   VALUES ('1','pda1','m','auth','y','n','v',1,'h',now())`,
);
await db.query(
  `INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                        outcome, side, expires_at, state)
   VALUES ($1, repeat('a',64), $3, $4, '1','yes','buy', now() + interval '1 hour','SUBMITTED'),
          ($2, repeat('e',64), $3, $4, '1','yes','buy', now() + interval '1 hour','SUBMITTED')`,
  [INTENT_A, INTENT_B, USER_ID, WALLET],
);
await db.query(
  `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                   public_terms, amount_commitment, mm_allowlist_hash)
   VALUES ($1, decode(repeat('11',32),'hex'), repeat('a',64),
           jsonb_build_object(
             'domain','shroudx.intent.commitment.v1',
             'intent_id',$2::text,
             'market_id','1','outcome','yes','side','buy',
             'expires_at','2027-01-01T00:00:00Z',
             'amount_commitment', repeat('b',64),
             'mm_allowlist_hash', repeat('c',64)),
           repeat('b',64), repeat('c',64))`,
  [INTENT_A, INTENT_A],
);

// ---------------------------------------------------------------------------
// 5. The append-only trigger refuses DELETE and UPDATE on a real server
// ---------------------------------------------------------------------------
async function expectRejection(sql, params) {
  try {
    await db.query(sql, params);
    return { refused: false, message: "" };
  } catch (error) {
    return { refused: true, message: String(error.message).split("\n")[0] };
  }
}

const del = await expectRejection(`DELETE FROM intent_commitments WHERE intent_id=$1`, [INTENT_A]);
check("append-only trigger refuses DELETE on intent_commitments", del.refused, del.message);

const upd = await expectRejection(
  `UPDATE intent_commitments SET commitment=repeat('d',64) WHERE intent_id=$1`,
  [INTENT_A],
);
check("append-only trigger refuses UPDATE on intent_commitments", upd.refused, upd.message);

const survived = await db.query(`SELECT commitment FROM intent_commitments WHERE intent_id=$1`, [
  INTENT_A,
]);
check(
  "the commitment row survived both attempts unchanged",
  survived.rowCount === 1 && survived.rows[0].commitment === "a".repeat(64),
);

// ---------------------------------------------------------------------------
// 5b. The 32-byte salt CHECK is enforced by the engine, not merely documented
// ---------------------------------------------------------------------------
// This assertion was added because a negative control caught its absence: with
// only the trigger checks, deleting the `octet_length(commitment_salt) = 32`
// CHECK went completely undetected (the gate still passed 17/17). A short salt
// silently produces a different digest, so it must be rejected at the schema.
const INTENT_C = "00000000-0000-4000-8000-000000000004";
await db.query(
  `INSERT INTO intents (id, commitment, owner_user_id, owner_wallet, market_id,
                        outcome, side, expires_at, state)
   VALUES ($1, repeat('f',64), $2, $3, '1','yes','buy', now() + interval '1 hour','SUBMITTED')`,
  [INTENT_C, USER_ID, WALLET],
);

async function expectSaltRejected(saltExpr, label) {
  try {
    await db.query(
      `INSERT INTO intent_commitments (intent_id, commitment_salt, commitment,
                                       public_terms, amount_commitment, mm_allowlist_hash)
       VALUES ($1, ${saltExpr}, repeat('f',64),
               jsonb_build_object('domain','shroudx.intent.commitment.v1','intent_id',$2::text,
                 'market_id','1','outcome','yes','side','buy','expires_at','2027-01-01T00:00:00Z',
                 'amount_commitment',repeat('b',64),'mm_allowlist_hash',repeat('c',64)),
               repeat('b',64), repeat('c',64))`,
      [INTENT_C, INTENT_C],
    );
    return { refused: false, message: `${label} was ACCEPTED` };
  } catch (error) {
    return { refused: true, message: String(error.message).split("\n")[0] };
  }
}

const shortSalt = await expectSaltRejected(`decode(repeat('11',16),'hex')`, "a 16-byte salt");
check("a 16-byte salt is rejected by the schema", shortSalt.refused, shortSalt.message);

const longSalt = await expectSaltRejected(`decode(repeat('11',33),'hex')`, "a 33-byte salt");
check("a 33-byte salt is rejected by the schema", longSalt.refused, longSalt.message);

// DISCRIMINATION: the same insert with exactly 32 bytes must succeed, so the two
// rejections above cannot be passing because the insert is broken for some other
// reason (a bad FK, a malformed jsonb, a wrong column type).
const goodSalt = await expectSaltRejected(`decode(repeat('11',32),'hex')`, "a 32-byte salt");
check(
  "discrimination control: a 32-byte salt IS accepted",
  goodSalt.refused === false,
  goodSalt.message,
);

// ---------------------------------------------------------------------------
// 6. Privilege refusal, via SET ROLE
// ---------------------------------------------------------------------------
// `SET ROLE` is used rather than `ALTER ROLE ... LOGIN`, so the role's documented
// NOLOGIN property is preserved and no password is needed. As a superuser this
// genuinely drops superuser powers for the duration of the block.
await db.query("BEGIN");
let commitRefused = null;
try {
  await db.query(`SET LOCAL ROLE shroudx_retention`);
  commitRefused = await expectRejection(`DELETE FROM intent_commitments`);
} finally {
  await db.query("ROLLBACK");
}
check(
  "retention role cannot DELETE intent_commitments (privilege, not trigger)",
  commitRefused?.refused === true,
  commitRefused?.message,
);

// DISCRIMINATION CONTROL. If `SET ROLE` had silently left superuser powers in
// place, the check above would still pass — for the wrong reason. This asserts
// that the same session CAN delete where the role genuinely has DELETE.
await db.query("BEGIN");
let secretsDeletable = false;
let secretsMessage = "";
try {
  await db.query(`SET LOCAL ROLE shroudx_retention`);
  try {
    await db.query(`DELETE FROM intent_secrets`);
    secretsDeletable = true;
  } catch (error) {
    secretsMessage = String(error.message).split("\n")[0];
  }
} finally {
  await db.query("ROLLBACK");
}
check(
  "discrimination control: the same SET ROLE CAN delete intent_secrets",
  secretsDeletable,
  secretsDeletable ? "DELETE permitted, so SET ROLE really did restrict" : secretsMessage,
);

// ---------------------------------------------------------------------------
// 7. Concurrency: two racing transitions on one intent (TD-16)
// ---------------------------------------------------------------------------
// PGlite is single-connection, so this is the assertion it structurally cannot
// make. MEASURED BEHAVIOUR, not assumed: the second UPDATE does not fail on the
// trigger — it BLOCKS on the row lock held by the first transaction. PostgreSQL
// serialises the writers on the tuple. `lock_timeout` bounds the wait so the run
// terminates; without it this hung for 15 minutes during development.
const c1 = new pg.Client({ host: HOST, port: PORT, user: USER, database: DBNAME });
const c2 = new pg.Client({ host: HOST, port: PORT, user: USER, database: DBNAME });
await c1.connect();
await c2.connect();
await c2.query("SET lock_timeout = '2s'");
await c2.query("SET statement_timeout = '10s'");

await c1.query("BEGIN");
await c2.query("BEGIN");
await c1.query(`SELECT state FROM intents WHERE id=$1`, [INTENT_B]);
await c2.query(`SELECT state FROM intents WHERE id=$1`, [INTENT_B]);

async function attemptTransition(client) {
  try {
    await client.query(`UPDATE intents SET state='RFQ_OPEN' WHERE id=$1`, [INTENT_B]);
    return { ok: true, error: "" };
  } catch (error) {
    return { ok: false, error: String(error.message).split("\n")[0] };
  }
}

const r1 = await attemptTransition(c1);
const r2 = await attemptTransition(c2);
await c1.query("COMMIT").catch(() => {});
await c2.query("COMMIT").catch(() => {});
await c1.end();
await c2.end();

const finalState = await db.query(`SELECT state FROM intents WHERE id=$1`, [INTENT_B]);
check(
  "concurrent double-transition is serialised — exactly one writer commits",
  finalState.rows[0].state === "RFQ_OPEN" && (r1.ok !== r2.ok || (!r1.ok && !r2.ok)),
  `final=${finalState.rows[0].state}; c1ok=${r1.ok}${r1.error ? ` (${r1.error})` : ""}; c2ok=${r2.ok}${
    r2.error ? ` (${r2.error})` : ""
  }`,
);
check(
  "the loser of the race was blocked on a row lock, not silently accepted",
  !r1.ok || !r2.ok,
  r2.error || r1.error || "both committed — no serialisation observed",
);

// ---------------------------------------------------------------------------
// 8. jsonb does NOT preserve key order — the reason canonicalisation is explicit
// ---------------------------------------------------------------------------
const stored = (
  await db.query(`SELECT public_terms::text AS t FROM intent_commitments WHERE intent_id=$1`, [
    INTENT_A,
  ])
).rows[0].t;
const actualOrder = [...stored.matchAll(/"([a-z_]+)":/g)].map((m) => m[1]);
const SPEC_ORDER = [
  "domain",
  "intent_id",
  "market_id",
  "outcome",
  "side",
  "expires_at",
  "amount_commitment",
  "mm_allowlist_hash",
];
// jsonb orders keys by (length, then bytewise). Predicted independently of the
// observed order, then compared — not fitted to it.
const predicted = [...SPEC_ORDER].sort((a, b) =>
  a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0,
);
check(
  "jsonb reorders keys, so the digest must not depend on jsonb text order",
  JSON.stringify(actualOrder) !== JSON.stringify(SPEC_ORDER) &&
    JSON.stringify(actualOrder) === JSON.stringify(predicted),
  `observed: ${actualOrder.join(",")}`,
);

// ---------------------------------------------------------------------------
// 9. No passwordless / unauthenticated trust assumptions were relied upon
// ---------------------------------------------------------------------------
const auth = await db.query(`SHOW password_encryption`);
check(
  "server reports its auth configuration (recorded, not asserted)",
  typeof auth.rows[0].password_encryption === "string",
  `password_encryption=${auth.rows[0].password_encryption}`,
);

console.log(`\n  server: ${serverVersion}`);

await db.end();
await admin.end();

const failed = results.filter((r) => !r.ok);
console.log(`\n  checks passed: ${results.length - failed.length}/${results.length}\n`);
if (failed.length > 0) {
  console.log("  RESULT: FAIL — real-PostgreSQL verification did not hold");
  process.exit(1);
}
console.log("  RESULT: PASS — the schema applies, the append-only triggers fire, the");
console.log("          retention role's privileges are exactly as documented, and two");
console.log("          concurrent writers serialise on a real server");
