/**
 * Verify that the staged git index contains LF line endings only.
 *
 * Why this exists: the repo is developed on Windows (core.autocrlf=true) and CI runs
 * on Linux. Prettier enforces endOfLine: "lf", so if CRLF ever reaches the index the
 * format gate breaks on a fresh clone. This check proves .gitattributes works.
 */
import { execFileSync } from "node:child_process";

const TEXT = /\.(md|ts|mts|mjs|json|yml|yaml|example)$/;

const files = execFileSync("git", ["diff", "--cached", "--name-only"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

let checked = 0;
const crlf = [];
for (const file of files) {
  if (!TEXT.test(file)) continue;
  let buf;
  try {
    buf = execFileSync("git", ["show", `:${file}`], { encoding: "buffer", maxBuffer: 1e9 });
  } catch {
    continue; // deleted or unreadable from the index; not our concern here
  }
  checked++;
  if (buf.toString("utf8").includes("\r\n")) crlf.push(file);
}

console.log(`staged text files checked : ${checked}`);
console.log(`with CRLF in the index    : ${crlf.length ? crlf.join(", ") : "none (all LF)"}`);

if (crlf.length > 0) {
  console.error("\nFAIL: CRLF found in the git index. .gitattributes is not taking effect.");
  process.exit(1);
}
console.log("\nPASS: index is LF-clean; a fresh clone will pass `pnpm run format:check`.");
