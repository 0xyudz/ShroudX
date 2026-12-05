# 25 — OPEN TECHNICAL QUESTIONS

**Status:** unresolved. None of these is decided. Each states the evidence required to close it.

An open question is only useful if it says what would answer it. Every entry below names the
**decision needed**, the **evidence that closes it**, **who must decide**, and **what is blocked**
while it stays open. Nothing here is silently decided elsewhere in the documentation.

---

## 0. Summary

| ID       | Question                                                                                                  | Blocks                                                             | Severity     |
| -------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------ |
| **OQ-1** | How is an exact, fee- and accrual-correct AMM quote obtained?                                             | **The split optimizer, the AMM baseline (C1), the entire AMM leg** | **Critical** |
| OQ-2     | Does a trader's wallet display SPL transfer amounts well enough for MM-only's guarantee to be meaningful? | MM-only (C-B) product viability                                    | High         |
| OQ-3     | Should MM-only (C-B) be enabled at all in v1?                                                             | Router feasible set                                                | High         |
| OQ-4     | Is SPL `approve` delegation preferable to MM co-signing?                                                  | Settlement latency design                                          | Medium       |
| OQ-5     | Does the 1232-byte v0 limit hold for C-C across all four directions?                                      | C-C feasibility                                                    | Medium       |
| OQ-6     | What happens if the market resolves between quote and submission?                                         | Failure taxonomy                                                   | Medium       |
| OQ-7     | Can the AMM baseline become independently verifiable on-chain?                                            | The "we beat the AMM" claim                                        | High         |
| OQ-8     | Must pre-settlement artifacts be encrypted at rest?                                                       | Privacy claim strength                                             | High         |
| OQ-9     | Is the salted commitment sufficient to defeat enumeration?                                                | Privacy claim strength                                             | Medium       |
| P2-Q1    | Is 90 d / 1 y the right retention split?                                                                  | Retention implementation                                           | Medium       |
| P2-Q2    | Encrypt `amm_quote_json`, `quotes.*_raw`, `candidates_json`, `plan_json`?                                 | (same as OQ-8)                                                     | —            |
| P2-Q3    | Does the transition trigger hold under real concurrency?                                                  | State-machine correctness                                          | High         |
| P2-Q4    | Is `FOR UPDATE` on `rfq_participants` the right mutex for version allocation?                             | Quote revision correctness                                         | Medium       |
| P2-Q5    | Populate `receipts.amm_baseline_evidence` in v1 or defer?                                                 | (depends on OQ-1)                                                  | —            |
| P2-Q6    | Is concurrent MM inventory exposure in scope for v1?                                                      | MM over-commitment risk                                            | Medium       |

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

**If disabled:** the feasible set is AMM-only ∪ split. C2 (MM must beat the AMM) still holds, and
the product still works with zero MMs.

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

**The proposed fix** is a random 32-byte salt in `intent_secrets.commitment_salt`. With the salt,
the commitment binds without being enumerable **without the salt**.

**What remains true after the fix:** an attacker holding _both_ the salt and the commitment can
still brute-force. The salt lives in `intent_secrets` — the same trust boundary as the ciphertext —
so this is not a regression, but it is not a zero-knowledge commitment either (TD-15).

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

## What this register deliberately does not do

- It does not mark any question resolved.
- It does not pick a default and hide it in code.
- It does not present an engineering judgement as a requirement.
- It does not claim that closing a question is sufficient to close the underlying risk.
