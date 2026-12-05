#!/usr/bin/env node
/**
 * Secret-scanning gate (docs/04_SECURITY_FINDINGS.md T-30).
 *
 * Fails the build if anything that looks like key material is committed.
 * This is a coarse net, not a substitute for a real scanner — its purpose is to
 * catch the two mistakes that actually happen: a pasted keypair JSON and a
 * hardcoded RPC/API credential.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  ".scratch",
]);

/** @type {{name: string, re: RegExp, hint: string}[]} */
const RULES = [
  {
    name: "solana-keypair-json",
    // A 64-byte secret key serialized as a JSON array of numbers.
    re: /\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]/,
    hint: "Looks like a Solana secret key array. Never commit keypairs.",
  },
  {
    name: "private-key-block",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
    hint: "Private key block.",
  },
  {
    name: "aws-access-key",
    re: /\bAKIA[0-9A-Z]{16}\b/,
    hint: "AWS access key id.",
  },
  {
    name: "generic-api-key-assignment",
    // e.g. HELIUS_API_KEY=abc123... (a real value, not a placeholder).
    // Line-scoped on purpose: `\s*` would span newlines and match the NEXT
    // line's variable name as if it were a value (false positive).
    re: /\b(?:[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)[A-Z0-9_]*)[ \t]*[:=][ \t]*["']?(?!\$\{|<|your|changeme|example|placeholder|xxx|\.\.\.)([A-Za-z0-9_+/-]{24,})["']?/i,
    hint: "A credential appears to be assigned a literal value.",
  },
];

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (st.size < 1_000_000) out.push(full);
  }
  return out;
}

const ALLOWED_EXT = /\.(ts|tsx|js|mjs|cjs|json|md|yml|yaml|toml|sh|env|example|txt)$/;

const findings = [];
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).replaceAll("\\", "/");
  if (!ALLOWED_EXT.test(rel)) continue;
  // The scanner and its documentation legitimately contain the patterns.
  if (rel.startsWith("scripts/scan-secrets.mjs")) continue;
  if (rel.startsWith("docs/04_SECURITY_FINDINGS.md")) continue;

  const content = readFileSync(file, "utf8");
  for (const rule of RULES) {
    const match = rule.re.exec(content);
    if (match) {
      const line = content.slice(0, match.index).split("\n").length;
      findings.push({ file: rel, line, rule: rule.name, hint: rule.hint });
    }
  }
}

if (findings.length > 0) {
  console.error("✗ Secret scan failed:\n");
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line}  [${f.rule}] ${f.hint}`);
  }
  console.error("\nRemove the secret, rotate it, and use environment configuration instead.");
  process.exit(1);
}
console.log("✓ Secret scan: no key material or literal credentials found.");
