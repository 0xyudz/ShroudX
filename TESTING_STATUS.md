# TESTING_STATUS.md

**Last updated:** 2026-12-05
**Test runner:** Vitest **5.1.2** · **Result:** 21 passed / 21 (1 file)
**Command:** `pnpm run test`

---

## 1. Current test inventory

| File                                | Tests | Status         |
| ----------------------------------- | ----- | -------------- |
| `packages/config/src/index.test.ts` | 21    | ✅ all passing |

```
 ✓ packages/config/src/index.test.ts (21 tests) 28ms
 Test Files  1 passed (1)
      Tests  21 passed (21)
   Duration  605ms
```

**Runner upgraded 2.1.9 → 5.1.2.** The older Vitest carried a _critical_ advisory (arbitrary
file read/execute via the UI server) and pulled `tinypool` ≤ 2.1.0, which has a
prototype-pollution → RCE advisory. Both are gone (`SECURITY_STATUS.md` §1.1).

### 1.0 Gates proven by negative controls

These are not unit tests, but they are the controls that make every other claim trustworthy, so
they are recorded here with evidence that they **actually fail when they should**.

| Gate                | Command                            | Negative control                                                                                | Result                          |
| ------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------- |
| Dependency audit    | `pnpm run verify:audit`            | `pnpm run verify:audit:negtest` — critical, un-allowlisted high, stale entry, unreadable output | ✅ **5/5 behaved correctly**    |
| Schema validation   | `pnpm run verify:schema`           | Found **2 real DDL defects** (dependency order, duplicate section number) on first run          | ✅ 10/10 blocks; 4/4 invariants |
| Secret scanning     | `node scripts/scan-secrets.mjs`    | Planted keypair array + literal API key                                                         | ✅ both rules fired             |
| Line endings        | `node scripts/check-index-eol.mjs` | 64 files checked in the index; fresh clone checked too                                          | ✅ 0 CRLF                       |
| Dependency versions | `pnpm run verify:deps`             | Earlier version silently passed on a parse failure — now fails closed                           | ✅                              |
| Clean-room          | `git clone` → install → `verify`   | Caught an unformatted committed document that the working tree did not reveal                   | ✅ exit 0 after fix             |

```
PASS  critical advisory present              exit=1 (want 1)
PASS  un-allowlisted high advisory           exit=1 (want 1)
PASS  stale allowlist entry                  exit=1 (want 1)
PASS  only the allowlisted high              exit=0 (want 0)
PASS  audit output unreadable (fail closed)  exit=1 (want 1)

PASS: 5/5 negative controls behaved correctly.
```

### 1.1 Named tests

**`loadConfig` — happy path (5)**

1. `produces a frozen, typed config from a valid environment`
2. `parses boolean routing flags from strings`
3. `coerces numeric strings to numbers`
4. `defaults split routing on and legs to 2 when unspecified`
5. `parses the allow-split flag and rejects a non-boolean`

**`loadConfig — fails closed` (7)**

6. `throws when a required value is missing`
7. `reports every problem at once, not just the first`
8. `rejects a master key that is not exactly 32 bytes`
9. `rejects a non-base58 program id`
10. `rejects a plaintext http RPC that is not localhost`
11. `rejects a BPS value outside 0..10000`
12. `rejects a max-legs value beyond the v1 capability (ADR-0008 §8)`

**`loadConfig — cluster/mint consistency` (4)**

13. `rejects the devnet mint on mainnet-beta`
14. `rejects the mainnet mint on devnet`
15. `accepts the mainnet mint on mainnet-beta`
16. `rejects a localhost RPC for mainnet-beta`

**`loadConfig — operational key separation` (2)**

17. `rejects reusing the master key as the session secret`
18. `rejects a secondary RPC identical to the primary`

**`redactConfig` (2)**

19. `never exposes secrets`
20. `strips RPC credentials and query parameters before logging`

**Regression guard (1)**

21. `exposes no minimum-AMM-share knob (ADR-0008 supersedes the 25% floor)` — asserts the routing
    config object has exactly the six approved keys and that no serialized config mentions a
    minimum share. Reintroducing the rejected 25% floor fails this test.

## 2. Tests that caught real bugs (evidence the suite has teeth)

These are not hypothetical. Each test failed against real code before it passed.

| Bug                                 | Caught by                                                | What was wrong                                                                                                                                                                                                                                                                   |
| ----------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pubkey length assertion**         | `rejects a non-base58 program id` and 3 sibling failures | Config asserted exactly 43 base58 chars. Solana pubkeys are **43 or 44** (`7xBof5AD…` = 43, `GV1FMGHR…` = 44). Fixed to a 43–44 range                                                                                                                                            |
| **Dependency gate silently passed** | Manual verification (not a test)                         | `verify-deps.mjs` parsed `pnpm ls --json` line-by-line, but it emits a single JSON **array**; every line failed to parse and was swallowed by a bare `catch`, so the gate printed `SKIP` and exited 0 with a wrong web3.js version. Fixed to parse the array and **fail closed** |
| **Secret scanner false positive**   | `node scripts/scan-secrets.mjs`                          | `\s*` in the credential regex spanned newlines and matched the _next_ line's variable name as a value. Fixed to be line-scoped (`[ \t]*`)                                                                                                                                        |
| **Secret scanner false negative**   | Manual negative control                                  | Scanner skipped `.scratch/`, so the first negative control "passed" without scanning anything. Re-run against a scanned path; both rules then fired correctly                                                                                                                    |
| **ESLint project service**          | `pnpm run lint`                                          | Root tooling files were not in any tsconfig; added a root `tsconfig.json` so `projectService` can resolve them                                                                                                                                                                   |

## 3. What is NOT tested (and why)

Honesty over coverage numbers:

| Area                                      | Status       | Reason                                                                            |
| ----------------------------------------- | ------------ | --------------------------------------------------------------------------------- |
| PREDICT adapter                           | **No tests** | Not implemented (ADR-0004/0008 unapproved)                                        |
| Routing optimizer                         | **No tests** | Not implemented                                                                   |
| Settlement composition                    | **No tests** | Not implemented. Shape _proven by evidence scripts_, not by unit tests            |
| Database / migrations                     | **No tests** | Schema not approved (P2)                                                          |
| API / HTTP surface                        | **No tests** | Not implemented                                                                   |
| Privacy claims (`08_PRIVACY_MODEL.md` §9) | **No tests** | The 8 privacy tests are specified but cannot exist before the code they assert on |
| Devnet integration (ADR-0004 §9)          | **No tests** | Blocked on funded wallets — devnet RPC faucet is closed (`410`)                   |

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

**No devnet transaction has been submitted or confirmed yet.** ADR-0004 §9 (T1–T8) requires two
funded wallets and is blocked (TD-11). No transaction signature is claimed anywhere in these
documents, because none exists.

## 5. Planned test suite (specified, not yet written)

| Suite         | Tests                                                                                                                      | Gate                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `privacy/`    | 8 tests from `08_PRIVACY_MODEL.md` §9                                                                                      | Blocks any privacy claim         |
| `routing/`    | determinism under permutation, no-share-floor, baseline-mandatory, minOut never violated, every rejection reason reachable | Blocks ADR-0008 approval         |
| `settlement/` | 8 devnet tests from ADR-0004 §9 (T1–T8)                                                                                    | Blocks settlement implementation |
| `db/`         | exactly-once transitions, unique constraints, append-only enforcement                                                      | Blocks P2                        |
| `api/`        | authz on every mutating route, idempotency keys                                                                            | Blocks Phase 5                   |

## 6. How to reproduce

```bash
pnpm install --frozen-lockfile
pnpm run verify          # deps + format + lint + typecheck + test
node scripts/scan-secrets.mjs

# evidence (requires devnet egress; may need retries)
cd packages/predict-adapter
node --experimental-strip-types ../../packages/predict-adapter/evidence/evidence-two-signer.mts
```
