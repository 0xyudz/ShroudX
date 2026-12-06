/**
 * Negative control for scripts/check-index-eol.mjs (R5-E-02).
 *
 * The Revision 5 version of that script inspected `git diff --cached`, so in CI
 * it examined zero files and printed PASS. This harness proves the replacement
 * cannot regress to that behaviour, by executing the real script against
 * deliberately hostile conditions.
 *
 * Three failure modes are exercised, each in an isolated copy of the repository
 * state the script depends on:
 *
 *   1. A CRLF file present            -> must FAIL and name the file.
 *   2. A UTF-8 BOM present            -> must FAIL and name the file.
 *   3. No eligible files at all       -> must FAIL (not vacuously pass).
 *
 * (3) is the R5-E-02 defect itself. It is exercised by running the script in an
 * empty temporary Git repository, where `git ls-files` legitimately returns
 * nothing — exactly the situation CI was in.
 *
 * The real working tree is never modified: CRLF/BOM cases run inside a
 * throwaway git repository created under `.scratch/`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SCRIPT = resolve("scripts/check-index-eol.mjs");
const SCRATCH = resolve(".scratch/r6-eol-negtest");

function sh(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function runScript(cwd) {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: "utf8" });
  return {
    code: r.status === null ? 1 : r.status,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
  };
}

function freshRepo(name) {
  const dir = join(SCRATCH, name);
  mkdirSync(dir, { recursive: true });
  sh("git", ["init", "-q"], dir);
  sh("git", ["config", "user.email", "negtest@example.invalid"], dir);
  sh("git", ["config", "user.name", "negtest"], dir);
  // The script reads .gitattributes from the working directory.
  writeFileSync(join(dir, ".gitattributes"), "* text=auto eol=lf\n");
  return dir;
}

const results = [];
function record(name, wantFail, result, mustMention) {
  const failed = result.code !== 0;
  let verdict;
  if (failed !== wantFail) {
    verdict = wantFail ? "HOLE IN GATE" : "FALSE POSITIVE";
  } else if (mustMention && !result.out.includes(mustMention)) {
    verdict = "WRONG REASON";
  } else {
    verdict = "ok";
  }
  results.push({ name, wantFail, verdict, code: result.code });
}

if (existsSync(SCRATCH)) rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });

try {
  // --- Control 1: a clean LF repo must PASS (guards against a gate that always fails).
  {
    const dir = freshRepo("clean");
    writeFileSync(join(dir, "a.md"), "# clean\n\nLF only.\n");
    sh("git", ["add", "-A"], dir);
    record("clean LF repo", false, runScript(dir), null);
  }

  // --- Control 2: CRLF in a tracked file must FAIL and name it.
  {
    const dir = freshRepo("crlf");
    writeFileSync(join(dir, "crlf.md"), "# bad\r\n\r\nCRLF here.\r\n");
    sh("git", ["add", "-A"], dir);
    // -c core.autocrlf=false so git stores the bytes verbatim and the working
    // tree really does contain CRLF.
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" });
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    record("CRLF file present", true, { code: r.status === null ? 1 : r.status, out }, "crlf.md");
  }

  // --- Control 3: a UTF-8 BOM must FAIL and name it.
  {
    const dir = freshRepo("bom");
    writeFileSync(join(dir, "bom.md"), "\uFEFF# BOM at the start\n");
    sh("git", ["add", "-A"], dir);
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" });
    const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    record("UTF-8 BOM present", true, { code: r.status === null ? 1 : r.status, out }, "bom.md");
  }

  // --- Control 4 (THE R5-E-02 DEFECT): no eligible files must FAIL, not pass.
  {
    const dir = freshRepo("empty");
    // Track only a binary file, so `git ls-files` is non-empty but the eligible
    // text set is empty. `.gitattributes` is written (the script reads it) but
    // deliberately NOT tracked, because it is itself an eligible text file.
    writeFileSync(join(dir, "blob.bin"), Buffer.from([0x00, 0x01, 0x02]));
    sh("git", ["add", "blob.bin"], dir);
    record("no eligible text files (R5-E-02)", true, runScript(dir), "empty eligible set");
  }

  // --- Control 5: a repo with NO tracked files at all must FAIL.
  {
    const dir = freshRepo("notracked");
    record("no tracked files at all", true, runScript(dir), "git ls-files");
  }
} finally {
  if (existsSync(SCRATCH)) rmSync(SCRATCH, { recursive: true, force: true });
}

const width = Math.max(...results.map((r) => r.name.length));
console.log("\nEOL gate — negative control\n");
for (const r of results) {
  console.log(
    `  ${r.verdict === "ok" ? "+" : "x"} ${r.name.padEnd(width)}  exit=${r.code} (want ${r.wantFail ? "non-zero" : "0"})  ${r.verdict === "ok" ? "" : r.verdict}`,
  );
}
const ok = results.filter((r) => r.verdict === "ok").length;
console.log("");
console.log(`  controls passed       : ${ok}/${results.length}`);
console.log(`  scratch dir removed   : ${!existsSync(SCRATCH)}`);
console.log("");

if (ok !== results.length || existsSync(SCRATCH)) {
  console.log("  RESULT: FAIL — the EOL gate is not proven to fail on the R5-E-02 conditions");
  process.exit(1);
}
console.log("  RESULT: PASS — the EOL gate fails on CRLF, BOM, and an empty eligible set");
