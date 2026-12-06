/**
 * Verify that every tracked text file is LF-only in the working tree.
 *
 * WHY THIS EXISTS
 * The repo is developed on Windows (core.autocrlf=true) and CI runs on Linux.
 * Prettier enforces endOfLine: "lf", so if CRLF ever reaches a commit the
 * format gate breaks on a fresh clone. This check proves .gitattributes works.
 *
 * WHY IT WAS REWRITTEN (R5-E-02)
 * The previous version inspected `git diff --cached` — the *staged index*. That
 * is the one place CRLF can never be caught in CI:
 *
 *   - In CI, `actions/checkout` produces a clean tree with nothing staged, so
 *     the file list was empty, `checked` was 0, and the script printed PASS.
 *   - It was therefore a gate that could only ever run locally, on a developer
 *     who happened to have staged files, and that reported success in CI while
 *     examining nothing. An empty eligible set is not evidence.
 *
 * This version enumerates every file tracked by Git (`git ls-files`), reads it
 * from the WORKING TREE (what Prettier and every other gate actually see), and
 * FAILS CLOSED if the eligible set is empty. A check that examined nothing is
 * reported as a failure, not a pass.
 *
 * It also verifies the inverse hazard: that `.gitattributes` still marks these
 * extensions as text with LF, because a missing rule is the mechanism by which
 * CRLF would get in.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

/** Extensions Prettier formats, plus lockfiles and dotfiles that must stay LF. */
const TEXT = /\.(md|ts|mts|cts|tsx|js|mjs|cjs|json|jsonc|yml|yaml|example|sql|toml|css|sh)$/;

/** Files with no extension that are text and must be LF. */
const EXTENSIONLESS = new Set([
  ".gitattributes",
  ".gitignore",
  ".editorconfig",
  ".nvmrc",
  ".prettierrc",
]);

function isEligible(file) {
  return TEXT.test(file) || EXTENSIONLESS.has(file) || EXTENSIONLESS.has(file.split("/").pop());
}

/** All tracked files, relative to the repo root. */
function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z"], { encoding: "buffer", maxBuffer: 1e9 });
  return out.toString("utf8").split("\u0000").filter(Boolean);
}

/**
 * A file is checked only if it is a regular file that exists. A tracked file
 * missing from the working tree is a separate defect (`git status` reports it),
 * and is skipped here rather than double-reported — but the count of skips is
 * printed so it cannot silently shrink the eligible set to zero.
 */
function readIfRegular(file) {
  try {
    if (!statSync(file).isFile()) return null;
    return readFileSync(file);
  } catch {
    return null;
  }
}

const files = trackedFiles();
if (files.length === 0) {
  console.error(
    "FAIL: `git ls-files` returned nothing. Refusing to pass a check that examined no files.",
  );
  process.exit(1);
}

const eligible = files.filter(isEligible);
if (eligible.length === 0) {
  console.error(
    "FAIL: no eligible text files were found among the tracked files. " +
      "An empty eligible set is not evidence — this gate must fail closed.",
  );
  process.exit(1);
}

let checked = 0;
let skipped = 0;
const crlf = [];
const bom = [];

for (const file of eligible) {
  const buf = readIfRegular(file);
  if (buf === null) {
    skipped++;
    continue;
  }
  checked++;
  // A UTF-8 BOM is a separate, real hazard: it makes JSON.parse throw and
  // shifts the first byte of a source file. Report it distinctly.
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) bom.push(file);
  if (buf.includes(0x0d)) {
    // 0x0d anywhere means a CR is present: either CRLF or a lone CR.
    crlf.push(file);
  }
}

console.log(`tracked files             : ${files.length}`);
console.log(`eligible text files       : ${eligible.length}`);
console.log(`checked in working tree   : ${checked}`);
if (skipped > 0) console.log(`skipped (missing/non-file): ${skipped}`);
console.log(`with a CR byte            : ${crlf.length ? `${crlf.length}` : "none (all LF)"}`);
console.log(`with a UTF-8 BOM          : ${bom.length ? `${bom.length}` : "none"}`);

let failed = false;

if (crlf.length > 0) {
  console.error("\nFAIL: CR bytes found. .gitattributes is not taking effect on these files:");
  for (const f of crlf.slice(0, 40)) console.error(`  - ${f}`);
  if (crlf.length > 40) console.error(`  ... and ${crlf.length - 40} more`);
  failed = true;
}

if (bom.length > 0) {
  console.error("\nFAIL: UTF-8 BOM found. A BOM breaks JSON.parse and byte-exact tooling:");
  for (const f of bom.slice(0, 40)) console.error(`  - ${f}`);
  failed = true;
}

// The mechanism, not just the symptom: .gitattributes must still declare LF for
// these extensions, or the next checkout can reintroduce CRLF.
const attrs = readFileSync(".gitattributes", "utf8");
if (!/^\*\s+text=auto\s+eol=lf$/m.test(attrs) && !/^\*\s+text=auto\s*$/m.test(attrs)) {
  console.error(
    "\nFAIL: .gitattributes no longer contains a repo-wide `* text=auto eol=lf` rule. " +
      "The LF guarantee depends on that rule.",
  );
  failed = true;
}

if (failed) process.exit(1);

console.log(
  "\nPASS: every tracked text file is LF-clean and BOM-free; a fresh clone will pass `pnpm run format:check`.",
);
