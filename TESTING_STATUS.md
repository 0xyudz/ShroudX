# TESTING_STATUS.md

**Last updated:** 2026-12-05 (revision 3 — cross-document consistency review response)
**Test runner:** Vitest **5.1.2** · **Result:** 22 passed / 22 (1 file)
**Command:** `pnpm run test`
**Schema gates:** `node scripts/validate-schema.mjs` → **79 passed, 0 failed**;
`node scripts/validate-schema.negtest.mjs` → **16/16 controls behaved correctly**
**Banned-claim gate:** `node scripts/check-banned-claims.mjs` → **147 baselined, 0 new, 0 stale**;
`node scripts/check-banned-claims.negtest.mjs` → **7/7 controls behaved correctly**;
`--self-test` → **17/17 fixtures behaved correctly**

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
database can enforce. The application-level tests that the privacy and routing findings need are
specified in `08_PRIVACY_MODEL.md` §9 as tests 15–22, and **none of them exists** (§5). That gap is
the single largest hole in this document and it is not closed by a longer list of schema assertions.

### 1.0 Gates proven by negative controls

These are not unit tests, but they are the controls that make every other claim trustworthy, so
they are recorded here with evidence that they **actually fail when they should**.

| Gate                | Command                            | Negative control                                                                                          | Result                                         |
| ------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Dependency audit    | `pnpm run verify:audit`            | `pnpm run verify:audit:negtest` — critical, un-allowlisted high, stale entry, unreadable output           | ✅ **5/5 behaved correctly**                   |
| Schema validation   | `pnpm run verify:schema`           | `pnpm run verify:schema:negtest` — **16** targeted mutations, each removing one review-mandated guarantee | ✅ **16/16 behaved correctly** (79 assertions) |
| Banned-claim gate   | `pnpm run verify:claims`           | `pnpm run verify:claims:negtest` — **7** controls incl. a control-of-controls                             | ✅ **7/7 behaved correctly** (134 baseline)    |
| Secret scanning     | `node scripts/scan-secrets.mjs`    | Planted keypair array + literal API key                                                                   | ✅ both rules fired                            |
| Line endings        | `node scripts/check-index-eol.mjs` | 64 files checked in the index; fresh clone checked too                                                    | ✅ 0 CRLF                                      |
| Dependency versions | `pnpm run verify:deps`             | Earlier version silently passed on a parse failure — now fails closed                                     | ✅                                             |
| Clean-room          | `git clone` → install → `verify`   | Caught an unformatted committed document that the working tree did not reveal                             | ✅ exit 0 (**rev 3 final, `HEAD` of `main`**)  |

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
PASS  drop executions_one_unresolved_per_intent      exit=1 (want non-zero)
        broke: second unresolved AMM-only execution for the same intent: SUCCEEDED but should have been rejected
PASS  drop the intent transition trigger             exit=1 (want non-zero)
        broke: illegal intent transition SUBMITTED -> SETTLED: SUCCEEDED but should have been rejected
PASS  drop the receipt at-least-one-leg CHECKs       exit=1 (want non-zero)
        broke: receipt with neither AMM nor MM leg: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(rfq_id, mm_id, version)            exit=1 (want non-zero)
        broke: duplicate (rfq, mm, version): SUCCEEDED but should have been rejected
PASS  drop routing_decisions_one_live                exit=1 (want non-zero)
        broke: second live routing decision for same intent: SUCCEEDED but should have been rejected
PASS  make intent mirrors NOT NULL (retention breaks) exit=1 (want non-zero)
        broke: intent mirrors can be purged once explicitly flagged: REJECTED -> null value in column "outcome" ...
PASS  allow UNKNOWN -> BUILDING retry                exit=1 (want non-zero)
        broke: UNKNOWN -> BUILDING retry transition: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(idempotency_key)                   exit=1 (want non-zero)
        broke: duplicate idempotency_key: SUCCEEDED but should have been rejected
PASS  N-09 revert to nullable tx + NOT NULL-or-purged CHECK exit=1 (want non-zero)
        broke: R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet): REJECTED -> column "tx_state" ...
PASS  N-10 drop the tx_state <-> unsigned_tx_b64 pairing CHECKs exit=1 (want non-zero)
        broke: R3-03: unsigned_tx_b64 nulled without tx_state='PURGED': SUCCEEDED but should have been rejected
PASS  N-11 add DELETE FROM intent_commitments to the retention job exit=1 (want non-zero)
        broke: R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted
PASS  N-12 drop the receipts append-only trigger     exit=1 (want non-zero)
        broke: receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected
PASS  N-13 drop the owner_wallet purge pairing CHECKs exit=1 (want non-zero)
        broke: R3-04: owner_wallet nulled without wallet_purged_at: SUCCEEDED but should have been rejected
PASS  N-14 drop the baseline_state payload/reason pairing exit=1 (want non-zero)
        broke: R3-05: baseline payload present but baseline_state='PENDING': SUCCEEDED but should have been rejected
PASS  unmutated schema still passes                  exit=0 (want 0)

PASS: 16/16 schema negative controls behaved correctly.
```

**The schema controls fail for the right reason.** Revision 2's harness checked only for a non-zero
exit code. That is not enough: a mutation that makes the DDL syntactically invalid also exits
non-zero, so a control could "pass" while proving nothing about the constraint it claims to test. The
harness now requires the failure to come from an `x`-prefixed **assertion** (not a block-level parse
error) and prints which assertion broke — every line above shows it.

**This check caught a real defect in revision 3, during revision 3.** N-09 originally reported
`exit=3221226505` — `0xC0000409`, the libuv teardown assertion, not a clean `1`. The cause: the N-09
mutant removes `tx_state`, so the aged-retention fixture's `INSERT` (which names `tx_state`) threw out
of `runAssertions()` uncaught, and the throw escaped into PGlite's teardown. The control still printed
`PASS`, because a crash is non-zero. The validator now wraps `runAssertions()` and converts an escaped
exception into an assertion failure plus `exitCode = 1`; N-09 now exits `1` and names
`R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`. Recorded because a gate
that scores a crash as a pass is the exact failure mode the gate exists to prevent.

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

Instead, `scripts/banned-claims-baseline.json` records every occurrence a human has reviewed as
legitimate, with a **reason that is true of that specific line**. The gate fails on:

1. a **new** occurrence (not in the baseline) — the ratchet only turns one way; and
2. a **stale** baseline entry (matches nothing) — so the baseline cannot rot into a list of
   permissions for text that no longer exists.

`--update` regenerates the baseline but **preserves existing reasons** for unchanged lines, so
regeneration cannot silently downgrade 147 reviewed justifications back to `REVIEW ME`.

**Fingerprint stability.** Identity is `file | rule | SHA-256(normalized whole line)`. Whitespace is
collapsed before hashing because Prettier realigns markdown tables on every `pnpm run format`; keying
on raw text made the gate fail on formatting-only churn, which is the fastest way to train a reviewer
to run `--update` blind. This was not hypothetical — the first run after `pnpm run format` produced
**10 new + 10 stale** entries, all of them padding. Every word must still match, so a reworded line is
still a new violation (fixture 5), and a whitespace-only change is not (fixture 6).

**What the 147 baseline entries are.** None is an assertion of a banned claim. They are: withdrawal
register rows (`W-002`…`W-019`), decision rows (`D-010`, `D-011`), traceability rows naming the
finding, correction notes describing the old wording, forbidden-claims entries, grep/package-
enumeration evidence lines, negations, one port-interface declaration explicitly marked
`NOT IMPLEMENTED`, two open-question titles, and changelog `Removed` records.

**What this gate cannot do — stated so no status row overclaims it.** It cannot detect a
**paraphrase**. "The AMM will always be there as a backstop" passes every rule. It is a spell-checker
for known-bad phrasings, not a semantic proof of consistency. The controls that actually prevent a
false claim are the forbidden-claims lists in `SECURITY_STATUS.md` §5 and `IMPLEMENTATION_STATUS.md`
§5, and a reviewer. This limitation is recorded in the script header as well, so the two cannot drift.

**Limits that remain open.** The gate covers `*.md` only — a withdrawn claim restated in a TypeScript
comment, a UI string, or an API response is not caught. That gap is real and is not claimed to be
closed.

### 1.0.1 Schema validator — 79 behavioural assertions

`scripts/validate-schema.mjs` is the evidence for the P2 review package. It applies all **22** `sql`
blocks in document order against PGlite, then asserts the invariants by **attempting the violating
operation and requiring a rejection** (or the reverse for permitted operations). Structural counts
from the same run: **23 tables, 23 foreign keys, 99 check constraints, 7 partial unique indexes, 6
triggers**.

Citations below are the **printed assertion labels**, not numbers. Revision 2 cited numbers; they
shifted as assertions were added, so the citations rotted silently while still resolving. A label is
part of the assertion's own message and cannot drift.

| #     | Assertion label (printed by the validator)                                                                                                                                                                     | Covers                                                          |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 1     | `R3-05: RFQ opens with baseline_state='PENDING' and no baseline payload`                                                                                                                                       | R3-05: a session may legitimately have no baseline yet          |
| 2     | `R3-05: baseline payload present but baseline_state='PENDING'`                                                                                                                                                 | R3-05: payload ⟺ `AVAILABLE`/`STALE`                            |
| 3     | `R3-05: baseline_state='UNAVAILABLE' without a reason`                                                                                                                                                         | R3-05: reason ⟺ `STALE`/`UNAVAILABLE`                           |
| 4     | `routing decision with NULL amm_baseline_out_raw (C1)`                                                                                                                                                         | C1: a routing decision cannot exist without a baseline          |
| 5     | `rfq_session with zero baseline`                                                                                                                                                                               | C1: baseline is mandatory once quoting starts                   |
| 6–10  | `quote v1 for (rfq, mm)` … `v2 superseded by v3, then v3 promoted`                                                                                                                                             | Quote versioning: supersede-then-promote within one transaction |
| 11–12 | `duplicate (rfq, mm, version)`; `second ACTIVE quote for same (rfq, mm)`                                                                                                                                       | The two partial unique indexes                                  |
| 13–15 | `SUPERSEDED quote without superseded_by`; `PARTIAL_LINEAR without price terms`; `ALL_OR_NOTHING carrying price terms`                                                                                          | Supersession chain + fill-contract terms                        |
| 16–17 | `min_fill_in_raw > max_in_raw`; `in_amount_raw > max_in_raw`                                                                                                                                                   | Fill bounds                                                     |
| 18–22 | `routing decision attempt 1` … `routing decision with inconsistent improvement_raw`                                                                                                                            | Append-only attempts, one live, derived improvement             |
| 23–26 | `decision leg: amm` … `decision leg: mm bound to an exact quote_id`                                                                                                                                            | One AMM leg; MM leg requires an exact `quote_id`                |
| 27–29 | `R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`; `R3-03: BUILDING -> AWAITING_TRADER_SIG while tx_state='NOT_BUILT'`; `R3-03: builder persists the tx (tx_state NOT_BUILT -> BUILT)` | R3-03: the tri-state, both directions                           |
| 30–34 | `second unresolved AMM-only execution for the same intent`; `new execution while previous is UNKNOWN`; `UNKNOWN -> BUILDING retry transition`; `duplicate idempotency_key`                                     | Duplicate-unresolved and retry prevention                       |
| 35–37 | `illegal intent transition SUBMITTED -> SETTLED`; `legal intent transition SUBMITTED -> RFQ_OPEN`; `reconcile UNKNOWN -> CONFIRMED`                                                                            | Transition trigger both ways                                    |
| 38–46 | `receipt with neither AMM nor MM leg` … `second CONFIRMED execution for the same intent`                                                                                                                       | Receipt integrity + append-only verification history            |
| 47–49 | `purge intent_secrets without destroying the intent or its FKs`; `intent mirrors can be purged once explicitly flagged`; `mirrors cannot be nulled without setting mirrors_purged_at`                          | Retention separability + mirror purge pairing                   |
| 50–53 | `R3-04: owner_wallet nulled without wallet_purged_at` … `R3-04: purge removes only the wallet; owner_user_id and commitment survive`                                                                           | R3-04: purge pairing and its exact scope                        |
| 54–58 | `R3-02: the shipped retention job executes against aged terminal data` … `intent_commitments.commitment agrees with intents.commitment for every intent`                                                       | R3-02 + check B: the real job, run verbatim                     |
| 59–63 | `R3-02: UPDATE on intent_commitments rejected (append-only trigger)` … `receipt_verifications UPDATE rejected (append-only trigger)`                                                                           | Check C: append-only is a trigger                               |
| 64    | `R3-02: retention role has NO privilege on permanent tables, and cannot touch commitment/tx_signature`                                                                                                         | Check B: column-level grants, asserted not assumed              |
| 65    | `R3-03: all 24 (state, tx_state) pairs match the documented matrix`                                                                                                                                            | R3-03: exhaustive matrix                                        |
| 66    | `R3-05: all 13 baseline_state/payload/reason combinations match §2.7.1`                                                                                                                                        | R3-05: exhaustive combinations                                  |
| 67–70 | `R3-03: unsigned_tx_b64 nulled without tx_state='PURGED'` … `R3-03: UNKNOWN execution's transaction can never be purged (artifact is evidence)`                                                                | R3-03: purge pairing + the `UNKNOWN` exception                  |
| 71–72 | `state_transitions has no self-edges (identity handled in trigger)`; `no outgoing edges from terminal states`                                                                                                  | Transition-table integrity                                      |
| 73–79 | `partial unique index present: quotes_one_active_per_mm_rfq` … `partial unique index present: executions_one_per_quote`                                                                                        | The seven partial unique indexes, asserted **by name**          |

**Assertions 73–79 exist because the count was wrong.** The validator used to discover partial unique
indexes with `WHERE indexname IN (<hardcoded list>)`. That list still named
`quotes_one_live_per_mm_rfq`, which revision 2 had split into `quotes_one_active_per_mm_rfq` and
`quotes_one_pending_per_mm_rfq`. The query therefore matched **5 of 7** and printed "5" as though it
were the schema's total — and because nothing asserted the count, the missing two indexes looked like
a smaller number rather than a defect. The same class of bug made the FK query print **26** when the
schema has **23**: it joined `key_column_usage` against `constraint_column_usage`, which fans out one
row per column pair, so a composite FK was counted more than once.

Both counts are now derived by **property** (`contype='f'`, and `indisunique AND indpred IS NOT NULL`)
and the seven indexes the review depends on are asserted **individually by name**, so a rename is a
named failure. Both numbers were quoted verbatim in `22_P2_REVIEW_PACKAGE.md`,
`IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `CHANGELOG.md` and this table — which is how a
counting bug becomes a documentation defect.

**Every mutating assertion first proves its target row exists.** An `UPDATE` matching zero rows
"succeeds" in Postgres and proves nothing — a typo'd fixture id would otherwise read as a pass. This
was a real bug in the harness and is now fixed (`rowExists(table, key, id)`, with an overridable key
because `intent_commitments` is keyed on `intent_id`).

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every FK
resolves, the stated constraints exist, and 79 behavioural claims about them hold. For the retention
job specifically, it proves the **statement written in the document** has the documented effect on an
aged fixture.

**What it does not prove:** that the design is right; that the indexes perform at scale; that the
transition table is complete (that is a separate exhaustive `db/state-machine.test.ts`, not yet
written); anything about real concurrency (PGlite is single-connection — TD-1, P2-Q3); or that the
retention job is scheduled, or that it reaches backups and replicas (`22_P2_REVIEW_PACKAGE.md`
§3.6.4).

**And — the limit that matters most — it does not prove the application behaves.** A schema
assertion proves the database refuses an invalid state. It cannot prove that the TypeScript retention
job issues the right statement, that the router checks `baseline_state` before generating candidates,
or that no MM-facing endpoint returns the salt. Those are tests 15–22, and none exists.

### 1.0.2 What the 16 controls are actually worth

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
node scripts/validate-schema.mjs          # 22 sql blocks, 23 tables, 79 assertions
node scripts/validate-schema.negtest.mjs  # 16 negative controls
node scripts/check-banned-claims.mjs          # 147 baselined, 0 new, 0 stale
node scripts/check-banned-claims.negtest.mjs  # 7 negative controls
node scripts/check-banned-claims.mjs --self-test  # 17 matcher/ratchet fixtures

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
- The **79 schema assertions** are `T3` **for the schema layer only** — every one of them has a
  corresponding control in §1.0.2 that proves the validator notices when the guarantee is removed.
- The **evidence scripts** in §4 are `E1`/`E2`: they inspect and compile, they do not submit.
- **There is no `E4` claim in this repository.** No transaction has been submitted, simulated
  against a validator, or confirmed; no signature exists. A unit test is never graded `E2`, because
  `E2` means "a Solana message was compiled", which no test here does.

**The honest summary of revision 3's testing position:** the schema layer is well covered (`T3`), the
config layer is covered (`T2`), and the application layer — routing, settlement, retention jobs, the
salt authorization surface, every privacy guarantee — has **specifications and no tests**. That is the
largest gap in the project, and no amount of schema assertions narrows it.
