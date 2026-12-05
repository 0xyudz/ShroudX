# 26 — DECISION LOG

**Status:** living record. Append-only. Every architectural decision with its status, its basis, and
— critically — **whether it has been approved by a reviewer**.

**Rule:** no decision is marked `APPROVED` without explicit review. A decision that the team has
adopted internally is `ADOPTED (pending review)`, not `APPROVED`. Conflating the two is how
unreviewed assumptions become unexamined production behaviour.

---

## 0. Status vocabulary

| Status                       | Meaning                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| **APPROVED**                 | Explicitly reviewed and accepted. **Nothing in this repository currently carries this status.** |
| **ADOPTED (pending review)** | Implemented/documented and relied upon, but **not yet reviewed**.                               |
| **PROPOSED**                 | Written down for review; not yet relied upon.                                                   |
| **WITHDRAWN**                | Was asserted, found wrong, removed. Retained here so it cannot return unnoticed.                |
| **REJECTED**                 | Considered and refused, with the reason recorded.                                               |
| **SUPERSEDED**               | Replaced by a later decision.                                                                   |

---

## 1. Decision register

| ID    | Decision                                                                                                                                               | Status                      | Basis                                                                                                                                                          | Evidence tier                                     | Record                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- |
| D-001 | Modular monolith with lint-enforced layer boundaries; Solana access only in `packages/predict-adapter`; crypto only in `packages/crypto`               | ADOPTED (pending review)    | Operational simplicity at this scale; single trust boundary made explicit                                                                                      | E0                                                | `ADR-0001`                                  |
| D-002 | Pin `@solana/web3.js` `~1.99.0`; do not adopt `@solana/kit`                                                                                            | ADOPTED (pending review)    | `@pm-amm/sdk` 0.2.0 is built against web3.js 1.x; kit would require an unshipped adapter                                                                       | E1                                                | `ADR-0002`                                  |
| D-003 | Postgres semantics; PGlite locally (no Docker/PostgreSQL available)                                                                                    | ADOPTED (pending review)    | Environment constraint, verified                                                                                                                               | E1                                                | `ADR-0003`; TD-1                            |
| D-004 | XChaCha20-Poly1305 + HKDF-SHA-256 + SHA-256 + Ed25519 via `@noble/*`                                                                                   | ADOPTED (pending review)    | Standard primitives, no custom cryptography                                                                                                                    | E0                                                | `ADR-0005`                                  |
| D-005 | ZK / TEE / threshold encryption / FHE / MPC rejected for v1                                                                                            | REJECTED (each with reason) | Each would add a trust set or latency without changing the trust model (the backend must decrypt to build the tx)                                              | E0                                                | `ADR-0005`; `08_PRIVACY_MODEL.md` §6        |
| D-006 | Partial plaintext: `outcome`/`side`/`market_id`/`expires_at` plaintext; amount/minOut/slippage encrypted                                               | ADOPTED (pending review)    | Routing and listing require the mirrors; the exploitable fields are size and floor                                                                             | E1                                                | `ADR-0006` §3.2                             |
| D-007 | MM auth = SHA-256-hashed API key + per-request Ed25519 signature                                                                                       | ADOPTED (pending review)    | High-entropy key ⇒ no KDF needed; signature binds each request                                                                                                 | E0                                                | `ADR-0007`                                  |
| D-008 | In-process jobs, no Redis/BullMQ in v1                                                                                                                 | ADOPTED (pending review)    | No broker installed; correctness via lazy evaluation, not job firing                                                                                           | E0                                                | `ADR-0009`; TD-2                            |
| D-009 | pm-AMM is the mandatory **pricing baseline**, not a mandatory **execution leg**                                                                        | ADOPTED (pending review)    | Sponsor requires "core part of the product", not a ratio; a floor executes worse than an available better quote                                                | E1 (sponsor text)                                 | `ADR-0008` §2                               |
| D-010 | No minimum AMM share of any kind; `AMM_MIN_SHARE_BPS` must never exist                                                                                 | REJECTED (the floor itself) | No sponsor requirement exists; verified from the primary source                                                                                                | E1                                                | `23_SPONSOR_REQUIREMENTS.md`; `ADR-0008` §1 |
| D-011 | `SHROUDX_ROUTING_REQUIRE_AMM_LEG` **deleted**, not defaulted off                                                                                       | ADOPTED (pending review)    | It is a floor with extra steps; dead configuration; false impression of flexibility                                                                            | **T2** (config tests, 22 passed)                  | `ADR-0008` §7.1                             |
| D-012 | Routing = constrained optimizer over {AMM-only, MM-only, AMM+MM split}                                                                                 | ADOPTED (pending review)    | Best execution under the trader's constraints                                                                                                                  | E0                                                | `ADR-0008` §3, §5                           |
| D-013 | Signed quote fill contract: `ALL_OR_NOTHING` \| `PARTIAL_LINEAR` with exact rational price, `FLOOR` rounding, `min_fill`/`max_in`, `min_out_floor_raw` | ADOPTED (pending review)    | A single (in,out) pair does not authorise arbitrary partial fills                                                                                              | E0                                                | `ADR-0008` §4                               |
| D-014 | The router must never prorate an unauthorised quote                                                                                                    | ADOPTED (pending review)    | Prorating manufactures an execution the counterparty never agreed to                                                                                           | E0                                                | `ADR-0008` §4.4                             |
| D-015 | Quote freshness is evaluated at **four** stages (S1 RFQ open, S2 selection, S3 build, S4 submit) with a bounded `max_requotes`                         | ADOPTED (pending review)    | A quote valid at selection can be stale at submission                                                                                                          | E0                                                | `ADR-0008` §6                               |
| D-016 | Multiple MM legs out of v1                                                                                                                             | ADOPTED (pending review)    | 1232-byte v0 cap; each MM adds a signer; one non-signing MM aborts the trade                                                                                   | E0                                                | `ADR-0008` §10; TD-9                        |
| D-017 | Composed `min_out_raw`: `amm_min_out = max(ceil(E_amm·(10000−s)/10000), min_out_raw − M_out)`                                                          | ADOPTED (pending review)    | Without the `max`, the AMM leg could execute arbitrarily badly while satisfying the floor                                                                      | E0                                                | `ADR-0004` §6                               |
| D-018 | v1 refuses markets missing `creator_usdc` or `dao_usdc`; never spends trader SOL on third-party accounts (F-15)                                        | ADOPTED (pending review)    | Missing `creator_usdc` ⇒ `AccountNotInitialized (3012)` inside a composed settlement, misattributed to the MM                                                  | **E1 + E2** (live probe)                          | `ADR-0004` §7.3                             |
| D-019 | `intents` + `intent_secrets` split, so retention is executable                                                                                         | ADOPTED (pending review)    | A `NOT NULL` ciphertext column makes the stated purge impossible                                                                                               | **T3** (assertion 25; negative control 6)         | `13_DATABASE_DESIGN.md` §2.5                |
| D-020 | Versioned immutable quotes; two partial unique indexes (`VALID`/`SELECTED`, `RECEIVED`)                                                                | ADOPTED (pending review)    | One index forbids revisions; `UNIQUE(rfq_id,mm_id)` forbids price improvement                                                                                  | **T3** (assertion 3; control 4)                   | `13_DATABASE_DESIGN.md` §2.8                |
| D-021 | Execution uniqueness via partial unique indexes, not `UNIQUE(quote_id)`                                                                                | ADOPTED (pending review)    | `NULL` never conflicts with `NULL`, so AMM-only executions were unbounded                                                                                      | **T3** (assertions 16–18, 24; controls 1, 8)      | `13_DATABASE_DESIGN.md` §2.10               |
| D-022 | State transitions enforced by trigger + `state_transitions` data table, not `CHECK`                                                                    | ADOPTED (pending review)    | `CHECK` cannot see `OLD.state`; the previous claim was false                                                                                                   | **T3** (assertions 19, 20, 27, 28; controls 2, 7) | `13_DATABASE_DESIGN.md` §2.12               |
| D-023 | Separate append-only `receipt_verifications` table                                                                                                     | ADOPTED (pending review)    | Append-only `receipts` cannot carry mutable verification fields                                                                                                | **T2** (validator assertions 23–24)               | `13_DATABASE_DESIGN.md` §2.11               |
| D-024 | Salted intent commitment                                                                                                                               | ADOPTED (pending review)    | An unsalted hash over the secret amounts is a key-independent offline oracle                                                                                   | E0                                                | `ADR-0006` §7.2; OQ-9                       |
| D-025 | `min_out_raw` removed from the MM quote signature payload                                                                                              | ADOPTED (pending review)    | The MM never receives it, so it cannot sign it                                                                                                                 | E1                                                | `ADR-0006` §7.1                             |
| D-026 | MM inventory is verified on-chain at plan time; it is **not** modelled in the database                                                                 | ADOPTED (pending review)    | A database column cannot establish token ownership                                                                                                             | E0                                                | `13_DATABASE_DESIGN.md` §2.6.1; TD-14       |
| D-027 | Two evidence scales: E0–E4 for on-chain claims, T1–T3 for off-chain claims. A unit test is never graded `E2`.                                          | ADOPTED (pending review)    | `E2` means "compiled Solana message". Using it for a config test ranks a unit test alongside a compiled transaction — the exact conflation this review forbids | T2 (defect found and corrected in this revision)  | `24_TRACEABILITY_MATRIX.md` §0.1            |

---

## 2. Withdrawn claims (recorded so they cannot return)

| ID    | Withdrawn claim                                                                                        | Why it was wrong                                                                                                                           | Replaced by                                                                          | Date       |
| ----- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ---------- |
| W-001 | "The market maker's inventory can fund the trader's pm-AMM swap in one atomic two-signer transaction." | `swap.rs` requires `user_collateral.owner == user_yes.owner == user_no.owner == signer.key()`. **Falsified by the shipped program.**       | MM signs its own SPL transfer in the same tx                                         | 2026-12-05 |
| W-002 | "Routing requires ≥25% of every intent's notional through the AMM (`AMM_MIN_SHARE_BPS`)."              | No such sponsor requirement exists (verified from the primary source). A floor deliberately executes worse than an available better quote. | Constrained optimizer; no floor                                                      | 2026-12-05 |
| W-003 | "The router is provably optimal."                                                                      | Bisection on the derivative finds a global maximum only if the function is unimodal — asserted, not shown.                                 | Conditional proof + concavity **test** + 40,000-case exhaustive bounded verification | 2026-12-05 |
| W-004 | "The AMM baseline is independently verifiable on-chain from the receipt."                              | A third party cannot recompute the baseline without reserves, `l_eff`, slot and program version bound to the receipt.                      | Internal consistency only; upgrade path OQ-7                                         | 2026-12-05 |
| W-005 | "Amounts are never persisted in plaintext."                                                            | Five tables persist derived amounts from RFQ open onward.                                                                                  | Per-field inventory, disclosed                                                       | 2026-12-05 |
| W-006 | "`executions.unsigned_tx_b64` is INTERNAL — it contains only public transaction data."                 | A transaction is public **after broadcast**. An unsigned message is a pre-settlement artifact encoding every amount.                       | CONFIDENTIAL pre-settlement; purged 90 d                                             | 2026-12-05 |
| W-007 | "`routing_decisions.candidates_json` NEVER contains confidential fields."                              | Each candidate carries `in_amount_raw`/`out_amount_raw`; the set plus the winner discloses the trader's floor.                             | CONFIDENTIAL; 1 y retention                                                          | 2026-12-05 |
| W-008 | "`CHECK (state IN (...))` prevents illegal transitions."                                               | A `CHECK` cannot see `OLD.state`; it constrains values, not edges. `SETTLED → BUILDING` passed every `CHECK`.                              | Trigger + transition table + exhaustive test                                         | 2026-12-05 |
| W-009 | "Quoting uses vendored official `marketState()`/`quoteSwap()` helpers."                                | **No such file exists in `@pm-amm/sdk` 0.2.0.** Verified by enumerating the package; grep returns zero hits.                               | Declared as a contract to satisfy; OQ-1                                              | 2026-12-05 |
| W-010 | "pm-AMM is in every settlement."                                                                       | An MM-only plan contains no `pm_amm::swap`.                                                                                                | Baseline prices every intent; the AMM executes only when the plan says so            | 2026-12-05 |
| W-011 | "The only place plaintext intent exists is a request scope; never cached, logged, or persisted."       | Contradicted by the schema.                                                                                                                | Five-row plaintext-location table                                                    | 2026-12-05 |
| W-012 | "`trading_intents` retention purges the ciphertext while preserving the commitment."                   | Inexecutable: `NOT NULL` column, and `DELETE` destroys the FK target.                                                                      | `intents` + `intent_secrets` split                                                   | 2026-12-05 |

**W-003, W-004 and W-005 are the three that mattered most** — each made the system sound stronger
than it is. They are listed first among equals for that reason.

---

## 3. Decisions explicitly deferred

| ID     | Deferred                                       | Why                                                    | Trigger to revisit                  |
| ------ | ---------------------------------------------- | ------------------------------------------------------ | ----------------------------------- |
| DF-001 | Exact AMM quote primitive (OQ-1)               | Three candidate resolutions, none chosen               | Before any AMM-leg implementation   |
| DF-002 | MM-only (C-B) enabled in v1 (OQ-3)             | Depends on OQ-2 (wallet transparency)                  | Product decision                    |
| DF-003 | SPL `approve` delegation vs. co-signing (OQ-4) | Standing allowance is a persistent liability           | If co-sign latency proves a blocker |
| DF-004 | Encrypting pre-settlement artifacts (OQ-8)     | Read-path cost vs. at-rest exposure                    | Reviewer decision                   |
| DF-005 | Concurrent MM inventory accounting (P2-Q6)     | No reservation design yet                              | If MM over-commitment is observed   |
| DF-006 | Multiple MM legs                               | 1232-byte cap + signer count                           | Separate reviewed ADR               |
| DF-007 | Address lookup tables for C-C (OQ-5)           | Only needed if the measured message exceeds 1232 bytes | After OQ-5 measurement              |

---

## 4. Process rules this log enforces

1. **No decision is `APPROVED` without explicit review.** The current reviewer has approved nothing;
   the entire register is `ADOPTED (pending review)` or `PROPOSED`.
2. **Every withdrawn claim stays in §2.** Deleting it would let the same error return.
3. **Every decision cites a basis.** "It seemed right" is not a basis.
4. **Evidence tiers are recorded.** A decision resting on E0 is not presented as E2.
5. **Deferrals are decisions.** DF-001…DF-007 are recorded so that "we'll figure it out" is visible
   rather than invisible.
6. **A change to a decision requires a new entry**, not an edit to the old one.

---

## 5. Current approval state

| Item                              | Status                                       |
| --------------------------------- | -------------------------------------------- |
| ADR-0001 … ADR-0009               | **NOT APPROVED** — all pending review        |
| `11_SYSTEM_ARCHITECTURE.md`       | **NOT APPROVED**                             |
| `13_DATABASE_DESIGN.md`           | **NOT APPROVED** — P2 implementation blocked |
| `22_P2_REVIEW_PACKAGE.md`         | **AWAITING REVIEW**                          |
| P2 migration file                 | **NOT WRITTEN**                              |
| Settlement implementation         | **NOT STARTED**                              |
| Devnet confirmed transaction (E4) | **NONE EXISTS**                              |
