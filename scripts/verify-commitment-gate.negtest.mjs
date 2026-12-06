/**
 * Negative control for the R4-02 commitment gate in `scripts/validate-schema.mjs`.
 *
 * WHY THIS IS SEPARATE FROM `validate-schema.negtest.mjs`
 * That harness mutates the *schema document* to prove the DDL invariants are
 * enforced. This harness mutates the *validator script* to prove the commitment
 * gate exercises the formula it claims to check. They answer different
 * questions, and R5-D-03 was a failure of the second kind: the gate ran, the
 * schema was fine, and the gate was still blind.
 *
 * THE SPECIFIC BLIND SPOT (R5-D-03)
 * Revision 5's gate computed the outer digest over the two inner digests **as
 * stored in the database**, and compared it to a constant. The constant had
 * been produced the same way. So the comparison was tautological with respect
 * to the inner formula: the gate could not, even in principle, detect that the
 * inner preimages were assembled wrongly. It only ever proved "the stored
 * bytes hash to the stored digest".
 *
 * HOW THE CLOSURE IS PROVEN — TWO KINDS OF CONTROL
 *
 *  A. `must-fail` mutants. Each introduces a defect in an INNER preimage (the
 *     class Revision 5 could not see) and requires the repaired gate to fail,
 *     on a named assertion. If any survives, a blind spot remains.
 *
 *  B. One `blindness-reproduction`. A copy of the gate is reverted to the
 *     Revision 5 design (no inner recomputation; outer over stored inners) AND
 *     given the wrong 0x7c inner formula. That combination MUST PASS — it is
 *     the proof that the old design was structurally blind. Combined with (A),
 *     where the same wrong formula is caught, this isolates the repair as the
 *     thing that created the detection.
 *
 * The tracked script is never modified: it is copied to `.scratch/`, mutated
 * there, and the copy is executed.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = "scripts/validate-schema.mjs";
const SCRATCH = ".scratch/r6-gate-negtest";
const MUTANT = join(SCRATCH, "validate-schema.mutant.mjs");

/** Mutants that MUST be rejected by the repaired gate. */
const MUST_FAIL = [
  {
    name: "inner amount separator 0x00 -> 0x7c (the R5-D-01 defect)",
    find: "  function computeAmountCommitment(intentId, inAmountRaw, minOutRaw, sep = 0x00) {",
    replace: "  function computeAmountCommitment(intentId, inAmountRaw, minOutRaw, sep = 0x7c) {",
    expectFail: "inner digest mismatch",
  },
  {
    name: "inner allowlist separator 0x00 -> 0x7c",
    find: "  function computeMmAllowlistHash(mmIds, sep = 0x00) {",
    replace: "  function computeMmAllowlistHash(mmIds, sep = 0x7c) {",
    expectFail: "inner digest mismatch",
  },
  {
    name: "inner amount preimage drops min_out",
    find: `      s,
      Buffer.from(String(minOutRaw), "utf8"),
    ]);
    return createHash("sha256").update(preimage).digest("hex");`,
    replace: `    ]);
    return createHash("sha256").update(preimage).digest("hex");`,
    expectFail: "inner digest mismatch",
  },
  {
    name: "inner allowlist delimiter ',' -> ';'",
    find: '    const joined = [...mmIds].sort().join(",");',
    replace: '    const joined = [...mmIds].sort().join(";");',
    expectFail: "allowlist delimiter is not a comma",
  },
  {
    name: "inner amount preimage drops the intent id",
    find: `      s,
      Buffer.from(String(intentId), "utf8"),
      s,`,
    replace: "      s,",
    expectFail: "inner digest mismatch",
  },
  {
    name: "inner allowlist preimage drops its domain prefix",
    find: `      Buffer.from("shroudx.intent.mm_allowlist.v1", "utf8"),
      s,
      Buffer.from(joined, "utf8"),`,
    replace: `      s,
      Buffer.from(joined, "utf8"),`,
    expectFail: "inner digest mismatch",
  },
];

/**
 * The Revision 5 gate, reconstructed: no inner recomputation, outer digest over
 * whatever inner strings the row carries. It is then fed a WRONG inner formula
 * (0x7c). Under R5 that combination passes, which is precisely why R5-D-03 went
 * unnoticed for a whole revision.
 */
const BLINDNESS_REPRO = {
  name: "R5 design + wrong 0x7c inner formula (must PASS: proves the old gate was blind)",
  mutations: [
    // 1. wrong inner formula
    {
      find: "  function computeAmountCommitment(intentId, inAmountRaw, minOutRaw, sep = 0x00) {",
      replace: "  function computeAmountCommitment(intentId, inAmountRaw, minOutRaw, sep = 0x7c) {",
    },
    // 2. R5 had no inner-recomputation assertion at all: force it to pass.
    {
      find: "  if (g && gAmount === G_AMOUNT && gMm === G_MM) {",
      replace: "  if (true) {",
    },
    // 3. R5 had no delimiter assertion.
    {
      find: "    if (computed === expected && expectedPreimage[commaIndex] === 0x2c) {",
      replace: "    if (true) {",
    },
    // 4. R5 compared the retained columns against themselves.
    {
      find: "    g.amount_commitment === gAmount &&\n    g.mm_allowlist_hash === gMm &&\n    g.public_terms.amount_commitment === gAmount &&\n    g.public_terms.mm_allowlist_hash === gMm",
      replace:
        "    g.amount_commitment === g.amount_commitment &&\n    g.mm_allowlist_hash === g.mm_allowlist_hash &&\n    g.public_terms.amount_commitment === g.public_terms.amount_commitment &&\n    g.public_terms.mm_allowlist_hash === g.public_terms.mm_allowlist_hash",
    },
    // 5. the core of R5: outer digest over the STORED inner digests.
    {
      find: `  const gTerms = g
    ? { ...g.public_terms, amount_commitment: gAmount, mm_allowlist_hash: gMm }
    : null;`,
      replace: `  const gTerms = g
    ? { ...g.public_terms, amount_commitment: g.public_terms.amount_commitment, mm_allowlist_hash: g.public_terms.mm_allowlist_hash }
    : null;`,
    },
    // 6. and no historical regression fixture.
    {
      find: "  if (\n    histAmount === G_HIST_AMOUNT &&",
      replace: "  if (\n    true || histAmount === G_HIST_AMOUNT &&",
    },
  ],
};

function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u001b\[[0-9;]*m/g, "");
}

function run(path) {
  const r = spawnSync(process.execPath, [path], { encoding: "utf8" });
  return {
    code: r.status === null ? 1 : r.status,
    out: stripAnsi(`${r.stdout ?? ""}${r.stderr ?? ""}`),
  };
}

function applyMutations(mutations) {
  copyFileSync(SOURCE, MUTANT);
  let src = readFileSync(MUTANT, "utf8");
  for (const m of mutations) {
    const occ = src.split(m.find).length - 1;
    if (occ !== 1)
      return { error: `pattern found ${occ} times (expected 1): ${m.find.slice(0, 50)}` };
    src = src.replace(m.find, m.replace);
  }
  writeFileSync(MUTANT, src);
  return { error: null };
}

const results = [];

if (existsSync(SCRATCH)) rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });

try {
  // Baseline: an unmutated copy must pass, or every "failure" below is suspect.
  copyFileSync(SOURCE, MUTANT);
  const baseline = run(MUTANT);
  results.push({
    name: "(baseline, no mutation)",
    verdict: baseline.code === 0 ? "ok" : "HARNESS BROKEN",
    detail: baseline.code === 0 ? "gate passes" : `exit ${baseline.code}`,
  });
  if (baseline.code !== 0) {
    console.log(baseline.out.split(/\r?\n/).slice(-30).join("\n"));
    throw new Error("unmutated copy of the gate failed; cannot trust mutant results");
  }

  // --- A. must-fail mutants ---
  for (const m of MUST_FAIL) {
    const applied = applyMutations([{ find: m.find, replace: m.replace }]);
    if (applied.error !== null) {
      results.push({ name: m.name, verdict: "STALE CONTROL", detail: applied.error });
      continue;
    }
    const out = run(MUTANT);
    if (out.code === 0) {
      results.push({
        name: m.name,
        verdict: "HOLE IN GATE",
        detail: "gate still passed — this defect is invisible",
      });
      continue;
    }
    if (!out.out.includes(m.expectFail)) {
      results.push({
        name: m.name,
        verdict: "WRONG REASON",
        detail: `failed without "${m.expectFail}"`,
      });
      continue;
    }
    results.push({ name: m.name, verdict: "ok", detail: "caught" });
  }

  // --- B. blindness reproduction: the old design must NOT catch it ---
  {
    const applied = applyMutations(BLINDNESS_REPRO.mutations);
    if (applied.error !== null) {
      results.push({
        name: BLINDNESS_REPRO.name,
        verdict: "STALE CONTROL",
        detail: applied.error,
      });
    } else {
      const out = run(MUTANT);
      if (out.code === 0) {
        results.push({
          name: BLINDNESS_REPRO.name,
          verdict: "ok",
          detail: "old design passed as predicted — blindness reproduced",
        });
      } else {
        const r402 = out.out
          .split(/\r?\n/)
          .filter((l) => /R4-02/.test(l))
          .slice(0, 3);
        results.push({
          name: BLINDNESS_REPRO.name,
          verdict: "UNEXPECTED",
          detail: `old design failed; blindness not reproduced (${r402.join(" | ")})`,
        });
      }
    }
  }
} finally {
  if (existsSync(SCRATCH)) rmSync(SCRATCH, { recursive: true, force: true });
}

const width = Math.max(...results.map((r) => r.name.length));
console.log("\nR4-02 commitment gate — mutation control\n");
for (const r of results) {
  console.log(`  ${r.verdict === "ok" ? "+" : "x"} ${r.name.padEnd(width)}  ${r.verdict}`);
}
const ok = results.filter((r) => r.verdict === "ok").length - 1;
const total = MUST_FAIL.length + 1;
console.log("");
console.log(`  inner-preimage defects caught : ${ok - 1}/${MUST_FAIL.length}`);
console.log(
  `  blindness reproduction        : ${results[results.length - 1].verdict === "ok" ? "reproduced" : "NOT reproduced"}`,
);
console.log(`  scratch dir removed           : ${!existsSync(SCRATCH)}`);
console.log("");

const bad = results.filter((r) => r.verdict !== "ok").length;
if (bad > 0 || ok !== total) {
  console.log("  RESULT: FAIL — the R4-02 gate does not detect every inner-preimage defect");
  process.exit(1);
}
console.log(
  "  RESULT: PASS — every inner-preimage defect is caught, and the old design is proven blind",
);
