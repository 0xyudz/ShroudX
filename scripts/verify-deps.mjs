#!/usr/bin/env node
/**
 * Dependency verification gate (docs/17_DEPENDENCY_POLICY.md §2).
 *
 * Enforces the constraints that keep the PREDICT integration working:
 *   R2 — exactly ONE copy of @solana/web3.js in the whole workspace
 *   R3 — @solana/web3.js on the v1 line, never v3
 *   R4 — @solana/kit must not be present alongside web3.js v1
 *   R5 — @pm-amm/sdk pinned to the verified version
 *
 * FAIL-CLOSED: if the tree cannot be read or a package that MUST be present is
 * absent, this exits non-zero. A verification gate that silently skips is worse
 * than no gate at all.
 */
import { execFileSync } from "node:child_process";

const EXPECTED_PM_AMM_SDK = "0.2.0";
const REQUIRED_PACKAGES = [
  "@solana/web3.js",
  "@pm-amm/sdk",
  "@solana/spl-token",
  "@anchor-lang/core",
];

function readTree() {
  const cmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const raw = execFileSync(cmd, ["ls", "--json", "--depth", "Infinity", "-r"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
  // pnpm emits a single JSON ARRAY of projects (not JSONL). Some versions emit
  // trailing non-JSON lines; extract the outermost JSON array defensively.
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("pnpm ls produced no JSON array");
  }
  return JSON.parse(raw.slice(start, end + 1));
}

/** @param {any} node @param {Map<string, Set<string>>} found */
function walk(node, found) {
  if (!node || typeof node !== "object") return;
  const deps = node.dependencies;
  if (deps && typeof deps === "object") {
    for (const [name, dep] of Object.entries(deps)) {
      if (!dep || typeof dep !== "object") continue;
      const set = found.get(name) ?? new Set();
      if ("version" in dep) set.add(String(dep.version));
      found.set(name, set);
      walk(dep, found);
    }
  }
  if (Array.isArray(node.projects)) {
    for (const project of node.projects) walk(project, found);
  }
}

const failures = [];
/** @type {Map<string, Set<string>>} */
const versions = new Map();

let projects;
try {
  projects = readTree();
} catch (error) {
  console.error("✗ verify-deps: could not read the dependency tree — failing closed.");
  console.error(String(error.stderr ?? error.message).slice(0, 1500));
  process.exit(1);
}

for (const project of projects) walk(project, versions);

if (versions.size === 0) {
  console.error("✗ verify-deps: dependency tree was empty — failing closed.");
  process.exit(1);
}

// Fail closed if a package the integration depends on is missing entirely.
for (const required of REQUIRED_PACKAGES) {
  if (!versions.has(required)) {
    failures.push(`MISSING: ${required} is not installed. The PREDICT integration requires it.`);
  }
}

// R2 + R3 — one web3.js copy, on the v1 line.
const web3 = versions.get("@solana/web3.js");
if (web3 && web3.size > 1) {
  failures.push(
    `R2 VIOLATED: ${web3.size} copies of @solana/web3.js resolved (${[...web3].join(", ")}).\n` +
      "  Two copies break `PublicKey instanceof`. Run `pnpm why @solana/web3.js`.",
  );
} else if (web3) {
  const only = [...web3][0];
  if (!only.startsWith("1.")) {
    failures.push(
      `R3 VIOLATED: @solana/web3.js resolved to ${only}. PREDICT requires the v1 line; ` +
        "v3 (current `latest`) breaks @pm-amm/sdk.",
    );
  } else {
    console.log(`verify-deps: OK    @solana/web3.js ${only} (single copy, v1 line)`);
  }
}

// R4 — no @solana/kit alongside web3.js v1.
if (versions.has("@solana/kit")) {
  failures.push(
    "R4 VIOLATED: @solana/kit is present. It must not coexist with @solana/web3.js v1 (ADR-0002).",
  );
}

// R5 — the sponsor SDK stays on the verified version.
const sdk = versions.get("@pm-amm/sdk");
if (sdk && sdk.size > 0) {
  if (!sdk.has(EXPECTED_PM_AMM_SDK)) {
    failures.push(
      `R5 VIOLATED: @pm-amm/sdk resolved to ${[...sdk].join(", ")}, expected ${EXPECTED_PM_AMM_SDK}. ` +
        "Re-run docs/05_INTEGRATION_VERIFICATION_PM_AMM.md §2 before changing this.",
    );
  } else {
    console.log(`verify-deps: OK    @pm-amm/sdk ${EXPECTED_PM_AMM_SDK}`);
  }
}

const sdkPeers = ["@solana/spl-token", "@anchor-lang/core"];
for (const peer of sdkPeers) {
  const v = versions.get(peer);
  if (v && v.size > 0) console.log(`verify-deps: OK    ${peer} ${[...v].join(", ")}`);
}

if (failures.length > 0) {
  console.error("\n" + failures.map((f) => "✗ " + f).join("\n\n") + "\n");
  process.exit(1);
}
console.log("verify-deps: all dependency constraints satisfied.");
