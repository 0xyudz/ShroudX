/**
 * Negative control for scripts/audit-deps.mjs.
 *
 * Proves the gate fails on (a) a critical advisory and (b) an un-allowlisted high,
 * and that it still passes the real tree. A gate that has never been seen to fail
 * is not a gate.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const SOURCE = "scripts/audit-deps.mjs";

function buildHarness(fakePath, outPath) {
  let src = readFileSync(SOURCE, "utf8");
  const pattern = /raw = execSync\("pnpm audit --json"[\s\S]*?\}\);/;
  if (!pattern.test(src)) throw new Error("could not locate the audit invocation to stub");
  src = src.replace(pattern, `raw = fs.readFileSync(${JSON.stringify(fakePath)}, "utf8");`);
  src = `import fs from "node:fs";\n${src}`;
  writeFileSync(outPath, src);
}

function run(outPath) {
  // spawnSync never throws on a non-zero exit, so an expected failure cannot
  // escape the harness and abort the remaining cases.
  const result = spawnSync(process.execPath, [outPath], { encoding: "utf8" });
  return {
    code: result.status === null ? 1 : result.status,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

const cases = [];

// 1. critical present -> must fail
writeFileSync(
  ".scratch/fake-critical.json",
  JSON.stringify({
    advisories: {
      1: {
        module_name: "evil-pkg",
        severity: "critical",
        vulnerable_versions: "*",
        title: "fake critical",
      },
      3: {
        module_name: "bigint-buffer",
        severity: "high",
        vulnerable_versions: "<=1.1.5",
        title: "real allowlisted one",
      },
    },
    metadata: { vulnerabilities: { critical: 1, high: 1, moderate: 0, low: 0 } },
  }),
);
buildHarness(".scratch/fake-critical.json", ".scratch/h-critical.mjs");
cases.push({ name: "critical advisory present", ...run(".scratch/h-critical.mjs"), want: 1 });

// 2. un-allowlisted high -> must fail
writeFileSync(
  ".scratch/fake-high.json",
  JSON.stringify({
    advisories: {
      2: {
        module_name: "other-pkg",
        severity: "high",
        vulnerable_versions: "*",
        title: "fake high not allowlisted",
      },
      3: {
        module_name: "bigint-buffer",
        severity: "high",
        vulnerable_versions: "<=1.1.5",
        title: "real allowlisted one",
      },
    },
    metadata: { vulnerabilities: { critical: 0, high: 2, moderate: 0, low: 0 } },
  }),
);
buildHarness(".scratch/fake-high.json", ".scratch/h-high.mjs");
cases.push({ name: "un-allowlisted high advisory", ...run(".scratch/h-high.mjs"), want: 1 });

// 3. stale allowlist (bigint-buffer patched away) -> must fail
writeFileSync(
  ".scratch/fake-stale.json",
  JSON.stringify({
    advisories: {},
    metadata: { vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0 } },
  }),
);
buildHarness(".scratch/fake-stale.json", ".scratch/h-stale.mjs");
cases.push({ name: "stale allowlist entry", ...run(".scratch/h-stale.mjs"), want: 1 });

// 4. clean tree with the real advisory -> must pass
writeFileSync(
  ".scratch/fake-ok.json",
  JSON.stringify({
    advisories: {
      3: {
        module_name: "bigint-buffer",
        severity: "high",
        vulnerable_versions: "<=1.1.5",
        title: "real allowlisted one",
      },
    },
    metadata: { vulnerabilities: { critical: 0, high: 1, moderate: 0, low: 0 } },
  }),
);
buildHarness(".scratch/fake-ok.json", ".scratch/h-ok.mjs");
cases.push({ name: "only the allowlisted high", ...run(".scratch/h-ok.mjs"), want: 0 });

// 5. empty audit output -> must fail closed
buildHarness(".scratch/does-not-exist.json", ".scratch/h-empty.mjs");
cases.push({
  name: "audit output unreadable (fail closed)",
  ...run(".scratch/h-empty.mjs"),
  want: 1,
});

let failed = 0;
for (const c of cases) {
  const ok = c.code === c.want;
  if (!ok) failed++;
  const firstLine = c.out.trim().split("\n")[0] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name.padEnd(38)} exit=${c.code} (want ${c.want})`);
  if (firstLine) console.log(`        ${firstLine.trim().slice(0, 100)}`);
}

console.log(
  `\n${failed === 0 ? "PASS" : "FAIL"}: ${cases.length - failed}/${cases.length} negative controls behaved correctly.`,
);
process.exit(failed === 0 ? 0 : 1);
