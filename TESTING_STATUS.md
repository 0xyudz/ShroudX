# TESTING_STATUS.md

**Last updated:** 2026-12-07 (revision 6 — bounded implementation revision)
**Test runner:** Vitest **5.1.2** · **Result:** 307 passed / 307 (6 files)
**Command:** `pnpm run test`
**Schema gates:** `node scripts/validate-schema.mjs` → **124 passed, 0 failed** (PGlite 0.6.1 —
**not PostgreSQL**);
`node scripts/validate-schema.negtest.mjs` → **31/31 controls behaved correctly**
**Real-PostgreSQL gate:** `node scripts/verify-real-postgres.mjs` → **20/20 assertions**, 5/5 controls
(PostgreSQL **19.0**; opt-in, needs a server — **not** part of `pnpm run verify`)
**Banned-claim gate:** `node scripts/check-banned-claims.mjs` → **54 files, 155 hits, 155 baselined, 0 new, 0 stale**
(corrected in Revision 6.1, D-8: this read **53 files** before `docs/39` was added; the gate scans `*.md`,
so its own file count moves when an audit report is added, while the hit and baseline counts stay at 155/155);
`node scripts/check-banned-claims.negtest.mjs` → **7/7 controls behaved correctly**;
`--self-test` → **32/32 fixtures behaved correctly**
**Overall gate:** `pnpm run verify` → **exit 0** (17 gates). **CI PASSED on the final SHA** (`95fbbfe`):
run [47655761136](https://github.com/0xyudz/ShroudX/actions/runs/47655761136), both jobs `success`.

**Revision 6 added real tests and real code.** Unlike Revision 5, this revision is an implementation
revision: it ships a commitment library and an AMM quote engine, and protects both with mutation
harnesses. Every result below is reported **separately by engine and tier** and is not summed into a
single number.

| Probe                                | Result                                                                    | Tier / engine                           |
| ------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------- |
| `pnpm run test`                      | **307 passed / 307**, 6 files                                             | local                                   |
| `pnpm run verify` (local)            | **exit 0**, all **17** gates                                              | local, PGlite                           |
| Commitment conformance suite         | **48 tests**                                                              | `T2`                                    |
| Commitment mutation control          | **11/11** mutants caught by a named test                                  | `T2`/`T3`                               |
| Commitment **gate** mutation control | **6/6** inner-preimage defects caught + R5 blindness reproduced           | `T2`/`T3`                               |
| AMM quote engine suite               | **237 tests** (fixed 65, math 136, accrual 14, quote 22)                  | `T2`                                    |
| AMM reference vectors                | **1314/1314 bit-exact**, plus 8/8 rejections, 28/28 LUT, 20/20 arithmetic | `T2`/`T3` (+`T3` arithmetic semantics)  |
| AMM mutation control                 | **18/18** mutants caught, 0 survived, 0 wrong-reason                      | `T2`/`T3`                               |
| Real PostgreSQL gate                 | **20/20** assertions; 5/5 controls                                        | `T2` on real **PostgreSQL 19.0**        |
| `verify:eol`                         | **80/80** tracked files LF-clean and BOM-free                             | local, `T2`                             |
| `verify:eol:negtest`                 | **5/5** controls, incl. empty-set fail-closed                             | local                                   |
| `verify:audit:negtest`               | **5/5** controls                                                          | local, now in `verify` **and** `ci.yml` |
| `verify:claims:selftest`             | **32/32** fixtures                                                        | local, now in `verify` **and** `ci.yml` |

**Total negative controls across all harnesses: 83** (31 schema + 5 EOL + 11 commitment + 6
commitment-gate + 18 quote + 7 claims + 5 audit). See `docs/36_CI_ENFORCEMENT_AND_NEGATIVE_CONTROLS.md`.

**What Revision 6 does NOT establish.**

- **CI passed on the final SHA, and that is now observed rather than assumed.** Run
  [47655761136](https://github.com/0xyudz/ShroudX/actions/runs/47655761136) executed against
  `95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1` with `verify` (19 named steps) and `real-postgres`
  (3 named steps) both `success`. The run was read through the public GitHub Actions REST API because
  `gh` is not installed; its `head_sha` equals `git rev-parse HEAD`. This establishes that the workflow
  is correct **on `ubuntu-latest` with Node 22**, not that the software is correct.
  (Corrected in Revision 6.1: this previously cited run 47654303290 / `a51f7a0` as the final SHA, and
  described `real-postgres` as having 2 steps. `a51f7a0` is the parent commit; its run is also green,
  but it is not the final SHA's run. `real-postgres` has 3 named steps, 13 including setup and post
  actions. See `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md` §6 D-1 and D-4.)
- **The `real-postgres` CI job ran PostgreSQL 16, not 19.0.** The local gate used 19.0; CI used a
  `postgres:16` service container. Both passed, so the DDL has now been exercised on two major
  versions. That is stronger than one, and still not a version matrix.
- **No `E2`, `E3` or `E4` anywhere.** No compiled message was produced this revision, no simulation ran,
  and no transaction was submitted. The AMM engine matches **source**, not the deployed BPF.
- **The real-PostgreSQL gate is one bounded interleaving**, not a race matrix (TD-16 stays open).
- **`pnpm run verify` excludes `verify:pg`.** A local `verify` pass says nothing about PostgreSQL.
- **Negative controls prove sensitivity, not correctness.** A mutant caught shows the suite notices a
  specific defect; it does not show the suite's notion of "correct" matches the specification.

**Revision 5 added no application test and no gate.** It ran the existing gates and the following
probes, and reports each result **separately by engine and tier** rather than summing them:

| Probe                           | Result                                           | Tier / engine                          |
| ------------------------------- | ------------------------------------------------ | -------------------------------------- |
| `pnpm run verify` (local)       | exit 0 (all ten chain steps)                     | local, PGlite                          |
| `verify:audit:negtest`          | 5/5 controls                                     | local, **not in `verify` or `ci.yml`** |
| `verify:claims:selftest`        | 32/32 fixtures                                   | local, **not in `verify` or `ci.yml`** |
| `verify:eol`                    | PASS, 0 files (vacuous in CI)                    | local                                  |
| AMM bit-exact harness           | **40/40 match, 0 differ** across six directions  | `T2` (+`T3` arithmetic semantics)      |
| Commitment independent verifier | **21 pass / 5 fail / 3 findings**                | `T2`                                   |
| Settlement account graph        | `buildSwap` 12 accounts, 1 signer, 3 signer ATAs | `E1`                                   |
| Two-signer settlement message   | compiles, 703 bytes                              | `E2`                                   |
| Settlement simulation           | `InvalidAccountForFee` before program logic      | **not `E3`** — fee payer unfunded      |
| PostgreSQL server               | **not executed — no server exists**              | `BLOCKED`                              |

**The two biggest results are not pass/fail tests.** The AMM port matched the verbatim Rust on 40/40
vectors, but no production port exists. The commitment verifier found five failures in the
specification, not in a test suite. `TESTING_STATUS.md` counts **22 application tests**, and **none of
them covers a Revision 5 finding**. See `docs/33_REVISION_5_REPORT.md` §1 for the tier rules.

**Revision 4 did not add a single application test.** It added **40 schema assertions** (79 → 119) and
**15 negative controls** (16 → 31), plus 5 banned-claim rules and 15 self-test fixtures. That is the
correct response to _these_ findings — R4-01 through R4-05 and R4-09 are database invariants — but it
does **not** narrow the application-test gap, and this file says so plainly rather than letting a
bigger number imply more coverage. The application tests that R4-06, R4-07 and R4-10 need (salt
reader authorization, receipt provenance rendering, purge behaviour across surviving tables) **do not
exist**.

---

## 1. Current test inventory

| File                                | Tests | Status         |
| ----------------------------------- | ----- | -------------- |
| `packages/config/src/index.test.ts` | 22    | ✅ all passing |

```
 ✓ packages/config/src/index.test.ts (22 tests)
 Test Files  1 passed (1)
      Tests  22 passed (22)
```

**Runner upgraded 2.1.9 → 5.1.2.** The older Vitest carried a _critical_ advisory (arbitrary
file read/execute via the UI server) and pulled `tinypool` ≤ 2.1.0, which has a
prototype-pollution → RCE advisory. Both are gone (`SECURITY_STATUS.md` §1.1).

**There is exactly one application test file.** Everything else here is either a script gate or a
specification. Revision 3 added **no application test**: it added 24 schema assertions and 6
negative controls (§1.0.1, §1.0.2), because the findings it responds to were about invariants the
database can enforce. Revision 4 likewise added **no application test** — 41 assertions and 15
controls. The application-level tests that the privacy, routing and retention findings need are
specified in `08_PRIVACY_MODEL.md` §9 as tests 15–22 and in `14_API_SPECIFICATION.md` §8 as contract
tests 9–11, and **none of them exists** (§5). That gap is the single largest hole in this document
and it is not closed by a longer list of schema assertions.

### 1.0 Gates proven by negative controls

These are not unit tests, but they are the controls that make every other claim trustworthy, so
they are recorded here with evidence that they **actually fail when they should**.

| Gate                | Command                            | Negative control                                                                                          | Result                                          |
| ------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Dependency audit    | `pnpm run verify:audit`            | `pnpm run verify:audit:negtest` — critical, un-allowlisted high, stale entry, unreadable output           | ✅ **5/5 behaved correctly**                    |
| Schema validation   | `pnpm run verify:schema`           | `pnpm run verify:schema:negtest` — **31** targeted mutations, each removing one review-mandated guarantee | ✅ **31/31 behaved correctly** (119 assertions) |
| Banned-claim gate   | `pnpm run verify:claims`           | `pnpm run verify:claims:negtest` — **7** controls incl. a control-of-controls                             | ✅ **7/7 behaved correctly** (155 baseline)     |
| Secret scanning     | `node scripts/scan-secrets.mjs`    | Planted keypair array + literal API key                                                                   | ✅ both rules fired                             |
| Line endings        | `node scripts/check-index-eol.mjs` | 64 files checked in the index; fresh clone checked too                                                    | ✅ 0 CRLF                                       |
| Dependency versions | `pnpm run verify:deps`             | Earlier version silently passed on a parse failure — now fails closed                                     | ✅                                              |
| Clean-room          | `git clone` → install → `verify`   | Caught an uncommitted-formatting document that the working tree did not reveal                            | ✅ exit 0 (**rev 3 final, `HEAD` of `main`**)   |

```
PASS  critical advisory present              exit=1 (want 1)
        dependency-audit: FAILED
PASS  un-allowlisted high advisory           exit=1 (want 1)
        dependency-audit: FAILED
PASS  stale allowlist entry                  exit=1 (want 1)
        dependency-audit: FAILED
PASS  only the allowlisted high              exit=0 (want 0)
        dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
PASS  audit output unreadable (fail closed)  exit=1 (want 1)

PASS: 5/5 negative controls behaved correctly.
```

```
PASS  drop executions_one_blocking_per_intent              exit=1 (want non-zero)
        broke: partial unique index MISSING: executions_one_blocking_per_intent
PASS  drop the intent transition trigger                   exit=1 (want non-zero)
        broke: illegal intent transition SUBMITTED -> SETTLED: SUCCEEDED but should have been rejected
PASS  drop the receipt at-least-one-leg CHECKs             exit=1 (want non-zero)
        broke: receipt with neither AMM nor MM leg: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(rfq_id, mm_id, version)                  exit=1 (want non-zero)
        broke: duplicate (rfq, mm, version): SUCCEEDED but should have been rejected
PASS  drop routing_decisions_one_live                      exit=1 (want non-zero)
        broke: second live routing decision for same intent: SUCCEEDED but should have been rejected
PASS  make intent mirrors NOT NULL (retention breaks)      exit=1 (want non-zero)
        broke: intent mirrors can be purged once explicitly flagged: REJECTED -> null value in column "outcome" ...
PASS  allow UNKNOWN -> BUILDING retry                      exit=1 (want non-zero)
        broke: UNKNOWN -> BUILDING retry transition: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(idempotency_key)                         exit=1 (want non-zero)
        broke: duplicate idempotency_key: SUCCEEDED but should have been rejected
PASS  N-09 revert to nullable tx + NOT NULL-or-purged CHECK exit=1 (want non-zero)
        broke: R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet): REJECTED -> column "tx_state" ...
PASS  N-10 drop the tx_state <-> unsigned_tx_b64 pairing CHECKs exit=1 (want non-zero)
        broke: R3-03: unsigned_tx_b64 nulled without tx_state='PURGED': SUCCEEDED but should have been rejected
PASS  N-11 add DELETE FROM intent_commitments to the retention job exit=1 (want non-zero)
        broke: R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted
PASS  N-12 drop the receipts append-only trigger           exit=1 (want non-zero)
        broke: receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected
PASS  N-13 drop the owner_wallet purge pairing CHECKs      exit=1 (want non-zero)
        broke: R3-04: owner_wallet nulled without wallet_purged_at: SUCCEEDED but should have been rejected
PASS  N-14 drop the baseline_state payload/reason pairing  exit=1 (want non-zero)
        broke: R3-05: baseline payload present but baseline_state='PENDING': SUCCEEDED but should have been rejected
PASS  N-15 rename a partial unique index                   exit=1 (want non-zero)
        broke: partial unique index MISSING: quotes_one_pending_per_mm_rfq
PASS  N-16 drop executions_one_blocking_per_intent         exit=1 (want non-zero)
        broke: partial unique index MISSING: executions_one_blocking_per_intent
PASS  N-17 drop executions_block_after_success trigger     exit=1 (want non-zero)
        broke: R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index): SUCCEEDED ...
PASS  N-18 restore unconditional R8 delete                 exit=1 (want non-zero)
        broke: R3-02: retention job failed -> update or delete on table "rfq_sessions" violates foreign key constraint ...
PASS  N-19 drop the domain_events archive INSERT           exit=1 (want non-zero)
        broke: R4-04: archive/delete outcome wrong: {"aged_archived":0,"aged_remaining":2,...}
PASS  N-20 drop the R9 archive-existence delete guard      exit=1 (want non-zero)
        broke: R4-04: an unarchived event was deleted — the guard is not enforced
PASS  N-21 drop the executions same-intent composite FK    exit=1 (want non-zero)
        broke: R4-05: execution whose decision belongs to a different intent: SUCCEEDED but should have been rejected
PASS  N-22 drop the routing_decisions -> rfq_sessions composite FK exit=1 (want non-zero)
        broke: R4-05: routing decision naming an RFQ that belongs to a different intent: SUCCEEDED ...
PASS  N-23 weaken the leg -> quote composite FK            exit=1 (want non-zero)
        broke: R4-05: leg whose quote belongs to a different RFQ: SUCCEEDED but should have been rejected
PASS  N-24 drop the routing_leg_quote_selected trigger     exit=1 (want non-zero)
        broke: R4-05: leg binding a SUPERSEDED quote (trigger requires SELECTED): SUCCEEDED ...
PASS  N-25 drop executions_identity_immutable trigger      exit=1 (want non-zero)
        broke: R4-05: an execution's quote cannot be rebound after the fact: SUCCEEDED ...
PASS  N-26 drop the ALL_OR_NOTHING exact-size CHECK        exit=1 (want non-zero)
        broke: R4-09: ALL_OR_NOTHING with min_fill_in_raw < max_in_raw (would authorise a partial fill): SUCCEEDED ...
PASS  N-27 drop the PARTIAL_LINEAR rational-output CHECK   exit=1 (want non-zero)
        broke: R4-09: PARTIAL_LINEAR out = floor(in*num/den) + 1 rejected: SUCCEEDED but should have been rejected
PASS  N-28 drop quotes_terms_immutable trigger             exit=1 (want non-zero)
        broke: R4-09: a VALID quote's expiry cannot be extended: SUCCEEDED but should have been rejected
PASS  N-29 drop the intent_commitments public_terms binding CHECKs exit=1 (want non-zero)
        broke: R4-02: public_terms.amount_commitment disagreeing with the column is rejected: SUCCEEDED ...
PASS  N-30 drop the archive append-only triggers           exit=1 (want non-zero)
        broke: R4-04: UPDATE on domain_events_archive rejected (append-only trigger): SUCCEEDED ...
PASS  unmutated schema still passes                        exit=0 (want 0)

PASS: 31/31 schema negative controls behaved correctly.
```

**The schema controls fail for the right reason.** Revision 2's harness checked only for a non-zero
exit code. That is not enough: a mutation that makes the DDL syntactically invalid also exits
non-zero, so a control could "pass" while proving nothing about the constraint it claims to test. The
harness now requires the failure to come from an `x`-prefixed **assertion** (not a block-level parse
error) and prints which assertion broke — every line above shows it.

**This check caught three real defects in revision 4, and one in revision 3.**

- **N-23** (revision 4) weakened a foreign key instead of dropping it, leaving a syntactically invalid
  fragment. The control "passed" on a parse error rather than on the invariant. This is the same
  failure mode as the revision-3 one below, in a different disguise — and it is why the harness now
  refuses a block-level parse failure as a pass reason.
- **N-28/N-29** (revision 4) initially passed for the wrong reason: the fixture never reached the
  `CHECK`, so the assertion was not sensitive to the mutation. Fixed by adding a VALID-state quote
  fixture and four `public_terms` binding assertions.
- A **cross-RFQ decision assertion** (revision 4) was rejected for the wrong reason — a `NOT NULL`
  violation before the composite FK was reached. Fixed with a dedicated intent `I9` and its own RFQ
  `R9`, plus a **positive control** proving the same decision is accepted with its own RFQ. Without
  the positive control, the negative assertion could have been satisfied by any rejection at all.
- **N-09** (revision 3) originally reported `exit=3221226505` — `0xC0000409`, the libuv teardown
  assertion, not a clean `1`. The cause: the N-09 mutant removes `tx_state`, so the aged-retention
  fixture's `INSERT` (which names `tx_state`) threw out of `runAssertions()` uncaught, and the throw
  escaped into PGlite's teardown. The control still printed `PASS`, because a crash is non-zero. The
  validator now wraps `runAssertions()` and converts an escaped exception into an assertion failure
  plus `exitCode = 1`. Recorded because a gate that scores a crash as a pass is the exact failure
  mode the gate exists to prevent.

The schema control mutates a **copy** in `.scratch/schema-negtest/mutant.md`; the tracked document
is never written, so a crash cannot corrupt it.

#### 1.0.0 Banned-claim gate — 7 controls, and why it is a ratchet

This gate is the direct answer to a defect in the revision-3 review process itself. The first
revision-3 pass fixed the twelve documents the six findings **named**. A second manual sweep then
found **ten more** documents still asserting the same defects — including a Phase-0 evidence table
that marked a nonexistent SDK helper `✅ verified`, and a dependency policy granting a vendoring
exception for a file that does not exist. Fixing documents one at a time does not converge.

The gate searches the markdown tree for phrases that have been explicitly withdrawn, rejected or
proven nonexistent, and fails on any occurrence that is not in a reviewed baseline.

```
PASS  N-01 new document asserting a withdrawn claim
PASS  N-02 edited baselined line becomes a new violation
PASS  N-03 share floor reappears in a product document
PASS  N-04 deleting a baselined line makes the baseline stale
PASS  N-05 missing baseline file fails rather than passing vacuously
PASS  N-06 unmodified tree passes (control of controls)
PASS  N-07 self-test passes (matcher + ratchet)

7/7 banned-claim negative controls behaved correctly.
PASS: the banned-claim gate fails when it should, for the stated reason.
```

**Why a baseline and not a smarter matcher.** The first version tried to decide from the line alone
whether a hit was _asserting_ the claim or _talking about_ it, using an allow-token list. It failed in
both directions, and the self-test caught it: `"the knob defaults to false"` **passed**, because
`false` was an allow token. That is the dangerous direction — a claim that a deleted config key still
exists would have shipped. Tuning the token list was an arms race against English, and every
exception was a hole. A regex cannot reliably separate assertion from mention in prose, so the gate
no longer tries.

**Revision 4 added a narrow `unless` guard, tested in both directions.** Rules B-11…B-15 match
phrasings that also appear in the withdrawal tables that _retract_ them — a findings row quoting "salt
never leaves the platform" in order to record that it is withdrawn. Flagging retractions trains
reviewers to run `--update` blind, which destroys the ratchet, so each new rule carries a second
pattern that cancels the hit on the same line when retraction vocabulary is present. The guard is
dangerous in the opposite direction — widened enough, it swallows real assertions — so the self-test
has **two** fixture sets: `mustStillHit` (the claim with no retraction vocabulary, which must be
caught) and `mustNotHit` (real withdrawal sentences, which must not be). **32/32 pass.** Without
`mustStillHit`, the guard could be widened until the gate was decorative and every fixture would
still pass.

Instead, `scripts/banned-claims-baseline.json` records every occurrence a human has reviewed as
legitimate, with a **reason that is true of that specific line**. The gate fails on:

1. a **new** occurrence (not in the baseline) — the ratchet only turns one way; and
2. a **stale** baseline entry (matches nothing) — so the baseline cannot rot into a list of
   permissions for text that no longer exists.

`--update` regenerates the baseline but **preserves existing reasons** for unchanged lines, so
regeneration cannot silently downgrade 155 reviewed justifications back to `REVIEW ME`.

**Fingerprint stability.** Identity is `file | rule | SHA-256(normalized whole line)`. Whitespace is
collapsed before hashing because Prettier realigns markdown tables on every `pnpm run format`; keying
on raw text made the gate fail on formatting-only churn, which is the fastest way to train a reviewer
to run `--update` blind. This was not hypothetical — the first run after `pnpm run format` produced
**10 new + 10 stale** entries, all of them padding. Every word must still match, so a reworded line is
still a new violation (fixture 5), and a whitespace-only change is not (fixture 6).

**What the 155 baseline entries are.** None is an assertion of a banned claim. They are: withdrawal
register rows (`W-002`…`W-023`), decision rows (`D-010`, `D-011`), traceability rows naming the
finding, correction notes describing the old wording, forbidden-claims entries, grep/package-
enumeration evidence lines, negations, one port-interface declaration explicitly marked
`NOT IMPLEMENTED`, open-question titles, and changelog `Removed` records. The four revision-4
additions were each given a hand-written reason naming _why that specific line is a retraction_ rather
than a restatement — e.g. "the line is the retraction, not an assertion: it appears under 'Withdrawn
claims'".

**What this gate cannot do — stated so no status row overclaims it.** It cannot detect a
**paraphrase**. "The AMM will always be there as a backstop" passes every rule. It is a spell-checker
for known-bad phrasings, not a semantic proof of consistency. The controls that actually prevent a
false claim are the forbidden-claims lists in `SECURITY_STATUS.md` §5 and `IMPLEMENTATION_STATUS.md`
§5, and a reviewer. This limitation is recorded in the script header as well, so the two cannot drift.

**Limits that remain open.** The gate covers `*.md` only — a withdrawn claim restated in a TypeScript
comment, a UI string, or an API response is not caught. That gap is real and is not claimed to be
closed.

### 1.0.1 Schema validator — 119 behavioural assertions

`scripts/validate-schema.mjs` is the evidence for the P2 review package. It applies all **23** `sql`
blocks in document order against PGlite, then asserts the invariants by **attempting the violating
operation and requiring a rejection** (or the reverse for permitted operations). Structural counts
from the same run: **26 tables, 30 foreign keys, 112 check constraints, 6 partial unique indexes, 13
triggers**.

Citations below are the **printed assertion labels**, not numbers. Revision 2 cited numbers; they
shifted as assertions were added, so the citations rotted silently while still resolving. A label is
part of the assertion's own message and cannot drift.

| #       | Assertion label (printed by the validator)                                                                                                                                                                     | Covers                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1       | `R3-05: RFQ opens with baseline_state='PENDING' and no baseline payload`                                                                                                                                       | R3-05: a session may legitimately have no baseline yet          |
| 2       | `R3-05: baseline payload present but baseline_state='PENDING'`                                                                                                                                                 | R3-05: payload ⟺ `AVAILABLE`/`STALE`                            |
| 3       | `R3-05: baseline_state='UNAVAILABLE' without a reason`                                                                                                                                                         | R3-05: reason ⟺ `STALE`/`UNAVAILABLE`                           |
| 4       | `routing decision with NULL amm_baseline_out_raw (C1)`                                                                                                                                                         | C1: a routing decision cannot exist without a baseline          |
| 5       | `rfq_session with zero baseline`                                                                                                                                                                               | C1: baseline is mandatory once quoting starts                   |
| 6–10    | `quote v1 for (rfq, mm)` … `v2 superseded by v3, then v3 promoted`                                                                                                                                             | Quote versioning: supersede-then-promote within one transaction |
| 11–12   | `duplicate (rfq, mm, version)`; `second ACTIVE quote for same (rfq, mm)`                                                                                                                                       | The two partial unique indexes                                  |
| 13–15   | `SUPERSEDED quote without superseded_by`; `PARTIAL_LINEAR without price terms`; `ALL_OR_NOTHING carrying price terms`                                                                                          | Supersession chain + fill-contract terms                        |
| 16–17   | `min_fill_in_raw > max_in_raw`; `in_amount_raw > max_in_raw`                                                                                                                                                   | Fill bounds                                                     |
| 18–22   | `routing decision attempt 1` … `routing decision with inconsistent improvement_raw`                                                                                                                            | Append-only attempts, one live, derived improvement             |
| 23–26   | `decision leg: amm` … `decision leg: mm bound to an exact quote_id`                                                                                                                                            | One AMM leg; MM leg requires an exact `quote_id`                |
| 27–29   | `R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`; `R3-03: BUILDING -> AWAITING_TRADER_SIG while tx_state='NOT_BUILT'`; `R3-03: builder persists the tx (tx_state NOT_BUILT -> BUILT)` | R3-03: the tri-state, both directions                           |
| 30–34   | `second unresolved AMM-only execution for the same intent`; `new execution while previous is UNKNOWN`; `UNKNOWN -> BUILDING retry transition`; `duplicate idempotency_key`                                     | Duplicate-unresolved and retry prevention                       |
| 35–37   | `illegal intent transition SUBMITTED -> SETTLED`; `legal intent transition SUBMITTED -> RFQ_OPEN`; `reconcile UNKNOWN -> CONFIRMED`                                                                            | Transition trigger both ways                                    |
| 38–46   | `receipt with neither AMM nor MM leg` … `second CONFIRMED execution for the same intent`                                                                                                                       | Receipt integrity + append-only verification history            |
| 47–49   | `purge intent_secrets without destroying the intent or its FKs`; `intent mirrors can be purged once explicitly flagged`; `mirrors cannot be nulled without setting mirrors_purged_at`                          | Retention separability + mirror purge pairing                   |
| 50–53   | `R3-04: owner_wallet nulled without wallet_purged_at` … `R3-04: purge removes only the wallet; owner_user_id and commitment survive`                                                                           | R3-04: purge pairing and its exact scope                        |
| 54–58   | `R3-02: the shipped retention job executes against aged terminal data` … `intent_commitments.commitment agrees with intents.commitment for every intent`                                                       | R3-02 + check B: the real job, run verbatim                     |
| 59–63   | `R3-02: UPDATE on intent_commitments rejected (append-only trigger)` … `receipt_verifications UPDATE rejected (append-only trigger)`                                                                           | Check C: append-only is a trigger                               |
| 64      | `R3-02: retention role has NO privilege on permanent tables, and cannot touch commitment/tx_signature`                                                                                                         | Check B: column-level grants, asserted not assumed              |
| 65      | `R3-03: all 24 (state, tx_state) pairs match the documented matrix`                                                                                                                                            | R3-03: exhaustive matrix                                        |
| 66      | `R3-05: all 13 baseline_state/payload/reason combinations match §2.7.1`                                                                                                                                        | R3-05: exhaustive combinations                                  |
| 67–70   | `R3-03: unsigned_tx_b64 nulled without tx_state='PURGED'` … `R3-03: UNKNOWN execution's transaction can never be purged (artifact is evidence)`                                                                | R3-03: purge pairing + the `UNKNOWN` exception                  |
| 71–72   | `state_transitions has no self-edges (identity handled in trigger)`; `no outgoing edges from terminal states`                                                                                                  | Transition-table integrity                                      |
| 73–74   | `R4-01: R8 retained the referenced RFQ + quote + leg + execution, and pruned the unreferenced aged RFQ + quote`; `R4-01: the retained leg still resolves to its quote and terms`                               | R4-01: retention preserves referential integrity                |
| 75–84   | `R4-02: golden vector reproduces` … `R4-02: no receipt row contains the commitment salt`                                                                                                                       | R4-02: canonical commitment + retained preimage                 |
| 85–88   | `R4-03: a retry is permitted after a definitive FAILED execution` … `R4-03: exactly one FAILED and one CONFIRMED execution exist; no third row`                                                                | R4-03: one blocking execution; retry only after failure         |
| 89–94   | `R4-04: aged events archived then deleted; the fresh event is neither archived nor deleted` … `R4-04: DELETE on audit_events_archive rejected`                                                                 | R4-04: archive-then-delete, watermarks, append-only archives    |
| 95–102  | `R4-05: execution whose decision belongs to a different intent` … `R4-05: an execution's intent cannot be rebound after the fact`                                                                              | R4-05: every relationship bound by composite FK or trigger      |
| 103–113 | `R4-09: PARTIAL_LINEAR out = floor(in * num / den) accepted` … `R4-09: a state-only update on a VALID quote is still permitted (control)`                                                                      | R4-09: fill contract arithmetic + term immutability             |
| 114–119 | `partial unique index present: quotes_one_active_per_mm_rfq` … `partial unique index present: executions_one_per_quote`                                                                                        | The six partial unique indexes, asserted **by name**            |

**The per-index presence assertions exist because the count was wrong.** The validator used to
discover partial unique indexes with `WHERE indexname IN (<hardcoded list>)`. That list still named
`quotes_one_live_per_mm_rfq`, which revision 2 had split into `quotes_one_active_per_mm_rfq` and
`quotes_one_pending_per_mm_rfq`. The query therefore matched **5 of 7** and printed "5" as though it
were the schema's total — and because nothing asserted the count, the missing two indexes looked like
a smaller number rather than a defect. The same class of bug made the FK query print **26** when the
schema has **23**: it joined `key_column_usage` against `constraint_column_usage`, which fans out one
row per column pair, so a composite FK was counted more than once.

Both counts are now derived by **property** (`contype='f'`, and `indisunique AND indpred IS NOT NULL`)
and the indexes the review depends on are asserted **individually by name**, so a rename is a named
failure. Both numbers were quoted verbatim in `22_P2_REVIEW_PACKAGE.md`,
`IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `CHANGELOG.md` and this table — which is how a
counting bug becomes a documentation defect. **Revision 4 added six composite FKs and one
single-column FK**, which is exactly the case the fan-out bug would have mis-counted; the
property-based query reports **30**, which is the true number.

**Every mutating assertion first proves its target row exists.** An `UPDATE` matching zero rows
"succeeds" in Postgres and proves nothing — a typo'd fixture id would otherwise read as a pass. This
was a real bug in the harness and is now fixed (`rowExists(table, key, id)`, with an overridable key
because `intent_commitments` is keyed on `intent_id`).

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every FK
resolves, the stated constraints exist, and 119 behavioural claims about them hold. For the retention
job specifically, it proves the **statement written in the document** has the documented effect on an
aged fixture.

**What it does not prove:** that the design is right; that the indexes perform at scale; that the
transition table is complete (that is a separate exhaustive `db/state-machine.test.ts`, not yet
written); anything about real concurrency (PGlite is single-connection — TD-1, P2-Q3); that the
retention job is scheduled, or that it reaches backups and replicas (`22_P2_REVIEW_PACKAGE.md`
§3.6.4); or that the DDL behaves identically on **server PostgreSQL**, because **no migration file
exists** (TD-20) and the only engine it has ever run on is PGlite.

**And — the limit that matters most — it does not prove the application behaves.** A schema
assertion proves the database refuses an invalid state. It cannot prove that the TypeScript retention
job issues the right statement, that the router checks `baseline_state` before generating candidates,
or that no MM-facing endpoint returns the salt. Those are tests 15–22 (`08_PRIVACY_MODEL.md` §9) and
contract tests 9–11 (`14_API_SPECIFICATION.md` §8), and **none exists**.

### 1.0.2 What the 31 controls are actually worth

The table above lists them with the assertion each one broke. Three properties make the set
non-vacuous, and each is worth stating because a control list can look stronger than it is:

1. **The unmutated document still passes** (`exit=0`). Without that row, a validator that always
   failed would satisfy every other control.
2. **Each mutation removes exactly one guarantee.** N-09 and N-11 are the exceptions: each required a
   _consistent_ multi-line revert, because the guarantee is referenced in more than one place (N-09
   removes every `tx_state` reference including the retention job's `WHERE`; N-11 injects a real
   `DELETE` into the actual job text). A mutant that merely breaks syntax proves nothing, which is why
   the harness rejects parse failures as a pass reason.
3. **The failure is attributed.** Every row names the assertion that fired. "Exited non-zero" is not
   accepted as evidence.

**A fourth property was added in revision 4, and it is the one that caught two of my own mistakes:**
several R4 assertions needed a **positive control** beside them. N-22 (cross-RFQ decision) is
meaningless without a row proving the _same_ decision is accepted when its RFQ matches; the
`ALL_OR_NOTHING` negative needs a row proving a well-formed all-or-nothing quote is accepted. Without
the positive half, a negative assertion is satisfied by _any_ rejection — including one caused by a
typo in the fixture, which is precisely how the cross-RFQ assertion first "passed" for the wrong
reason.

### 1.1 Named tests (verbatim from `packages/config/src/index.test.ts`)

**`loadConfig` (8)**

1. `produces a frozen, typed config from a valid environment`
2. `coerces numeric strings to numbers`
3. `bounds the re-route budget (ADR-0008 §6)` — `SHROUDX_ROUTING_MAX_REQUOTES` in `0..5`, default 2
4. `defaults split routing on and legs to 2 when unspecified`
5. `parses the allow-split flag and rejects a non-boolean`
6. `rejects a max-legs value beyond the v1 capability (ADR-0008 §8)`
7. `exposes no minimum-AMM-share knob and no require-AMM-leg knob (ADR-0008 §7)`
8. `does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all`

**`loadConfig — fails closed` (6)**

9. `throws when a required value is missing`
10. `reports every problem at once, not just the first`
11. `rejects a master key that is not exactly 32 bytes`
12. `rejects a non-base58 program id`
13. `rejects a plaintext http RPC that is not localhost`
14. `rejects a BPS value outside 0..10000`

**`loadConfig — cluster/mint consistency (no silent cross-cluster trade)` (4)**

15. `rejects the devnet mint on mainnet-beta`
16. `rejects the mainnet mint on devnet`
17. `accepts the mainnet mint on mainnet-beta`
18. `rejects a localhost RPC for mainnet-beta`

**`loadConfig — operational key separation` (2)**

19. `rejects reusing the master key as the session secret`
20. `rejects a secondary RPC identical to the primary`

**`redactConfig` (2)**

21. `never exposes secrets`
22. `strips RPC credentials and query parameters before logging`

**The two routing-floor regression guards (7 and 8)** are the reason the count moved 21 → 22. Test 7
asserts the routing config object has exactly the six current keys (`toEqual`, so an added or removed
key fails) and that no serialized config
mentions a minimum share or a require-AMM-leg switch. Test 8 passes the **deleted** variable as
`"true"` and asserts the parsed config contains no trace of it — a stale deployment that still sets
it must not be silently honoured. Reintroducing either a share floor or the require-AMM-leg knob
now fails a test rather than shipping.

Tests 3 and 8 replaced revision 1's `parses boolean routing flags from strings`, which exercised
the knob that no longer exists.

## 2. Tests that caught real bugs (evidence the suite has teeth)

These are not hypothetical. Each test failed against real code before it passed.

| Bug                                                 | Caught by                                                                             | What was wrong                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pubkey length assertion**                         | `rejects a non-base58 program id` and 3 sibling failures                              | Config asserted exactly 43 base58 chars. Solana pubkeys are **43 or 44** (`7xBof5AD…` = 43, `GV1FMGHR…` = 44). Fixed to a 43–44 range                                                                                                                                                                                                                                                                |
| **Dependency gate silently passed**                 | Manual verification (not a test)                                                      | `verify-deps.mjs` parsed `pnpm ls --json` line-by-line, but it emits a single JSON **array**; every line failed to parse and was swallowed by a bare `catch`, so the gate printed `SKIP` and exited 0 with a wrong web3.js version. Fixed to parse the array and **fail closed**                                                                                                                     |
| **Secret scanner false positive**                   | `node scripts/scan-secrets.mjs`                                                       | `\s*` in the credential regex spanned newlines and matched the _next_ line's variable name as a value. Fixed to be line-scoped (`[ \t]*`)                                                                                                                                                                                                                                                            |
| **Secret scanner false negative**                   | Manual negative control                                                               | Scanner skipped `.scratch/`, so the first negative control "passed" without scanning anything. Re-run against a scanned path; both rules then fired correctly                                                                                                                                                                                                                                        |
| **ESLint project service**                          | `pnpm run lint`                                                                       | Root tooling files were not in any tsconfig; added a root `tsconfig.json` so `projectService` can resolve them                                                                                                                                                                                                                                                                                       |
| **`superseded_by` self-FK unsatisfiable**           | `verify:schema` (`routing decision attempt 2 appended after attempt 1 is superseded`) | `routing_decisions.superseded_by → routing_decisions(id)` cannot coexist with the one-live partial index: the successor must exist before the predecessor is superseded, but the slot must be free before the successor is inserted. No statement order works. Self-FK removed; successor identified by `(intent_id, attempt + 1)`                                                                   |
| **Single quotes index forbade revisions**           | `verify:schema` (`quote v2 arrives while v1 is still VALID`)                          | One partial unique index over `('RECEIVED','VALID','SELECTED')` rejects a revision arriving while the prior quote is still `VALID` — i.e. it makes price improvement impossible. Split into two indexes (`VALID`/`SELECTED` and `RECEIVED`)                                                                                                                                                          |
| **Zero-row `UPDATE` counted as a pass**             | `verify:schema` negative control                                                      | An `UPDATE` matching zero rows succeeds in Postgres, so a typo'd fixture id read as a satisfied invariant. Every mutating assertion now proves its target row exists first                                                                                                                                                                                                                           |
| **Would-be wrong fix to a state machine**           | `verify:schema` (`R3-03: BUILDING -> AWAITING_TRADER_SIG while tx_state='NOT_BUILT'`) | The assertion failed because an AMM-only execution must pass through `AWAITING_TRADER_SIG`, not because `BUILDING → SUBMITTED` was missing. Adding that edge would have permitted submitting an **unsigned** transaction. The test was fixed, not the state machine                                                                                                                                  |
| **`tx_state` deny-list allowed a meaningless pair** | `verify:schema` (`R3-03: all 24 (state, tx_state) pairs match the documented matrix`) | The first form of the constraint denied "signed states with `NOT_BUILT`", which left `EXPIRED` + `NOT_BUILT` permitted — a state pair with no meaning. Rewritten as an allow-list: `NOT_BUILT` only in `BUILDING`/`FAILED`. Found by enumerating all 24 pairs instead of testing the ones that came to mind                                                                                          |
| **Negative control scored a crash as a pass**       | `verify:schema:negtest` (N-09 reported `exit=3221226505`)                             | The N-09 mutant removes `tx_state`, so the aged-retention fixture's `INSERT` threw out of `runAssertions()` uncaught; the throw escaped into PGlite's teardown and Windows returned `0xC0000409`. The harness saw non-zero and printed `PASS`. A crash is not a detected invariant. `runAssertions()` is now wrapped and converts an escaped exception into an assertion failure with `exitCode = 1` |

## 3. What is NOT tested (and why)

Honesty over coverage numbers:

| Area                                      | Status          | Reason                                                                                                                                                                                                                      |
| ----------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PREDICT adapter                           | **No tests**    | Not implemented (ADR-0004/0008 unapproved)                                                                                                                                                                                  |
| Routing optimizer                         | **No tests**    | Not implemented. Blocked on OQ-1 (no exact quote primitive)                                                                                                                                                                 |
| Settlement composition                    | **No tests**    | Not implemented. Shape _proven by evidence scripts_, not by unit tests                                                                                                                                                      |
| Database / migrations                     | **No tests**    | Schema not approved (P2). DDL is validated by a script, not by application tests                                                                                                                                            |
| `db/state-machine.test.ts`                | **Not written** | Specified in `13_DATABASE_DESIGN.md` §2.12; exhaustively enumerates every `(from, to)` pair                                                                                                                                 |
| Transition trigger under concurrency      | **No tests**    | PGlite is single-connection (TD-1, P2-Q3)                                                                                                                                                                                   |
| API / HTTP surface                        | **No tests**    | Not implemented                                                                                                                                                                                                             |
| Privacy claims (`08_PRIVACY_MODEL.md` §9) | **No tests**    | Tests 1–14 were specified and cannot exist before the code they assert on. **Tests 15–22 (R3-01/02/03/04) are also specified and unwritten** — see §5                                                                       |
| Retention **jobs** (as application code)  | **No tests**    | The purge _statements_ are exercised by `verify:schema` against the DDL; the TypeScript jobs, their scheduler and their effect on backups/replicas are not implemented and not tested (`22_P2_REVIEW_PACKAGE.md` §3.6.4)    |
| Salt authorization surface                | **No tests**    | The grant and trigger assertions prove the database refuses the operation. Nothing yet proves the **application** never returns the salt to an MM, never publishes it on-chain, and audits every read — that is tests 18–19 |
| Devnet integration (ADR-0004 §12)         | **No tests**    | Blocked on funded wallets — devnet RPC faucet is closed (`410`)                                                                                                                                                             |

No test is skipped, disabled, or marked `.todo`. There are no disabled tests to report because
there is no test infrastructure for unimplemented modules yet.

## 4. Evidence scripts (not tests, but they assert facts)

These run against **live devnet** and are the empirical basis for ADR-0004. They are not part of
`pnpm run test` because they require network egress and are not deterministic.

| Script                                                            | Assertion                                                                                              | Last result                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `packages/predict-adapter/evidence/evidence-swap-accounts.mts`    | `pm_amm::swap` has exactly 1 signer; `user_collateral`/`user_yes`/`user_no` are ATAs of that signer    | ✅ 1 signer; accounts derived from `signer` |
| `packages/predict-adapter/evidence/evidence-settlement-shape.mts` | Per-instruction authorities are independent (MM authority vs trader authority)                         | ✅ 3 instruction shapes inspected           |
| `packages/predict-adapter/evidence/evidence-two-signer.mts`       | A settlement with `pm_amm::swap` + MM `spl_token::transfer` compiles, both keys sign, message is valid | ✅ 2 ix, 2 programs, 2 signers, 703 bytes   |

**No devnet transaction has been submitted or confirmed yet.** ADR-0004 §12 (T1–T22) requires two
funded wallets and is blocked (TD-11). No transaction signature is claimed anywhere in these
documents, because none exists. **No E4 evidence exists.**

## 5. Planned test suite (specified, not yet written)

| Suite         | Tests                                                                                                                                                                                                                                                      | Gate                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `privacy/`    | Tests 1–17 from `08_PRIVACY_MODEL.md` §9 (15–17 are the R3-01 participating-MM and wallet-visibility tests), tests 18–19 (salt never published; salt reads audited), plus `event-payload-allowlist.test.ts` and `no-body-in-crash.test.ts` (`ADR-0006` §8) | Blocks any privacy claim         |
| `routing/`    | determinism under permutation, no-share-floor, baseline-mandatory, minOut never violated, every rejection reason reachable, `amm-concavity.test.ts`, the 40,000-case exhaustive bounded verification                                                       | Blocks ADR-0008 approval (OQ-1)  |
| `settlement/` | 22 devnet tests from ADR-0004 §12 (T1–T12 directions × compositions; T13–T22 cross-cutting)                                                                                                                                                                | Blocks settlement implementation |
| `db/`         | `state-machine.test.ts` (every `(from, to)` pair), `execution-tx-state-matrix.test.ts` (test 22: all 24 `(state, tx_state)` pairs), unique constraints, append-only enforcement, retention purges                                                          | Blocks P2                        |
| `api/`        | authz on every mutating route, idempotency keys, `GET /api/intents/:id/commitment` ownership check                                                                                                                                                         | Blocks Phase 5                   |
| `retention/`  | `intent-secrets-purge`, `mirror-purge`, `owner-wallet-purge` (test 21), `salt-survives-ciphertext-purge` (test 20), `rfq-purge`, `candidates-purge`, `tx-purge`, `error-purge`, `event-archive`                                                            | Blocks the retention claim       |

**What the schema gate does and does not cover, stated once.** `verify:schema` executes the retention
statements **as written in the document**, against PGlite, on a synthetic aged fixture. That is real
evidence that the statements have the documented effect. It is not evidence that the application
issues those statements, that a scheduler runs them, or that they reach backups and replicas. The
`retention/` row above is the application-level suite that would cover the first of those, and it is
unwritten.

## 6. How to reproduce

```bash
pnpm install --frozen-lockfile
pnpm run verify          # deps + schema + schema negtest + audit + claims + claims negtest
                         #   + format + lint + typecheck + test
node scripts/scan-secrets.mjs
node scripts/validate-schema.mjs          # 23 sql blocks, 26 tables, 119 assertions
node scripts/validate-schema.negtest.mjs  # 31 negative controls
node scripts/check-banned-claims.mjs          # 155 baselined, 0 new, 0 stale
node scripts/check-banned-claims.negtest.mjs  # 7 negative controls
node scripts/check-banned-claims.mjs --self-test  # 32 matcher/ratchet fixtures

# evidence (requires devnet egress; may need retries)
cd packages/predict-adapter
node --experimental-strip-types ../../packages/predict-adapter/evidence/evidence-two-signer.mts
```

## 7. Evidence tiers for everything in this document

Two scales exist and they are never summed (`26_DECISION_LOG.md` D-027):

| Scale | Applies to                  | Tiers                                                                                                                           |
| ----- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `E`   | on-chain transaction claims | E0 design · E1 source inspection · E2 compiled message · E3 simulated · **E4 confirmed tx + signature**                         |
| `T`   | off-chain executed tests    | T1 source inspection · T2 executed test passes · T3 executed test **+** a negative control proving the test would catch removal |

What that means concretely for this document:

- The **22 Vitest tests** are `T2` — they execute and pass.
- The **audit negative controls** are `T3` for the audit gate.
- The **119 schema assertions** are `T3` **for the schema layer only** — every one of them has a
  corresponding control in §1.0.2 that proves the validator notices when the guarantee is removed.
- The **evidence scripts** in §4 are `E1`/`E2`: they inspect and compile, they do not submit.
- **There is no `E4` claim in this repository.** No transaction has been submitted, simulated
  against a validator, or confirmed; no signature exists. A unit test is never graded `E2`, because
  `E2` means "a Solana message was compiled", which no test here does.

**The honest summary of revision 4's testing position:** the schema layer is well covered (`T3`), the
config layer is covered (`T2`), and the application layer — routing, settlement, retention jobs, the
salt authorization surface, every privacy guarantee — has **specifications and no tests**. That is the
largest gap in the project, and no amount of schema assertions narrows it. **Revision 4 added 40
assertions and 15 controls and still added zero application tests**, because the findings it answers
are database invariants. R4-06, R4-07 and R4-10 are _not_ database invariants, and for those this
revision has documentation and nothing else.
