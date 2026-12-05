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
  against PGlite in document order, then asserts invariants behaviourally. **Revision 3: 22 blocks,
  23 tables, 23 FKs, 99 checks, 7 partial unique indexes, 6 triggers, 79 assertions.**
- **`scripts/validate-schema.negtest.mjs`** — **revision 3: 16 controls** (N-01…N-15 plus a
  control-of-controls), each removing one review-mandated guarantee from a `.scratch/` copy. Each
  must fail **for the right reason**: the harness rejects a parse failure as a pass and prints the
  assertion that broke. A gate that has never been observed to fail is not evidence.
- **`docs/24_TRACEABILITY_MATRIX.md`** — every review finding mapped to the document that resolves
  it, with an evidence tier per row. **Revision 3: 105 rows**, with the `T1`–`T3` off-chain scale
  kept separate from the `E0`–`E4` on-chain scale.
- **`docs/27_REVISION_3_REPORT.md`** — the review-response narrative. For each of the six findings
  (R3-01…R3-06) and four check areas (A–D): what was wrong, which document says what now, the
  decision, the test that would prove it, the evidence that exists **today**, and what is still
  unresolved. Every row that has no test says so. §6 is a ten-item honest gap list, §7 a ten-item
  non-claim list, §8 a reviewer's checklist.
- **`docs/25_OPEN_QUESTIONS.md`** — OQ-1…OQ-9 and P2-Q1…P2-Q9, each with the evidence required to
  close it and what is blocked while it stays open.
- **`docs/26_DECISION_LOG.md`** — D-001…D-035, W-001…W-019 (withdrawn claims), DF-001…DF-010
  (deferrals). Nothing is marked `APPROVED`.
- **(revision 3)** **`intent_commitments`** — a new table holding `commitment_salt` and
  `commitment` with `ON DELETE RESTRICT`, no delete path, and an append-only trigger. See
  "Changed" below for why it had to be a separate table.
- **(revision 3)** **`executions.tx_state`** (`NOT_BUILT` / `BUILT` / `PURGED`) plus
  `plan_purged_at`, so "the transaction was never built" is representable without a fake purge
  timestamp and without inventing a ninth execution state.
- **(revision 3)** **`rfq_sessions.baseline_state` / `baseline_reason` /
  `baseline_computed_at`** — an absent AMM baseline is now a stored fact with a typed cause, not a
  `NULL` that conflates "not attempted", "failed" and "aged out".
- **(revision 3)** **`intents.wallet_purged_at`** and a nullable `owner_wallet`, with two paired
  `CHECK`s so a half-purge is unrepresentable.
- **(revision 3)** **Canonical AMM eligibility prerequisites E1–E8** in
  `13_DATABASE_DESIGN.md` §2.7.2 — one home, referenced by every other document.
- **(revision 3)** **An executable retention job** in `13_DATABASE_DESIGN.md` §2.14.1, inside
  `-- RETENTION_JOB_BEGIN/END` markers, rules R1–R11, extracted and executed verbatim by the
  validator, plus a real `CREATE ROLE shroudx_retention NOLOGIN` with column-level grants asserted
  by `has_column_privilege`.
- **(revision 3)** **`reject_mutation()` append-only triggers** on `receipts`,
  `receipt_verifications` and `intent_commitments` — row-level enforcement, not grant-level.
- **(revision 3)** **Salt authorization surface** documented in `ADR-0006` §5.1.1: app service role
  (audited), owning trader, operator/auditor break-glass; not MMs, not the public API, not the
  retention role; never on-chain, never in a receipt.

### Changed

- **`ADR-0008` rewritten (REVISED 2)** as an execution-routing architecture. The 25%
  `AMM_MIN_SHARE_BPS` floor is **rejected and removed**: routing is a constrained optimizer over
  AMM-only, MM-only and AMM+MM split plans, with pm-AMM mandatory as the _pricing baseline_
  (properties C1–C5) — **not** as a mandatory execution leg. Added: the signed quote fill contract
  (`ALL_OR_NOTHING` / `PARTIAL_LINEAR` with exact rational price and `FLOOR` rounding), four-stage
  quote freshness with a bounded `max_requotes`, corrected C4 (AMM leg fields nullable, baseline
  mandatory), and the withdrawal of "provably optimal" in favour of a tested concavity
  precondition plus exhaustive bounded verification.
- **`ADR-0008` revised again (REVISED 3)** — **R3-05/R3-06**. C1 and C3 are now **conditional**:
  the baseline gates every route and the AMM is a counterparty of last resort only when E1–E8 hold.
  New §2.1 carries the canonical prerequisite list by reference and states there is **no AMM
  fallback for an inexecutable market**; new §2.1.1 defines a four-state baseline gate and states
  that an intent can be **accepted but not routed**. §8 split into market-level and per-quote gates
  with the canonical reason codes.
- **`ADR-0004` rewritten (REVISED 2)** after falsification. The original claim that an MM could
  fund the trader's pm-AMM swap is **false**: `swap.rs` enforces
  `user_collateral.owner == user_yes.owner == user_no.owner == signer.key()`, and the shipped SDK
  builder derives all three from `p.signer`. Correct design: MM signs its own SPL transfer in the
  same transaction as the trader's swap. Added D1–D4 directions × C-A/C-B/C-C compositions, the
  full 8-account ATA table, the composed `min_out` rule, and T1–T22 test matrix.
- **`ADR-0004` revised again (REVISED 3)** — **R3-05/R3-06**. §4 C-A was "the default and
  always-available path"; it is now conditional on E1–E8 with the canonical list cited, and states
  AMM-only is **currently unselectable**. §6.3 no longer labels C-A "exact" while §11 says `E_amm`
  cannot be computed. New §13.1 tabulates what OQ-1 blocks and what the system does while it is
  open.
- **`ADR-0006` rewritten (REVISED 2)** from a narrow disclosure into a **complete per-field
  sensitive-data inventory** across 15 tables and 6 external artifacts — classification, readers,
  encryption status, disclosure point, retention and deletion, per field.
- **`ADR-0006` revised again (REVISED 3)** — **R3-01…R3-04**. New §2.3.1 is a normative
  participating-vs-non-participating disclosure table; new §2.4 lists explicit non-protections
  (including the operator). §3.2.1 explains the `owner_wallet` purge and its limits. §3.5.1 is
  restated against the **real** execution enum (`FAILED` + `NOT_BUILT`, not a `REJECTED` state that
  does not exist). §5.1/§5.1.1 split the salt into `intent_commitments` with an authorization
  surface and three independent enforcement mechanisms. §5.2 retention schedule rewritten with
  per-row evidence.
- **`08_PRIVACY_MODEL.md`** corrected: `min_out_raw` removed from the MM quote payload (the MM
  never receives it, so it cannot sign it); the commitment now **includes a 32-byte salt**; the
  formal guarantee replaced with the honest statement that derived amounts are plaintext at rest;
  and a §7.1 table listing exactly where plaintext actually lives.
- **`08_PRIVACY_MODEL.md` revised again (REVISED 3)** — **R3-01/02/04**. §1/§2/§3 rewritten around
  what a **participating** MM actually receives (market, direction, RFQ size). New §8, §8.1 (the
  three — and only three — ways the wallet becomes visible) and §8.2 (a forbidden-claims table).
  §4.3 corrects the salt's location; §10 corrects the retention table and states that
  `owner_wallet` purge is not anonymisation. §9 gains tests 15–22.
- **`11_SYSTEM_ARCHITECTURE.md`** revised: "pm-AMM is in every settlement" removed; "router blends
  AMM + MM quotes" corrected to discrete candidate evaluation; the "plaintext is never persisted"
  claim withdrawn; the nonexistent `quoteSwap` SDK helper corrected; retention table aligned with
  `ADR-0006`.
- **`11_SYSTEM_ARCHITECTURE.md` revised again (REVISED 3)** — §3 rows 3/4/7/8, §5 flow steps 2/3/4/7,
  §5.1 gains an "Available today?" column (**all three compositions: No**), §6 gains
  baseline/market/salt failure rows, §7.1 states the three privacy limits, §9 rewrites the retention
  table (salt permanent; `owner_wallet` purged; non-confirmed `plan_json` purged).
- **`13_DATABASE_DESIGN.md` rewritten (REVISED 2)** — 17 → 22 tables. `trading_intents` split into
  `intents` + `intent_secrets`; added `market_state_snapshots`, `state_transitions`,
  `receipt_verifications`, `routing_decision_legs`; versioned immutable quotes; execution
  uniqueness by partial unique index; transition triggers; positive-amount/version/expiry coverage.
- **`13_DATABASE_DESIGN.md` rewritten again (REVISED 3)** — 22 → **23 tables**. The salt moved out of
  `intent_secrets` into `intent_commitments`; `owner_wallet` made purgeable; `rfq_sessions` gained
  explicit baseline state; `executions` gained `tx_state`; the retention job became executable SQL
  with a real role; append-only became triggers rather than grants. New sections §2.4.1, §2.5.1–4,
  §2.7.1–3, §2.10.1–4, §2.11.1, §2.14.1–2.
- **`22_P2_REVIEW_PACKAGE.md` rewritten (REVISED 2)** — nine structural corrections and P2-Q1…P2-Q6.
- **`22_P2_REVIEW_PACKAGE.md` revised again (REVISED 3)** — counts corrected to
  22/23/23/99/7/6/79/15; §3.6.1–§3.6.6 document the salt split, the three enforcement mechanisms,
  the executable job and the `owner_wallet` purge; §3.7.1 documents `tx_state`; §4.1–§4.1.2 document
  the baseline columns and state plainly that **no route is produced today**; §7 gains P2-Q7…P2-Q9;
  §9 lists what approval does **not** authorise.
- **`02_TECHNICAL_DEBT.md`** — PD-5 corrected (the cited `marketState()` helper does not exist);
  TD-10 corrected (plaintext is pre-settlement, not only settled); TD-12…TD-17 added.
- **`06_PRODUCT_REQUIREMENTS.md`** §2.1 no longer claims the AMM is in every execution.
- **`06_PRODUCT_REQUIREMENTS.md` revised again (REVISED 3)** — §2.1 rewritten around conditional
  AMM availability, participating-MM disclosure, operator disclosure, fail-closed behaviour and
  "accepted but not routed". MODULE D D1/D3, E7, F3 and G1 corrected; N9 marked NOT PROVEN.
- **`07_THREAT_MODEL.md`** — T-01 rewritten; T-01b, T-05b, T-05c added; T-02, T-04, T-10 corrected.
- **`09_TRUST_ASSUMPTIONS.md`** — §5 user-facing wording rewritten with a forbidden-UI-statement
  table; T-16 corrected; **T-17** (salt exfiltration / permanence) added.
- **`23_SPONSOR_REQUIREMENTS.md`** — §4 table corrected (C1/C3 conditional; devnet not
  demonstrated); new §4.1 states the uncomfortable part (design vs. running system); §5 extended.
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
  **Revision 3 recounted again: 105 rows — 74 closed, 11 closed-as-design, 16 closed-as-correction
  with the capability gap escalated to OQ-1, 2 withdrawals, 2 re-confirmed.** The count changed
  during revision 3 because the cross-reference sweep added the ten X.9–X.18 rows after the first
  passage; `24_TRACEABILITY_MATRIX.md` §7 is the authoritative derivation and the two must agree.

#### Revision 3 fixes (cross-document consistency review)

- **R3-02 — the commitment salt would have been destroyed 90 days after every trade.** It lived in
  `intent_secrets`, the row the retention job `DELETE`s when an intent has been terminal for 90
  days. Historical receipt verification needs the salt forever, so the design would have failed
  silently and irreversibly — and only after the first trade aged out, long past review. **One row
  cannot have two retention rules.** The salt moved to `intent_commitments`
  (`ON DELETE RESTRICT`, no delete path, append-only trigger). Excluding the row from the deletion
  `WHERE` was considered and **explicitly rejected**: a rule that says "delete everything except
  this one row" is a rule a future edit silently breaks, with nothing to catch it. Three independent
  mechanisms replace it, each separately asserted.
- **R3-03 — the schema could not represent "the transaction was never built".**
  `unsigned_tx_b64` was a bare nullable column that had to mean _not built yet_, _built and
  stored_, or _built and purged_. An auditor could not tell a lawful purge from a failed build, and
  `ADR-0006`'s retention rule was unimplementable against it. Added `executions.tx_state`
  (`NOT_BUILT`/`BUILT`/`PURGED`) + `plan_purged_at` with three mutually-exclusive `CHECK`s and an
  exhaustive 24-cell `(state, tx_state)` matrix. **No execution state was added:** `ADR-0006` had
  named `state = 'REJECTED'`, which is not in the enum; the intended case is `FAILED` + `NOT_BUILT`.
  A state is a lifecycle position needing justified transitions; `tx_state` is a property of one
  artifact.
- **R3-03 (follow-on) — the `tx_state` constraint was written as a deny-list.** "Signed states may
  not be `NOT_BUILT`" left `EXPIRED` + `NOT_BUILT` permitted, a pair with no meaning. Rewritten as
  an allow-list (`NOT_BUILT` only in `BUILDING`/`FAILED`), found by enumerating all 24 pairs rather
  than testing the ones that came to mind.
- **R3-04 — `intents.owner_wallet` was claimed purged and was not.** The column was `NOT NULL` and
  no statement purged it, though `ADR-0006` said it went with the intent mirror. Made nullable with
  a `wallet_purged_at` marker and two paired `CHECK`s. The purge removes only the intent→wallet
  **join**; `owner_user_id`, `wallet_links.address` and `auth_nonces.wallet` survive. **This is not
  anonymisation and no document may call it that.**
- **R3-05 — the AMM baseline was asserted unconditionally while being uncomputable.** `11` and
  `ADR-0008` C1 treated it as a fact; `ADR-0004` §11 said `E_amm` cannot be computed. Both cannot
  hold. The baseline is now an explicit four-state field on `rfq_sessions` with a typed reason, and
  the router fails closed with `AMM_BASELINE_REQUIRED` when it is absent. `estimateSwapOutput` is
  **not** a permitted substitute — it is `number`-typed, documented "client-side, for preview", and
  does not model accrual, so it can be wrong by more than the trader's slippage tolerance.
- **R3-06 — AMM availability was unconditional.** AMM eligibility has eight prerequisites and they
  were spread across three documents that disagreed. They now have one canonical home
  (`13_DATABASE_DESIGN.md` §2.7.2, E1–E8) and every other document references it. **E7 (an exact
  quote primitive) is not satisfied today**, so AMM-only is unselectable for every market, and the
  product must not promise an AMM fallback for a market that is not executable.
- **R3-01 — the privacy statement was false for participating market makers.** Statements implied
  size was withheld from "market makers"; a participating MM must receive the market, direction and
  **RFQ size** to quote at all. Only non-participating MMs are blind. Statements also implied
  protection from the operator. New §2.3.1 in `ADR-0006` is a normative disclosure table; new §2.4
  lists explicit non-protections; `08_PRIVACY_MODEL.md` §8.1 enumerates the three — and only three
  — ways the wallet becomes visible.
- **Check B — retention was prose, not code.** A retention policy is not complete because a document
  describes it. The job is now executable SQL inside `-- RETENTION_JOB_BEGIN/END`, executed
  verbatim by the validator against an aged terminal fixture, with a real `shroudx_retention` role
  whose column-level grants are asserted by `has_column_privilege` and whose lack of access to
  permanent tables is asserted too.
- **Check C — append-only was enforced by grants, not by the database.** Grants are defined in the
  same document as the tables: one edit and the guarantee is gone with nothing to catch it.
  `reject_mutation()` `BEFORE UPDATE OR DELETE` triggers now enforce append-only at row level on
  `receipts`, `receipt_verifications` and `intent_commitments`.
- **A negative control scored a crash as a pass.** N-09 originally reported
  `exit=3221226505` (`0xC0000409`, the libuv teardown assertion) rather than a clean `1`: the
  mutant removes `tx_state`, so the aged-retention fixture's `INSERT` threw out of
  `runAssertions()` uncaught and the throw escaped into PGlite's teardown. The harness saw a
  non-zero exit and printed `PASS` — a crash being counted as a detected invariant. The early-exit
  path already used `await db.close()` + `process.exitCode`, but that covered only the block-parse
  failure path, not an escaped exception. `runAssertions()` is now wrapped and converts an escaped
  exception into an assertion failure with `exitCode = 1`.
- **Assertion citations were numbers, and the numbers rotted.** Revision 2 cited "assertions 16, 17,
  18 and 24"; those shifted as assertions were added, so the citations still resolved — to
  _different_ assertions. Every citation in `22`, `24`, `26` and `TESTING_STATUS.md` now uses the
  **printed assertion label**, which cannot drift because it is part of the assertion's own message.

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
- **(revision 3)** The claim that "size is withheld from market makers" (W-019) — true only of
  non-participating MMs.
- **(revision 3)** The claim that "every intent is priced against the AMM" (W-017) and "the AMM is
  always executable as counterparty of last resort" (W-018) — both conditional on E1–E8.
- **(revision 3)** The claim that the commitment salt is retained permanently **in
  `intent_secrets`** (W-013) — the location made permanence impossible.
- **(revision 3)** The claim that `intents.owner_wallet` is purged with the intent mirror (W-014).
- **(revision 3)** The retention case for `state = 'REJECTED'` (W-015) — that state does not exist.

### Known issues / not done

- ~~No git repository~~ **RESOLVED.** Git initialised with a linear history on `main`; a fresh clone
  of `HEAD` passes `pnpm run verify` end to end. Remaining gap: no remote, so GitHub Actions has
  never run. **(B4)**
- **ADR-0004 and ADR-0008 are unapproved.** No settlement or routing code may be written. (B1, B2)
- **P2 database schema is unapproved.** No DDL, no migrations, no `drizzle/0000_init.sql`. (B3)
- **No exact AMM quote primitive exists** (OQ-1). `@pm-amm/sdk` 0.2.0 ships only
  `estimateSwapOutput`, typed `number` and documented "client-side, for preview". This blocks the
  AMM leg, the baseline (C1) and the split optimizer. **(B7)** — and because no baseline can exist,
  **no route of any kind can be produced**, including MM-only. An intent can be accepted but not
  routed. **(B9)**
- **No application tests exist for the revision-3 invariants.** The schema refuses invalid states;
  nothing proves the application never attempts them. Tests 15–22 are specified and unwritten.
  **(B9)**
- **The retention job is not implemented.** The SQL is proven against the DDL; there is no
  scheduler, no TypeScript job, and no evidence it reaches backups or replicas. **(B10)**
- **Devnet RPC faucet is closed** (HTTP 410); funded two-wallet tests are blocked. (TD-11)
- **No devnet transaction has been confirmed.** No signature is claimed anywhere. **No E4 evidence
  exists.**
- **CI has never run.** The workflow exists but is unproven on GitHub. The command sequence it runs
  has been proven on a fresh clone of revision 2 (exit 0) and on the revision-3 working tree
  (exit 0).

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
| 0004 | Settlement composition                                                          | **REVISED 3 — NOT APPROVED** |
| 0005 | Privacy construction (XChaCha20-Poly1305 + HKDF + Ed25519; ZK/TEE/FHE rejected) | ADOPTED (pending review)     |
| 0006 | Sensitive-data inventory and lifecycle                                          | **REVISED 3 — NOT APPROVED** |
| 0007 | MM authentication (hashed API key + Ed25519 per request)                        | ADOPTED (pending review)     |
| 0008 | Execution routing                                                               | **REVISED 3 — NOT APPROVED** |
| 0009 | In-process jobs, no broker in v1                                                | ADOPTED (pending review)     |

**Revision 3 did not change any status.** No ADR moved toward approval, no open question closed,
and no evidence tier was promoted. Six findings were corrected and the schema layer gained 24
assertions and 6 negative controls; that is more testing of the design, not more of the system.
