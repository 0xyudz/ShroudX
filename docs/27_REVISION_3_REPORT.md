# 27 — REVISION 3 REPORT

**Status:** review response artifact, **unapproved**. Nothing in this package is approved, merged or
implemented.
**Scope:** the six findings of the revision-3 review (R3-01…R3-06) plus the four additional check areas
(A–D), and the ten further documents corrected by the cross-reference sweep (X.9–X.18).
**Date:** 2026-12-05.

**What this document is for.** A review response is only worth reading if the reviewer can check it.
Every finding below states: what was wrong, which document and section now says what, which decision
records it, what test would prove it, what evidence exists **today**, and what is still unresolved.
Where the answer is "no test exists yet", it says so. Where the answer is "this cannot be fixed with
current evidence", it names the open question instead of claiming closure.

**The headline, stated before the detail:** revision 3 fixed **wording, schema and process**. It did
not add a single line of product code, a single application test, or a single transaction. **The
central capability the product depends on — an exact pm-AMM quote — still does not exist (OQ-1), and
because of that, no route of any kind can be produced today.** An intent can be accepted, encrypted
and stored; it cannot be priced. That is the honest state, and no row below claims otherwise.

---

## 0. How to read the evidence column

Two scales are used, and they are never mixed (`26_DECISION_LOG.md` D-027).

| Scale     | Tier | Meaning                                                                                 |
| --------- | ---- | --------------------------------------------------------------------------------------- |
| Chain     | E0   | design assumption                                                                       |
| Chain     | E1   | source / IDL / package inspection                                                       |
| Chain     | E2   | compiled message                                                                        |
| Chain     | E3   | simulation                                                                              |
| Chain     | E4   | **confirmed on-chain transaction + signature**                                          |
| Off-chain | T1   | source inspection                                                                       |
| Off-chain | T2   | executed test passes                                                                    |
| Off-chain | T3   | executed test **plus** a negative control proving it fails when the property is removed |

**No E4 claim exists anywhere in this repository.** No devnet transaction has been submitted or
confirmed; no signature is claimed in any document. A unit test is never graded `E2`.

---

## 1. The six findings

### R3-01 — participating vs non-participating market-maker disclosure

|                    |                                                                                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**        | The privacy documents defined the MM-facing RFQ view by **exclusion** ("contains no wallet, no minOut, no slippage"), which invites the reading that an invited MM learns almost nothing. It does not: it learns the market, the direction, and **the RFQ size**. |
| **Why it matters** | The size is the sensitive part. A trader's position size, shown to a market maker who may be competing with them, is a real disclosure. Describing the payload by what it omits is a rhetorical device, not a data inventory.                                     |
| **Documents**      | `08_PRIVACY_MODEL.md` §8.2 (disclosure table); `14_API_SPECIFICATION.md` §4 (minimized RFQ view, now a positive table); `10_FEATURE_ACCEPTANCE_CRITERIA.md` D1; `15_SEQUENCE_DIAGRAMS.md` §2; `adr/ADR-0006-partial-plaintext.md` §2.3.1                          |
| **Decision**       | Stated positively: **market, direction and RFQ size are disclosed to every invited MM**, including MMs that never quote. Wallet, trader floor (`minOutRaw`/`slippageBps`), other MMs' terms and the intent id are not.                                            |
| **Test**           | `privacy/participating-mm-disclosure.test.ts` — asserts `inAmountRaw` is **present** and wallet/floor/other-quote/intent-id are **absent**. Specified as test 15 in `08` §9.                                                                                      |
| **Evidence today** | **None. The test is not written.** The disclosure is a documented design decision, `T1`.                                                                                                                                                                          |
| **Unresolved**     | `SECURITY_STATUS.md` §7.9: the size disclosure to non-quoting MMs is structural (an MM cannot price an unknown notional) and is **not mitigated**. It is recorded as an accepted, disclosed cost — not as a minimization win.                                     |

### R3-02 — permanent salt retention in separate durable storage

|                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**        | The commitment salt lived in `intent_secrets`, which the retention job **deletes** at terminal + 90 days. The salt is what makes a historical receipt re-verifiable, so the design destroyed the thing it needed, exactly when it needed it — and silently, because nothing would fail until years later when someone tried to verify.                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Documents**      | `13_DATABASE_DESIGN.md` §2.5.4 (`intent_commitments` DDL), §2.14.1 (retention job, R1–R11); `adr/ADR-0006-partial-plaintext.md` §5.1.1; `22_P2_REVIEW_PACKAGE.md` §3.6.2; `14_API_SPECIFICATION.md` **new §3.14**; `20_OPERATIONS.md` **new §7.1**; `16_TECH_STACK.md` §5                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Decision**       | **D-028**: salt moves to its own permanent table `intent_commitments` (`intent_id`, `commitment_salt`, `commitment`, `salt_created_at`), `ON DELETE RESTRICT`. `intent_secrets` keeps ciphertext/nonce/key_version only. **D-029**: excluding the row from the delete was **explicitly rejected** as the mechanism — three independent mechanisms instead: (1) no `DELETE` statement in the job, (2) no grant to the retention role, (3) `reject_mutation()` append-only trigger. **D-030**: the salt is readable by the app service role (only during verification, every read emits `audit_events` action `commitment_salt.read`), the owning trader, and admin/auditor break-glass — **not** by MMs, the public API, or the retention role. |
| **Test**           | Schema: assertion _"retention job cannot delete the salt"_ + negative control **N-11** (adds `DELETE FROM intent_commitments` to the job → must fail). Application: `privacy/commitment-salt-never-published.test.ts` (test 18) and `privacy/commitment-salt-reads-are-audited.test.ts` (test 19); API contract test 2 (`commitment-salt-endpoint-owner-only`).                                                                                                                                                                                                                                                                                                                                                                                |
| **Evidence today** | **`T3` at the schema layer only.** `verify:schema` executes the retention job as written and asserts the salt survives; N-11 proves the assertion fails when the delete is added. Verbatim control output: `PASS N-11 add DELETE FROM intent_commitments to the retention job exit=1` → `broke: R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted`. **Tests 18–19 are not written.**                                                                                                                                                                                                                                                                                                                   |
| **Unresolved**     | **P2-Q7 / DF-008**: the salt is permanent, so it is _not_ covered by the retention promise. A user who deletes their account still leaves a salt behind. That is a deliberate trade (verifiability vs. erasure) and is disclosed, not solved. **P2-Q8 / DF-009**: physical separation (a different database or cluster) is deferred; logical separation is what is implemented. **`20_OPERATIONS.md` §7.1**: a retention job does not reach backups, WAL archives or replicas — a purged ciphertext row survives in any backup taken before the purge, and restoring one is a **SEV-2** event.                                                                                                                                                 |

### R3-03 — execution lifecycle tri-state, no fake `tx_purged_at`

|                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**        | `executions` conflated _the execution's lifecycle_ with _whether a transaction artifact exists_. A retention job that purges `unsigned_tx_b64` left a row that could not truthfully say "there was never a transaction" versus "there was one and we deleted it". The previous design wrote a `tx_purged_at` that implied a purge had occurred on rows where no transaction had ever been built — a fabricated fact in the audit trail.                                                                                                                                                                                                                       |
| **Documents**      | `13_DATABASE_DESIGN.md` §2.10 (DDL + 24-cell matrix), §2.10.1–2.10.4; `adr/ADR-0006-partial-plaintext.md` §2.5; `14_API_SPECIFICATION.md` §3.11                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Decision**       | **D-031**: `executions.tx_state` is a **tri-state property of the artifact** — `NOT_BUILT` / `BUILT` / `PURGED` — **not** a ninth execution state. `plan_json` becomes nullable with a paired `plan_purged_at`. `ADR-0006`'s `REJECTED` case is expressed as `state='FAILED' AND tx_state='NOT_BUILT'`; **no execution state was added**. **D-032**: the "a signed message is required" rule is an **allow-list** — `CHECK (tx_state <> 'NOT_BUILT' OR state IN ('BUILDING','FAILED'))` — because the deny-list form wrongly permitted `EXPIRED` + `NOT_BUILT`. Three mutually-exclusive `CHECK`s; `CHECK (tx_state <> 'PURGED' OR terminal_at IS NOT NULL)`. |
| **Test**           | Schema assertions over all **24** `(state, tx_state)` cells + negative controls **N-09** (revert to nullable tx + a NOT-NULL-or-purged check) and **N-10** (drop the `tx_state` ↔ `unsigned_tx_b64` pairing checks). Application: `db/execution-tx-state-matrix.test.ts` (test 22).                                                                                                                                                                                                                                                                                                                                                                           |
| **Evidence today** | **`T3` at the schema layer.** N-09 verbatim: `broke: R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet): REJECTED -> column "tx_state" ...`. N-10 verbatim: `broke: R3-03: unsigned_tx_b64 nulled without tx_state='PURGED': SUCCEEDED but should have been rejected`. **The application-level matrix test is not written.**                                                                                                                                                                                                                                                                                                             |
| **Unresolved**     | None on the schema. The _rendering_ of these states in the API is specified (`14` §3.11 exposes `txState` so `NOT_BUILT` and `PURGED` are distinguishable) but not implemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### R3-04 — `owner_wallet` retention decision

|                    |                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**        | `intents.owner_wallet` had no retention decision at all. It is a wallet address stored in plaintext against an intent, and the retention table simply did not mention it — so it would have been retained forever by omission, not by decision.                                                                                                             |
| **Documents**      | `13_DATABASE_DESIGN.md` §2.3 (DDL), §2.14.1 (retention job); `adr/ADR-0006-partial-plaintext.md` §2.2/§4; `08_PRIVACY_MODEL.md` §4.3                                                                                                                                                                                                                        |
| **Decision**       | **D-033**: `owner_wallet` **is purged** — nullable column + `wallet_purged_at` + two paired `CHECK`s. The purge removes **only the intent→wallet join**. `owner_user_id`, `wallet_links.address` and `auth_nonces.wallet` remain. This is **disclosed, and is not called anonymisation**: the user is still linkable to the intent through `owner_user_id`. |
| **Test**           | Schema assertion _"owner_wallet purge is paired"_ + negative control **N-13**. Application: `retention/owner-wallet-purge.test.ts` (test 21).                                                                                                                                                                                                               |
| **Evidence today** | **`T3` at the schema layer.** N-13 verbatim: `broke: R3-04: owner_wallet nulled without wallet_purged_at: SUCCEEDED but should have been rejected`. **Test 21 is not written.**                                                                                                                                                                             |
| **Unresolved**     | The remaining linkability is a disclosed limit, not a defect to be closed: purging `wallet_links.address` would break login, and purging `owner_user_id` would break the ownership check every endpoint depends on. Recorded in `08` §4.3.                                                                                                                  |

### R3-05 — conditional AMM baseline, no `estimateSwapOutput` substitute

|                                        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**                            | Two linked defects. (a) C1 was stated unconditionally: "every intent is priced against the AMM". (b) The documents cited `quoteSwap()` / `marketState()` / `minOutput()` from a vendored `helpers/pm-amm-helpers.ts` as verified fact. **That file does not exist in `@pm-amm/sdk` 0.2.0.** The only quote-shaped export is `estimateSwapOutput`, typed `number`, documented "client-side, for display / off-chain preview".                                                                                                                                                                                                                  |
| **Why it is the most serious finding** | The ✅ marks were **evidence claims**, not prose. A reviewer relying on them would conclude the exact-quote problem was already solved by a vetted dependency. It was not solved, and the design's mandatory AMM baseline rests on the computation that does not exist. Substituting `estimateSwapOutput` would produce a baseline wrong by more than the trader's slippage tolerance — a fail-open in the one number the product's pricing claim rests on.                                                                                                                                                                                   |
| **Documents**                          | `adr/ADR-0008-execution-routing.md` C1/C3 + §2.1.1 + §9.2; `adr/ADR-0004-settlement-composition.md` §11; `05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3 (3 rows → ❌) + **new §2.3.1**; `01_EXISTING_ARCHITECTURE.md` §3/§4 + **new §4.1**; `04_SECURITY_FINDINGS.md` F-05 (mitigation withdrawn); `17_DEPENDENCY_POLICY.md` §6 (exception removed); `18_SECURITY_DEPENDENCIES.md` §4; `19_IMPLEMENTATION_ROADMAP.md` steps 9–10; `11_SYSTEM_ARCHITECTURE.md` §4.2; `15_SEQUENCE_DIAGRAMS.md` §5; `10_FEATURE_ACCEPTANCE_CRITERIA.md` A3; `14_API_SPECIFICATION.md` §2/§3.4/§3.8/§3.9/§3.12; `16_TECH_STACK.md` §5; `02_TECHNICAL_DEBT.md` PD-5 |
| **Decision**                           | C1 is **conditional**: the AMM is the mandatory _pricing baseline_ **when a baseline exists**. No route may be produced without one. `estimateSwapOutput` is **banned** as a substitute. The primitive must be built — integer port of `accrual.rs`/`pm_math.rs`, a `simulateTransaction`-based quote, or a conservative bound — **undecided: OQ-1**.                                                                                                                                                                                                                                                                                         |
| **Test**                               | `routing/baseline-is-an-outcome-not-an-assumption.test.ts` (contract test 5); `routing/exact-quote-vs-simulation.test.ts` (golden test, A3); API contract test 7 (`execute-fails-closed-without-baseline`).                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Evidence today**                     | **`T1` only — package enumeration.** `grep -r "quoteSwap" dist/` → **0 hits**; `grep -r "marketState" dist/` → **0 hits**; `estimateSwapOutput` present in `math.js`/`math.d.ts`/`index.js`/`chunk-*.js`. Recorded verbatim in `05` §2.3.1. **No golden test exists, because there is no primitive to test.**                                                                                                                                                                                                                                                                                                                                 |
| **Unresolved**                         | **OQ-1 — open, and blocking.** It blocks the AMM baseline (C1), therefore the split optimizer, therefore **every route including MM-only** (C2 also needs a baseline). Also blocks `routing/amm-concavity.test.ts`, the 40,000-case exhaustive bounded verification, and roadmap steps 9–10. `17_DEPENDENCY_POLICY.md` §6 no longer grants a vendoring exception for a nonexistent file; any future ported code is **first-party, on the money path**, and needs attribution + provenance hash + golden tests + integer property tests.                                                                                                       |

### R3-06 — conditional AMM availability, canonical E1–E8 prerequisites

|                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**        | C3 said the AMM is "**always** executable as counterparty of last resort". It is not. Availability depends on prerequisites the documents never enumerated, so "the AMM is the fallback" was unfalsifiable — and false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Documents**      | `13_DATABASE_DESIGN.md` **§2.7.2** (canonical E1–E8), §2.7.3 (accepted-but-not-routed); `adr/ADR-0008-execution-routing.md` §2.1, §2.1.1, §8; `06_PRODUCT_REQUIREMENTS.md`; `11_SYSTEM_ARCHITECTURE.md` §5.1; `23_SPONSOR_REQUIREMENTS.md`; `10_FEATURE_ACCEPTANCE_CRITERIA.md` F5; `21_RESPONSIBILITY_MATRIX.md` §2                                                                                                                                                                                                                                                                                                                                                                                    |
| **Decision**       | Availability is **conditional on E1–E8**, which now live in exactly one place (`13` §2.7.2): E1 market not resolved · E2 `l_zero>0` and non-zero reserves · E3 `dao_usdc` ATA exists · E4 `creator_usdc` ATA exists · E5 trader can create both YES+NO ATAs · E6 market-state snapshot exists · E7 **exact quote primitive** · E8 program-data hash matches. **D-034**: `rfq_sessions` baseline availability is an explicit four-state field (`PENDING`/`AVAILABLE`/`STALE`/`UNAVAILABLE`) + `baseline_reason` + `baseline_computed_at`, with pairing `CHECK`s. **D-035**: an intent may be **accepted but not routed**; fails closed with `AMM_BASELINE_REQUIRED`; **MM-only is not an escape hatch**. |
| **Test**           | Schema: baseline payload/reason pairing assertions + negative control **N-14**. Application: `routing/every-rejection-reason-reachable.test.ts`; API contract test 5.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Evidence today** | **`T3` at the schema layer** for the state machine. N-14 verbatim: `broke: R3-05: baseline payload present but baseline_state='PENDING': SUCCEEDED but should have been rejected`. **E7 is not satisfied today**, so in this tree `baseline_state` is always `UNAVAILABLE` and no route exists.                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Unresolved**     | E1–E6 and E8 are checkable but **not implemented** (no code). E7 is **blocked on OQ-1**. The finer causes of an absent baseline live in `rfq_sessions.baseline_reason` (`QUOTE_PRIMITIVE_UNAVAILABLE`, `MARKET_STATE_UNAVAILABLE`, `MARKET_NOT_EXECUTABLE`, `ACCRUAL_MODEL_UNAVAILABLE`, `BASELINE_STALE`) and are surfaced as `baseline.reason` — they are **not** API error codes, so the two lists cannot drift. Granularity beyond that is **P2-Q9 / DF-010**.                                                                                                                                                                                                                                      |

---

## 2. The four additional check areas

### Check A — routing / quote integrity

|                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What was checked** | Whether a selected quote can change between selection and fill; whether a partial fill can be prorated without authorization; whether the wire format implies a share split that does not exist; whether the deleted floor can reappear.                                                                                                                                                                                                                                                                                           |
| **Found**            | (1) `14_API_SPECIFICATION.md` §4's quote submission carried only `inAmountRaw`/`outAmountRaw` — it could not express the signed **fill contract** `ADR-0008` §6 requires, so a router could prorate a partial fill with no signed size authorization, and `ALL_OR_NOTHING` vs `PARTIAL_LINEAR` were indistinguishable. (2) §3.8 returned `"routing": { "mmShareBps": 4000, "ammShareBps": 6000 }`, implying a share _target_ where none exists. (3) §2 carried `AMM_SHARE_BELOW_FLOOR` — an error code for the rejected 25% floor. |
| **Documents**        | `14_API_SPECIFICATION.md` §2, §3.8, §4, §8; `adr/ADR-0008-execution-routing.md` §6; `12_DOMAIN_MODEL.md` §3                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Decision**         | Quotes carry an explicit fill contract: `ALL_OR_NOTHING` or `PARTIAL_LINEAR`, with exact rational `priceNum`/`priceDen`, `FLOOR` rounding, `minFillInRaw`/`maxInRaw`, and `minOutFloorRaw` (the **MM's** floor — the trader's `minOutRaw` is never disclosed and was removed from the signature payload in revision 2). `legs` replaces the share-bps object. Quote terms are immutable after submission; the exact `quoteId` is bound to the decision and the execution.                                                          |
| **Test**             | Contract tests 6 (`no-amm-share-field-anywhere`) and 8 (`error-code-set-matches-adr-0008`); F4 (immutability + superseded-quote rejection).                                                                                                                                                                                                                                                                                                                                                                                        |
| **Evidence today**   | **`T1`.** The response shapes are specified; **no endpoint exists and no contract test is written.**                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Unresolved**       | The fill contract is enforced at the schema layer (`quotes.fill_mode`, `price_num`, `price_den`, `max_in_raw`, `min_fill_in_raw`, `min_out_floor_raw`, `rounding` + the `CASE` `CHECK` pairing `PARTIAL_LINEAR` with an exact rational and `ALL_OR_NOTHING` with none). What is **not** implemented is the router that consumes it, and the API contract tests.                                                                                                                                                                    |

### Check B — retention / redaction executable DDL

|                      |                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What was checked** | Whether the retention policy is _executable_ or merely _described_.                                                                                                                                                                                                                                                                                                                                                              |
| **Found**            | Revision 2 described retention in prose. A prose retention policy is not a control: nothing executes it, nothing tests it, and it cannot be reviewed for what it fails to delete.                                                                                                                                                                                                                                                |
| **Documents**        | `13_DATABASE_DESIGN.md` §2.14.1 (R1–R11 inside `-- RETENTION_JOB_BEGIN`/`-- RETENTION_JOB_END` markers), §2.14.2; `20_OPERATIONS.md` §7.1                                                                                                                                                                                                                                                                                        |
| **Decision**         | The job is **real SQL in the document**, which the validator extracts and executes against an aged fixture. The retention role is real DDL: `CREATE ROLE shroudx_retention NOLOGIN` plus **column-level** `UPDATE` grants, asserted via `has_table_privilege`/`has_column_privilege`. There is **no grant** on `intent_commitments`, `receipts`, `receipt_verifications` or `state_transitions`.                                 |
| **Test**             | `verify:schema` executes R1–R11 and asserts their effect; N-11 proves the salt assertion fails if a delete is added; the privilege assertions run in the same script.                                                                                                                                                                                                                                                            |
| **Evidence today**   | **`T3` at the schema layer** — executed, and observed to fail for the right reason.                                                                                                                                                                                                                                                                                                                                              |
| **Unresolved**       | The schema gate proves the **statements** have the documented effect. It does **not** prove the application issues them, that a scheduler runs them, or that they reach backups/replicas. Those are `retention/*.test.ts` (unwritten) and the disclosed backup gap in `20_OPERATIONS.md` §7.1. **P2-Q3** (the transition trigger under real concurrency) is blocked on TD-1 — no Docker/PostgreSQL, PGlite is single-connection. |

### Check C — receipt integrity

|                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **What was checked** | Whether a receipt can be mutated after the fact; whether verification state is stored on an append-only row; whether an MM-only receipt fabricates AMM amounts; whether verification claims checks it did not perform.                                                                                                                                                                                                                           |
| **Found**            | Revision 1 put `verification_status`/`verification_json`/`verified_at` **on** the receipt row _and_ declared `receipts` append-only. Both cannot be true. Also: `amm_in_raw`/`amm_out_raw` were implicitly always-present, which would have written `0` for an MM-only trade — asserting an AMM execution that did not happen. And the verify endpoint reported `baselineRecomputed: true` when no such recomputation is possible.               |
| **Documents**        | `13_DATABASE_DESIGN.md` §2.11, §2.11.1; `14_API_SPECIFICATION.md` §3.11, §3.12; `12_DOMAIN_MODEL.md` §2.8; `15_SEQUENCE_DIAGRAMS.md` §4; `10_FEATURE_ACCEPTANCE_CRITERIA.md` H2b, H4                                                                                                                                                                                                                                                             |
| **Decision**         | `receipts` is **append-only** (`reject_mutation()` `BEFORE UPDATE OR DELETE` trigger) and carries `amm_in_raw`/`amm_out_raw` **nullable** with `amm_baseline_out_raw` `NOT NULL`. Verification state is **derived** from the newest `receipt_verifications` row (`ORDER BY seq DESC LIMIT 1`); `verify` **appends** and returns `seq`. `baselineRecomputed` is **`null`** and `baselineIndependentlyVerifiable: false` while OQ-1/OQ-7 are open. |
| **Test**             | Schema: append-only trigger assertions + N-12. Contract tests 3 (`commitment-salt-never-in-receipt-or-memo`) and 4 (`receipt-verification-appends`); H4; H2b.                                                                                                                                                                                                                                                                                    |
| **Evidence today**   | **`T3` at the schema layer.** N-12 verbatim: `broke: receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected`. **The API contract tests are not written.**                                                                                                                                                                                                                                                       |
| **Unresolved**       | `amm_baseline_evidence` is NULL in v1, so an "independently verifiable baseline" claim is **withdrawn** until it is populated _and_ hash-committed in the memo (**OQ-7**). The receipt records what the platform _observed_; a third party cannot yet recompute the baseline from it.                                                                                                                                                            |

### Check D — evidence discipline

|                      |                                                                                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **What was checked** | Every claim marked verified, for (a) tier promotion and (b) an E4 claim without a confirmed transaction and signature.                                                                                                                          |
| **Found**            | **No tier promotion and no E4 claim.** The defect was the reverse: R3-05's ✅ marks were **false E1 claims** — asserting source inspection of a file that does not exist. That is worse than an unverified claim, because it reads as verified. |
| **Documents**        | `24_TRACEABILITY_MATRIX.md` §0/§0.1 (tier definitions), §9 (limits); `26_DECISION_LOG.md` D-027, W-013…W-019; all four status documents §5                                                                                                      |
| **Decision**         | Two scales kept separate; **a unit test is never graded `E2`**. Assertion citations use **printed labels**, not numbers, because numbers rotted silently between revisions.                                                                     |
| **Test**             | The claim gate (`verify:claims`) catches restatement of withdrawn phrasings; the forbidden-claims lists in `SECURITY_STATUS.md` §5 and `IMPLEMENTATION_STATUS.md` §5 state what must never be claimed.                                          |
| **Evidence today**   | `verify:claims` → 147 baselined, 0 new, 0 stale; 7/7 negative controls; 17/17 self-test fixtures.                                                                                                                                               |
| **Unresolved**       | The gate cannot detect a **paraphrase** and covers `*.md` only. It is a spell-checker for known-bad phrasings, not a semantic proof. Stated in the script header, `TESTING_STATUS.md` §1.0.0 and `IMPLEMENTATION_STATUS.md` §2.4.0.             |

---

## 3. The ten documents found by the cross-reference sweep (X.9–X.18)

Pass 1 corrected the twelve documents the six findings **named**. Pass 2 audited the remaining
documents against their neighbours and found **ten more** carrying the same defects. This is the most
important process fact in this report: **fixing the named documents was not sufficient.**

| #    | Document                                | Defect                                                                                                                                                                                          | Corrected to                                                                                                                  |
| ---- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| X.9  | `14_API_SPECIFICATION.md`               | `ammBaseline` returned **unconditionally** in the 201; error list still had `AMM_SHARE_BELOW_FLOOR`, `INSUFFICIENT_LIQUIDITY`, `MARKET_UNAVAILABLE`                                             | §3.4 `baseline: {state, reason}`; §2 canonical routing codes; §3.8 `legs`; §3.9 fail-closed; §8 eight contract tests          |
| X.10 | `14_API_SPECIFICATION.md`               | `verificationStatus` exposed **on** the append-only receipt; `GET /intents/:id/commitment` **did not exist** although four documents cite it                                                    | §3.11 derived `latestVerification` + `txState`; §3.12 `seq` + `baselineRecomputed: null`; **new §3.14**                       |
| X.11 | `10_FEATURE_ACCEPTANCE_CRITERIA.md`     | Five false criteria: A3 required a nonexistent quote helper; D1 defined disclosure by exclusion; F3 assumed a baseline; **F5 promised an AMM fallback**; G1 asserted `pm_amm::swap` in every tx | A3, D1, F3, F5, G1, H4 corrected; H2b added; header table of all five                                                         |
| X.12 | `05_INTEGRATION_VERIFICATION_PM_AMM.md` | `quoteSwap`/`minOutput`/`marketState` marked **✅ verified** from a vendored file                                                                                                               | §2.3 three rows → ❌; **new §2.3.1** package enumeration; §4 decision 2 withdrawn                                             |
| X.13 | `01`, `04`, `17`, `18`, `19`            | Same nonexistent helpers cited as current capability — including a **vendoring policy exception for a file that does not exist** and a roadmap step "vendor the official quote helper"          | §3/§4/§4.1; F-05 mitigation withdrawn, finding re-opened; §6 exception removed; §4 provenance row; steps 9–10 blocked on OQ-1 |
| X.14 | `12_DOMAIN_MODEL.md`                    | "every intent is priced against pm-AMM" unconditional; `verification` **on** the Receipt object; `AMM_SHARE_BELOW_FLOOR` in the domain-error union                                              | §2.7 conditional; §2.8 separate append-only `ReceiptVerification`; §3 floor code removed                                      |
| X.15 | `15_SEQUENCE_DIAGRAMS.md`               | Receipt `UPDATE`d with `verification_status`; called the nonexistent helpers; RFQ broadcast described by exclusion                                                                              | §4 append not update; §5 exact-quote step + OQ-1 note; §2 states RFQ size positively                                          |
| X.16 | `21_RESPONSIBILITY_MATRIX.md`           | **One fixed six-instruction transaction** with `pm_amm::swap` for every trade (false for MM-only); MM agent "capped by capacity" (removed column)                                               | §1 three rows; §2 **three plan-dependent instruction lists**; §5 MM agent; header                                             |
| X.17 | `20_OPERATIONS.md`                      | Retention policy said nothing about backups/WAL/replicas where purged rows survive, nor what a restore does                                                                                     | **new §7.1**: retention vs. backup horizon; restore of purged ciphertext = **SEV-2**; salt cannot be lost by restore          |
| X.18 | `16_TECH_STACK.md`                      | "Commitments — SHA-256" with no mention of the salt, implying an unsalted commitment                                                                                                            | §5: the salt is **not optional**; permanent in `intent_commitments`                                                           |

**The process lesson, recorded so it is not repeated.** A manual sweep stops when the searcher is
satisfied. Pass 2 exists because pass 1 was satisfied too early. The answer is not a longer sweep —
it is `scripts/check-banned-claims.mjs`, which makes the **phrase** the unit of enforcement and fails
on any new occurrence or stale baseline entry. It is a ratchet against restatement, not a proof of
consistency, and §5 states the limit.

---

## 4. What changed, by category

| Category                     | Count  | Notes                                                                                                                                    |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown documents revised   | **31** | 3 ADRs + 24 `docs/*.md` + 4 root status/changelog files. Counted from `git status`, not estimated                                        |
| Markdown documents added     | **1**  | This report (`docs/27_REVISION_3_REPORT.md`)                                                                                             |
| New scripts                  | **2**  | `check-banned-claims.mjs`, `check-banned-claims.negtest.mjs`                                                                             |
| New data files               | **1**  | `banned-claims-baseline.json` (147 reviewed entries)                                                                                     |
| New schema assertions        | **31** | 48 → 79. Of these, 24 were added by the six findings and 7 are the per-index presence assertions added when the count queries were fixed |
| New schema negative controls | **7**  | 9 → 16 (the 7th, N-15, is the index-rename control added when the count queries were fixed)                                              |
| New claim-gate rules         | **10** | B-01…B-10                                                                                                                                |
| New claim-gate controls      | **7**  | Including a control-of-controls; 17 self-test fixtures                                                                                   |
| New decisions                | **8**  | D-028…D-035                                                                                                                              |
| New withdrawn claims         | **7**  | W-013…W-019                                                                                                                              |
| New deferrals                | **3**  | DF-008…DF-010                                                                                                                            |
| New open questions           | **3**  | P2-Q7…P2-Q9                                                                                                                              |
| **New application tests**    | **0**  | **This is the gap. See §6.**                                                                                                             |
| **New product code**         | **0**  | Phase order forbids it before architecture approval                                                                                      |
| **New transactions**         | **0**  | No signature is claimed anywhere                                                                                                         |

---

## 5. Gate evidence (verbatim)

```
verify-deps: OK    @solana/web3.js 1.99.0 (single copy, v1 line)
verify-deps: OK    @pm-amm/sdk 0.2.0
verify-deps: OK    @solana/spl-token 0.4.15
verify-deps: OK    @anchor-lang/core 1.2.2
PASS: P2 schema applies and its invariants behave as documented.        (79 passed, 0 failed)
PASS: 16/16 schema negative controls behaved correctly.
dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
banned-claim gate: 42 files, 147 hits, 147 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
PASS: 7/7 banned-claim negative controls behaved correctly.
PASS: 17/17 banned-claim gate fixtures behaved correctly.               (--self-test)
All matched files use Prettier code style!
 Test Files  1 passed (1)
      Tests  22 passed (22)
```

`pnpm run verify` → **exit 0**.

**A defect found by the new gate, during revision 3, about revision 3.** The first run of the claim
gate after `pnpm run format` reported **10 new + 10 stale** entries. All twenty were pure whitespace
realignment: Prettier reflows markdown tables, so a fingerprint over raw text churns on every format
run — and the obvious response to that churn is to run `--update` blind, which destroys the ratchet.
The fingerprint now hashes the **whitespace-normalized whole line**, so padding is ignored while every
word must still match. Two self-test fixtures pin this: a reworded line is a new violation, a
re-padded line is not.

**A second defect found the same way.** The gate's first version used an allow-token list to decide
whether a line _asserted_ or merely _mentioned_ a claim. The self-test caught it passing
`"the knob defaults to false"` — `false` was an allow token, so a claim that a **deleted** config key
still exists would have shipped. That is the dangerous direction, and it is why the design moved to a
baseline ratchet instead of a cleverer regex.

**A third defect, found while checking this report's own counts — and it is the most embarrassing
one, because it is the same class of error this whole exercise is meant to remove.** The report
quoted the validator's structural output: _23 tables, 26 foreign keys, 99 check constraints, 5 partial
unique indexes, 6 triggers_. Two of those numbers were wrong, and the validator printed them:

- The **foreign-key query** joined `key_column_usage` against `constraint_column_usage`, which fans out
  one row **per column pair**. A composite FK (`routing_decisions(baseline_market_id, baseline_slot)`)
  therefore counted more than once, so the tool reported **26** when the schema has **23**.
- The **partial-unique-index query** discovered indexes from a **hardcoded name list** that still
  contained `quotes_one_live_per_mm_rfq` — an index revision 2 had split into
  `quotes_one_active_per_mm_rfq` and `quotes_one_pending_per_mm_rfq`. The query matched **5 of 7** and
  printed `5` as though that were the schema's total. **Nothing asserted the count**, so a rename
  looked like a smaller number rather than a defect.

Both counts were quoted verbatim in five documents, including this report — which is how a counting bug
becomes a documentation defect. The fix is not a corrected number. The queries now count by **property**
(`contype='f'`; `indisunique AND indpred IS NOT NULL`), and the seven indexes the review depends on are
asserted **individually by name**, so a rename is a named failure rather than a smaller count:
`x partial unique index MISSING: quotes_one_pending_per_mm_rfq`. Negative control **N-15** renames an
index and requires that exact message. Assertion count 72 → **79**; schema controls 15 → **16**.

This is the second time in this revision that a **count** was found to be unverified while every
document citing it looked confident. The traceability matrix's §7 rule (derive counts, never assert
them) exists for the same reason.

---

## 6. What is still not done — the honest list

Ordered by how much it blocks.

| #   | Gap                                                                                                                                          | Blocks                                                                           | Open question                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1   | **No exact pm-AMM quote primitive.** `estimateSwapOutput` is `number`-typed and accrual-unaware and is banned as a substitute.               | The AMM baseline (C1) → the split optimizer → **every route, including MM-only** | **OQ-1**                                            |
| 2   | **No application tests for any privacy or routing claim.** Tests 15–22 are specified, none written.                                          | Every privacy and routing claim in `08`/`ADR-0008`                               | —                                                   |
| 3   | **No settlement implementation**, and no devnet transaction submitted or confirmed.                                                          | Any E2/E3/E4 claim; ADR-0004 §12 T1–T22                                          | TD-11 (funded wallets; RPC faucet returns HTTP 410) |
| 4   | **The `E1–E8` evaluation is not stored per routing attempt**, so "why was this refused" is only answerable from logs, not from the database. | Auditing a refusal after the fact                                                | **P2-Q9 / DF-010**                                  |
| 5   | **`amm_baseline_evidence` is NULL in v1**, so no receipt is independently re-verifiable.                                                     | Any "independently verifiable baseline" claim                                    | **OQ-7**                                            |
| 6   | **The commitment salt is permanent**, so erasure is incomplete by design.                                                                    | A complete deletion guarantee                                                    | **P2-Q7 / DF-008**                                  |
| 7   | **Retention does not reach backups, WAL or replicas.**                                                                                       | A complete retention guarantee                                                   | disclosed in `20` §7.1                              |
| 8   | **The claim gate cannot catch a paraphrase, and covers `*.md` only.**                                                                        | A _proof_ of cross-document consistency                                          | stated limit                                        |
| 9   | **No ADR is approved.** All are `ADOPTED (pending review)`.                                                                                  | Any implementation                                                               | independent review                                  |
| 10  | **No schema representation of the E1–E8 evaluation** — prerequisites are checked at plan time, not stored per attempt.                       | Auditing why a route was refused                                                 | **P2-Q9 / DF-010**                                  |

**No item on this list is closed by this report.** The report's purpose is to make the list complete
and checkable, not to shorten it.

---

## 7. What this revision does NOT claim

- **Not** that SHROUDX works. There is no product code. An intent can be accepted and stored; it
  cannot be priced, routed or settled.
- **Not** that the AMM is in every trade. An MM-only plan contains no `pm_amm::swap`, and with no
  baseline no plan of any kind exists.
- **Not** that the AMM is always available. Availability is conditional on E1–E8, and **E7 fails
  today**.
- **Not** that the router is provably optimal. Optimality holds only over an enumerated candidate set,
  under a tested concavity precondition, with a bounded exhaustive check (40,000 cases) — and that
  check is **specified, not written**.
- **Not** that the AMM baseline is independently verifiable on-chain. It is not, until
  `amm_baseline_evidence` is populated and hash-committed in the memo (**OQ-7**).
- **Not** that amounts are never persisted in plaintext. They are, in five places, from RFQ open
  onward. Only `intent_secrets` is encrypted.
- **Not** that the system is anonymous, untraceable, fully confidential, or trustless. Settlement is
  public on Solana; the backend decrypts; the operator is inside the trust boundary.
- **Not** that the retention policy is complete. It does not reach backups, and the salt is
  intentionally permanent.
- **Not** that the documents are now internally consistent. They are consistent **against the exact
  withdrawn phrasings**, enforced by a gate that cannot catch a paraphrase.
- **Not** that any ADR is approved. **Nothing is approved until independently reviewed.**

---

## 8. Reviewer's checklist

Each line is answerable from the documents, in this order.

1. `26_DECISION_LOG.md` §1.1 — read D-028…D-035. Do you agree with the eight decisions?
2. `13_DATABASE_DESIGN.md` §2.4.1, §2.5.4, §2.7.1–2.7.3, §2.10.1–2.10.4, §2.11.1, §2.14.1 — is the
   DDL right? Run `pnpm run verify:schema` and `pnpm run verify:schema:negtest`.
3. `adr/ADR-0008-execution-routing.md` §2.1/§2.1.1 — is the conditional C1/C3 formulation acceptable,
   and is OQ-1 correctly treated as blocking?
4. `22_P2_REVIEW_PACKAGE.md` — approve or reject the P2 DDL. **P2 implementation is blocked on this.**
5. `25_OPEN_QUESTIONS.md` — are OQ-1…OQ-9 and P2-Q1…P2-Q9 the right open list? Is anything missing?
6. `24_TRACEABILITY_MATRIX.md` §7 — re-derive the counts from the rule in §7. They are derived, not
   asserted, because they had been wrong three times.
7. `scripts/check-banned-claims.mjs` — read the header. Is a baseline ratchet the right control, and is
   the stated limit (no paraphrase detection, `*.md` only) acceptable?
8. `SECURITY_STATUS.md` §7 and `20_OPERATIONS.md` §7.1 — are the accepted, disclosed gaps acceptable?
9. **Approve nothing on the basis of this report alone.** It is a map of what changed and what did not;
   the documents are the artifact.
