# TESTING_STATUS.md

**Last updated:** 2026-12-05 (revision 2 — architecture-review response)
**Test runner:** Vitest **5.1.2** · **Result:** 22 passed / 22 (1 file)
**Command:** `pnpm run test`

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

### 1.0 Gates proven by negative controls

These are not unit tests, but they are the controls that make every other claim trustworthy, so
they are recorded here with evidence that they **actually fail when they should**.

| Gate                | Command                            | Negative control                                                                                     | Result                                            |
| ------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Dependency audit    | `pnpm run verify:audit`            | `pnpm run verify:audit:negtest` — critical, un-allowlisted high, stale entry, unreadable output      | ✅ **5/5 behaved correctly**                      |
| Schema validation   | `pnpm run verify:schema`           | `pnpm run verify:schema:negtest` — 8 targeted mutations, each removing one review-mandated guarantee | ✅ **9/9 behaved correctly** (48 assertions)      |
| Secret scanning     | `node scripts/scan-secrets.mjs`    | Planted keypair array + literal API key                                                              | ✅ both rules fired                               |
| Line endings        | `node scripts/check-index-eol.mjs` | 64 files checked in the index; fresh clone checked too                                               | ✅ 0 CRLF                                         |
| Dependency versions | `pnpm run verify:deps`             | Earlier version silently passed on a parse failure — now fails closed                                | ✅                                                |
| Clean-room          | `git clone` → install → `verify`   | Caught an unformatted committed document that the working tree did not reveal                        | ✅ exit 0 (**rev 2: commit `106f9e1`, 71 files**) |

```
PASS  critical advisory present              exit=1 (want 1)
PASS  un-allowlisted high advisory           exit=1 (want 1)
PASS  stale allowlist entry                  exit=1 (want 1)
PASS  only the allowlisted high              exit=0 (want 0)
PASS  audit output unreadable (fail closed)  exit=1 (want 1)

PASS: 5/5 negative controls behaved correctly.
```

```
PASS  drop executions_one_unresolved_per_intent       exit=1 (want non-zero)
PASS  drop the intent transition trigger              exit=1 (want non-zero)
PASS  drop the receipt at-least-one-leg CHECKs        exit=1 (want non-zero)
PASS  drop UNIQUE(rfq_id, mm_id, version)             exit=1 (want non-zero)
PASS  drop routing_decisions_one_live                 exit=1 (want non-zero)
PASS  make intent mirrors NOT NULL (retention breaks) exit=1 (want non-zero)
PASS  allow UNKNOWN -> BUILDING retry                 exit=1 (want non-zero)
PASS  drop UNIQUE(idempotency_key)                    exit=1 (want non-zero)
PASS  unmutated schema still passes                   exit=0 (want 0)

PASS: 9/9 schema negative controls behaved correctly.
```

The schema control mutates a **copy** in `.scratch/schema-negtest/mutant.md`; the tracked document
is never written, so a crash cannot corrupt it.

### 1.0.1 Schema validator — 48 behavioural assertions

`scripts/validate-schema.mjs` is the evidence for the P2 review package. It applies all 17 `sql`
blocks in document order against PGlite, then asserts the invariants by **attempting the violating
operation and requiring a rejection** (or the reverse for permitted operations):

| Assertions | What they cover                                                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–2        | `amm_baseline_out_raw` is mandatory and positive (ADR-0008 C1)                                                                                            |
| 3–5        | Quote versioning: v2 arrives `RECEIVED` while v1 is `VALID`; supersede-then-promote; one active quote per `(rfq, mm)`                                     |
| 6–10       | `SUPERSEDED` requires a successor; `PARTIAL_LINEAR` ⇔ price terms; `ALL_OR_NOTHING` forbids them; `min_fill ≤ max_in`; `in_amount ≤ max_in`               |
| 11–14      | Routing decisions: append-only attempts, one live per intent, `UNIQUE(intent_id, attempt)`, derived `improvement_raw` consistency                         |
| 15         | Decision legs: at most one AMM leg; an MM leg requires a `quote_id`; exact `quote_id` binding                                                             |
| 16–18      | Executions: second unresolved AMM-only insert rejected; retry while `UNKNOWN` rejected; `UNKNOWN → BUILDING` rejected; duplicate idempotency key rejected |
| 19–20      | Intent transitions: `SUBMITTED → SETTLED` rejected by the trigger; `SUBMITTED → RFQ_OPEN` accepted                                                        |
| 21–23      | Receipts: no-leg and half-AMM rejected; AMM-only accepted; MM-only accepted (ADR-0008 C4); verifications append seq 1 then 2                              |
| 24         | Second `CONFIRMED` execution for one intent rejected                                                                                                      |
| 25         | `intent_secrets` purged without destroying the intent or its FKs; mirrors purgeable only when flagged                                                     |
| 26         | `unsigned_tx_b64` cannot be nulled without recording `tx_purged_at`                                                                                       |
| 27–28      | `state_transitions` has no self-edges and no outgoing edges from terminal states                                                                          |

**Every mutating assertion first proves its target row exists.** An `UPDATE` matching zero rows
"succeeds" in Postgres and proves nothing — a typo'd fixture id would otherwise read as a pass. This
was a real bug in the harness and is now fixed.

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every FK
resolves, the stated constraints exist, and 48 behavioural claims about them hold.

**What it does not prove:** that the design is right; that the indexes perform at scale; that the
transition table is complete (that is a separate exhaustive `db/state-machine.test.ts`, not yet
written); or anything about real concurrency (PGlite is single-connection — TD-1, P2-Q3).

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

| Bug                                       | Caught by                                                | What was wrong                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pubkey length assertion**               | `rejects a non-base58 program id` and 3 sibling failures | Config asserted exactly 43 base58 chars. Solana pubkeys are **43 or 44** (`7xBof5AD…` = 43, `GV1FMGHR…` = 44). Fixed to a 43–44 range                                                                                                                                                                                              |
| **Dependency gate silently passed**       | Manual verification (not a test)                         | `verify-deps.mjs` parsed `pnpm ls --json` line-by-line, but it emits a single JSON **array**; every line failed to parse and was swallowed by a bare `catch`, so the gate printed `SKIP` and exited 0 with a wrong web3.js version. Fixed to parse the array and **fail closed**                                                   |
| **Secret scanner false positive**         | `node scripts/scan-secrets.mjs`                          | `\s*` in the credential regex spanned newlines and matched the _next_ line's variable name as a value. Fixed to be line-scoped (`[ \t]*`)                                                                                                                                                                                          |
| **Secret scanner false negative**         | Manual negative control                                  | Scanner skipped `.scratch/`, so the first negative control "passed" without scanning anything. Re-run against a scanned path; both rules then fired correctly                                                                                                                                                                      |
| **ESLint project service**                | `pnpm run lint`                                          | Root tooling files were not in any tsconfig; added a root `tsconfig.json` so `projectService` can resolve them                                                                                                                                                                                                                     |
| **`superseded_by` self-FK unsatisfiable** | `verify:schema` (assertion 11)                           | `routing_decisions.superseded_by → routing_decisions(id)` cannot coexist with the one-live partial index: the successor must exist before the predecessor is superseded, but the slot must be free before the successor is inserted. No statement order works. Self-FK removed; successor identified by `(intent_id, attempt + 1)` |
| **Single quotes index forbade revisions** | `verify:schema` (assertion 3)                            | One partial unique index over `('RECEIVED','VALID','SELECTED')` rejects a revision arriving while the prior quote is still `VALID` — i.e. it makes price improvement impossible. Split into two indexes (`VALID`/`SELECTED` and `RECEIVED`)                                                                                        |
| **Zero-row `UPDATE` counted as a pass**   | `verify:schema` negative control                         | An `UPDATE` matching zero rows succeeds in Postgres, so a typo'd fixture id read as a satisfied invariant. Every mutating assertion now proves its target row exists first                                                                                                                                                         |
| **Would-be wrong fix to a state machine** | `verify:schema` (assertion 17)                           | The assertion failed because an AMM-only execution must pass through `AWAITING_TRADER_SIG`, not because `BUILDING → SUBMITTED` was missing. Adding that edge would have permitted submitting an **unsigned** transaction. The test was fixed, not the state machine                                                                |

## 3. What is NOT tested (and why)

Honesty over coverage numbers:

| Area                                      | Status          | Reason                                                                                      |
| ----------------------------------------- | --------------- | ------------------------------------------------------------------------------------------- |
| PREDICT adapter                           | **No tests**    | Not implemented (ADR-0004/0008 unapproved)                                                  |
| Routing optimizer                         | **No tests**    | Not implemented. Blocked on OQ-1 (no exact quote primitive)                                 |
| Settlement composition                    | **No tests**    | Not implemented. Shape _proven by evidence scripts_, not by unit tests                      |
| Database / migrations                     | **No tests**    | Schema not approved (P2). DDL is validated by a script, not by application tests            |
| `db/state-machine.test.ts`                | **Not written** | Specified in `13_DATABASE_DESIGN.md` §2.12; exhaustively enumerates every `(from, to)` pair |
| Transition trigger under concurrency      | **No tests**    | PGlite is single-connection (TD-1, P2-Q3)                                                   |
| API / HTTP surface                        | **No tests**    | Not implemented                                                                             |
| Privacy claims (`08_PRIVACY_MODEL.md` §9) | **No tests**    | The 8 privacy tests are specified but cannot exist before the code they assert on           |
| Retention purge jobs                      | **No tests**    | The purge _statements_ are exercised by `verify:schema`; the jobs are not implemented       |
| Devnet integration (ADR-0004 §12)         | **No tests**    | Blocked on funded wallets — devnet RPC faucet is closed (`410`)                             |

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

| Suite         | Tests                                                                                                                                                                                                | Gate                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `privacy/`    | 8 tests from `08_PRIVACY_MODEL.md` §9, plus `event-payload-allowlist.test.ts` and `no-body-in-crash.test.ts` (`ADR-0006` §8)                                                                         | Blocks any privacy claim         |
| `routing/`    | determinism under permutation, no-share-floor, baseline-mandatory, minOut never violated, every rejection reason reachable, `amm-concavity.test.ts`, the 40,000-case exhaustive bounded verification | Blocks ADR-0008 approval (OQ-1)  |
| `settlement/` | 22 devnet tests from ADR-0004 §12 (T1–T12 directions × compositions; T13–T22 cross-cutting)                                                                                                          | Blocks settlement implementation |
| `db/`         | `state-machine.test.ts` (every `(from, to)` pair), unique constraints, append-only enforcement, retention purges                                                                                     | Blocks P2                        |
| `api/`        | authz on every mutating route, idempotency keys                                                                                                                                                      | Blocks Phase 5                   |
| `retention/`  | `intent-secrets-purge`, `mirror-purge`, `rfq-purge`, `candidates-purge`, `tx-purge`, `error-purge`, `event-archive`                                                                                  | Blocks the retention claim       |

## 6. How to reproduce

```bash
pnpm install --frozen-lockfile
pnpm run verify          # deps + schema + schema negtest + audit + format + lint + typecheck + test
node scripts/scan-secrets.mjs
node scripts/validate-schema.mjs          # 48 assertions
node scripts/validate-schema.negtest.mjs  # 9 negative controls

# evidence (requires devnet egress; may need retries)
cd packages/predict-adapter
node --experimental-strip-types ../../packages/predict-adapter/evidence/evidence-two-signer.mts
```
