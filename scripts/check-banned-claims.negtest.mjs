/**
 * Negative control for scripts/check-banned-claims.mjs.
 *
 * A gate that has never been observed to fail is not evidence. Each control copies the
 * documentation tree into .scratch/, mutates exactly one thing, runs the gate, and asserts
 * BOTH that it failed AND that it failed for the intended reason. "It exited non-zero" is
 * not enough: a crash, a parse error or a missing file also exit non-zero.
 *
 * The tracked docs/ tree is never written.
 */
import { readFileSync, writeFileSync, cpSync, rmSync, mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const results = [];

function runGate(cwd) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "check-banned-claims.mjs")], {
    cwd,
    encoding: "utf8",
  });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

/** Copy the repo's markdown + scripts + package.json into a throwaway dir. */
function makeSandbox() {
  const dir = mkdtempSync(join(tmpdir(), "shroudx-claims-"));
  cpSync(join(ROOT, "docs"), join(dir, "docs"), { recursive: true });
  for (const f of [
    "CHANGELOG.md",
    "IMPLEMENTATION_STATUS.md",
    "SECURITY_STATUS.md",
    "TESTING_STATUS.md",
  ]) {
    if (existsSync(join(ROOT, f))) cpSync(join(ROOT, f), join(dir, f));
  }
  cpSync(
    join(ROOT, "scripts", "check-banned-claims.mjs"),
    join(dir, "scripts", "check-banned-claims.mjs"),
  );
  cpSync(
    join(ROOT, "scripts", "banned-claims-baseline.json"),
    join(dir, "scripts", "banned-claims-baseline.json"),
  );
  return dir;
}

function control(name, mutate, expect) {
  const dir = makeSandbox();
  try {
    mutate(dir);
    const { code, out } = runGate(dir);
    const reasons = [];
    let ok = true;

    if (code !== 1) {
      ok = false;
      reasons.push(`expected exit 1, got ${code}`);
    }
    for (const [needle, label] of expect) {
      if (!out.includes(needle)) {
        ok = false;
        reasons.push(`output did not contain ${label ?? needle}`);
      }
    }
    results.push({ name, ok, reasons, out });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function appendTo(dir, file, text) {
  const p = join(dir, file);
  writeFileSync(p, readFileSync(p, "utf8") + "\n" + text + "\n", "utf8");
}

// N-01: a new assertion of a withdrawn claim in a fresh document.
control(
  "N-01 new document asserting a withdrawn claim",
  (dir) =>
    writeFileSync(
      join(dir, "docs", "99_NEW.md"),
      "# New\n\nSHROUDX uses the official quoteSwap helper.\n",
      "utf8",
    ),
  [
    ["NEW VIOLATION", "NEW VIOLATION marker"],
    ["99_NEW.md", "the offending file"],
    ["B-05", "the B-05 rule"],
  ],
);

// N-02: an existing reviewed line edited so its fingerprint no longer matches.
control(
  "N-02 edited baselined line becomes a new violation",
  (dir) => {
    const p = join(dir, "docs", "13_DATABASE_DESIGN.md");
    const s = readFileSync(p, "utf8");
    writeFileSync(p, s.replace("different claim from", "the same claim as"), "utf8");
  },
  [
    ["NEW VIOLATION", "NEW VIOLATION marker"],
    ["STALE BASELINE", "STALE BASELINE marker"],
  ],
);

// N-03: the withdrawn phrase re-enters a product-facing document.
control(
  "N-03 share floor reappears in a product document",
  (dir) =>
    appendTo(dir, "docs/06_PRODUCT_REQUIREMENTS.md", "Routing enforces AMM_MIN_SHARE_BPS of 2500."),
  [
    ["NEW VIOLATION", "NEW VIOLATION marker"],
    ["B-03", "the B-03 rule"],
  ],
);

// N-04: a baselined line is deleted, leaving a dead permission.
control(
  "N-04 deleting a baselined line makes the baseline stale",
  (dir) => {
    const p = join(dir, "docs", "13_DATABASE_DESIGN.md");
    const s = readFileSync(p, "utf8");
    writeFileSync(p, s.replace(/^.*different claim from.*$/m, ""), "utf8");
  },
  [["STALE BASELINE", "STALE BASELINE marker"]],
);

// N-05: the baseline is deleted entirely — everything is new, nothing silently passes.
control(
  "N-05 missing baseline file fails rather than passing vacuously",
  (dir) => rmSync(join(dir, "scripts", "banned-claims-baseline.json")),
  [["NEW VIOLATION", "NEW VIOLATION marker"]],
);

// N-06: a clean, unmodified copy must PASS — the control-of-controls.
{
  const dir = makeSandbox();
  try {
    const { code, out } = runGate(dir);
    const ok = code === 0 && out.includes("PASS: no new withdrawn-claim occurrence");
    results.push({
      name: "N-06 unmodified tree passes (control of controls)",
      ok,
      reasons: ok ? [] : [`expected exit 0 with PASS, got ${code}`],
      out,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// N-07: the self-test must itself detect a broken matcher.
{
  const r = spawnSync(
    process.execPath,
    [join(ROOT, "scripts", "check-banned-claims.mjs"), "--self-test"],
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  );
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  const ok = r.status === 0 && out.includes("banned-claim gate behaves as documented");
  results.push({
    name: "N-07 self-test passes (matcher + ratchet)",
    ok,
    reasons: ok ? [] : [`expected exit 0, got ${r.status}`],
    out,
  });
}

// ---------------------------------------------------------------------------
let pass = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}`);
  if (!r.ok) {
    for (const reason of r.reasons) console.log(`        ${reason}`);
    console.log("        --- gate output ---");
    for (const line of r.out.split(/\r?\n/).slice(-25)) console.log(`        ${line}`);
  }
  if (r.ok) pass++;
}

console.log(`\n${pass}/${results.length} banned-claim negative controls behaved correctly.`);
if (pass === results.length) {
  console.log("PASS: the banned-claim gate fails when it should, for the stated reason.");
  process.exitCode = 0;
} else {
  console.log("FAIL: the banned-claim gate did not behave as documented.");
  process.exitCode = 1;
}
