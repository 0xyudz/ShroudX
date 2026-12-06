/**
 * Negative controls for `verify-real-postgres.mjs`.
 *
 * WHY: a gate that has never been observed to fail is not evidence. This runs
 * the real-PostgreSQL gate against mutated COPIES of the DDL document and
 * requires each mutation to produce a FAILURE. Without this, "17/17 checks pass"
 * would be indistinguishable from "the checks cannot fail".
 *
 * Each mutation is applied to a temporary copy of docs/13_DATABASE_DESIGN.md;
 * the tracked document is never touched. Each run uses its own database name so
 * a stale database from a previous control cannot affect the next.
 *
 * Requires a real PostgreSQL server (same env vars as the gate). Fails closed.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const HOST = process.env.SXPG_HOST ?? "127.0.0.1";
const PORT = process.env.SXPG_PORT ?? "55432";
const USER = process.env.SXPG_USER ?? "postgres";
const DOC = "docs/13_DATABASE_DESIGN.md";

const original = readFileSync(DOC, "utf8");
const scratch = mkdtempSync(join(tmpdir(), "sxpg-neg-"));

/**
 * Each control: { name, mutate(doc) -> doc, expect: "fail" }.
 * A mutation must make the gate exit non-zero. `expect: "pass"` is used only for
 * the unmutated baseline, to prove the harness can distinguish the two.
 */
const controls = [
  {
    name: "baseline (unmutated document must PASS)",
    mutate: (s) => s,
    expect: "pass",
  },
  {
    name: "grant DELETE on intent_commitments to the retention role",
    mutate: (s) =>
      s.replace(
        "GRANT DELETE ON intent_secrets TO shroudx_retention;",
        "GRANT DELETE ON intent_secrets TO shroudx_retention;\nGRANT DELETE ON intent_commitments TO shroudx_retention;",
      ),
    expect: "fail",
  },
  {
    name: "drop the intent_commitments append-only trigger",
    mutate: (s) =>
      s.replace(
        "CREATE TRIGGER intent_commitments_append_only\n  BEFORE UPDATE OR DELETE ON intent_commitments\n  FOR EACH ROW EXECUTE FUNCTION reject_mutation();",
        "-- trigger removed by negative control",
      ),
    expect: "fail",
  },
  {
    name: "drop the receipts append-only trigger",
    mutate: (s) =>
      s.replace(
        "CREATE TRIGGER receipts_append_only\n  BEFORE UPDATE OR DELETE ON receipts\n  FOR EACH ROW EXECUTE FUNCTION reject_mutation();",
        "-- trigger removed by negative control",
      ),
    expect: "fail",
  },
  {
    name: "drop the commitment_salt 32-byte CHECK",
    mutate: (s) =>
      s.replace(
        "commitment_salt    bytea NOT NULL CHECK (octet_length(commitment_salt) = 32),",
        "commitment_salt    bytea NOT NULL,",
      ),
    expect: "fail",
  },
];

function runGate(docPath, dbName) {
  try {
    const out = execFileSync(process.execPath, ["scripts/verify-real-postgres.mjs", docPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        SXPG_HOST: HOST,
        SXPG_PORT: String(PORT),
        SXPG_USER: USER,
        SXPG_DB: dbName,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (error) {
    return {
      code: error.status ?? 1,
      out: `${error.stdout ?? ""}${error.stderr ?? ""}`,
    };
  }
}

let pass = 0;
let fail = 0;
const failures = [];

controls.forEach((control, index) => {
  const mutated = control.mutate(original);
  const changed = mutated !== original || control.expect === "pass";
  if (!changed) {
    // The find-string no longer matches: the control is dead, not passing.
    console.log(`  x ${control.name} -> STALE CONTROL (mutation did not apply)`);
    fail++;
    failures.push(`${control.name}: stale`);
    return;
  }

  const docPath = join(scratch, `doc-${index}.md`);
  writeFileSync(docPath, mutated, "utf8");
  const dbName = `shroudx_neg_${index}`;
  const { code, out } = runGate(docPath, dbName);

  const behaved = control.expect === "pass" ? code === 0 : code !== 0;
  // Name the reason, so a crash cannot masquerade as detection.
  const reason =
    code === 0
      ? "gate passed"
      : (out.match(/^\s+x (.+)$/m) || [])[1]?.trim() || "gate failed without a named check";

  if (behaved) {
    console.log(`  + ${control.name} -> ${code === 0 ? "passed" : `failed: ${reason}`}`);
    pass++;
  } else {
    console.log(`  x ${control.name} -> WRONG RESULT (exit=${code}, want ${control.expect})`);
    fail++;
    failures.push(`${control.name}: exit=${code}`);
  }
});

rmSync(scratch, { recursive: true, force: true });

console.log(`\n  ${pass}/${controls.length} controls behaved as specified`);
if (fail > 0) {
  console.log(`\n  RESULT: FAIL — ${failures.join("; ")}`);
  process.exit(1);
}
console.log("  RESULT: PASS — the real-PostgreSQL gate detects each injected schema defect");
