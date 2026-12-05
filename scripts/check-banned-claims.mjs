/**
 * Banned-claim gate: text-search over the documentation tree for phrases that have been
 * explicitly withdrawn, rejected, or proven nonexistent — with a *baseline ratchet*.
 *
 * WHY THIS EXISTS
 * Revision 3 corrected six cross-document findings (R3-01…R3-06). The first pass fixed the
 * twelve documents the findings named. A second, manual sweep then found TEN MORE documents
 * still asserting the same defects — including a Phase-0 evidence table that marked a
 * nonexistent SDK helper "✅ verified". Fixing documents one at a time does not converge: the
 * same false claim is restated in a dozen places, and a reviewer cannot tell whether a given
 * document is stale without reading all of them.
 *
 * WHY A BASELINE AND NOT A SMARTER MATCHER
 * The first version of this gate tried to decide, from the line alone, whether a hit was
 * "asserting the claim" or "talking about it" via an allow-token list. It failed in both
 * directions: it missed "the knob defaults to false" (because `false` was an allow token) and
 * it flagged every withdrawal table that quotes the claim it withdraws. Tuning the token list
 * was an arms race against English, and each exception was a hole.
 *
 * Natural language cannot be classified reliably by a regex, so this gate does not try. It
 * records every occurrence that a human has reviewed as legitimate, and fails on:
 *
 *   1. a NEW occurrence (not in the baseline) — the ratchet only turns one way; and
 *   2. a STALE baseline entry (no longer matches anything) — so the baseline cannot rot into
 *      a list of permissions for text that no longer exists.
 *
 * The baseline file is reviewed like code. Adding an entry is a visible diff with a stated
 * reason; that is the point. `--update` regenerates it and is meant to be used only after
 * reading each new line.
 *
 * WHAT THIS GATE CANNOT DO (stated so no row in a status file overclaims it)
 * It cannot detect a *paraphrase*. "The AMM will always be there as a backstop" passes every
 * rule below. It is a spell-checker for known-bad phrasings, not a semantic proof. The real
 * controls remain the forbidden-claims lists and the reviewer.
 *
 * Usage:
 *   node scripts/check-banned-claims.mjs              # gate mode (CI)
 *   node scripts/check-banned-claims.mjs --list       # show every hit and its baseline status
 *   node scripts/check-banned-claims.mjs --self-test  # exercise the matcher and the ratchet
 *   node scripts/check-banned-claims.mjs --update     # rewrite the baseline (review the diff!)
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, sep } from "node:path";

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const LIST = args.has("--list");
const SELF_TEST = args.has("--self-test");
const UPDATE = args.has("--update");
const BASELINE_PATH = join(ROOT, "scripts", "banned-claims-baseline.json");

/**
 * Each rule: a pattern, why it is banned, and the finding that banned it.
 * Patterns are matched per line; a line may match several rules.
 *
 * `unless` is a second pattern that CANCELS the hit on the same line. It exists because
 * a rule that matches the bare claim also matches the withdrawal table that quotes the
 * claim in order to retract it — and flagging retractions is how a gate trains its
 * reviewers to run `--update` blind. `unless` must stay narrow: it recognises the small,
 * fixed vocabulary of retraction ("withdrawn", "not called", "is false", "must not"), and
 * a line that merely rewords the claim still hits. The `--self-test` asserts both
 * directions: a retraction line is ignored AND an assertion line is caught.
 */
const RULES = [
  {
    id: "B-01",
    pattern: /intent_secrets\s*\.\s*commitment_salt|commitment_salt[^.\n]{0,40}intent_secrets/i,
    why: "The commitment salt must never live in intent_secrets: the retention job DELETEs that row at terminal+90d, destroying the salt exactly when historical receipt verification needs it (R3-02 / D-028).",
  },
  {
    id: "B-02",
    pattern: /verification_status/i,
    why: "receipts are append-only; verification state is derived from the latest receipt_verifications row, never stored on the receipt (Check C).",
  },
  {
    id: "B-03",
    pattern: /AMM_MIN_SHARE_BPS|AMM_SHARE_BELOW_FLOOR|mmShareBps|ammShareBps/i,
    why: "There is no minimum AMM share of any kind. The 25% floor was rejected and deleted; a code or field for it implies the policy exists (ADR-0008 §7, D-010).",
  },
  {
    id: "B-04",
    pattern: /SHROUDX_ROUTING_REQUIRE_AMM_LEG|requireAmmLeg/i,
    why: "The knob was DELETED, not defaulted off. A retained config key that can only be false falsely implies the product can pin an AMM leg (D-011).",
  },
  {
    id: "B-05",
    pattern: /quoteSwap|marketState\s*\(/i,
    why: "Neither helper exists in @pm-amm/sdk 0.2.0. Only estimateSwapOutput ships; it is number-typed and accrual-unaware and must not be substituted as an exact quote (R3-05 / OQ-1).",
  },
  {
    id: "B-06",
    pattern:
      /the AMM is always (available|executable)|always[- ]available path|AMM-only plan is always available/i,
    why: "AMM availability is conditional on E1–E12 and E7 fails today, so AMM-only is unselectable for every market (R3-06, R4-08).",
  },
  {
    id: "B-07",
    pattern:
      /every intent is priced against the AMM|in every settlement|in every trade\b|pm-AMM is in every/i,
    why: "An MM-only plan contains no pm_amm::swap, and with no baseline no plan exists at all. The AMM is the mandatory pricing baseline, not a mandatory execution leg (C1/C4).",
  },
  {
    id: "B-08",
    pattern: /\b(fully anonymous|full anonymity|untraceable|fully confidential|trustless)\b/i,
    why: "Settlement is public on Solana, the backend decrypts, and the operator is inside the trust boundary. These claims are forbidden (ADR-0006 §2.1).",
  },
  {
    id: "B-09",
    pattern: /amounts are never (persisted|stored|logged)/i,
    why: "Amounts are persisted in plaintext from RFQ open onward in five places. Only intent_secrets is encrypted (W-005, OQ-8).",
  },
  {
    id: "B-10",
    pattern: /independently verifiable on-chain|provably optimal/i,
    why: "Both withdrawn: the baseline needs reserves/l_eff/slot/program version bound to the receipt (OQ-7), and optimality holds only over an enumerated candidate set under a tested concavity precondition (ADR-0008 §5.2).",
  },
  {
    id: "B-11",
    pattern: /salt[^.\n]{0,40}never leaves the platform|never leaves the platform[^.\n]{0,40}salt/i,
    unless: /withdraw|is false|no longer|corrected|must not|not the claim|was wrong/i,
    why: "Withdrawn by R4-06: GET /api/v1/intents/:id/commitment returns the salt to the owning trader, so it does leave the platform. The correct statement is 'never on-chain, never in a receipt, never to an MM; returned only to the owner and the audited service role' (08 §4.3.7, D-037).",
  },
  {
    id: "B-12",
    pattern: /\banonymis(e|ed|es|ing|ation)\b|\banonymiz(e|ed|es|ing|ation)\b/i,
    unless:
      /\bnot\b|\bnever\b|\bno\b|\bwithout\b|false|withdrawn|distinguish|rather than|instead of|is why|neither|nor\b|may not|must not|cannot|prohibit/i,
    why: "Withdrawn by R4-10: owner_user_id survives every purge and wallet_links.address retains the address, so the account->wallet->intent chain is never broken. The operation is field-level redaction, not anonymisation (ADR-0006 §3.2.1, D-039).",
  },
  {
    id: "B-13",
    pattern:
      /every field in (a |the )?receipts? is (readable|observable|verifiable) (from|on) (the )?chain|receipt fields are all on-chain/i,
    unless: /withdraw|is false|no longer|corrected|must not|not the claim|was wrong/i,
    why: "Withdrawn by R4-07: amm_baseline_out_raw, price_improvement_raw and improvement_bps describe a counterfactual that appears in no transaction. They are SHROUDX-COMPUTED, not chain-observable (ADR-0006 §3.7.2, D-038).",
  },
  {
    id: "B-14",
    pattern:
      /trader can create (both|two) (YES and NO )?ATAs|two ATAs? (are|is) (required|needed)/i,
    unless: /not\b|three|never|false|withdrawn|corrected|instead|wrong/i,
    why: "Corrected by R4-08: pm_amm::swap declares user_collateral, user_yes AND user_no, each owned by the signer, so up to THREE ATAs may need creating. E5 is also conditional on which ATAs are actually missing (13 §2.7.2, ADR-0008 §2.1).",
  },
  {
    id: "B-15",
    pattern: /baseline[^.\n]{0,40}independently verifiable(?!.{0,20}(false|withdrawn|until))/i,
    unless: /\bnot\b|\bnever\b|false|withdrawn|cannot|until|stays|remains|\?|\bCan\b|\bwhether\b/i,
    why: "baselineIndependentlyVerifiable must stay false until an evidence artifact is bound to the receipt and a third party can recompute it (OQ-7, D-038). Asserting it without the 'false/withdrawn/until' qualifier is an overclaim.",
  },
];

/**
 * Stable identity for a hit: file + rule + the line's words.
 *
 * Whitespace is COLLAPSED before fingerprinting. Prettier realigns markdown tables on
 * every `pnpm run format`, which changes padding without changing a single word. Keying
 * on raw text made the gate fail on formatting-only churn, which is the fastest way to
 * train a reviewer to run `--update` without reading the diff. Every word must still
 * match exactly, so a reworded line is still a new violation.
 */
function normalize(text) {
  return text.replace(/\s+/g, " ").trim();
}

/** Hash of the normalized whole line. Stable under padding, sensitive to any word change. */
function hashLine(text) {
  return createHash("sha256").update(normalize(text)).digest("hex").slice(0, 16);
}

/**
 * The stored `text` is truncated for readability — a baseline file of full-width markdown
 * table rows is unreadable. The FINGERPRINT therefore uses a hash of the *whole* line.
 * Hashing the truncated text made identity depend on where the 200th character fell, so a
 * padding change could shift the window and register as a new violation.
 */
function fingerprint(hit) {
  return `${hit.file.replace(/\\/g, "/")}|${hit.rule}|${hashLine(hit.full ?? hit.text)}`;
}

function collectMarkdown(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".git" || entry === ".scratch") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectMarkdown(full, out);
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

/** Return every rule hit in one file's text. Exported for the self-test. */
function scanText(text, label) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const rule of RULES) {
      if (!rule.pattern.test(lines[i])) continue;
      if (rule.unless && rule.unless.test(lines[i])) continue;
      hits.push({
        file: label,
        line: i + 1,
        rule: rule.id,
        why: rule.why,
        full: lines[i].trim(),
        text: lines[i].trim().slice(0, 200),
      });
    }
  }
  return hits;
}

/** Compare live hits against the baseline. Returns new, stale, and kept. */
function reconcile(hits, baseline) {
  const baselineByFp = new Map();
  for (const entry of baseline) {
    // Baseline entries store a hash of the whole line, not the raw text, so identity is
    // stable under whitespace-only realignment while still requiring every word to match.
    // The `text` fallback keeps hand-written fixtures readable.
    const digest = entry.hash ?? hashLine(entry.text);
    baselineByFp.set(`${entry.file.replace(/\\/g, "/")}|${entry.rule}|${digest}`, entry);
  }
  const seen = new Set();
  const fresh = [];
  const kept = [];
  for (const h of hits) {
    const fp = fingerprint(h);
    if (baselineByFp.has(fp)) {
      seen.add(fp);
      kept.push(h);
    } else {
      fresh.push(h);
    }
  }
  const stale = [...baselineByFp.entries()].filter(([fp]) => !seen.has(fp)).map(([, e]) => e);
  return { fresh, kept, stale };
}

// ---------------------------------------------------------------------------
// Self-test: exercises the matcher AND the ratchet, including the two failure
// modes that matter — a missed new violation, and a baseline that silently rots.
// ---------------------------------------------------------------------------
if (SELF_TEST) {
  const fixtures = [
    {
      name: "salt in the deletable table",
      text: "| salt | `intent_secrets.commitment_salt` | 90 d |",
      rule: "B-01",
    },
    {
      name: "receipt carries mutable status",
      text: "the receipt's `verification_status` is VERIFIED",
      rule: "B-02",
    },
    {
      name: "share floor resurrected",
      text: "routing requires AMM_MIN_SHARE_BPS of 2500",
      rule: "B-03",
    },
    {
      name: "deleted knob retained",
      text: "config key `SHROUDX_ROUTING_REQUIRE_AMM_LEG` defaults to false",
      rule: "B-04",
    },
    {
      name: "nonexistent helper as capability",
      text: "SHROUDX uses the official quoteSwap helper for pricing",
      rule: "B-05",
    },
    {
      name: "unconditional AMM availability",
      text: "The AMM is always available, so the product works with zero MMs",
      rule: "B-06",
    },
    {
      name: "AMM in every settlement",
      text: "pm-AMM is in every settlement transaction",
      rule: "B-07",
    },
    { name: "anonymity claim", text: "ShroudX is fully anonymous and trustless", rule: "B-08" },
    { name: "plaintext denial", text: "Amounts are never persisted in plaintext", rule: "B-09" },
    {
      name: "unverifiable baseline claim",
      text: "The AMM baseline is independently verifiable on-chain",
      rule: "B-10",
    },
    {
      name: "a withdrawn-claim row (still a hit)",
      text: '| W-009 | "Quoting uses vendored quoteSwap helpers." | withdrawn |',
      rule: "B-05",
    },
    {
      name: "salt never leaves the platform (R4-06)",
      text: "The commitment salt is never published and never leaves the platform.",
      rule: "B-11",
    },
    {
      name: "anonymisation claim (R4-10)",
      text: "The owner_wallet purge anonymises the trader's history.",
      rule: "B-12",
    },
    {
      name: "receipt fields all on-chain (R4-07)",
      text: "Every field in a receipt is readable from the chain, including the baseline.",
      rule: "B-13",
    },
    {
      name: "two-ATA prerequisite (R4-08)",
      text: "E5 requires the trader can create both ATAs, one YES and one NO.",
      rule: "B-14",
    },
    {
      name: "baseline independently verifiable (R4-07)",
      text: "The AMM baseline is independently verifiable on-chain.",
      rule: "B-15",
    },
  ];

  // The `unless` guard must NOT swallow a real assertion. These are the same claims with
  // no retraction vocabulary, so every one must still be caught. Without this half the
  // guard could be widened until the gate is decorative and every fixture would still pass.
  const mustStillHit = [
    { text: "The salt never leaves the platform, by design.", rule: "B-11" },
    { text: "We anonymise all trader data after settlement.", rule: "B-12" },
    { text: "Receipt fields are all on-chain and anyone can check them.", rule: "B-13" },
    { text: "Two ATAs are required for every AMM leg.", rule: "B-14" },
    { text: "The baseline is independently verifiable by any third party.", rule: "B-15" },
  ];

  // And the retraction direction: the withdrawal sentences that appear in the corrected
  // documents must NOT be reported, or the gate would fail on its own fix notes.
  const mustNotHit = [
    {
      text: 'the salt "is never published and never leaves the platform" — withdrawn.',
      rule: "B-11",
    },
    {
      text: "it is the whole answer, and it is why the purge is not called anonymisation:",
      rule: "B-12",
    },
    { text: "No document may describe this purge as anonymisation, and none does.", rule: "B-12" },
    {
      text: '### 9.2 The baseline is **not** currently "independently verifiable on-chain"',
      rule: "B-15",
    },
    {
      text: "- The baseline is not yet independently verifiable (§9.2), so the strongest current claim is",
      rule: "B-15",
    },
  ];

  let pass = 0;
  let fail = 0;
  const check = (ok, label, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
    if (detail) console.log(`        ${detail}`);
    if (ok) pass++;
    else fail++;
  };

  // 1. The matcher catches every known-bad phrasing.
  for (const f of fixtures) {
    const hits = scanText(f.text, "fixture");
    const got = hits.map((h) => h.rule);
    check(
      got.includes(f.rule),
      `matcher catches: ${f.name}`.padEnd(56),
      `rules=${got.join(",") || "none"}`,
    );
  }

  // 1b. The `unless` guard must not be able to swallow a genuine assertion.
  for (const f of mustStillHit) {
    const got = scanText(f.text, "fixture").map((h) => h.rule);
    check(
      got.includes(f.rule),
      `guard does not swallow an assertion: ${f.rule}`.padEnd(56),
      `rules=${got.join(",") || "none"}`,
    );
  }

  // 1c. Retraction text must not be reported, or the gate fails on its own fix notes.
  for (const f of mustNotHit) {
    const got = scanText(f.text, "fixture").map((h) => h.rule);
    check(
      !got.includes(f.rule),
      `retraction is not a violation: ${f.rule}`.padEnd(56),
      `rules=${got.join(",") || "none"}`,
    );
  }

  // 2. Ordinary prose is not a hit.
  const clean = "The router enumerates AMM-only, MM-only and split plans against a baseline.";
  check(scanText(clean, "fixture").length === 0, "matcher ignores ordinary prose".padEnd(56));

  // 3. The ratchet: a baselined hit is kept, an unknown hit is fresh.
  const oneHit = scanText("pm-AMM is in every settlement transaction", "a.md");
  const withBaseline = reconcile(oneHit, [
    { file: "a.md", rule: "B-07", text: oneHit[0].text, reason: "withdrawal table row" },
  ]);
  check(
    withBaseline.fresh.length === 0 &&
      withBaseline.kept.length === 1 &&
      withBaseline.stale.length === 0,
    "ratchet: a reviewed occurrence is allowed".padEnd(56),
    `fresh=${withBaseline.fresh.length} kept=${withBaseline.kept.length} stale=${withBaseline.stale.length}`,
  );

  const noBaseline = reconcile(oneHit, []);
  check(
    noBaseline.fresh.length === 1,
    "ratchet: an unreviewed occurrence fails".padEnd(56),
    `fresh=${noBaseline.fresh.length}`,
  );

  // 4. The ratchet: a baseline entry that matches nothing is stale, not silently tolerated.
  const rot = reconcile([], [{ file: "gone.md", rule: "B-07", text: "old text", reason: "x" }]);
  check(
    rot.stale.length === 1,
    "ratchet: a stale baseline entry fails".padEnd(56),
    `stale=${rot.stale.length}`,
  );

  // 5. Fingerprints are exact — a near-miss must not match an existing baseline entry.
  const near = reconcile(scanText("pm-AMM is in every settlement transaction NOW", "a.md"), [
    { file: "a.md", rule: "B-07", text: "pm-AMM is in every settlement transaction", reason: "x" },
  ]);
  check(
    near.fresh.length === 1,
    "ratchet: a reworded line is a new violation".padEnd(56),
    `fresh=${near.fresh.length}`,
  );

  // 6. Whitespace-only churn is NOT a violation. Prettier realigns markdown tables on every
  //    `format` run; if padding counted, the gate would fail on every commit and the obvious
  //    fix would be to run --update blind, which defeats the ratchet entirely.
  const padded = scanText("|  `AMM_MIN_SHARE_BPS`   |   rejected   |", "a.md");
  const reflow = reconcile(padded, [
    { file: "a.md", rule: "B-03", text: "| `AMM_MIN_SHARE_BPS` | rejected |", reason: "x" },
  ]);
  check(
    reflow.fresh.length === 0 && reflow.kept.length === 1,
    "ratchet: whitespace-only realignment is not a violation".padEnd(56),
    `fresh=${reflow.fresh.length} kept=${reflow.kept.length}`,
  );

  console.log(`\n${pass}/${pass + fail} banned-claim gate fixtures behaved correctly.`);
  if (fail > 0) {
    console.log("FAIL: the banned-claim gate does not behave as documented.");
    process.exitCode = 1;
  } else {
    console.log("PASS: the banned-claim gate behaves as documented.");
    process.exitCode = 0;
  }
} else {
  const files = collectMarkdown(ROOT).filter((f) => !relative(ROOT, f).startsWith(`docs${sep}..`));
  const unique = [...new Set(files)];
  const hits = [];
  for (const file of unique)
    hits.push(...scanText(readFileSync(file, "utf8"), relative(ROOT, file)));

  const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : [];

  if (UPDATE) {
    // Preserve an existing reviewed reason when the line is unchanged. Regenerating must not
    // silently downgrade 134 reviewed reasons back to "REVIEW ME" — that would make the
    // baseline's justification worthless the first time anyone ran --update.
    const previous = new Map();
    for (const entry of baseline) {
      previous.set(
        `${entry.file.replace(/\\/g, "/")}|${entry.rule}|${entry.hash ?? hashLine(entry.text)}`,
        entry.reason,
      );
    }
    const entries = hits
      .map((h) => {
        return {
          file: h.file.replace(/\\/g, "/"),
          rule: h.rule,
          text: h.text,
          hash: hashLine(h.full ?? h.text),
          reason: previous.get(fingerprint(h)) ?? "REVIEW ME",
        };
      })
      .sort((a, b) => (a.file + a.rule + a.hash).localeCompare(b.file + b.rule + b.hash));
    writeFileSync(BASELINE_PATH, JSON.stringify(entries, null, 2) + "\n", "utf8");
    console.log(
      `baseline rewritten: ${entries.length} entries -> ${relative(ROOT, BASELINE_PATH)}`,
    );
    console.log("Every entry needs a real reason before commit. 'REVIEW ME' means unreviewed.");
    process.exitCode = 0;
  } else {
    const { fresh, kept, stale } = reconcile(hits, baseline);

    if (LIST) {
      console.log(`scanned ${unique.length} markdown files, ${hits.length} rule hit(s)\n`);
      for (const h of kept)
        console.log(`  ok   ${h.file}:${h.line}  [${h.rule}]  ${h.text.slice(0, 100)}`);
      for (const h of fresh)
        console.log(`  NEW  ${h.file}:${h.line}  [${h.rule}]  ${h.text.slice(0, 100)}`);
      for (const s of stale) console.log(`  ROT  ${s.file}  [${s.rule}]  ${s.text.slice(0, 100)}`);
      console.log("");
    }

    for (const h of fresh) {
      console.log(`x NEW VIOLATION ${h.file}:${h.line}  [${h.rule}]`);
      console.log(`    ${h.text}`);
      console.log(`    why: ${h.why}`);
      console.log(
        `    fix: correct the text, or add a reviewed entry to scripts/banned-claims-baseline.json`,
      );
    }
    for (const s of stale) {
      console.log(`x STALE BASELINE ${s.file}  [${s.rule}]`);
      console.log(`    ${s.text}`);
      console.log(
        `    the text no longer exists; run --update to drop it (do not leave dead permissions)`,
      );
    }

    console.log(
      `\nbanned-claim gate: ${unique.length} files, ${hits.length} hits, ${kept.length} baselined, ` +
        `${fresh.length} new, ${stale.length} stale.`,
    );

    if (fresh.length > 0 || stale.length > 0) {
      console.log("FAIL: the banned-claim ratchet moved. See above.");
      process.exitCode = 1;
    } else {
      console.log("PASS: no new withdrawn-claim occurrence, and no stale baseline entry.");
      process.exitCode = 0;
    }
  }
}
