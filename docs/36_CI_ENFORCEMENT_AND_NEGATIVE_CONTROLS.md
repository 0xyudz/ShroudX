# 36 — CI ENFORCEMENT AND NEGATIVE CONTROLS

**Status:** engineering record, **unapproved**. Nothing here is `APPROVED`, `RATIFIED`, or
`PRODUCTION READY`.
**Date:** 2026-12-07.
**Baseline:** Revision 5 at `01a9f0dcf2fb6bd3884884e11b041f0ee9881d45`, verified as Git `HEAD` and
`origin/main` before any change.
**Scope:** WS-B of Revision 6 — make every Revision 5 and Revision 6 result fail the build when it
regresses, and prove each gate is sensitive by executing it against a defect it must catch.

---

## 0. The problem this document solves

Revision 5 produced strong results and then failed to protect them. Its report recorded three gates as
"defined but unwired" (**R5-E-01**): `verify:audit:negtest` and `verify:claims:selftest` were absent
from the `verify` chain and from `ci.yml`, and `verify:eol` read `git diff --cached`, so it was
**vacuous in a fresh CI checkout** — it inspected an empty staging area and reported success
(**R5-E-02**).

The consequence is the one that matters: the 40/40 bit-exact AMM result, the commitment verifier, and
every schema invariant were reproducible **by procedure only**. A regression would not have failed CI.

A second problem compounds it. A green gate is not evidence of a sensitive gate. Revision 5's
`scripts/validate-schema.mjs` recomputed only the **outer** commitment digest over **hardcoded inner
digests**, so a wrong inner formula passed silently (**R5-D-03**). The gate ran. The gate was green.
The gate was blind.

Revision 6 therefore does two things: **wires every gate**, and **proves each gate catches a real
defect**. This document is the inventory of both.

---

## 1. What changed

| Problem                               | Revision 5 state                     | Revision 6 state                                    |
| ------------------------------------- | ------------------------------------ | --------------------------------------------------- |
| `verify:audit:negtest` not wired      | defined, not in `verify` or `ci.yml` | in both                                             |
| `verify:claims:selftest` not wired    | defined, not in `verify` or `ci.yml` | in both                                             |
| `verify:eol` vacuous in CI (R5-E-02)  | read `git diff --cached`             | reads **tracked files** from `git ls-files`         |
| Commitment inner formula unguarded    | outer-only check, hardcoded inners   | computes both inners; four-combination distinctness |
| Commitment suite sensitivity unproven | none                                 | 11-mutant harness                                   |
| Gate sensitivity unproven (R5-D-03)   | none                                 | 6-mutant harness **plus** R5-blindness reproduction |
| Quote engine had no CI evidence       | none — no production port existed    | 237 tests + 18-mutant harness                       |
| `verify` chain length                 | 13 gates                             | **17 gates**                                        |

### 1.1 The EOL gate repair (R5-E-02)

The old gate ran `git diff --cached --name-only`. In a fresh CI checkout nothing is staged, so it
checked zero files and passed. That is worse than no gate: it produced a green signal for an
unperformed check.

The repaired gate enumerates `git ls-files` and inspects each tracked text file for CRLF and a UTF-8
BOM. It also fails closed when the eligible set is empty, so the vacuous-pass failure mode cannot
return through a different route:

```
tracked files             : 81
eligible text files       : 80
checked in working tree   : 80
PASS: every tracked text file is LF-clean and BOM-free; a fresh clone will pass `pnpm run format:check`.
```

**Known limit, stated rather than hidden.** The gate inspects **tracked** files only. A newly created
file is unchecked until it is staged or committed. Revision 6 verified its 23 untracked text files with
a separate one-off script before committing, but that script is not part of the gate. The first commit
that adds a file is therefore the moment the gate begins covering it.

---

## 2. The gate inventory

`pnpm run verify` executes 17 gates in this order. CI runs the same set as named steps, so a local
`verify` pass and a CI pass are the same claim.

| #   | Gate                             | Script                                | What it proves                                               |
| --- | -------------------------------- | ------------------------------------- | ------------------------------------------------------------ |
| 1   | `verify:deps`                    | `verify-deps.mjs`                     | Pinned versions and import boundaries hold                   |
| 2   | `verify:schema`                  | `validate-schema.mjs`                 | The document's DDL parses and its invariants behave          |
| 3   | `verify:schema:negtest`          | `validate-schema.negtest.mjs`         | 31 schema controls behave correctly                          |
| 4   | `verify:audit`                   | `audit-deps.mjs`                      | No known-vulnerable dependency above the threshold           |
| 5   | `verify:audit:negtest`           | `audit-deps.negtest.mjs`              | 5 audit controls, including fail-closed on unreadable output |
| 6   | `verify:claims`                  | `check-banned-claims.mjs`             | No withdrawn claim reappears in any `*.md`                   |
| 7   | `verify:claims:negtest`          | `check-banned-claims.negtest.mjs`     | 7 banned-claim controls                                      |
| 8   | `verify:claims:selftest`         | `check-banned-claims.mjs --self-test` | The rule table itself is coherent                            |
| 9   | `verify:commitment:negtest`      | `verify-commitment.negtest.mjs`       | 11 commitment mutants, each caught by a named test           |
| 10  | `verify:commitment-gate:negtest` | `verify-commitment-gate.negtest.mjs`  | 6 inner-preimage defects caught; R5 blindness reproduced     |
| 11  | `verify:quote:negtest`           | `verify-quote-engine.negtest.mjs`     | 18 quote-engine mutants, each caught by a named test         |
| 12  | `verify:eol`                     | `check-index-eol.mjs`                 | Every tracked text file is LF-clean and BOM-free             |
| 13  | `verify:eol:negtest`             | `check-index-eol.negtest.mjs`         | 5 EOL controls, including empty-set fail-closed              |
| 14  | `format:check`                   | `prettier --check .`                  | Formatting is deterministic                                  |
| 15  | `lint`                           | `eslint .`                            | Includes import-boundary rules                               |
| 16  | `typecheck`                      | `tsc --noEmit` (recursive)            | No type errors in any package                                |
| 17  | `test`                           | `vitest run`                          | 307 tests across 6 files                                     |

Gates 3, 5, 7, 8, 9, 10, 11 and 13 are **negative controls**: they exist to prove other gates are
sensitive. That is a third of the chain. The ratio is deliberate — this project's recurring failure has
been green gates that check nothing.

---

## 3. Negative-control inventory

Every control below was executed in this revision and its count is what the run reported.

| Harness                              | Controls | Result                   | What each control is                                                      |
| ------------------------------------ | -------- | ------------------------ | ------------------------------------------------------------------------- |
| `validate-schema.negtest.mjs`        | **31**   | 31/31 behaved correctly  | Mutated DDL copies: dropped constraints, weakened checks, bad transitions |
| `check-index-eol.negtest.mjs`        | **5**    | 5/5                      | Clean repo, CRLF file, BOM file, empty eligible set, no tracked files     |
| `verify-commitment.negtest.mjs`      | **11**   | 11/11 caught, 0 survived | Separator, field order, salt length, hex-vs-raw salt, digest truncation   |
| `verify-commitment-gate.negtest.mjs` | **6**    | 6/6 caught               | Inner separators, dropped fields, delimiter substitution, domain prefix   |
| `verify-quote-engine.negtest.mjs`    | **18**   | 18/18 caught, 0 survived | Rounding sense, solver direction, fee side, guard order, LUT clamp        |
| `check-banned-claims.negtest.mjs`    | **7**    | 7/7                      | Withdrawn phrasings, ratchet behaviour, stale baseline entries            |
| `audit-deps.negtest.mjs`             | **5**    | 5/5                      | Fake audit JSON, missing baseline, unreadable output (fail closed)        |
| **Total**                            | **83**   | all behaved as specified |                                                                           |

### 3.1 Why a named test, not just a non-zero exit

The two mutation harnesses (`verify-commitment` and `verify-quote-engine`) require each mutant to be
caught by a **specific named test**. Requiring only a non-zero exit would be satisfied by a syntax
error, an import failure, or a crash — none of which is evidence that the suite covers the defect.

The harness reports three distinct failure verdicts:

- `HOLE IN SUITE` — the mutant survived; the suite still passed.
- `WRONG REASON` — the run failed, but not by the named test.
- `STALE CONTROL` — the mutation pattern no longer matches the source, so the control is dead.

All three are build failures. The `STALE CONTROL` verdict exists because a mutation harness silently
rots: when the code under it is edited, the `find` string stops matching, the mutation is never
applied, and a naive harness reports the mutant as "caught" while testing nothing.

### 3.2 The R5-blindness reproduction

`verify-commitment-gate.negtest.mjs` contains one control that is **expected to pass**:

```
+ R5 design + wrong 0x7c inner formula (must PASS: proves the old gate was blind)
```

This control reconstructs the Revision 5 gate design and feeds it the defective `0x7c` inner formula.
It **passes** — which is the point. It demonstrates that the old design could not detect the very
defect that was present. Without this control, the claim "the repair created the detection" would be an
assertion; with it, the claim is executed.

This is the single most important control in the suite, because it is the only one that tests a
_negative_ property: that a specific historical design was insufficient.

---

## 4. What the quote-engine harness found

The 18-mutant harness was written to validate the suite and it found **real coverage gaps**. Two
mutants survived the first run:

1. **`expiry-checked-before-accrual`** survived because a rejection discarded the accrual, so the
   ordering was unobservable. The `QuoteRejection` type was changed to carry
   `accrual: AccrualResult | null`, which makes guard order a property a caller and a test can inspect.
   `MARKET_EXPIRED` now carries the accrual it performed; `ZERO_AMOUNT`, `MARKET_RESOLVED` and
   `ZERO_L_ZERO` carry `null`.
2. **`accrual-noop-guard-on-resolved-removed`** survived because `quoteAmmSwap` rejects resolved markets
   before it accrues, so the guard is **unreachable through the quote path**. Deleting it changed
   nothing observable.

The second is a genuine structural fact, not a test gap to paper over. The response was to add
`accrual.test.ts` (14 tests) that exercises `computeAccrual` **directly**, with hand-built minimal
states, so the guard is tested where it is reachable. The suite docblock says the states are test
fixtures and not realistic market data.

A third defect in the harness itself was found and fixed: it originally ran only `quote.test.ts`, so
mutants in `fixed.ts` and `math.ts` were invisible. It now runs all four suites.

---

## 5. What CI does NOT establish

- **CI passed on the final SHA — and the run was observed.** Run
  [47655761136](https://github.com/0xyudz/ShroudX/actions/runs/47655761136) executed against
  `95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1`: `verify` (19 named steps) `success`, `real-postgres`
  (3 named steps, `postgres:16` service) `success`. `gh` is not installed on the work machine, so the run
  was read through the public GitHub Actions REST API; its `head_sha` equals `git rev-parse HEAD`.
  (Corrected in Revision 6.1: this previously cited run 47654303290 / `a51f7a0` and "2 steps". Both the
  parent commit's run and this one are green; the SHA attribution and the step count were wrong. See
  `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md` §6 D-1 and D-4.)
- **A green run is not a proof of correctness.** It shows the workflow executes and every gate accepts
  this tree on `ubuntu-latest` with Node 22. It does not show the gates test the right thing, and it
  does not close an open question.
- **Local success is not CI success.** Different Node version, different OS, a fresh checkout instead of
  a warm working tree. The EOL gate's history (R5-E-02) is exactly the case where the two diverged.
- **The negative controls prove sensitivity, not correctness.** A control shows that a gate fails when
  a specific defect is injected. It does not show that the gate's notion of "correct" matches the
  specification. That is what the fixtures and the Rust dumps are for.
- **No gate here is a security proof.** They are regression detectors for defects this project has
  actually made.
- **No gate inspects the deployed program.** Every check is source-level (`T1`/`T2`, `D-027`). There is
  no `E2`, `E3` or `E4` evidence anywhere in the chain.

---

## 6. Files changed

| File                                         | Change                                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| `scripts/check-index-eol.mjs`                | Rewritten: tracked-file enumeration, fail-closed on empty set              |
| `scripts/check-index-eol.negtest.mjs`        | New. 5 controls                                                            |
| `scripts/verify-commitment.negtest.mjs`      | New. 11 mutants                                                            |
| `scripts/verify-commitment-gate.negtest.mjs` | New. 6 mutants + R5-blindness reproduction                                 |
| `scripts/verify-quote-engine.negtest.mjs`    | New. 18 mutants                                                            |
| `scripts/validate-schema.mjs`                | Repaired R4-02 block; added four-combination distinctness                  |
| `package.json`                               | `verify:quote:negtest` added; `verify` chain 13 → 17 gates                 |
| `.github/workflows/ci.yml`                   | Quote-engine step added; 19 named steps in `verify` + 3 in `real-postgres` |

---

## 7. Disposition

**WS-B: `VERIFIED WITH LIMITATIONS`.**

Verified: all 17 gates are wired into both `verify` and `ci.yml`; the EOL gate is no longer vacuous and
fails closed on an empty eligible set; 83 negative controls execute and behave as specified, including
one that reproduces the Revision 5 blindness; the quote-engine harness found and forced the repair of
two real coverage gaps; and CI **passed on the final SHA** (`95fbbfe`, run 47655761136, both jobs
`success`). (Corrected in Revision 6.1 from `a51f7a0` / run 47654303290 — `docs/39` §6 D-1.)

Limited because: the CI run used `postgres:16` while the local gate used 19.0, so the DDL is proven on
two major versions but not across a matrix; the EOL gate does not inspect untracked files; and negative
controls prove sensitivity to injected defects, not agreement with the specification.
