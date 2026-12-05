# CHANGELOG

All notable changes to SHROUDX. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow [SemVer](https://semver.org/). This project is pre-release (`0.0.0`) and has no
deployed release.

---

## [Unreleased]

### Added

- **P1 foundation**: pnpm workspace (`apps/*`, `packages/*`), `pnpm@10.33.0`, Node `>=22 <25`.
- **Strict TypeScript** base config: `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`,
  `noUnusedLocals/Parameters`, `verbatimModuleSyntax`.
- **ESLint 9 flat config** with architectural import boundaries: Solana/PREDICT SDK only in
  `packages/predict-adapter`; `@noble/*` only in `packages/crypto`. Plus `no-explicit-any`,
  `no-floating-promises`, `no-empty` (no empty catch), `no-console`.
- **`packages/config`**: typed, validated, fail-closed configuration with cross-field invariants
  (cluster/mint match, no localhost mainnet, key separation, 32-byte key length, 43–44-char
  pubkeys) and `redactConfig()` as the only loggable shape. **22 tests.**
- **`scripts/verify-deps.mjs`**: fail-closed dependency gate — one `@solana/web3.js` copy on the
  v1 line, no `@solana/kit`, `@pm-amm/sdk` pinned to `0.2.0`.
- **`scripts/scan-secrets.mjs`**: secret gate (keypair arrays, private key blocks, AWS ids,
  literal credentials), verified with negative controls.
- **CI workflow**: frozen install → dependency gate → schema validation → schema negative control
  → format → lint → typecheck → tests → `pnpm audit --high` → secret scan. _(Written; not yet
  executed — no git remote.)_
- **`packages/predict-adapter`**: dependency shell (`@pm-amm/sdk` 0.2.0, `@solana/web3.js`
  ~1.99.0, `@solana/spl-token`, `@anchor-lang/core`) — **no product code yet**.
- **Evidence scripts** (`packages/predict-adapter/evidence/`), strict-typechecked and runnable
  against live devnet:
  - `evidence-swap-accounts.mts` — proves `pm_amm::swap` has exactly one signer and its token
    accounts are ATAs _of that signer_.
  - `evidence-settlement-shape.mts` — token-flow and per-instruction authority analysis.
  - `evidence-two-signer.mts` — proves a viable settlement composes: 2 instructions, 2 programs,
    2 signers, 703 bytes.
- **Reporting documents**: `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`,
  `SECURITY_STATUS.md`, `CHANGELOG.md`.
- **`scripts/validate-schema.mjs`** — executes every `sql` block in `13_DATABASE_DESIGN.md`
  against PGlite in document order, then asserts **48 invariants behaviourally** (uniqueness,
  state transitions, retention purges, positive amounts).
- **`scripts/validate-schema.negtest.mjs`** — **9 negative controls**: 8 mutations, each removing
  one review-mandated guarantee from a `.scratch/` copy, plus a baseline that must still pass. A
  gate that has never been observed to fail is not evidence.
- **`docs/24_TRACEABILITY_MATRIX.md`** — every review finding mapped to the document that resolves
  it, with an evidence tier (E0–E4) per row.
- **`docs/25_OPEN_QUESTIONS.md`** — OQ-1…OQ-9 and P2-Q1…P2-Q6, each with the evidence required to
  close it and what is blocked while it stays open.
- **`docs/26_DECISION_LOG.md`** — D-001…D-026, W-001…W-012 (withdrawn claims), DF-001…DF-007
  (deferrals). Nothing is marked `APPROVED`.

### Changed

- **`ADR-0008` rewritten (REVISED 2)** as an execution-routing architecture. The 25%
  `AMM_MIN_SHARE_BPS` floor is **rejected and removed**: routing is a constrained optimizer over
  AMM-only, MM-only and AMM+MM split plans, with pm-AMM mandatory as the _pricing baseline_
  (properties C1–C5) — **not** as a mandatory execution leg. Added: the signed quote fill contract
  (`ALL_OR_NOTHING` / `PARTIAL_LINEAR` with exact rational price and `FLOOR` rounding), four-stage
  quote freshness with a bounded `max_requotes`, corrected C4 (AMM leg fields nullable, baseline
  mandatory), and the withdrawal of "provably optimal" in favour of a tested concavity
  precondition plus exhaustive bounded verification.
- **`ADR-0004` rewritten (REVISED 2)** after falsification. The original claim that an MM could
  fund the trader's pm-AMM swap is **false**: `swap.rs` enforces
  `user_collateral.owner == user_yes.owner == user_no.owner == signer.key()`, and the shipped SDK
  builder derives all three from `p.signer`. Correct design: MM signs its own SPL transfer in the
  same transaction as the trader's swap. Added D1–D4 directions × C-A/C-B/C-C compositions, the
  full 8-account ATA table, the composed `min_out` rule, and T1–T22 test matrix.
- **`ADR-0006` rewritten (REVISED 2)** from a narrow disclosure into a **complete per-field
  sensitive-data inventory** across 15 tables and 6 external artifacts — classification, readers,
  encryption status, disclosure point, retention and deletion, per field.
- **`08_PRIVACY_MODEL.md`** corrected: `min_out_raw` removed from the MM quote payload (the MM
  never receives it, so it cannot sign it); the commitment now **includes a 32-byte salt**; the
  formal guarantee replaced with the honest statement that derived amounts are plaintext at rest;
  and a §7.1 table listing exactly where plaintext actually lives.
- **`11_SYSTEM_ARCHITECTURE.md`** revised: "pm-AMM is in every settlement" removed; "router blends
  AMM + MM quotes" corrected to discrete candidate evaluation; the "plaintext is never persisted"
  claim withdrawn; the nonexistent `quoteSwap` SDK helper corrected; retention table aligned with
  `ADR-0006`.
- **`13_DATABASE_DESIGN.md` rewritten (REVISED 2)** — 17 → 22 tables. `trading_intents` split into
  `intents` + `intent_secrets`; added `market_state_snapshots`, `state_transitions`,
  `receipt_verifications`, `routing_decision_legs`; versioned immutable quotes; execution
  uniqueness by partial unique index; transition triggers; positive-amount/version/expiry coverage.
- **`22_P2_REVIEW_PACKAGE.md` rewritten (REVISED 2)** — nine structural corrections and P2-Q1…P2-Q6.
- **`02_TECHNICAL_DEBT.md`** — PD-5 corrected (the cited `marketState()` helper does not exist);
  TD-10 corrected (plaintext is pre-settlement, not only settled); TD-12…TD-17 added.
- **`06_PRODUCT_REQUIREMENTS.md`** §2.1 no longer claims the AMM is in every execution.
- **`12_DOMAIN_MODEL.md`** routing rule replaced with the ADR-0008 optimizer; `ammLeg` and
  `mmLeg` are now nullable with an invariant that at least one is present.
- **`15_SEQUENCE_DIAGRAMS.md`** settlement diagram now shows plan-dependent instructions
  (AMM-only skips the MM round-trip) and the trader→MM payment leg; ranking algorithm replaced
  by the routing algorithm.
- **`packages/config`** gains `routing.maxLegs`, `routing.allowSplit` and `routing.maxRequotes`;
  `routing.requireAmmLeg` is **deleted**.

### Fixed

- **Config rejected valid Solana pubkeys.** Asserted exactly 43 base58 chars; pubkeys are **43 or
  44** (`7xBof5AD…` = 43, `GV1FMGHR…` = 44). Now a 43–44 range. _Caught by tests._
- **Dependency gate silently passed.** `verify-deps.mjs` parsed `pnpm ls --json` line-by-line,
  but it emits a single JSON **array**; every line failed to parse and the bare `catch` swallowed
  it, so the gate printed `SKIP` and exited 0. Now parses the array and **fails closed** on an
  unreadable tree or a missing required package. _Caught by manual verification._
- **Secret scanner false positive.** `\s*` spanned newlines and matched the next line's variable
  name as a credential value. Now line-scoped (`[ \t]*`).
- **Secret scanner false negative.** Skipped `.scratch/`, so a negative control "passed" without
  scanning anything. Re-verified against a scanned path; both rules now fire correctly.
- **ESLint could not resolve root tooling files** (`projectService`). Added a root
  `tsconfig.json`.
- **Evidence scripts had real strict-mode type errors** (implicit `any` parameters, possibly
  undefined array indexing). Fixed rather than suppressed.
- **`routing_decisions.superseded_by` was an unsatisfiable self-FK.** Combined with the one-live
  partial index, the successor must exist before the predecessor is superseded, while the slot must
  be free before the successor is inserted — no statement order works. Removed; the successor is
  identified by `(intent_id, attempt + 1)`. _Caught by `verify:schema`._
- **A single quotes index made price revisions impossible.** One partial unique index over
  `('RECEIVED','VALID','SELECTED')` rejects a revision arriving while the prior quote is still
  `VALID`. Split into two indexes. _Caught by `verify:schema`._
- **Zero-row `UPDATE`s counted as passing assertions.** An `UPDATE` matching no rows succeeds in
  Postgres, so a typo'd fixture id read as a satisfied invariant. Every mutating assertion now
  proves its target row exists first. _Caught by the schema negative control._
- **Schema validator exit code was untrustworthy on Windows.** `process.exit()` during PGlite's
  WASM teardown trips `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), src\win\async.c:94`
  and masks a passing run as `0xC0000409`. Now `await db.close()` then `process.exitCode`.
- **Would-be wrong fix to the execution state machine.** A failing assertion was caused by a test
  that skipped `AWAITING_TRADER_SIG`; adding `BUILDING → SUBMITTED` would have permitted
  submitting an **unsigned** transaction. The test was fixed, not the state machine.
- **Evidence tiers conflated two incommensurable scales.** The traceability matrix and decision log
  graded config unit tests and PGlite schema assertions as `E2`, which is defined as _compiled
  Solana message_ — ranking a unit test alongside a compiled transaction. That is the precise
  conflation the review forbids. Fixed by adding an explicit off-chain scale (`T1` source
  inspection, `T2` executed test, `T3` executed test + negative control) and re-grading every
  affected row. Recorded as D-027.
- **ADR-0004 §10.1/§12.1 overstated compiled coverage.** The evidence table implied the four
  directions and three compositions were compiled; in fact **one** cell (`usdcToYes` × C-C) was
  ever built into a message. Added a `Scope` column and an explicit `Executed?` column, and stated
  that compilation is not execution. _Found while checking the tier claims above._
- **Traceability summary counts did not match the rows.** The summary claimed 52/4/3/2/4 = 65 across
  68 rows, and called four withdrawals "the three withdrawals". Recounted mechanically from the
  table: 60 resolved, 5 blocked-on-execution, 1 escalated to OQ-1, 2 withdrawals, 68 total.

### Removed

- `AMM_MIN_SHARE_BPS` and the entire minimum-share concept.
- **`SHROUDX_ROUTING_REQUIRE_AMM_LEG`** — deleted from the config schema, the type, `.env.example`
  and the tests, **not** defaulted off. It was a minimum-AMM floor with extra steps: dead
  configuration that falsely implies the product can be configured to pin an AMM leg.
- The claim that PREDICT pm-AMM is in the settlement path of every execution.
- The claims "provably optimal routing", "the AMM baseline is independently verifiable on-chain",
  "amounts are never persisted in plaintext", "`unsigned_tx_b64` contains only public data",
  "`candidates_json` never contains confidential fields", and "`CHECK(state IN (...))` prevents
  illegal transitions". All are recorded in `26_DECISION_LOG.md` §2 so they cannot return.
- The claim that `@pm-amm/sdk` ships `marketState()`/`quoteSwap()` helpers. It does not.
- Dead code in the evidence scripts (unused import, unused variable).

### Known issues / not done

- ~~No git repository~~ **RESOLVED.** Git initialised, 6 commits on `main`; fresh clone of the final
  revision-2 tree (`b4af604`) passes `pnpm run verify` end to end. Remaining gap: no remote, so
  GitHub Actions has never run. **(B4)**
- **ADR-0004 and ADR-0008 are unapproved.** No settlement or routing code may be written. (B1, B2)
- **P2 database schema is unapproved.** No DDL, no migrations, no `drizzle/0000_init.sql`. (B3)
- **No exact AMM quote primitive exists** (OQ-1). `@pm-amm/sdk` 0.2.0 ships only
  `estimateSwapOutput`, typed `number` and documented "client-side, for preview". This blocks the
  AMM leg, the baseline (C1) and the split optimizer. **(B7)**
- **Devnet RPC faucet is closed** (HTTP 410); funded two-wallet tests are blocked. (TD-11)
- **No devnet transaction has been confirmed.** No signature is claimed anywhere. **No E4 evidence
  exists.**
- **CI has never run.** The workflow exists but is unproven on GitHub. The command sequence it runs
  has been proven on a fresh clone of revision 2 (exit 0).

---

## Documented decisions (ADRs)

**No ADR is `APPROVED`.** Revision 2 of this package established the rule that no decision is
marked approved without explicit review (`docs/26_DECISION_LOG.md` §4). The previous table used
"Accepted" loosely; it is corrected here.

| ADR  | Decision                                                                        | Status                       |
| ---- | ------------------------------------------------------------------------------- | ---------------------------- |
| 0001 | Modular monolith with lint-enforced layer boundaries                            | ADOPTED (pending review)     |
| 0002 | `@solana/web3.js` v1 path; no `@solana/kit`                                     | ADOPTED (pending review)     |
| 0003 | Postgres semantics; PGlite locally                                              | ADOPTED (pending review)     |
| 0004 | Settlement composition                                                          | **REVISED 2 — NOT APPROVED** |
| 0005 | Privacy construction (XChaCha20-Poly1305 + HKDF + Ed25519; ZK/TEE/FHE rejected) | ADOPTED (pending review)     |
| 0006 | Sensitive-data inventory and lifecycle                                          | **REVISED 2 — NOT APPROVED** |
| 0007 | MM authentication (hashed API key + Ed25519 per request)                        | ADOPTED (pending review)     |
| 0008 | Execution routing                                                               | **REVISED 2 — NOT APPROVED** |
| 0009 | In-process jobs, no broker in v1                                                | ADOPTED (pending review)     |
