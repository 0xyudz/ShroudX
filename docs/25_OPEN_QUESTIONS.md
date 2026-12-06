# 25 — OPEN TECHNICAL QUESTIONS

**Status:** unresolved. None of these is decided. Each states the evidence required to close it.

An open question is only useful if it says what would answer it. Every entry below names the
**decision needed**, the **evidence that closes it**, **who must decide**, and **what is blocked**
while it stays open. Nothing here is silently decided elsewhere in the documentation.

**Revision 3 changes to this register.** No question was closed and none was marked resolved. Three
entries were corrected because they described a system the documents no longer describe:

| #   | Change                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **OQ-1** now states explicitly that an intent can be **accepted but not routed** while it is open, that MM-only is not an escape hatch, and that substituting `estimateSwapOutput` is not a permitted resolution (R3-05) |
| 2   | **OQ-3** no longer implies the product is routable if C-B is disabled — it is not, while OQ-1 is open (R3-06)                                                                                                            |
| 3   | **OQ-9** corrected the salt's location from `intent_secrets.commitment_salt` to `intent_commitments.commitment_salt`, and added the permanent-retention residual (R3-02)                                                 |
| 4   | **P2-Q7 … P2-Q9 added.** `26_DECISION_LOG.md` cited these three questions from DF-008…DF-010 before they existed here — the citations dangled. They now exist, with the evidence required to close each one              |

**OQ-1 is the only question that blocks the product from working at all.** Every other open question
blocks a capability, a claim, or a refinement. That distinction is stated here so the register cannot
be read as a flat list of equally weighted items.

**Revision 4 changes to this register.** No question was closed and none was marked resolved. Four
entries were added and two were corrected:

| #   | Change                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OQ-10 added (R4-08)** — the E1–E12 prerequisite list is source-inspected only; completeness needs a devnet matrix in which each prerequisite is violated             |
| 2   | **OQ-11 added (R4-08)** — the ATA rent figure is derived, not chain-observed, and the "only missing ATAs" predicate is untested against real cluster state             |
| 3   | **P2-Q10 added** — MM inventory is checked point-in-time, not reserved (TD-14); E10 does not guarantee fillability                                                     |
| 4   | **OQ-9 corrected** — the commitment construction is now two-level (`amount_commitment` + outer commitment), not a single salted hash; see `08_PRIVACY_MODEL.md` §4.3.1 |

**Revision 5 changes to this register.** No question was closed and none was marked resolved. One
status was recorded and one question was added:

| #   | Change                                                                                                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **OQ-1 status recorded (Workstream A).** Approach A (exact integer/JS port) is proven bit-exact in a harness — 40/40 vectors across all six directions — but no production port exists and no `E3`/`E4` comparison was possible. **Resolved in principle, not closed.**                      |
| 2   | **OQ-12 added (R5-D-01).** The §4.3.5 golden vector is not reproducible from §4.3.1's formulas: the inner digests were generated with `0x7c`, the spec mandates `0x00`, and the outer digest reproduces only over the wrong inners. The formula and the vector cannot both be authoritative. |

---

## 0. Summary

| ID        | Question                                                                                                     | Blocks                                                                                              | Severity     |
| --------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------ |
| **OQ-1**  | How is an exact, fee- and accrual-correct AMM quote obtained?                                                | **The split optimizer, the AMM baseline (C1), routing of any kind** — but **not** intent acceptance | **Critical** |
| OQ-2      | Does a trader's wallet display SPL transfer amounts well enough for MM-only's guarantee to be meaningful?    | MM-only (C-B) product viability                                                                     | High         |
| OQ-3      | Should MM-only (C-B) be enabled at all in v1?                                                                | Router feasible set (only once OQ-1 closes)                                                         | High         |
| OQ-4      | Is SPL `approve` delegation preferable to MM co-signing?                                                     | Settlement latency design                                                                           | Medium       |
| OQ-5      | Does the 1232-byte v0 limit hold for C-C across all four directions?                                         | C-C feasibility                                                                                     | Medium       |
| OQ-6      | What happens if the market resolves between quote and submission?                                            | Failure taxonomy                                                                                    | Medium       |
| OQ-7      | Can the AMM baseline become independently verifiable on-chain?                                               | The "we beat the AMM" claim                                                                         | High         |
| OQ-8      | Must pre-settlement artifacts be encrypted at rest?                                                          | Privacy claim strength                                                                              | High         |
| OQ-9      | Is the salted commitment sufficient to defeat enumeration?                                                   | Privacy claim strength                                                                              | Medium       |
| P2-Q1     | Is 90 d / 1 y the right retention split?                                                                     | Retention implementation                                                                            | Medium       |
| P2-Q2     | Encrypt `amm_quote_json`, `quotes.*_raw`, `candidates_json`, `plan_json`?                                    | (same as OQ-8)                                                                                      | —            |
| P2-Q3     | Does the transition trigger hold under real concurrency?                                                     | State-machine correctness                                                                           | High         |
| P2-Q4     | Is `FOR UPDATE` on `rfq_participants` the right mutex for version allocation?                                | Quote revision correctness                                                                          | Medium       |
| P2-Q5     | Populate `receipts.amm_baseline_evidence` in v1 or defer?                                                    | (depends on OQ-1)                                                                                   | —            |
| P2-Q6     | Is concurrent MM inventory exposure in scope for v1?                                                         | MM over-commitment risk                                                                             | Medium       |
| P2-Q7     | Is a permanently retained commitment salt acceptable, or is a keyed/renewable scheme required?               | Any claim of complete erasure; DF-008                                                               | Medium       |
| P2-Q8     | Must `intent_commitments` be physically separated (schema/tablespace/host), or is logical separation enough? | Strength of the R3-02 retention guarantee; DF-009                                                   | Low          |
| P2-Q9     | Should `baseline_reason` distinguish `QUOTE_PRIMITIVE_UNAVAILABLE` from `ACCRUAL_MODEL_UNAVAILABLE` in v1?   | Auditability of a refused route; DF-010                                                             | Low          |
| **OQ-10** | Is the E1–E12 prerequisite list **complete** for every composition (C-A/C-B/C-C) and every direction?        | Any claim that a failed settlement is attributable to a named prerequisite                          | **High**     |
| **OQ-11** | Is the ATA rent figure (2,039,280 lamports) and the "only missing ATAs" predicate exact enough to disclose?  | The `INSUFFICIENT_TRADER_BALANCE` gate and the fee-preview disclosure                               | Medium       |
| **OQ-12** | Which is authoritative for the commitment: the §4.3.1 formula or the §4.3.5 published golden vector?         | Every commitment implementation, the R4-02 gate and `D-036`                                         | **High**     |
| P2-Q10    | Should MM inventory be **reserved** across concurrent RFQs rather than checked point-in-time?                | `MM_INVENTORY_UNVERIFIED` accuracy; TD-14                                                           | Medium       |

---

## OQ-1 — How is an exact, fee- and accrual-correct AMM quote obtained?

**Severity: Critical. This blocks the AMM leg, the baseline (C1), and the split optimizer.**

**Why it is open.** `@pm-amm/sdk` 0.2.0 exposes exactly one quoting function:
`estimateSwapOutput(reserveYes, reserveNo, lEff, amountIn, side)` in `@pm-amm/sdk/math`. Its own
type declaration documents it as **"Estimate swap output (client-side, for preview)"** and types
every parameter and its return as `number` — IEEE-754 doubles.

A float preview cannot produce a valid on-chain `min_output`:

1. It does not apply the 2% fee per direction (`is_usdc_in` skims the input, `is_usdc_out` skims
   the output — `swap.rs` handler).
2. It does not perform the time-based accrual `accrue_first` applies before every swap. Stored
   reserves are **as of `lastAccrualTs`**; quoting them un-rescaled over-promises 15–80% and
   reverts with `SlippageExceeded (6007)` (F-05).
3. Float rounding cannot be reconciled with the program's `I80F48` fixed-point arithmetic, so a
   quote and the executed result can differ by more than the trader's slippage tolerance.

There is **no on-chain quote instruction** to call instead.

**The three candidate resolutions:**

| Option                                                                                                                                                | Work     | Risk                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **(a) Integer port** of `accrual.rs` (22,758 B) + `pm_math.rs` (57,400 B, incl. a 112,833 B `lut.rs`) to TypeScript with bit-exact `I80F48` semantics | High     | Divergence from the deployed program if it is upgraded (F-01)                                                                                   |
| **(b) Simulation-based quote** — `simulateTransaction` the swap and read the return value/logs                                                        | Moderate | One RPC round-trip per quote; rate limits; simulation is not a commitment; does not help the pre-RFQ baseline for markets with no funded wallet |
| **(c) Conservative bound** from stored reserves with a safety margin                                                                                  | Low      | Degrades every fill; the margin is guesswork; still requires accrual modelling to be safe                                                       |

**Evidence required to close:** a decision among (a)/(b)/(c) **plus** a test showing the chosen
method reproduces the program's executed output with **0 base-unit difference** across ≥100 random
sizes and directions, **or** an explicitly accepted tolerance with its worst case documented and
priced into the trader's slippage.

**Decided by:** architecture reviewer + implementer. **Not** to be chosen silently in code.

**Blocked while open:** `PredictPort.quoteSwap` implementation; `routing/amm-concavity.test.ts`;
the split optimizer; `receipts.amm_baseline_evidence` (OQ-7); any AMM-leg settlement.

**What is _not_ blocked while open — and this is the R3-05 correction.** An intent can be
**accepted** and an RFQ can be opened and quoted by MMs. What cannot happen is **routing**:
`rfq_sessions.baseline_state` cannot reach `AVAILABLE`, so no candidate (C-A, C-B or C-C) may be
generated and the router fails closed with `AMM_BASELINE_REQUIRED`
(`13_DATABASE_DESIGN.md` §2.7.3, `ADR-0008` §2.1.1, `ADR-0004` §13.1). MM-only is **not** an escape
hatch, because C2 requires the MM to beat a baseline that does not exist. The alternative — refusing
to accept the intent — was considered and rejected: it would conflate "we cannot price this now"
with "this intent is invalid", and would make the product unusable whenever any one prerequisite
lags. An intent that never becomes routable expires and is reported as `EXPIRED` with its blocking
reason, never as a silent success.

**Revision 5 finding (Workstream A).** An exact integer/JS port (option a) was implemented as a probe
and compared bit-for-bit against the **verbatim** `pm_math.rs` / `lut.rs` / `accrual.rs` compiled and
executed in a Rust harness: **40/40 vectors matched, 0 differed**, across all six directions, plus 80/80
LUT/interpolation vectors. The `fixed` 1.28.0 `I80F48` arithmetic **truncates toward zero**, and the
direction map and comparison senses were pinned (see `29_AMM_QUOTE_FEASIBILITY.md`). This makes option
(a) the proven direction. It does **not** close OQ-1: there is no production port, the harness is native
compilation of the pinned source rather than the deployed BPF, and no `E3`/`E4` comparison was possible.
Options (b) and (c) are evaluated and rejected as the quoting primitive (`29` §5–§6). **Status:
resolved in principle, not closed.**

**Revision 6 progress (Workstream C).** The production port now exists:
`packages/predict-adapter/src/amm/` is 2,400+ lines of TypeScript implementing `I80F48`, `erf`/CDF/
quantile/`exp`/`sqrt`/`ln`, both LUTs, all six swap directions, both solvers and time accrual. It is
validated against **1314 quote vectors + 8 rejection cases + 28 LUT + 20 arithmetic probes**, all
bit-exact against native execution of the pinned source, with **237 tests** and an **18/18** mutation
harness (`37_PREDICT_AMM_QUOTE_ENGINE_IMPLEMENTATION.md`). One Revision 5 claim was corrected in the
process: `I80F48::Mul` **floors** while `Div` truncates toward zero — R5 stated both truncate, which was
half wrong and would have diverged at the last ULP on every multiply.

**This still does not close OQ-1**, for three reasons that are unchanged by having a port:

1. The vectors come from **native** compilation of `sparkfun-labs/pm-amm@d5b407b6…`, not from the
   deployed BPF program.
2. Devnet (`f8c52a12…`) and mainnet-beta (`5507fbf8…`) run **different bytecode**, and neither has been
   compared with the port. No BPF-parity claim is made.
3. There is no `E2`, `E3` or `E4` evidence of any kind.

The close criterion is **0 base-unit difference across ≥100 random sizes and directions against the
program's executed output**. A bit-exact match against _source_ is necessary for that and is not it.
**Status: resolved in principle, still not closed.**

**Not permitted as a resolution:** substituting `estimateSwapOutput` for an exact quote. It is
`number`-typed, documented "client-side, for preview", and does not model accrual. Using it would
produce a baseline that can be wrong by more than the trader's slippage tolerance — worse than no
baseline, because it would be believed (`ADR-0004` §11.2).

---

## OQ-2 — Does a wallet display SPL transfer amounts well enough for MM-only's guarantee?

**Why it matters.** In C-B (MM-only) there is **no program-enforced minimum output**
(`ADR-0004` §6.4). The trader's protection is that the transaction they sign contains a transfer of
exactly `mm_out_raw` to them. That protects against the _counterparty_. It does **not** protect
against a compromised _builder_: a malicious backend could construct a transaction paying the trader
less than `min_out_raw`, and if the wallet does not surface transfer amounts, the trader would not
notice.

**Evidence required to close:** a documented test on devnet with Phantom and Solflare answering:
does the signing prompt display "you receive X YES"? Screenshots plus a written result.

**If the answer is no:** C-B requires an additional on-chain min-output mechanism, or must be
restricted/disabled (OQ-3).

---

## OQ-3 — Should MM-only (C-B) be enabled at all in v1?

**Why it is open.** C-B is a valid routing outcome and gives the trader the best price when an MM
beats the AMM. But its minimum-output guarantee is weaker than the AMM path (OQ-2). Enabling it is
a **product** decision, not a technical one.

**If disabled:** the feasible set is AMM-only ∪ split. C2 (MM must beat the AMM) still holds. The
product works with zero market makers **for markets whose AMM eligibility prerequisites hold** —
which today is no market at all, because E7 (an exact quote primitive) fails (OQ-1,
`13_DATABASE_DESIGN.md` §2.7.2). Disabling C-B does **not** make the system routable while OQ-1 is
open; it only narrows the feasible set once OQ-1 closes.

**Evidence required to close:** an explicit product decision recorded in `26_DECISION_LOG.md`, with
the disclosure text that will accompany C-B if it is enabled.

---

## OQ-4 — Is SPL `approve` delegation preferable to MM co-signing?

**Why it is open.** Co-signing requires the MM to be online at settlement (TD-8). `approve` would
let the trader submit alone, at the cost of a **standing allowance** — a persistent liability that
the MM could exercise later if the platform is compromised.

**Evidence required to close:** measured co-sign round-trip latency vs. the standing-allowance
security review. If latency is acceptable, co-signing wins on safety and OQ-4 is closed in its
favour.

---

## OQ-5 — Does the 1232-byte v0 limit hold for C-C across all four directions?

**Why it is open.** C-C carries 3 ATA creates + `pm_amm::swap` (12 accounts) + 2 SPL transfers +
a memo, with 2 signers. The measured two-signer evidence
(`packages/predict-adapter/evidence/evidence-two-signer.mts`) recorded **703 bytes for 2
instructions**, which is not the full C-C message.

**Evidence required to close:** the measured serialized size of the complete 7-instruction C-C
message for each of D1–D4, with all ATA creates present. If any exceeds 1232, address lookup tables
are required and the design changes.

---

## OQ-6 — What happens if the market resolves between quote and submission?

**Why it is open.** `pm_amm::swap` requires `!market.resolved` and `end_ts > now`. A market can
resolve inside the quote-to-submit window.

**Evidence required to close:** a simulation showing `MarketAlreadyResolved` reverts the whole
transaction atomically (including the MM leg), and a defined behaviour: re-route, or fail with a
typed market-level reason — **never** a silent partial fill.

---

## OQ-7 — Can the AMM baseline become independently verifiable on-chain?

**Why it is open.** `ADR-0008` §9.2 withdrew the claim. A third party cannot recompute the baseline
from a receipt that stores only `amm_baseline_out_raw`, because recomputation requires:

- reserves as of `lastAccrualTs` (not the stored reserves — F-05),
- `l_eff` at the quote's timestamp,
- the slot at which the state was read,
- the exact program version,
- the quote primitive's semantics.

**The upgrade path already exists in the schema:** `receipts.amm_baseline_evidence jsonb`
(nullable, NULL in v1) plus `market_state_snapshots` (immutable, slot-addressed, FK'd from
`rfq_sessions`).

**Evidence required to close:** populate `amm_baseline_evidence`, **commit its hash in the
settlement memo**, and ship a verifier that recomputes the baseline from an archival RPC at the
recorded slot and matches the committed hash. Until then the phrase "independently verifiable" must
not appear.

**Depends on:** OQ-1 (the evidence cannot be produced without an exact quote primitive).

---

## OQ-8 — Must pre-settlement artifacts be encrypted at rest?

**Why it is open.** `ADR-0006` §3 discloses that the following are **plaintext at rest**:
`rfq_sessions.amm_quote_json`, `quotes.in_amount_raw`/`out_amount_raw`,
`routing_decisions.candidates_json`/`chosen_plan_json`, `executions.plan_json`,
`executions.unsigned_tx_b64`, `executions.error_detail`.

Combined, they reconstruct the trader's `amount_raw` and `min_out_raw` before settlement. The AEAD
envelope currently covers only `intent_secrets`.

**Two honest positions:**

- **Disclose** (current): the confidentiality window is submission → RFQ open; after that, database
  readers can see the terms. Simple, no read-path cost.
- **Encrypt**: wrap these in the same AEAD envelope. Mechanically straightforward, but the
  application decrypts on every read, so it does **not** change the trust model — it only removes
  at-rest exposure (backup theft, replica access).

**Evidence required to close:** a reviewer decision, plus a measurement of the read-path cost if
encryption is chosen.

---

## OQ-9 — Is the salted commitment sufficient to defeat enumeration?

**Why it is open.** `ADR-0006` §7.2 found that the previous commitment —
`SHA256(canonical_json({intent_id, market, outcome, side, amount_raw, min_out_raw, expiry,
mm_allowlist}))` — is a **key-independent offline oracle**: the commitment is published on-chain and
retained permanently, and it is computed over the two fields the ciphertext protects. For typical
trade sizes, brute-forcing plausible `(amount_raw, min_out_raw)` pairs is cheap.

**The fix adopted in revision 3** is a random 32-byte salt in
`intent_commitments.commitment_salt`. With the salt, the commitment binds without being enumerable
**without the salt**.

**R4-02 correction — a salt alone was not enough, and revision 4 changed the construction.** Hashing
`(salt, amount_raw, min_out_raw)` directly into the published commitment still makes the digest an
oracle **for anyone who obtains the salt** — and the salt is readable by the app role and the owning
trader, so "obtains the salt" is not a hypothetical. The construction is now **two-level**
(`08_PRIVACY_MODEL.md` §4.3.1 is the single authoritative definition):

```
amount_commitment = SHA-256("shroudx.intent.amount.v1" ‖ 0x00 ‖ intent_id ‖ 0x00 ‖ in_amount_raw ‖ 0x00 ‖ min_out_raw)
commitment        = SHA-256("shroudx.intent.commitment.v1" ‖ 0x00 ‖ salt[32] ‖ 0x00 ‖ canonical_terms_json)
```

where `canonical_terms_json` contains the public terms plus the two **opaque digests**
`amount_commitment` and `mm_allowlist_hash` — never the raw amounts. A verifier holding only the
published commitment learns nothing about the amounts; a verifier holding the salt and the terms can
recompute everything. The published digest is no longer an amount oracle **even with the salt**.

**What the two-level form does not fix:** an attacker holding the salt **and** a candidate amount set
can still confirm a guess, because the salt is not a key. The construction removes the _published-digest_
oracle; it does not make the commitment a hiding scheme. TD-15 says so.

**The salt's location and retention are themselves the R3-02 correction.** Revision 2 put the salt in
`intent_secrets`, next to the ciphertext that the retention job deletes 90 days after the intent goes
terminal — which would have destroyed the salt exactly when historical receipt verification needs
it. The salt now lives in its own table, `intent_commitments`, which has **no delete path at all**:
no statement in the retention job, no grant to the retention role, and an append-only trigger
(`ADR-0006` §5.1.1, `13_DATABASE_DESIGN.md` §2.5.3). It is never published on-chain — the memo
carries the commitment digest only — and it is never returned to a market maker or included in a
receipt. Excluding the row from the deletion `WHERE` clause was explicitly rejected as the mechanism:
a rule that says "delete everything except this one row" is a rule a future edit silently breaks.

**What remains true after the fix:** an attacker holding _both_ the salt and the commitment can still
brute-force. The salt is inside the platform trust boundary (readable by the app role under audit,
the owning trader, and an operator/auditor break-glass) and is never published, so this is not a
regression — but it is not a zero-knowledge commitment either (TD-15). **The permanent-retention
obligation is itself a residual risk:** the salt can never be deleted or rotated, so a database
compromise plus a candidate-guess set is a permanent exposure. That is accepted in exchange for
historical receipt verifiability and is recorded as trust assumption T-17.

**Evidence required to close:** a test demonstrating (a) that an unsalted commitment over a small
amount space is enumerable in bounded time, and (b) that the salted form is not, for the same
space. Plus a decision on whether a hiding commitment scheme is required.

---

## P2-Q1 — Is 90 d / 1 y the right retention split?

**Current position:** 90 days for intent secrets and mirrors; 1 year for RFQ, quotes and routing;
permanent for receipts and confirmed plans.

**Why it is open:** these windows were chosen for a dispute period. **No external requirement
(legal, product or sponsor) has been cited for them.** Stating a retention period without a source
is exactly the kind of unsupported claim this repository forbids.

**Evidence required to close:** a retention requirement from the product or compliance side, or an
explicit acknowledgement that the windows are engineering judgement.

---

## P2-Q2 — (see OQ-8)

Merged with OQ-8; listed separately only because the P2 package references it by number.

---

## P2-Q3 — Does the transition trigger hold under real concurrency?

**Why it is open.** `db/state-machine.test.ts` (specified in `13_DATABASE_DESIGN.md` §2.12)
exhaustively tests transitions **sequentially**. Two sessions racing the same row — both reading
`state='QUOTE_SELECTED'`, both writing different targets — are not simulated. PGlite is
single-connection, so this cannot be tested locally (TD-1).

**Evidence required to close:** a real-Postgres test with two concurrent connections asserting that
exactly one transition commits and the other raises `check_violation`.

---

## P2-Q4 — Is `FOR UPDATE` on `rfq_participants` the right mutex?

**Why it is open.** Locking the participant row serialises quote submissions per `(rfq, mm)` without
introducing a lock table. The alternative is a Postgres advisory lock, which avoids widening the
lock footprint on a row that other queries read.

**Evidence required to close:** a concurrency benchmark, or a decision that the simplicity of the
row lock outweighs the contention.

---

## P2-Q5 — Populate `receipts.amm_baseline_evidence` in v1 or defer?

**Depends entirely on OQ-1.** The evidence cannot be produced without an exact quote primitive.
Until then the column stays NULL and the "independently verifiable" claim stays withdrawn.

---

## P2-Q6 — Is concurrent MM inventory exposure in scope for v1?

**Why it is open.** Inventory is verified on-chain **at plan time only**. `max_quote_in_raw` is a
per-quote commercial limit, not a solvency guarantee. Nothing prevents an MM from quoting on several
simultaneous RFQs and being unable to fill all of them.

**Consequence, stated honestly:** the affected trades void atomically (no user funds are lost), but
latency is wasted and the trader must re-route.

**Current position:** **out of scope for v1**, disclosed in `13_DATABASE_DESIGN.md` §2.6.1 and TD-14.

**Evidence required to close:** an inventory-reservation design, or an explicit decision to accept
the failure mode with the disclosed mitigation.

---

## P2-Q7 — Is a permanently retained commitment salt acceptable, or is a keyed/renewable scheme required?

**Why it is open.** R3-02 moved the commitment salt out of `intent_secrets` (which the retention job
deletes) into `intent_commitments`, which is **append-only and never purged** (D-028, D-029). That is
what makes a historical receipt re-verifiable years later, and it is also why a user who deletes their
account still leaves a salt behind. The salt is not personal data on its own — it is 32 random bytes
with no link to a wallet — but it is a permanent row keyed by `intent_id`, and the erasure promise is
therefore incomplete by construction.

The alternative is a **keyed or renewable commitment**: `commitment = H(key_epoch, salt, fields)`, where
`key_epoch` is destroyed on a schedule, so a receipt is verifiable only while its epoch key exists.
That trades permanent verifiability for time-bounded erasure. It is a real design choice, not a
detail, and it cannot be made by the implementation.

**Current position:** permanent retention is the **adopted** behaviour (D-028), and the residual is
**disclosed** in `08_PRIVACY_MODEL.md` and `20_OPERATIONS.md` §7.1. It is **not** claimed that erasure
is complete.

**Evidence required to close:** a retention/erasure requirement from the product or compliance side
that states whether historical receipts must remain verifiable indefinitely. Absent that requirement,
any answer is engineering judgement and must be labelled as such.

**Blocked while open:** nothing in v1 — the current behaviour is implemented and documented. What is
blocked is any **stronger erasure claim**, which is why the privacy documents say "disclosed residual"
rather than "deleted".

---

## P2-Q8 — Must `intent_commitments` be physically separated, or is logical separation enough?

**Why it is open.** The R3-02 guarantee rests on three mechanisms, all of which are **logical**:
(1) the retention job contains no `DELETE` against the table, (2) the retention role has no grant on
it, and (3) `reject_mutation()` blocks `UPDATE`/`DELETE` at the trigger level. All three fail together
if someone connects as the table owner and issues `TRUNCATE`, or if a future migration drops the
trigger. Physical separation — a separate schema, tablespace, database or host with independent
credentials — would make the salt survive a mistake in the primary database.

**Current position:** logical separation only. The trade-off is operational: a second database is a
second backup/restore path, a second failure mode, and a second thing to keep consistent, for a table
that holds one row per intent.

**Evidence required to close:** a threat that the logical controls demonstrably do not cover, or an
explicit decision that the operational cost is not worth it for v1.

**Blocked while open:** no claim that the salt is protected from a **privileged** operator or a
destructive migration. The documents say "append-only, no grant, trigger-enforced" — not "tamper-proof".

---

## P2-Q9 — Should `baseline_reason` distinguish the two unavailability causes in v1?

**Why it is open.** `rfq_sessions.baseline_reason` has five values (D-034):
`QUOTE_PRIMITIVE_UNAVAILABLE`, `MARKET_STATE_UNAVAILABLE`, `MARKET_NOT_EXECUTABLE`,
`ACCRUAL_MODEL_UNAVAILABLE`, `BASELINE_STALE`. Today **both** `QUOTE_PRIMITIVE_UNAVAILABLE` and
`ACCRUAL_MODEL_UNAVAILABLE` are caused by the same underlying gap (OQ-1: no exact quote primitive, so
no accrual-correct quote either), so the distinction is **untestable** — no code path can produce one
without the other. An enum value that cannot be reached is a value nobody can verify.

The same question applies one level up: `13_DATABASE_DESIGN.md` §2.7.2 defines E1–E12, but the
**evaluation of E1–E12 is not stored per routing attempt**. `baseline_reason` records the coarse cause;
it does not record which prerequisite failed, in what order they were checked, or what the observed
values were. So "why was this intent refused" is answerable only from logs.

**Current position:** keep all five values (the schema is written and the pairing `CHECK`s are tested),
accept that two of them are currently indistinguishable in practice, and do **not** add a per-attempt
prerequisite-evaluation table in v1.

**Evidence required to close:** either OQ-1 closing (which would make the two causes genuinely
distinct and testable), or a decision that per-attempt E1–E12 auditing is required, which would mean a
new table and a new write path on the hot route.

**Blocked while open:** any claim that a refused route is **fully auditable from the database**. It is
auditable from logs, and the coarse reason is stored; the prerequisite-level detail is not.

---

## OQ-10 — Is the E1–E12 prerequisite list complete for every composition and direction? (R4-08)

**Severity: High. This blocks any claim that a refused or failed settlement is attributable to a
named prerequisite.**

**Why it is open.** Revision 4 extended the AMM eligibility list from E1–E8 to E1–E12 after finding
that E5 counted two ATAs where `pm_amm::swap` requires three, that E4 was unconditionally required
when the SDK passes `None` for a creator-swapper, and that four prerequisites (market PDA
readability, MM inventory _balance_, fee-payer lamports, message size) were missing entirely
(`13_DATABASE_DESIGN.md` §2.7.2, `ADR-0008` §2.1). The corrected list is derived from the canonical
IDL (`src/idl/pm_amm.json`, 12 accounts for `swap`) and the SDK builder (`dist/index.js`
`buildSwap`), not from prose.

**What is still not proven.** Every row in the corrected list is a **source inspection** (`T1`).
None of it has been executed against a live market. Specifically:

1. **No transaction has been built, simulated or confirmed** — the devnet faucet is closed (TD-11), so
   the "prerequisite holds ⟹ the instruction succeeds" direction is untested.
2. **The list is derived for C-A and C-C.** C-B (MM-only) uses only SPL `transfer` instructions plus
   memo, and its prerequisite set is a strict subset — but that has not been enumerated
   instruction-by-instruction in a test.
3. **Completeness is not provable by inspection alone.** A missed prerequisite is invisible until a
   settlement fails for a reason no gate predicted. Only a devnet test matrix over
   direction × composition, with each prerequisite deliberately broken, can support a completeness
   claim.

**Evidence required to close:** a devnet integration matrix (4 directions × 3 compositions = 12
cells, `ADR-0004` §12.1) in which every prerequisite E1–E12 is individually violated and the
resulting failure is the **typed reason code** rather than an on-chain error. Requires funded wallets
(TD-11) and a selected RPC provider.

**Current position:** the list is documented, corrected, and **explicitly labelled as source-inspected
only**. `TESTING_STATUS.md` records the missing test matrix as outstanding, and no document claims the
list is complete.

**Blocked while open:** any statement of the form "SHROUDX refuses for exactly these reasons" and any
completeness claim about failure attribution.

---

## OQ-11 — Is the ATA rent figure and the "only missing ATAs" predicate exact enough to disclose? (R4-08)

**Severity: Medium. This affects a number shown to the trader in the fee preview and the
`INSUFFICIENT_TRADER_BALANCE` gate.**

**Why it is open.** E5 requires the trader to hold SOL for the associated token accounts that the
settlement will create. Two values are involved and neither is verified against a live cluster:

1. **The rent-exempt minimum per token account.** 2,039,280 lamports is computed from a 165-byte SPL
   token account at 6,960 lamports/byte-year over 2 years. The formula is standard, but the actual
   `getMinimumBalanceForRentExemption(165)` on the target cluster has **not been queried** — the value
   is derived, not observed.
2. **Which ATAs are actually missing.** The predicate must read `getMultipleAccountsInfo` for the
   three derived ATAs and charge only for the nulls. A conservative implementation that always
   assumes three overstates the requirement by up to 4,078,560 lamports and would refuse a trader who
   can afford the transaction.

**Evidence required to close:** a live `getMinimumBalanceForRentExemption(165)` read on the target
cluster, recorded with its slot; plus a test that the gate charges for exactly the missing set (0, 1,
2 or 3 accounts) against a real cluster state.

**Current position:** the formula and the predicate are documented as **derived** in
`ADR-0004` §7 and `13_DATABASE_DESIGN.md` §2.7.2, with the derivation shown. The number is not
presented as a chain-verified constant.

**Blocked while open:** quoting the trader an exact total-cost figure. The fee preview may state
"up to three token accounts may be created at ≈0.00204 SOL each, only if they do not already exist"
— it may not state a single exact number as fact.

---

## OQ-12 — Which is authoritative for the commitment, the formula or the published vector? (R5-D-01)

**Severity: High. Blocks every commitment implementation and the strengthening of the R4-02 gate.**

**Why it is open.** `docs/08_PRIVACY_MODEL.md` §4.3.1 defines the inner hashes with a `0x00`
separator. §4.3.5 publishes inner digests that reproduce only with `0x7c` (`|`), and an outer digest
that reproduces only over those (wrong) inner values. The independent verifier in Workstream D shows:

- formula with the vector's inputs → `amount_commitment = 7d2e74d9…`, `mm_allowlist_hash = f0cb2e70…`
- published → `03029808…` / `c35cc6be…`
- outer over the published inners → `d9218c85…` (matches)
- outer over the formula-derived inners → `fc40892a…` (does not match)

Both cannot be right. A third-party implementer cannot tell which value is intended.

**Why it was not silently fixed.** Choosing a side changes `D-036`, the constants in
`scripts/validate-schema.mjs` (`G_AMOUNT`, `G_MM`, `G_COMMITMENT`), the `intent_commitments` seed rows
and every test that cites the vector. It is a reviewed decision, not an audit edit. A warning erratum
was added to `08` §4.3.5; the formula and constants were left unchanged.

**Evidence required to close:** an independent recomputation recorded with its inputs, **plus** a
recorded decision choosing one side, **plus** the downstream updates applied and the gate strengthened
to recompute the **inner** digests (not only the outer one). The strengthened gate must then pass on
the corrected tree.

**Revision 6 progress — all mechanical criteria met, decision still pending review.** The evidence this
question asked for now exists:

- **Independent recomputation, recorded with inputs.** `packages/crypto/src/independent-verifier.ts`
  re-derives all three digests using only `node:crypto` — no `@noble/*`, no import from the production
  module — so agreement is not a shared-code artifact.
- **A recorded decision.** `34_COMMITMENT_CANONICALIZATION_REPAIR.md` §2 contains a ten-point
  canonicalization analysis and reaches an explicit decision: **the formula wins, every preimage
  boundary uses `0x00`**. Its status is **`PROPOSED — PENDING REVIEW`**, not approved.
- **Downstream updates applied.** The `docs/08` §4.3.5 vector now carries the corrected values
  (`7d2e74d9…` / `f0cb2e70…` / `fc40892a…`) with the superseded ones retained as a labelled historical
  regression fixture.
- **The gate now recomputes the inner digests.** `scripts/validate-schema.mjs` derives both inners from
  their own preimages and additionally asserts all four outer/inner separator combinations are pairwise
  distinct, pinning the mixed artifact to the published value. It passes **124/124** on the corrected
  tree, and `scripts/verify-commitment-gate.negtest.mjs` catches **6/6** inner-preimage defects while
  reproducing the Revision 5 blindness as a positive control.

**Why it is nevertheless still open.** The closure criterion says a _recorded decision_; this register
requires the decision to be reviewed, and a `PROPOSED — PENDING REVIEW` decision is not a decision.
Choosing the formula side changes `D-036`, the validator constants, the seed rows and every test citing
the vector. That is exactly the reviewed change this question demanded, and it has not been reviewed.

**Likely direction, now made concrete:** the formula. The analysis in `34` §2 shows the published
vector's `0x7c` boundary is inconsistent with the outer digest's own `0x00` boundary _within the same
construction_, so the two sides were never coherent; correcting the inner boundaries to `0x00` makes the
whole two-level construction uniform. This is a recommendation, not a ratification.

**Decided by:** architecture reviewer + implementer.

**Blocked while open:** treating the commitment digest as final. The implementation and its gate are
built and green, but the _values_ they assert are `PROPOSED — PENDING REVIEW`, so no receipt, seed row
or on-chain memo may cite a commitment digest as settled until this closes.

---

## P2-Q10 — Should MM inventory be reserved across concurrent RFQs?

**Why it is open.** E10 (`13_DATABASE_DESIGN.md` §2.7.2) checks that an MM's ATAs exist **and hold
the required balance** at plan time. That is a point-in-time read, not a reservation. Two concurrent
RFQs can both pass against the same MM balance; only one can settle, and the other aborts atomically
inside the transaction.

**Consequence, stated honestly:** no user funds are lost (the transaction reverts as a unit), but the
trader's signature is spent on a settlement that could not succeed, and the failure surfaces as an
on-chain revert rather than a routing rejection. Latency is wasted and the intent must be re-routed.

**Current position:** out of scope for v1 (`TECHNICAL_DEBT.md` TD-14). Disclosed, not mitigated.

**Evidence required to close:** an inventory-reservation design (a held-balance record per MM per
market with an expiry), or an explicit decision to accept the failure mode with the disclosed
consequence.

**Blocked while open:** any claim that `MM_INVENTORY_UNVERIFIED` guarantees the MM can fill.

---

## What this register deliberately does not do

- It does not mark any question resolved.
- It does not pick a default and hide it in code.
- It does not present an engineering judgement as a requirement.
- It does not claim that closing a question is sufficient to close the underlying risk.
