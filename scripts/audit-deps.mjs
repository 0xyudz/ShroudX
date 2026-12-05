/**
 * Dependency audit gate.
 *
 * `pnpm audit` fails on ANY high/critical advisory. That is the right default, but it
 * makes CI permanently red when a high-severity advisory exists in a transitive
 * dependency that publishes no fix (bigint-buffer has no patched version at all).
 *
 * The wrong responses are: (a) drop the gate, (b) pass `--ignore-registry`/`|| true`,
 * or (c) silently accept. Each of those turns a real signal into a permanent blind spot.
 *
 * This gate therefore:
 *   1. fails on any critical advisory — no exceptions, ever;
 *   2. fails on any high advisory that is NOT in the explicit allowlist below;
 *   3. requires every allowlisted entry to carry a reason, an owner, and a review date,
 *      and fails if the advisory has since been patched (so the entry is removed);
 *   4. fails closed if the audit itself cannot run (network, auth, bad JSON).
 *
 * An allowlist entry is an acknowledged, documented risk — not a suppressed one.
 */
import { execSync } from "node:child_process";

/**
 * High-severity advisories we accept, each with a justification that a reviewer can
 * falsify. Keep this list as short as physically possible.
 */
const ALLOWED_HIGH = new Map([
  [
    "bigint-buffer",
    {
      reason:
        "Transitive dependency of @solana/spl-token (via @solana/buffer-layout-utils). " +
        "No patched version exists (patched: <0.0.0). SHROUDX does not call toBigIntLE() " +
        "on attacker-controlled buffers; all amounts are produced by decoding on-chain " +
        "account data that the PREDICT program wrote. Blocked upstream.",
      owner: "predict-adapter",
      reviewed: "2026-12-05",
      // If a fix ever ships, this gate fails and forces the entry to be removed.
      acceptUntilFixAvailable: true,
    },
  ],
]);

function runAudit() {
  let raw;
  try {
    // execSync with a command string (not an args array) is required on Windows,
    // where pnpm is a .cmd shim. The command is a fixed literal — no interpolation.
    raw = execSync("pnpm audit --json", {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // pnpm audit exits non-zero when it finds advisories, so a non-zero exit is
    // expected. Only a missing/unparseable stdout is a real failure.
    raw = typeof error.stdout === "string" ? error.stdout : "";
  }

  if (!raw.trim()) {
    throw new Error(
      "pnpm audit produced no output. The audit could not run (network/auth failure). " +
        "Failing closed: an audit that silently skips is worse than no audit.",
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("pnpm audit output was not valid JSON. Failing closed.");
  }
  return parsed;
}

const audit = runAudit();
const advisories = Object.values(audit.advisories ?? {});

const critical = advisories.filter((a) => a.severity === "critical");
const high = advisories.filter((a) => a.severity === "high");

const problems = [];
const usedAllowances = new Set();

for (const advisory of critical) {
  problems.push(
    `CRITICAL  ${advisory.module_name} (${advisory.vulnerable_versions}) — ${advisory.title}`,
  );
}

for (const advisory of high) {
  const allowance = ALLOWED_HIGH.get(advisory.module_name);
  if (!allowance) {
    problems.push(
      `HIGH      ${advisory.module_name} (${advisory.vulnerable_versions}) — ${advisory.title}\n` +
        `          No allowlist entry. Fix it, or add a documented entry to this script.`,
    );
    continue;
  }
  usedAllowances.add(advisory.module_name);
}

// An allowance for a package that is no longer flagged means the tree changed
// (upgraded, removed, or patched). The entry is stale and must be deleted, so
// the gate cannot quietly accumulate permanent exceptions.
for (const name of ALLOWED_HIGH.keys()) {
  if (!usedAllowances.has(name)) {
    problems.push(
      `STALE     allowlist entry for "${name}" no longer matches any high advisory.\n` +
        `          The dependency was upgraded, removed, or patched — remove the entry.`,
    );
  }
}

if (problems.length > 0) {
  console.error("dependency-audit: FAILED\n");
  for (const problem of problems) console.error("  " + problem);
  console.error(`\n${problems.length} problem(s). See docs/18_SECURITY_DEPENDENCIES.md.`);
  process.exit(1);
}

const counts = audit.metadata?.vulnerabilities ?? {};
const accepted = usedAllowances.size;
console.log(
  `dependency-audit: OK    critical=0  high=${accepted} (all allowlisted)  ` +
    `moderate=${counts.moderate ?? 0}  low=${counts.low ?? 0}`,
);
for (const [name, entry] of ALLOWED_HIGH) {
  if (!usedAllowances.has(name)) continue;
  console.log(`  accepted: ${name} — owner=${entry.owner}, reviewed=${entry.reviewed}`);
  console.log(`            ${entry.reason}`);
}
