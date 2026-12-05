# 24 — FINDING-TO-DOCUMENT TRACEABILITY MATRIX

**Status:** review response artifact. Every finding from the architecture review is listed with the
document(s) that resolve it, the exact section, and the **evidence tier** of the resolution.

**Purpose.** A review response is only credible if each finding can be traced to a specific change
and that change can be verified. This matrix is that trace. Where a finding is **not** fully closed,
it says so and names the open question rather than claiming resolution.

---

## 0. Evidence tiers (used throughout this repository)

| Tier   | Meaning                                                                      | What it proves                                                                | What it does NOT prove                 |
| ------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------- |
| **E0** | Design assumption — reasoned, not executed                                   | Nothing empirically                                                           | Anything                               |
| **E1** | Source / IDL / shipped-package inspection                                    | The program's constraints, account layout, and what the SDK actually contains | That a transaction using them succeeds |
| **E2** | Compiled message — instruction builds, message compiles, signatures assemble | Account derivation is correct; the tx is well-formed; size fits               | That the runtime accepts it            |
| **E3** | Simulation — `simulateTransaction` against devnet                            | Program constraints pass given current state                                  | That it confirms; no state change      |
| **E4** | Confirmed on-chain — confirmed transaction with a signature                  | Everything, for that input                                                    | Anything about other inputs            |

### 0.1 Off-chain evidence: `T` tiers

E0–E4 grade evidence about a **Solana transaction**. Most of this review is about off-chain
artifacts — configuration parsing and a Postgres schema — which E0–E4 cannot express. Rather than
stretch `E2` to cover a unit test (which would rank a config assertion alongside a compiled
transaction), off-chain evidence gets its own scale:

| Tier   | Meaning                                                                      | What it proves                                                         | What it does NOT prove                          |
| ------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- |
| **T1** | Source inspection — the code or document says X                              | That X is written down                                                 | That X is true or enforced                      |
| **T2** | Executed test — a unit/integration test exercises X and passes               | That X holds for the inputs the test covers, in the tested environment | Anything outside the tested inputs              |
| **T3** | Executed test with a **negative control** — the test fails when X is removed | That the test is actually sensitive to X, not vacuous                  | That X is the only thing enforcing the property |

A row marked **T3** means the property has both a passing test _and_ a control proving the test
would catch its removal. That is stronger evidence than T2, and it is still not E4: no on-chain
transaction is involved.

**No E4 evidence exists anywhere in this project.** No devnet transaction has been submitted or
confirmed; no transaction signature is claimed in any document. `TESTING_STATUS.md` records this.

---

## 1. ADR-0004 — Settlement composition

| #        | Review finding                                                                                                                  | Resolution                                                                                           | Where                 | Tier                                                                  | Status                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------- | -------------------------------------------------- |
| 4.1      | Retain the verified finding that the MM cannot fund the trader's swap                                                           | Retained verbatim with Rust source + shipped SDK builder body                                        | `ADR-0004` §1         | **E1 + E2**                                                           | **Closed**                                         |
| 4.2      | Define settlement instruction sequences for all four directions (Buy/Sell YES/NO)                                               | D1–D4 table; input/output tokens derived, never stored                                               | `ADR-0004` §2         | E1                                                                    | **Closed**                                         |
| 4.3      | Cover AMM-only, MM-only, and AMM+MM split                                                                                       | C-A / C-B / C-C with per-instruction tables                                                          | `ADR-0004` §4         | E1 for all three; **E2 for split/usdcToYes only**                     | **Closed as design; E2 proven for 1 of 12 cells**  |
| 4.4      | Per path: token ownership, transfer authority, signers, fee payer, ATA prerequisites, exact token flows                         | §5 flow diagrams per direction; ownership/authority table; signer + fee-payer per composition        | `ADR-0004` §4, §5     | E1                                                                    | **Closed**                                         |
| 4.5      | Define how the trader's total `min_out_raw` is enforced across composed legs                                                    | `amm_min_out = max(ceil(E_amm·(10000−s)/10000), min_out_raw − M_out)` + plan-time feasibility checks | `ADR-0004` §6.1–§6.2  | E0 (derivation)                                                       | **Closed as design; unverified at E3/E4**          |
| 4.6      | Identify every required ATA and whether its creation is authorized and paid by the correct party                                | Full ATA table: 8 accounts, payer, pre-existence, who creates                                        | `ADR-0004` §7         | E1 (table); E2 for the 4 accounts in the compiled `usdcToYes` message | **Closed**                                         |
| 4.7      | Retain F-15 as a market eligibility prerequisite                                                                                | Pre-flight `creator_usdc`/`dao_usdc`; v1 refuses the market; no trader SOL spent                     | `ADR-0004` §7.3       | E1 + E2 (live probe)                                                  | **Closed**                                         |
| 4.8      | Distinguish message compilation/signature assembly from a confirmed devnet tx                                                   | E0–E4 tier table; per-claim evidence table                                                           | `ADR-0004` §10        | —                                                                     | **Closed**                                         |
| 4.9      | Expand test matrix: 4 directions × 3 compositions, rollback, insufficient inventory, duplicate submission, receipt verification | T1–T12 (12 cells) + T13–T22 (10 cross-cutting)                                                       | `ADR-0004` §12        | Design                                                                | **Closed as design; all cells BLOCKED on TD-11**   |
| 4.10     | Do not claim production-verified until devnet evidence exists                                                                   | Explicit statement; no E4 claim anywhere                                                             | `ADR-0004` §10, §10.1 | —                                                                     | **Closed**                                         |
| **4.11** | _(Found during this revision)_ No `marketState()`/`quoteSwap()` helper exists in the SDK                                        | Correction section; OQ-1 escalated as blocking                                                       | `ADR-0004` §11        | **E1** (package enumeration + grep)                                   | **Closed as a correction; the design gap is OQ-1** |

## 2. ADR-0008 — Execution routing

| #        | Review finding                                                                                                                       | Resolution                                                                                                    | Where                                                            | Tier                                                                 | Status                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 8.1      | Keep the constrained best-execution optimizer; no arbitrary AMM percentage floor                                                     | Objective stated with no AMM-reward term                                                                      | `ADR-0008` §5.1                                                  | E0                                                                   | **Closed**                                                                      |
| 8.2      | Remove `SHROUDX_ROUTING_REQUIRE_AMM_LEG` entirely                                                                                    | Deleted from design, `.env.example`, `packages/config` schema + type + tests; regression test asserts absence | `ADR-0008` §7.1; `packages/config/src/index.ts`; `index.test.ts` | **T2** (`pnpm --filter @shroudx/config exec vitest run` → 22 passed) | **Closed**                                                                      |
| 8.3      | Preserve AMM-only, MM-only, split when technically valid                                                                             | C1–C5 restated; three compositions                                                                            | `ADR-0008` §2                                                    | E0                                                                   | **Closed**                                                                      |
| 8.4      | Resolve the split quote contract — one in/out pair does not authorize arbitrary partial fills                                        | `fill_mode` = `ALL_OR_NOTHING` \| `PARTIAL_LINEAR`; `authorised(x)` predicate                                 | `ADR-0008` §4.1–§4.3                                             | E0                                                                   | **Closed**                                                                      |
| 8.5      | Define signed quote terms: max size, min fill, partial-fill permission, price semantics, fees, rounding                              | 12-field signed-terms table                                                                                   | `ADR-0008` §4.2                                                  | E0                                                                   | **Closed**                                                                      |
| 8.6      | If the quote does not authorize partial execution, the router must not prorate                                                       | Hard predicate; `QUOTE_FILL_NOT_AUTHORIZED`; rejection recorded                                               | `ADR-0008` §4.4                                                  | E0                                                                   | **Closed**                                                                      |
| 8.7      | Prove optimizer correctness under integer arithmetic, fees, rounding; no "provably optimal" without proof or exhaustive verification | Claim withdrawn; Lemma 1–3; concavity is a **tested hypothesis**; 40,000-case exhaustive bounded verification | `ADR-0008` §5.2–§5.3                                             | E0                                                                   | **Closed as a withdrawal; verification test not yet written (blocked on OQ-1)** |
| 8.8      | Define quote freshness at RFQ opening, route selection, tx building, submission                                                      | S1–S4 per-stage predicates + bounded `max_requotes`                                                           | `ADR-0008` §6                                                    | E0                                                                   | **Closed**                                                                      |
| 8.9      | Correct C4: AMM leg fields nullable for MM-only; baseline mandatory                                                                  | `receipts.amm_in_raw`/`amm_out_raw` nullable; `amm_baseline_out_raw NOT NULL`; DB `CHECK`s                    | `ADR-0008` §2; `13_DATABASE_DESIGN.md` §2.11                     | **T3** (validator assertion + negative control)                      | **Closed**                                                                      |
| 8.10     | Do not claim the baseline is independently verifiable on-chain unless evidence is bound to the receipt                               | Claim withdrawn; `amm_baseline_evidence` column added nullable; OQ-7                                          | `ADR-0008` §9.2–§9.3                                             | E0                                                                   | **Closed as a withdrawal; upgrade path is OQ-7**                                |
| 8.11     | Keep multiple MM legs out of v1                                                                                                      | Deferred table with trigger conditions                                                                        | `ADR-0008` §10                                                   | E0                                                                   | **Closed**                                                                      |
| **8.12** | _(Found during this revision)_ The MM quote payload signed `min_out_raw`, which the MM never receives                                | Removed from the payload; MM signs its own `min_out_floor_raw`                                                | `ADR-0006` §7.1; `08_PRIVACY_MODEL.md` §4.4                      | E1                                                                   | **Closed** (both documents corrected)                                           |

## 3. ADR-0006 — Privacy and data lifecycle

| #        | Review finding                                                                                                | Resolution                                                                                      | Where                                         | Tier | Status                                                |
| -------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------- | ---- | ----------------------------------------------------- |
| 6.1      | Complete sensitive-data inventory across every table, not only `trading_intents`                              | Per-field inventory over 15 tables + 6 external artifacts                                       | `ADR-0006` §3                                 | E1   | **Closed**                                            |
| 6.2      | Explicitly review `rfq_sessions.amm_quote_json`                                                               | Classified CONFIDENTIAL, plaintext at rest, 1 y retention; "most under-classified field"        | `ADR-0006` §3.3                               | E1   | **Closed**                                            |
| 6.3      | Explicitly review `quotes.in_amount_raw` / `out_amount_raw`                                                   | Classified CONFIDENTIAL; cross-MM confidentiality stated as authorization, not cryptography     | `ADR-0006` §3.4                               | E1   | **Closed**                                            |
| 6.4      | Explicitly review `routing_decisions.candidates_json`                                                         | Classified CONFIDENTIAL; the "NEVER contains confidential fields" claim **withdrawn**           | `ADR-0006` §3.6                               | E1   | **Closed**                                            |
| 6.5      | Explicitly review `routing_decisions.chosen_plan_json`                                                        | CONFIDENTIAL → PUBLIC-ON-CHAIN at confirmation                                                  | `ADR-0006` §3.6                               | E1   | **Closed**                                            |
| 6.6      | Explicitly review `executions.plan_json`                                                                      | CONFIDENTIAL pre-settlement; state-dependent retention                                          | `ADR-0006` §3.5                               | E1   | **Closed**                                            |
| 6.7      | Explicitly review `executions.unsigned_tx_b64`                                                                | INTERNAL claim **withdrawn**; CONFIDENTIAL pre-settlement, purged 90 d                          | `ADR-0006` §3.5                               | E1   | **Closed**                                            |
| 6.8      | Error details, events, audit metadata, backups, logs                                                          | Classified with retention and deletion per artifact                                             | `ADR-0006` §3.5, §3.8, §3.9                   | E1   | **Closed**                                            |
| 6.9      | Per field: classification, readers, encrypted-at-rest, when public, retention, deletion                       | Seven-column table per table group                                                              | `ADR-0006` §3                                 | E1   | **Closed**                                            |
| 6.10     | Unsigned txs and pre-settlement plans must not be called public merely because unsubmitted                    | Explicitly stated; the misclassification named as the root error                                | `ADR-0006` §2.2, §3.5.1                       | E0   | **Closed**                                            |
| 6.11     | Align privacy claims with actual storage; encrypt or disclose                                                 | Encrypt-or-disclose table; `intent_secrets` is the **only** encrypted column; OQ-8 for the rest | `ADR-0006` §4, §6                             | E1   | **Closed (disclosed)**                                |
| 6.12     | Retain honest trust model: backend can decrypt; MMs see minimized RFQ; post-settlement public                 | §2.1 single guarantee + §2.3 adversary statement                                                | `ADR-0006` §2                                 | E0   | **Closed**                                            |
| **6.13** | _(Found during this revision)_ The commitment is an unsalted hash over the secret amounts — an offline oracle | `commitment_salt` added; salted commitment specified                                            | `ADR-0006` §7.2; `13_DATABASE_DESIGN.md` §2.5 | E0   | **Closed as design; OQ-9 for the demonstration test** |

## 4. P2 database — structural corrections

| #         | Review finding                                                                                                         | Resolution                                                                                                    | Where                        | Tier                                                | Status                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------------------------------------- | -------------------------------------------- |
| P2.1      | Versioned immutable quotes: `UNIQUE(rfq_id, mm_id, version)`                                                           | Adopted                                                                                                       | `13_DATABASE_DESIGN.md` §2.8 | **T3** (validator assertion 3 + negative control 4) | **Closed**                                   |
| P2.2      | Monotonically increasing versions                                                                                      | `FOR UPDATE` on `rfq_participants` + `MAX(version)+1`; unique constraint detects races                        | §2.8                         | E0 (concurrency untested, TD-16)                    | **Closed as design**                         |
| P2.3      | Explicit `SUPERSEDED` lifecycle state                                                                                  | `state = 'SUPERSEDED'` + `superseded_by` self-FK + `CHECK (state<>'SUPERSEDED' OR superseded_by IS NOT NULL)` | §2.8                         | **T2** (validator assertions 6–10)                  | **Closed**                                   |
| P2.4      | Only one active quote per MM/RFQ                                                                                       | **Two** partial unique indexes (`VALID`/`SELECTED`; `RECEIVED`) — one index would forbid revisions            | §2.8                         | **T3** (assertion 5 + control 4)                    | **Closed (with the ordering caveat, TD-17)** |
| P2.5      | Concurrency-safe version allocation                                                                                    | `SELECT ... FOR UPDATE` on `rfq_participants`                                                                 | §2.8                         | E0                                                  | **Closed as design; untested (TD-16)**       |
| P2.6      | Exact quote ID binding at selection and execution                                                                      | `routing_decision_legs.quote_id`, `executions.mm_quote_id`                                                    | §2.9.1, §2.10                | **T2** (validator assertion 15)                     | **Closed**                                   |
| P2.7      | `UNIQUE(quote_id)` fails when `quote_id` is NULL                                                                       | Four guarantees: unresolved-per-intent, confirmed-per-intent, one-per-quote, idempotency key                  | §2.10                        | **T3** (assertions 16–18, 24; controls 1, 8)        | **Closed**                                   |
| P2.8      | One unresolved execution per intent                                                                                    | Partial unique index incl. `UNKNOWN`                                                                          | §2.10                        | **T3** (assertion 16; control 1)                    | **Closed**                                   |
| P2.9      | One confirmed execution per intent                                                                                     | Partial unique index `WHERE state='CONFIRMED'`                                                                | §2.10                        | **T2** (validator assertion 24)                     | **Closed**                                   |
| P2.10     | Block retries while `UNKNOWN`                                                                                          | `UNKNOWN` in the unresolved set **and** no `UNKNOWN → BUILDING` edge                                          | §2.10, §2.12                 | **T3** (assertion 17 + control 7)                   | **Closed**                                   |
| P2.11     | Idempotent execution creation                                                                                          | `UNIQUE(idempotency_key)` = `sha256(intent_id ‖ decision_id ‖ attempt)`                                       | §2.10                        | **T3** (assertion 18 + control 8)                   | **Closed**                                   |
| P2.12     | Review `UNIQUE(intent_id)` on `routing_decisions` for append-only re-routing                                           | `UNIQUE(intent_id, attempt)` + one-live partial index                                                         | §2.9                         | **T3** (assertions 11–14 + control 5)               | **Closed**                                   |
| P2.13     | Deterministic attempt/version identifier                                                                               | `attempt` monotonic per intent; successor = `(intent_id, attempt+1)`                                          | §2.9                         | **T2** (validator assertions 13–14)                 | **Closed**                                   |
| P2.14     | Correct the claim that `CHECK(state IN (...))` prevents illegal transitions                                            | Claim **withdrawn**; trigger + `state_transitions` data table + exhaustive test + grants                      | §2.12                        | **T3** (assertions 19, 20, 27, 28; controls 2, 7)   | **Closed**                                   |
| P2.15     | Receipts append-only vs mutable verification                                                                           | Separate `receipt_verifications` table, append-only, `UNIQUE(receipt_id, seq)`                                | §2.11                        | **T2** (validator assertions 23–24)                 | **Closed**                                   |
| P2.16     | Retention not executable; design separable `intent_secrets`                                                            | `intents` + `intent_secrets` split; single `DELETE`; mirrors nullable + `mirrors_purged_at`                   | §2.4, §2.5                   | **T3** (assertion 25 + control 6)                   | **Closed**                                   |
| P2.17     | Reassess plaintext `plan_json`, `unsigned_tx_b64`, candidates                                                          | Reclassified CONFIDENTIAL; state-dependent retention; `*_purged_at` pairing                                   | §2.9, §2.10; `ADR-0006` §3   | **T2** (validator assertion 26)                     | **Closed (disclosed; encryption is OQ-8)**   |
| P2.18     | Positive amount constraints                                                                                            | `> 0` on all money/amount columns that must be positive                                                       | §3.1                         | **T2** (validator assertions 1–2 + DDL inspection)  | **Closed**                                   |
| P2.19     | Version constraints                                                                                                    | `>= 1` on all version/attempt/seq columns                                                                     | §3.2                         | **T2** (DDL inspection + assertion 13)              | **Closed**                                   |
| P2.20     | Expiry checks                                                                                                          | Compared to columns only; `now()` impossible in `CHECK` — documented as a query predicate                     | §3.4                         | **T2** (DDL applies; documented as a predicate)     | **Closed**                                   |
| P2.21     | Meaning/scope of MM capacity                                                                                           | `capacity_raw` removed; `max_quote_in_raw`/`min_quote_in_raw` scoped; inventory explicitly not modelled       | §2.6.1                       | E0                                                  | **Closed (gap disclosed, TD-14)**            |
| **P2.22** | _(Found during this revision)_ `superseded_by` self-FK on `routing_decisions` is unsatisfiable with the one-live index | Removed; successor identified by `attempt+1`; asymmetry vs `quotes` documented                                | §2.9                         | **T3** (assertion 11 + control 5)                   | **Closed**                                   |

## 5. SYSTEM_ARCHITECTURE.md synchronization

| #        | Review finding                                                                                         | Resolution                                                                                     | Where                                | Tier | Status     |
| -------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------ | ---- | ---------- |
| SA.1     | Remove "pm-AMM is in every settlement"                                                                 | Removed; replaced with "baseline prices every intent; AMM executes only when the plan says so" | `11_SYSTEM_ARCHITECTURE.md` §3 row 8 | E0   | **Closed** |
| SA.2     | AMM = mandatory pricing baseline, not mandatory execution leg                                          | Stated in the domain table and in §5.1                                                         | §3, §5.1                             | E0   | **Closed** |
| SA.3     | Describe AMM-only, MM-only, split accurately                                                           | Three-composition table with instructions and signers                                          | §5.1                                 | E0   | **Closed** |
| SA.4     | Correct "blends AMM + MM" to candidate evaluation                                                      | Rewritten flow + explicit "not this / this" table                                              | §5, §5.1                             | E0   | **Closed** |
| SA.5     | Correct security-boundary statements claiming plaintext never persisted                                | Claim withdrawn; five-row plaintext-location table                                             | §7.1                                 | E1   | **Closed** |
| **SA.6** | _(Found during this revision)_ `quoteSwap` described as a vendored official helper that does not exist | Corrected; declared as a contract to satisfy, OQ-1                                             | §4.2                                 | E1   | **Closed** |
| **SA.7** | _(Found during this revision)_ Retention table contradicted ADR-0006 / DDL                             | Replaced with the authoritative schedule                                                       | §9                                   | E1   | **Closed** |

## 6. Sponsor requirements

| #   | Item                                                                      | Resolution                                                      | Where                        | Tier                | Status     |
| --- | ------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------- | ------------------- | ---------- |
| S.1 | No percentage/ratio/share requirement in the bounty                       | Verbatim bounty text + negative finding                         | `23_SPONSOR_REQUIREMENTS.md` | E1 (primary source) | **Closed** |
| S.2 | pm-AMM must be "a core part of the product, not a side feature or a mock" | Operationalized as C1–C5, mechanically checkable                | `ADR-0008` §2                | E0                  | **Closed** |
| S.3 | No invented sponsor requirements                                          | Process rule: every requirement cited verbatim or marked absent | `23_SPONSOR_REQUIREMENTS.md` | —                   | **Closed** |

---

## 7. Summary by status

Counted from the 68 rows above, mechanically (every row whose status cell begins `**Closed`):

| Status                                                                    | Count  | Note                                                                                          |
| ------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| **Closed — resolved in this package**                                     | 60     | Includes 4 closed with a disclosed residual gap (TD-14, TD-17, OQ-8, OQ-9)                    |
| **Closed as design — unverified at E3/E4, blocked on TD-11/TD-16**        | 5      | Concurrency and the 22-cell settlement matrix cannot run without funded wallets               |
| **Closed as a correction — the design gap is escalated as OQ-1**          | 1      | The `quoteSwap`/exact-quote defect was corrected in prose; the primitive still does not exist |
| **Closed as a withdrawal — a false claim removed, with the honest limit** | 2      | Rows 8.7 and 8.10                                                                             |
| **Total**                                                                 | **68** |                                                                                               |

**No row is `Open`.** Four findings are closed _as documents_ but their underlying work is
escalated as questions rather than silently decided: **OQ-7** (baseline evidence), **OQ-8**
(encrypt the remaining plaintext), **OQ-9** (commitment-salt demonstration), **P2-Q3** (transition
trigger under real concurrency). Those four are the rows that say "disclosed" or "as design" above.
`25_OPEN_QUESTIONS.md` is where they are tracked; they are not counted as closed here.

**The two withdrawals are the most important rows in this document.** Each was a claim that made
the system sound stronger than it is:

1. **"Provably optimal"** → optimal within an enumerated candidate set, or exact only when a
   **tested** concavity precondition holds (`ADR-0008` §5.2).
2. **"The baseline is independently verifiable on-chain"** → the receipt records what the platform
   computed; a third party cannot recompute it (OQ-7).

Two further claims were withdrawn and are recorded in `26_DECISION_LOG.md` §2 rather than as
withdrawal rows here, because their correction is a document edit rather than a finding:

3. **"Amounts are never persisted in plaintext"** → amounts are persisted in plaintext in five
   places from RFQ open onward (`ADR-0006` §3).
4. **"`CHECK(state IN (...))` prevents illegal transitions"** → it constrains values, not edges
   (`13_DATABASE_DESIGN.md` §2.12).

---

## 8. Documents changed in this revision

| Document                                      | Change                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `docs/adr/ADR-0004-settlement-composition.md` | Rewritten (REVISED 2); §10.1 and §12.1 scope-corrected (1 of 12 cells compiled)       |
| `docs/adr/ADR-0006-partial-plaintext.md`      | Rewritten (REVISED 2) — full inventory                                                |
| `docs/adr/ADR-0008-execution-routing.md`      | Rewritten (REVISED 2)                                                                 |
| `docs/08_PRIVACY_MODEL.md`                    | Corrected per ADR-0006 §9: salted commitment, payload, guarantee, §7.1, §10 retention |
| `docs/11_SYSTEM_ARCHITECTURE.md`              | 7 corrections                                                                         |
| `docs/13_DATABASE_DESIGN.md`                  | Rewritten (REVISED 2) — 17 tables → 22                                                |
| `docs/22_P2_REVIEW_PACKAGE.md`                | Rewritten (REVISED 2)                                                                 |
| `docs/02_TECHNICAL_DEBT.md`                   | PD-5 corrected; TD-10 corrected; TD-12…TD-17 added                                    |
| `docs/24_TRACEABILITY_MATRIX.md`              | **New** (this document); §0.1 adds the T1–T3 off-chain scale                          |
| `docs/25_OPEN_QUESTIONS.md`                   | **New**                                                                               |
| `docs/26_DECISION_LOG.md`                     | **New**; D-027 records the evidence-tier conflation defect                            |
| `packages/config/src/index.ts`                | `requireAmmLeg` removed; `maxRequotes` added                                          |
| `packages/config/src/index.test.ts`           | Regression guards for the deleted knob                                                |
| `.env.example`                                | `REQUIRE_AMM_LEG` removed with an explanatory note                                    |
| `scripts/validate-schema.mjs`                 | Rewritten: 48 assertions, path argument                                               |
| `scripts/validate-schema.negtest.mjs`         | **New** — 9 negative controls                                                         |
| `package.json`                                | `verify:schema:negtest` added to `verify`                                             |

## 9. What this matrix does NOT claim

- It does not claim the design is correct — only that each finding has a traced response.
- It does not claim any runtime behaviour on devnet. No E4 evidence exists.
- It does not claim the open questions are answered. They are listed, with the evidence each needs.
- It does not claim the test matrix (T1–T22) has been executed. It is a plan; every cell is
  `BLOCKED (TD-11)`. **Exactly one of the twelve direction × composition cells has been compiled
  (`usdcToYes` × C-C), and compilation is not execution.**
- It does not claim a `T2`/`T3` row proves anything about a Solana transaction. Off-chain tiers
  grade off-chain artifacts only; the two scales are not comparable and are never summed.
- A `T2` row means "a test passes for the inputs it covers" — not "this property is guaranteed".
  Where a negative control exists the row says `T3`, and only then is the test itself known to be
  sensitive to the property it asserts.
