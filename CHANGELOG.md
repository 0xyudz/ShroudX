# CHANGELOG

All notable changes to SHROUDX. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow [SemVer](https://semver.org/). This project is pre-release (`0.0.0`) and has no
deployed release.

**Current revision: 6.1** (2026-12-07) — **independent audit**. Revision 6.1 is a read-only audit of
Revision 6 plus bounded documentation corrections. It re-derived every central claim from source, spec text
and live execution instead of trusting Revision 6's reports; it corrected **eight** documentation defects
(D-1 … D-8) only where a statement was objectively demonstrable as wrong, preserving the original wording in
every case. D-1 alone spans 12 occurrences across 7 files. **It approved nothing, closed no open question, promoted no evidence tier, and changed no
application source, config, schema, fixture or formula.** Five findings Revision 6 did not report are
escalated to human review rather than repaired, because repairing them changes a security argument or a
gate's behaviour. Status: `AUDITED — PENDING HUMAN REVIEW`. See `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md`.

**Revision 6** (2026-12-07) — bounded implementation revision. **Revision 6 added real code
for the first time since Phase 1**: a commitment library (`packages/crypto`) and a bit-exact AMM quote
engine (`packages/predict-adapter/src/amm`), plus a real-PostgreSQL verification path. It also wired
every CI gate and repaired the commitment gate. **Nothing was approved; no open question was closed; no
transaction was submitted; CI passed on the final SHA (`95fbbfe`, run 47655761136).** See
`docs/34`–`docs/38`.

> **Revision 6.1 correction (audit).** This line previously named `a51f7a0` / run 47654303290 as "the
> final SHA". Both that commit and that run are genuinely green, but `a51f7a0` is not the final
> Revision 6 commit: `95fbbfe` (`docs: record the observed CI result on the Revision 6 final SHA`) is a
> descendant of it and was the tip of `main` at audit time, with its own green run 47655761136. The
> misattribution originated in `95fbbfe` itself, which recorded the _previous_ run while being the
> final SHA. See `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md` §6 (D-1).

**Previous revision: 5** (2026-12-06) — independent technical validation against the real PREDICT
pm-AMM program, a PostgreSQL runtime and the CI harness (Workstreams A–E). **Revision 5 added no
application code and changed no gate.** It added five reports (`docs/29`–`docs/33`) and corrected six
documents: the upgrade authorities (`00`, `04`, `05`), the commitment erratum (`08`), OQ-1/OQ-12
(`25`), and D-041…D-043 / W-024 / DF-013 (`26`). **Nothing was approved; no open question was closed;
no transaction was submitted.** See `docs/33_REVISION_5_REPORT.md`.

**Previous revision: 4** (2026-12-06) — response to a ten-finding review (R4-01…R4-10). Entries
below are labelled by the revision that introduced them; revisions 1–3 are retained verbatim so the
correction history stays auditable. **Revision 4 added no application code.** The changes are DDL,
validator assertions, negative controls, banned-claim rules, and corrections to claims that were
not true. See `docs/28_REVISION_4_REPORT.md`.

---

## [Unreleased]

### Revision 6.1 — independent audit (2026-12-07)

**Added**

- `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md` — the read-only audit of Revision 6. Four workstreams
  re-derived rather than re-read: the §4.3.5 golden vector recomputed from the specification text with
  `node:crypto` only (all four digests and all three superseded fixtures reproduce exactly); the pinned
  upstream `sparkfun-labs/pm-amm@d5b407b6…` sources hashed and compared byte for byte; all **4098** LUT
  values compared by IEEE-754 bit pattern (**0 diffs**); and the real-PostgreSQL gate re-run three times
  (**20/20** on every run) plus independent concurrency probes against the shipped DDL. Status
  `AUDITED — PENDING HUMAN REVIEW`.

**Corrected (documentation only — D-1 … D-8)**

- **D-1** the CI final-SHA misattribution (`a51f7a0`/run 47654303290 → `95fbbfe`/run 47655761136) in
  `CHANGELOG.md`, `docs/README.md`, `SECURITY_STATUS.md`, `TESTING_STATUS.md`,
  `docs/24_TRACEABILITY_MATRIX.md`, `docs/36`, `IMPLEMENTATION_STATUS.md`. Both runs are green; the
  citation was wrong, and the error originated in `95fbbfe` itself.
- **D-2** `docs/34` attributed AEAD/Ed25519 to TD-20; the debt is **TD-24**.
- **D-3** TD-20's title claimed the DDL had "only ever run against PGlite" — false since Revision 6.
- **D-4** `real-postgres` was described as "2 steps"; it has **3 named steps**.
- **D-5 / D-6 / D-7** `docs/26` §5 still described Revision 5 status ("no server exists", "port not
  written", "Revision 5 has not changed…").
- **D-8** the banned-claim gate's file count (53 → **54**, because `docs/39` is itself scanned).

**Escalated to human review, NOT corrected**

Five findings that Revision 6 did not report. Each needs a reviewed decision because each changes a
security argument or a gate's behaviour: the inner `amount_commitment` is **unsalted** though **six
statements across four documents** call it salted (a salt-free recovery of the golden vector's amounts was
demonstrated in **148 ms**); "exactly one writer commits" is **not** schema-enforced (two writers to
`RFQ_OPEN` both commit, and the gate passes only when the loser times out); `receipts_append_only` is
existence-checked but **never fired**; the AMM port has **no `i128`/`u64` range guard** where Rust `fixed`
traps; and the independent verifier **accepts malformed input** that production rejects.

**Not done**

- No AEAD, no Ed25519 (TD-24). No router, RFQ orchestration, settlement, wallet signing, transaction
  submission or deployment. No `E2`/`E3`/`E4` evidence. **CI passed on the final SHA** (`95fbbfe`, run
  47655761136, both jobs `success`). (Corrected in Revision 6.1: this previously cited `a51f7a0` / run
  47654303290, which is the parent commit's green run, not the final SHA's — `docs/39` §6 D-1.)
- Revision 6.1 **approved no ADR, closed no open question** (OQ-1 and OQ-12 remain open), **promoted no
  evidence tier**, and **changed no code, config, schema, fixture or formula**.

### Revision 6 — bounded implementation (2026-12-07)

**Added**

- `packages/crypto/src/commitment.ts` — the two-level intent commitment: explicit byte assembly,
  `0x00` separators, branded 32-byte salt, `deriveCommitment`, `verifyCommitment` (constant-time
  compare), `normalizeMmAllowlist`. **48 tests.**
- `packages/crypto/src/independent-verifier.ts` — the same three digests re-implemented with **only**
  `node:crypto`, so a systematic error in the production module is detectable.
- `packages/predict-adapter/src/amm/` — a bit-exact TypeScript port of the PREDICT pm-AMM math:
  `fixed.ts` (`I80F48`), `math.ts` (erf/CDF/quantile/exp/sqrt/ln), `lut-data.ts` (two 2049-entry
  tables), `swap.ts` (six directions, both solvers), `accrual.ts`, `quote.ts` (`quoteAmmSwap`).
  **237 tests**, **1314 quote vectors + 8 rejection cases + 28 LUT + 20 arithmetic probes**, all
  bit-exact against native execution of `sparkfun-labs/pm-amm@d5b407b6…`.
- `packages/predict-adapter/src/amm/__fixtures__/` — the reference vectors, carrying their own
  provenance block. **No expected value was produced by the implementation under test.**
- `scripts/verify-real-postgres.mjs` — **20 assertions** against a real **PostgreSQL 19.0** server:
  DDL application, append-only triggers, role privileges (with a positive control), the 32-byte salt
  `CHECK`, concurrent-writer serialisation, and `jsonb` key reordering.
- `scripts/verify-real-postgres.negtest.mjs` — **5/5** controls, including a baseline-must-pass.
- `scripts/verify-commitment.negtest.mjs` (**11/11**), `scripts/verify-commitment-gate.negtest.mjs`
  (**6/6** plus an R5-blindness reproduction), `scripts/verify-quote-engine.negtest.mjs` (**18/18**),
  `scripts/check-index-eol.negtest.mjs` (**5/5**).
- `docs/34`–`docs/38` — canonicalization repair, salt lifecycle, CI enforcement, quote engine, and the
  real-PostgreSQL record.

**Changed**

- `scripts/validate-schema.mjs` — the R4-02 block now computes **both** inner digests from their own
  preimages instead of using hardcoded constants, asserts all four outer/inner separator combinations
  are pairwise distinct, and guards digest lengths. **124/124** (was 119 in R5).
- `scripts/check-index-eol.mjs` — rewritten to enumerate `git ls-files` and fail closed on an empty
  eligible set. The previous version read `git diff --cached` and was vacuous in CI (R5-E-02).
- `package.json` — `verify:quote:negtest`, `verify:pg`, `verify:pg:negtest` added; the `verify` chain
  grew from **13 to 17 gates**.
- `.github/workflows/ci.yml` — **19 named steps** plus a separate `real-postgres` job with a
  `postgres:16` service container.
- `docs/08_PRIVACY_MODEL.md` §4.3.5 — the golden vector now carries the formula-consistent values
  (`7d2e74d9…` / `f0cb2e70…` / `fc40892a…`), with the superseded `0x7c`-era values retained as a
  **labelled historical regression fixture** and `d9218c85…` recorded as a **mixed** artifact.
- `docs/02_TECHNICAL_DEBT.md` — **TD-24 added** (no AEAD, no Ed25519); TD-21, TD-22 and TD-23 narrowed
  without being closed.
- ADR-0002, ADR-0003, ADR-0005, ADR-0006 — revision notes; **ADR-0005's "Implemented in
  `packages/crypto`" was false and is corrected** (the AEAD envelope does not exist).
- `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `SECURITY_STATUS.md`, `docs/24`, `docs/25`,
  `docs/26` — revision 6 records. A stale claim that "no remote is configured" was corrected: `origin`
  is configured and revisions are pushed.

**Decisions**

- **D-044 — `PROPOSED — PENDING REVIEW`.** The formula is authoritative: every preimage boundary uses
  `0x00`. This changes a normative contract, so it is **not** adopted. **OQ-12 remains open.**
- **OQ-1 remains open.** The engine matches the pinned **source**, not the deployed BPF; devnet
  (`f8c52a12…`) and mainnet (`5507fbf8…`) run different bytecode and neither was compared.

**Fixed**

- The R4-02 gate's blindness to the inner commitment formula (R5-D-03).
- The vacuous EOL gate (R5-E-02).
- **Two defects in Revision 6's own new gate** (R6-SELF-01): a privilege assertion that passed
  vacuously when a cluster-global `CREATE ROLE` abort took all 18 GRANTs with it, and a salt `CHECK`
  whose deletion was undetected. Both found by negative controls.
- The quote engine's entry point was renamed to `quoteAmmSwap`, because its original name collided with
  the `PredictPort` contract method that B-05 bans in prose and that is still unimplemented.
- The AMM barrel's evidence count, which said "300 reference vectors" (actual: 1314 + 8 + 28 + 20).

### Revision 5 — independent validation (2026-12-06)

**Added**

- `docs/29_AMM_QUOTE_FEASIBILITY.md` — Workstream A: exact swap algorithm, a from-scratch JS
  `BigInt` port bit-exact against the verbatim Rust on **40/40** vectors across all six directions,
  Approaches B/C rejected, and OQ-1's status (**resolved in principle, not closed**).
- `docs/30_SETTLEMENT_FEASIBILITY.md` — Workstream B: 12-account `swap` graph, one signer, three
  signer-owned ATAs, two-signer message compiled (`E2`, 703 bytes), delegate path, `E3`/`E4` block.
- `docs/31_COMMITMENT_AND_PRIVACY_VERIFICATION.md` — Workstream D: **R5-D-01** (golden vector
  contradicts formula), **R5-D-02** (salt matrix is prose), **R5-D-03** (gate blind to inner digests).
- `docs/32_CI_AND_EVIDENCE_AUDIT.md` — Workstream E: gate inventory, observed fail-closed proofs,
  **R5-E-01** (three gates unwired), **R5-E-02** (`verify:eol` vacuous in CI).
- `docs/33_REVISION_5_REPORT.md` — the aggregate report, including Workstream C (`BLOCKED`).
- `docs/26_DECISION_LOG.md` — **D-041…D-043**, **W-024**, **DF-013**, process rule 10, §5 approval state.
- `docs/25_OPEN_QUESTIONS.md` — **OQ-12** added; OQ-1 status recorded.

**Changed**

- `docs/00_REPOSITORY_AUDIT.md`, `docs/04_SECURITY_FINDINGS.md`,
  `docs/05_INTEGRATION_VERIFICATION_PM_AMM.md` — **R5-DOC-01**: the recorded upgrade authorities were
  fixture constants. Corrected to the chain-read values (devnet `ETGKSFc7…`, mainnet `2TBg1fas…`).
  `05` also records **R5-OBS-01** (devnet market-count drift, an observation).
- `docs/08_PRIVACY_MODEL.md` — an R5-D-01 erratum under §4.3.5. **The formula and constants were not
  changed**; choosing which side to correct is OQ-12.
- `docs/02_TECHNICAL_DEBT.md` — TD-21 (no production AMM port), TD-22 (PostgreSQL never exercised),
  TD-23 (R5 evidence not in CI); PD-5's overstatement figure replaced with measured values.
- `docs/adr/ADR-0002`, `ADR-0004`, `ADR-0006` — Revision 5 notes; **all remain `ADOPTED (pending review)`**.

**Fixed / withdrawn**

- **W-024** — "the R4-02 golden vector reproduces from §4.3.1" is withdrawn as false.

**Not changed**

- No source code, no gate, no ADR status, no open-question closure. **Nothing is `APPROVED`.** No
  transaction was submitted or confirmed (`E4` does not exist).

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
  against PGlite in document order, then asserts invariants behaviourally. **Revision 4: 23 blocks,
  26 tables, 30 FKs, 112 checks, 6 partial unique indexes, 13 triggers, 119 assertions.**
- **`scripts/validate-schema.negtest.mjs`** — **revision 4: 31 controls** (N-01…N-30 plus a
  control-of-controls), each removing one review-mandated guarantee from a `.scratch/` copy. Each
  must fail **for the right reason**: the harness rejects a parse failure as a pass and prints the
  assertion that broke. A gate that has never been observed to fail is not evidence.
- **`docs/24_TRACEABILITY_MATRIX.md`** — every review finding mapped to the document that resolves
  it, with an evidence tier per row. **Revision 4: 115 rows** (78 closed, 13 design, 19 correction,
  2 withdrawal, 2 re-confirmed, **1 open** — R4-08), with the `T1`–`T3` off-chain scale kept separate
  from the `E0`–`E4` on-chain scale.
- **`docs/27_REVISION_3_REPORT.md`** — the review-response narrative. For each of the six findings
  (R3-01…R3-06) and four check areas (A–D): what was wrong, which document says what now, the
  decision, the test that would prove it, the evidence that exists **today**, and what is still
  unresolved. Every row that has no test says so. §6 is a ten-item honest gap list, §7 a ten-item
  non-claim list, §8 a reviewer's checklist.
- **`docs/28_REVISION_4_REPORT.md`** — the same structure for the ten R4 findings, plus the
  reproduction step for each: the finding was re-derived from the revision-3 files rather than
  taken from a summary, and §1 records what was actually observed.
- **`docs/25_OPEN_QUESTIONS.md`** — OQ-1…OQ-11 and P2-Q1…P2-Q10, each with the evidence required to
  close it and what is blocked while it stays open.
- **`docs/26_DECISION_LOG.md`** — D-001…D-040, W-001…W-023 (withdrawn claims), DF-001…DF-012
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
- **(revision 4)** **`docs/28_REVISION_4_REPORT.md`** — the review-response narrative for the ten
  R4 findings: what was observed in the revision-3 tree, what changed, the evidence that exists
  today with exact commands and exit codes, what is still unresolved, and a reviewer checklist.
- **(revision 4)** **`intent_commitments` extended** — `commitment_version`, `public_terms` (jsonb),
  `amount_commitment`, `mm_allowlist_hash`. The raw amount fields are **not** retained; the two inner
  digests let the commitment be recomputed after the retention job has purged the intent mirrors.
  All three hex fields are `CHECK (~ '^[0-9a-f]{64}$')`, and shape/identity/equality `CHECK`s bind
  `public_terms` to the columns so the retained copy cannot disagree with what was published.
- **(revision 4)** **`domain_events_archive`, `audit_events_archive`, `retention_watermarks`** — the
  tables the retention job's archive-then-delete (R9) actually needs. Archive tables are append-only
  by trigger; the watermark advances with `GREATEST` so a re-run cannot move it backwards.
- **(revision 4)** **`quotes` fill-contract `CHECK`s** — `ALL_OR_NOTHING` requires
  `min_fill_in_raw = max_in_raw`; `PARTIAL_LINEAR` requires
  `out_amount_raw = floor(max_in_raw × price_num / price_den)`; `in_amount_raw` must lie inside
  `[min_fill_in_raw, max_in_raw]`. A prorated fill outside the signed terms is now refused by the
  database rather than by the router's good behaviour.
- **(revision 4)** **Composite keys and foreign keys binding the settlement graph** — `quotes
UNIQUE (id, rfq_id, mm_id)`, `rfq_sessions UNIQUE (id, intent_id)`, `routing_decisions.rfq_id` +
  `UNIQUE (id, intent_id)` + `UNIQUE (id, rfq_id)`, `routing_decision_legs` gaining
  `intent_id`/`rfq_id`/`mm_id` + `UNIQUE (decision_id, quote_id)`, and the matching composite FKs.
  An execution can no longer reference a decision from a different intent, and a leg can no longer
  reference a quote from a different RFQ.
- **(revision 4)** **Four new triggers**: `executions_block_after_success` (no new attempt after a
  `CONFIRMED` settlement), `executions_quote_selected` (a leg's quote must be `SELECTED`),
  `executions_identity_immutable` (no rebinding of a historical execution), `quotes_terms_immutable`
  (the mutable set is exactly `{state, superseded_by, rejection_code, verified_at}`), plus
  `routing_leg_quote_selected`. **`quotes_terms_immutable` was claimed in prose in revision 3 and did
  not exist** — the claim is now true.
- **(revision 4)** **`executions_one_blocking_per_intent`** replaces the two prior partial unique
  indexes. One index over all six blocking states is the guarantee; the second index let a `FAILED`
  row sit beside a `CONFIRMED` one, so a second attempt could exist after a successful settlement.
- **(revision 4)** **`08_PRIVACY_MODEL.md` §4.3.1–§4.3.8** — the single authoritative commitment
  definition: exact eight-key ordered preimage, byte encoding, 32-byte salt, domain separation,
  two-level construction, and a **golden test vector** reproduced by the validator.
- **(revision 4)** **`OQ-10`** (E1–E12 completeness), **`OQ-11`** (rent figure), **`P2-Q10`** (MM
  inventory reservation) in `25_OPEN_QUESTIONS.md`; **`DF-011`/`DF-012`** in the decision log;
  **`TD-18`** (uncontrolled analytics snapshots), **`TD-19`** (E1–E12 source-inspected only),
  **`TD-20`** (no production migration file).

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
- **(revision 4)** **`13_DATABASE_DESIGN.md` revised again (REVISED 4)** — 23 → **26 tables**
  (the two archive tables and the watermark table), 23 → **30 foreign keys**, 99 → **112 check
  constraints**, 7 → **6 partial unique indexes** (`executions_one_unresolved_per_intent` and
  `executions_one_confirmed_per_intent` merged into one `executions_one_blocking_per_intent`, which
  is strictly stronger), 6 → **13
  triggers**. `intent_commitments` extended; `quotes` fill contract enforced; the settlement graph
  bound by composite keys; `executions` gains the blocking index, the after-success trigger and the
  identity-immutability trigger; §2.10.6 added (which states block a new attempt); R8 rewritten to
  retain any RFQ referenced by settlement evidence; R9 rewritten as archive-then-delete with a
  per-row archive guard and a monotonic watermark; §2.7.2 extended from E1–E8 to **E1–E12**;
  §2.5.3 gains the retained-preimage inventory.
- **(revision 4)** **`08_PRIVACY_MODEL.md` §4.3 rewritten** — five documents paraphrased the
  commitment differently and the `ADR-0006` form covered the two fields retention destroys, so
  post-retention verification was impossible as specified. §4.3.1 is now the one authoritative
  definition; §4.3.7 is a nine-row salt reader table that replaces the withdrawn slogan: the salt is
  not "never leaving the platform" — it is returned to the owning trader and the audited service role,
  and never on-chain, never in a receipt, never MM-facing.
- **(revision 4)** **`ADR-0006` revised again (REVISED 4)** — §5.1.1 salt policy corrected (R4-06);
  §7.2 two-level construction, formula no longer restated (R4-02); §3.2.1 five operations
  distinguished + surviving-linkage + backup/WAL/replica/restoration tables (R4-10); §3.7.1–§3.7.2
  four provenance classes and a 15-row field table (R4-07).
- **(revision 4)** **`ADR-0008` revised again (REVISED 4)** — §2.1 E1–E12; **new §2.1.2** account
  graph (12-account `swap` IDL, ownership/debit table, existence-vs-creation-vs-payer-vs-rent
  table); **new §2.1.3** prerequisite→instruction mapping; §4.3.1–§4.3.4 R4-09 enforcement, exact
  integer arithmetic and seven normative boundary vectors; §8 gates extended to E1–E12.
- **(revision 4)** **`ADR-0004` revised again (REVISED 4)** — §7 ATA table corrected: **three** trader
  ATAs, 6,117,840 lamports max, charged only for ATAs actually missing; `creator_usdc` conditional on
  the trader being the market creator.
- **(revision 4)** **`14_API_SPECIFICATION.md` revised (REVISED 4)** — §2 gains eight typed error
  codes; §3.12 a per-field `provenance` map; §3.14 the verification kit with the salt wording
  corrected; §4 quote submission rules with `inAmountRaw`/`outAmountRaw` restored and the arithmetic
  spec; §8 contract tests 9–11.
- **(revision 4)** **`05_INTEGRATION_VERIFICATION_PM_AMM.md`** — new §2.3.2, a 12-row account-level
  verification table from the canonical IDL and `buildSwap`, labelled `T1` with the missing devnet
  matrix stated.
- **(revision 4)** **`24_TRACEABILITY_MATRIX.md` revised (REVISED 4)** — §4.1 with all ten R4 rows;
  §7 recounted 105 → **115** with a new `Open` bucket because **R4-08 is genuinely open**; §8 the
  revision-4 file table.
- **(revision 4)** **`26_DECISION_LOG.md` revised (REVISED 4)** — D-036…D-040, W-020…W-023,
  DF-011/DF-012, process rule 9 ("a claim that X never happens must name the mechanism, and the
  mechanism must be in the same tree"). §5 still records **nothing as `APPROVED`**.
- **(revision 4)** **`02_TECHNICAL_DEBT.md` revised (REVISED 3)** — TD-15 narrowed to the two-level
  construction; TD-18/TD-19/TD-20 added. **No debt was paid down in revision 4**; three new debts
  were recorded because the review surfaced limitations previously described as solved.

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
- **(revision 4) R4-01 — retention destroyed settlement evidence.** R8 deleted every aged
  `rfq_sessions` row, and `quotes`, `routing_decision_legs` and `executions` reference it. A
  `SELECTED` quote cited by a routing decision and an execution could not survive the job; the job
  failed on the FK instead of preserving the evidence, so the "delete" either errored or — if the FKs
  were ever loosened — would have taken the audit trail with it. R8 now retains any RFQ referenced by
  a decision, a leg or an execution, and deletes only unreferenced aged sessions.
- **(revision 4) R4-02 — five documents specified the commitment differently, and one form was
  unsatisfiable.** The `ADR-0006` preimage included `in_amount_raw` and `min_out_raw`, which retention
  destroys 90 days after an intent goes terminal — so historical receipt verification was impossible
  as written. `08_PRIVACY_MODEL.md` §4.3.1 is now the single authoritative definition with a golden
  vector, and the two-level construction keeps the published digest from being a direct function of
  the amounts.
- **(revision 4) R4-03 — a second execution could exist beside a successful one.** The two partial
  unique indexes did not block a `FAILED` (or `BUILDING`) row appended after a `CONFIRMED`
  settlement, so a retry could be attempted against an intent that had already settled.
  `executions_one_blocking_per_intent` covers all six blocking states, and
  `executions_block_after_success` closes the remaining path. A retry after a definitive `FAILED`
  stays permitted; `UNKNOWN` blocks until reconciled.
- **(revision 4) R4-04 — R9 was prose, not SQL.** Nothing between `RETENTION_JOB_BEGIN` and
  `RETENTION_JOB_END` archived `domain_events`/`audit_events`, and the documented archive-and-delete
  was described rather than implemented. The archive tables, the watermark table, the
  archive-then-delete statements, the per-row `EXISTS` archive guard and the monotonic watermark are
  now real DDL and real SQL, executed by the validator and proven by N-18…N-20 and N-30.
- **(revision 4) R4-05 — nothing tied an execution to its intent, or a leg to its RFQ.** An execution
  could name a routing decision belonging to another intent; a decision could name another intent's
  RFQ; a leg could cite a quote from a different RFQ; a superseded quote could be bound after the
  fact. Five composite FKs and three binding triggers close these, with positive fixtures beside each
  negative one.
- **(revision 4) R4-09 — the fill contract was prose and an immutability trigger was a fiction.**
  `fill_mode` had no `CHECK` tying it to the amounts, so an all-or-nothing quote could carry a range
  and be prorated with no signed authorization. And §2.8 claimed a `BEFORE UPDATE` immutability
  trigger that **did not exist**. Both are now real; N-26…N-28 prove they are load-bearing.
- **(revision 4) A cross-RFQ assertion passed for the wrong reason.** It was rejected by a `NOT NULL`
  violation before the composite FK was ever reached. Fixed with a dedicated intent and RFQ, plus a
  positive control proving the same decision is accepted when its RFQ matches — without which any
  rejection at all would have satisfied the assertion.
- **(revision 4) Two negative controls were not sensitive to their mutations** (N-28/N-29): the
  fixture never reached the `CHECK`. Fixed by adding a VALID-state quote fixture and four
  `public_terms` binding assertions. **N-23 weakened a foreign key instead of dropping it**, so the
  control "passed" on a parse error — the harness now rejects a block-level parse failure as a pass
  reason.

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
- **(revision 4)** **Withdrawn (W-020): "The commitment salt never leaves the platform"** — false: the
  platform's own `GET /api/v1/intents/:id/commitment` returns it to the owning trader. Both sentences
  were in the tree at once.
- **(revision 4)** **Withdrawn (W-021): "Every field in a receipt is readable from the chain"** — false:
  `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` describe a counterfactual that
  appears in no transaction.
- **(revision 4)** **Withdrawn (W-022): "Purging `owner_wallet` anonymises the trader's history"** —
  false: `owner_user_id`, `wallet_links.address` and `auth_nonces.wallet` all survive, so the
  account→wallet→intent chain is never broken.
- **(revision 4)** **Withdrawn (W-023): "The trader can create both YES and NO ATAs (~0.00204 SOL
  rent each)"** — false: `pm_amm::swap` declares **three** trader ATAs, and "can create" is the wrong
  predicate because the idempotent create is a no-op when the account exists.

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
- **No application tests exist for the revision-4 invariants either.** R4-01…R4-05 and R4-09 are
  database invariants and were answered with 40 schema assertions and 15 negative controls. R4-06,
  R4-07 and R4-10 need _application_ tests (salt-reader authorization, receipt provenance rendering,
  purge behaviour across surviving tables) and **none exists**. A longer list of schema assertions
  does not narrow that gap. **(B9)**
- **The E1–E12 prerequisite list is source-inspected, not executed** (R4-08, OQ-10, OQ-11). It was
  derived from the canonical `swap` IDL and `buildSwap`. A missed prerequisite is invisible until a
  settlement fails for a reason no gate predicted — and because the failure happens inside a composed
  transaction, the trader pays the fee for the failure. The ATA rent figure is derived, not observed
  via `getMinimumBalanceForRentExemption`. **(B11, TD-19)**
- **No production migration file exists.** `13_DATABASE_DESIGN.md` is the source of truth and its SQL
  blocks are executed by the validator against **PGlite**. A Drizzle migration against server
  PostgreSQL is a different artifact and has never been executed. Production-migration verification
  is **outstanding**. **(B12, TD-20)**
- **Analytics/export snapshots are outside the retention and erasure controls** (R4-10, TD-18). Any
  warehouse export, BI replica or log sink copying `intents` re-discloses `owner_wallet` after the
  purge, outside every mechanism documented in `ADR-0006` §3.2.1.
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
| 0004 | Settlement composition                                                          | **REVISED 4 — NOT APPROVED** |
| 0005 | Privacy construction (XChaCha20-Poly1305 + HKDF + Ed25519; ZK/TEE/FHE rejected) | ADOPTED (pending review)     |
| 0006 | Sensitive-data inventory and lifecycle                                          | **REVISED 4 — NOT APPROVED** |
| 0007 | MM authentication (hashed API key + Ed25519 per request)                        | ADOPTED (pending review)     |
| 0008 | Execution routing                                                               | **REVISED 4 — NOT APPROVED** |
| 0009 | In-process jobs, no broker in v1                                                | ADOPTED (pending review)     |

**Revision 4 did not change any status either.** No ADR moved toward approval, no open question was
closed, and no evidence tier was promoted. Ten findings were reproduced and corrected across **33
changed files**; the schema layer gained **41 assertions and 15 negative controls**, and the banned-claim
gate gained 5 rules and 15 fixtures. That is more testing of the design and narrower claims about
what it protects — **not more of the system**. The application layer is exactly as empty as it was,
and **R4-08 is recorded as `Open`** rather than closed, because a corrected document is not a proven
prerequisite list.
