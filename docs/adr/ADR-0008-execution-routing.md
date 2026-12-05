# ADR-0008 (REVISED 3) — Execution routing: a constrained optimizer with explicit quote contracts

**Status:** **NOT APPROVED — pending review.** Supersedes the original ADR-0008 (the 25% floor),
revision 1 and revision 2.
**Date:** 2026-12-05
**Sponsor requirement:** verified in `docs/23_SPONSOR_REQUIREMENTS.md`. **No percentage, ratio or
share requirement exists.** The 25% floor is not reintroduced in any form.

**Corrections in revision 2 (each responds to a review finding):**

| #   | Finding                                                                                                                    | Where  |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | `SHROUDX_ROUTING_REQUIRE_AMM_LEG` removed entirely — not defaulted off, **removed**                                        | §7     |
| 2   | A quote with one input/output pair does **not** authorise arbitrary partial fills; the router must not prorate             | §4     |
| 3   | "Provably optimal" withdrawn; replaced by a conditional proof + bounded exhaustive verification                            | §5     |
| 4   | Quote freshness defined at all four lifecycle stages                                                                       | §6     |
| 5   | C4 corrected: AMM leg fields are nullable for MM-only; baseline stays mandatory                                            | §2, §9 |
| 6   | The claim that the baseline is "independently verifiable on-chain" is withdrawn until the evidence is bound to the receipt | §9.2   |
| 7   | Multiple MM legs stay out of v1                                                                                            | §10    |

**Corrections in revision 3:**

| #         | Finding                                                                                                                                                                                               | Where    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **R3-05** | C1 was stated unconditionally ("every intent is priced against the AMM") while no exact quote primitive exists. C1 is now conditional: **no baseline ⟹ no route**, fail closed with a typed reason    | §2.1, §8 |
| **R3-06** | C3 said the AMM is "**always** executable as counterparty of last resort". It is not. C3 is now conditional on E1–E8, and the router must not promise a fallback for an inexecutable market           | §2.1, §8 |
| —         | Baseline availability became an explicit four-state gate (`PENDING`/`AVAILABLE`/`STALE`/`UNAVAILABLE`) that every candidate passes through                                                            | §2.1.1   |
| —         | §8 rewritten: market-level gates (E1–E8) separated from per-quote gates; the reason codes now match the canonical prerequisite list in `13_DATABASE_DESIGN.md` §2.7.2; a malformed table row is fixed | §8       |

---

## 1. Why the original decision was rejected (retained)

The original ADR required ≥25% of every intent's notional to route through `pm_amm::swap`. It
rested on a sponsor requirement that was never verified. It has now been verified
(`23_SPONSOR_REQUIREMENTS.md`) and **the requirement does not exist**. The bounty asks for the
pm-AMM to be "a core part of the product, not a side feature or a mock", and judges "fees
generated on the pm-AMM" — with no ratio of any kind.

Independently of the bounty, a floor is wrong: it deliberately executes worse than an available
better quote, and it turns the router's objective into a policy engine whose "best execution"
claim becomes unfalsifiable.

**There is no `AMM_MIN_SHARE_BPS` anywhere in this design, and there must never be one.**

---

## 2. What "pm-AMM is core" means without a floor

Five mechanically-checkable properties. **C1 and C3 are corrected in revision 3; C4 in revision 2.**

| #      | Property                                                                                                                                                                                                                         | Verification                                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** | **Every intent is priced against the AMM — when an AMM baseline exists.** No route may be produced without a fresh AMM baseline for the full input size; when no baseline exists, **no route is produced at all** (fail closed). | Router rejects with `AMM_BASELINE_REQUIRED`; `routing_decisions.amm_baseline_out_raw NOT NULL`; `rfq_sessions.baseline_state` must be `AVAILABLE` before any candidate is generated (§2.1.1) |
| **C2** | **An MM fill must beat the AMM at the traded size**, or it is discarded.                                                                                                                                                         | `mm_out(x) > amm_out(x)` strictly, on integer base units, at the actual fill size `x`                                                                                                        |
| **C3** | **The AMM is the counterparty of last resort _when the market is executable_.** The product works with zero market makers _for eligible markets_; for an ineligible market it does not work at all, and says so.                 | AMM-only is a candidate whenever E1–E8 hold (`13_DATABASE_DESIGN.md` §2.7.2); covered by its own integration test; **not** available for markets failing any prerequisite                    |
| **C4** | **Every receipt records the AMM baseline and the improvement over it** — _whether or not the AMM executed_. The AMM leg fields themselves are **NULL when the plan was MM-only**.                                                | `receipts.amm_baseline_out_raw NOT NULL`; `receipts.amm_in_raw`/`amm_out_raw` **nullable**, with `CHECK ((amm_in_raw IS NULL) = (amm_out_raw IS NULL))`                                      |
| **C5** | **Split sizing re-quotes the AMM at the residual size**, using the curve — never a linear price.                                                                                                                                 | Split planner calls the AMM quote primitive per candidate `x` (§4.3)                                                                                                                         |

### 2.1 C1 and C3 are conditional — the R3-05 / R3-06 correction

Revision 2 stated C1 as "every intent is priced against the AMM" and C3 as "the AMM is **always**
executable as counterparty of last resort". **Neither is true today, and the second is not true in
principle.** Both claims were unconditional and both are now conditional.

**Why C1 is conditional.** C1 requires an AMM baseline, and a baseline requires an exact quote
primitive. **No exact quote primitive exists** (`ADR-0004` §11.2, OQ-1): the SDK exposes only
`estimateSwapOutput`, which is `number`-typed, documented "client-side, for preview", and does not
model the stored-reserve accrual. Substituting it would produce a baseline that can differ from the
executed result by more than the trader's slippage tolerance — which is worse than no baseline,
because it would be _believed_. C1 therefore reads: **no baseline ⟹ no route**, and the system
represents the absence explicitly rather than fabricating a value.

**Why C3 is conditional.** "Always executable" fails for eight independent reasons, each of which is
a prerequisite the router checks before C-A may enter the candidate set:

| #   | Prerequisite                                                             | Failure code                  |
| --- | ------------------------------------------------------------------------ | ----------------------------- |
| E1  | Market exists, unresolved, `end_ts` at least `min_time_to_expiry_s` away | `MARKET_NOT_EXECUTABLE`       |
| E2  | `market.l_zero > 0` and reserves non-zero                                | `AMM_INSUFFICIENT_LIQUIDITY`  |
| E3  | `dao_usdc` ATA exists on-chain                                           | `MARKET_DAO_ATA_MISSING`      |
| E4  | `creator_usdc` ATA exists on-chain (F-15)                                | `MARKET_CREATOR_ATA_MISSING`  |
| E5  | Trader can create **both** YES and NO ATAs (~0.00204 SOL rent each)      | `INSUFFICIENT_TRADER_BALANCE` |
| E6  | A `market_state_snapshots` row exists at the baseline slot               | `MARKET_STATE_UNAVAILABLE`    |
| E7  | **An exact, fee- and accrual-correct quote can be computed**             | `AMM_BASELINE_REQUIRED`       |
| E8  | Program-data hash matches the configured expected hash                   | `PROGRAM_HASH_MISMATCH`       |

**The canonical list of these prerequisites is `13_DATABASE_DESIGN.md` §2.7.2 (E1–E8).** This table
is a summary; where they disagree, §2.7.2 governs.

**There is no AMM fallback for a market that is not executable.** If the AMM cannot execute, the
product must say so and refuse — it must not promise a fallback that does not exist, and it must not
silently route to MM-only (which C2 also forbids without a baseline). The user-facing statement is
"this market cannot be traded right now", with the typed reason.

**Honest consequence, stated up front:** a competitive MM can take **100% of an intent**. That is
correct for the trader. The product must not claim the AMM is in every transaction.

### 2.1.1 Baseline availability gates every candidate

The baseline's availability is an explicit state (`13_DATABASE_DESIGN.md` §2.7.1), and the router
reads it before generating any candidate:

| `rfq_sessions.baseline_state` | Router behaviour                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------- |
| `PENDING`                     | **No candidate may be generated.** RFQ may still be open; routing has not started.                  |
| `AVAILABLE`                   | Baseline-dependent candidates (C-A, C-C) permitted; C-B requires C2 against this baseline.          |
| `STALE`                       | **No candidate may be generated**; re-quote required. The stale value is retained as evidence only. |
| `UNAVAILABLE`                 | **No candidate may be generated.** Fail closed with the typed `baseline_reason`.                    |

**An intent can be accepted but not routed.** Acceptance is a commitment to attempt; routing is a
separate, later step that fails closed when the baseline is missing. Refusing to accept the intent
would conflate "we cannot price this right now" with "this intent is invalid", and would make the
product unusable whenever any prerequisite lags. The intent is bounded by `intents.expires_at`, and
an intent that never becomes routable is reported as `EXPIRED` with its blocking reason — never as a
silent success.

---

## 3. The routing problem

### 3.1 Intent

```
Intent = { market, outcome ∈ {yes,no}, side ∈ {buy,sell},
           amount_raw, min_out_raw, slippage_bps, expires_at }
```

Input/output tokens are derived (ADR-0004 §2). `amount_raw` is in the input token; `min_out_raw`
in the output token. `min_out_raw` is **never** revealed to a market maker.

### 3.2 Normalised leg shape

```
LegQuote = {
  kind: "amm" | "mm",
  source_id,                      // null for AMM; mm_id for MM
  in_amount_raw,                  // input consumed by this leg
  out_amount_raw,                 // output produced, NET of this leg's fees
  fee_raw,                        // informational
  valid_until,                    // absolute expiry (see §6)
  fill_contract,                  // MM only — see §4
  executable: boolean,
  reject_reason?: RouteRejectReason,
}
```

- **AMM leg** — produced only by the exact AMM quote primitive. Float "preview" helpers are
  forbidden (`ADR-0004` §11). Direction-dependent fee handling per `ADR-0004` §3.
- **MM leg** — produced from a verified, signed quote whose terms are enumerated in §4.

### 3.3 Direction compatibility (a filter, not a heuristic)

The intent's output token must be what the MM **gives**, and the intent's input what the MM
**receives**. Any other combination → `INCOMPATIBLE_DIRECTION`. This prevents a self-cross that
pays two spreads for zero position change.

| intent   | acceptable MM leg (`mm_gives` → `mm_receives`) | rejected              |
| -------- | ---------------------------------------------- | --------------------- |
| Buy YES  | YES → USDC                                     | USDC → YES, NO → USDC |
| Sell YES | USDC → YES                                     | YES → USDC            |
| Buy NO   | NO → USDC                                      | USDC → NO, YES → USDC |
| Sell NO  | USDC → NO                                      | NO → USDC             |

---

## 4. The split-quote contract (the substantive correction)

### 4.1 The defect this fixes

Revision 1 assumed a quote of _"960,000 YES for 1,000,000 USDC"_ could be prorated: fill 400,000
USDC and receive `400,000 × 0.96 = 384,000` YES. **That is an assumption the quote does not
authorise.** A single `(in, out)` pair is one point. It says nothing about:

- whether the MM will accept a **different** size at all;
- what price applies at a different size (for an MM with inventory and risk, it is generally
  **not** linear);
- whether the output should be rounded up, down, or refused at fractional base units.

Prorating a point quote is how a router silently manufactures an execution the counterparty never
agreed to. The MM would then either refuse to co-sign (trade fails after the trader has committed
UI time) or — worse — co-sign and deliver less than the router promised.

**Rule: the router may only use fills the signed quote explicitly authorises.**

### 4.2 Signed quote terms

Every MM quote carries these fields, all covered by the Ed25519 signature (ADR-0007):

| Field                                  | Type                 | Meaning                                                                                |
| -------------------------------------- | -------------------- | -------------------------------------------------------------------------------------- |
| `mm_gives`, `mm_receives`              | `{mint, amount_raw}` | The token pair and the **exact** amounts at the quoted size                            |
| `max_in_raw`                           | u64                  | Largest input the MM will accept                                                       |
| `min_fill_in_raw`                      | u64                  | Smallest input the MM will accept (0 = no floor)                                       |
| `fill_mode`                            | enum                 | `ALL_OR_NOTHING` \| `PARTIAL_LINEAR` — see §4.3                                        |
| `price_num`, `price_den`               | u64                  | Required when `fill_mode = PARTIAL_LINEAR`. Output per unit input as an exact rational |
| `rounding`                             | enum                 | `FLOOR` (only value in v1) — output rounds **down**                                    |
| `fee_bps`                              | u16                  | MM's own fee, **already included** in `price_num/price_den`; informational for display |
| `valid_until`                          | i64                  | Absolute unix timestamp (§6)                                                           |
| `min_out_floor_raw`                    | u64                  | MM's own floor: it will not sign a settlement paying the trader less than this         |
| `nonce`, `rfq_id`, `intent_commitment` | —                    | Replay binding (ADR-0007)                                                              |

### 4.3 The two fill modes

**`ALL_OR_NOTHING`** — the MM fills exactly `max_in_raw`, or not at all.

```
authorised(x) ⟺ x == max_in_raw
out(x)        = out_amount_raw            (the quoted amount, exactly)
```

The router **must not** construct a split with this quote. It may only use it as an MM-only plan
(if `max_in_raw == amount_raw`) or discard it.

**`PARTIAL_LINEAR`** — the MM authorises any size in `[min_fill_in_raw, max_in_raw]` at a
committed rate, with declared rounding.

```
authorised(x) ⟺ min_fill_in_raw ≤ x ≤ max_in_raw
out(x)        = floor(x × price_num / price_den)        // integer, floor, ≤ 1 unit conservative
```

This is an **explicit, signed authorisation** to fill any size in the range — not an inference from
a point quote. The MM has committed to the rate, including its fee.

### 4.4 Router obligations

| Obligation                                                        | Enforcement                                                                                         |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Never prorate an `ALL_OR_NOTHING` quote                           | `authorised(x)` is a hard predicate; a candidate failing it is rejected `QUOTE_FILL_NOT_AUTHORIZED` |
| Never fill below `min_fill_in_raw` or above `max_in_raw`          | Same predicate                                                                                      |
| Use the **signed** rate, never a derived one                      | `out(x)` computed only from `price_num/price_den`                                                   |
| Respect declared rounding                                         | `FLOOR` only; the router must not round up to hit `min_out_raw`                                     |
| Reject if the MM's `min_out_floor_raw` exceeds what the plan pays | `MM_FLOOR_VIOLATED`                                                                                 |

**Every rejected candidate is recorded** with its typed reason — never silently dropped.

### 4.5 Rounding, stated honestly

`FLOOR` means the trader can lose up to **< 1 base unit** per MM leg versus the exact rational.
This is disclosed, bounded, and in the MM's favour by construction (so the MM can always deliver
what it signed). It is not hidden inside a float.

---

## 5. Objective and the optimality claim (withdrawn and replaced)

### 5.1 Objective

Maximise the trader's net output over integer base units:

```
maximize   total_out(x) = mm_out(x) + amm_out(N − x)
subject to x ∈ authorised_fill_set(q)            (§4.3 — not a heuristic)
           total_out(x) ≥ min_out_raw            (hard floor, never relaxed)
           amm_out computed at residual (N − x)  (C5 — real curve, never linear)
           now ≤ valid_until ≤ intent.expires_at
           |legs| ≤ routing.max_legs
```

**No term rewards routing to the AMM.** That is the point of this ADR.

### 5.2 What is actually proven, and what is not

Revision 1 claimed the router "finds the optimum" by evaluating `quoteSwap` at candidate residuals
via bisection. **That claim was not justified.** Bisection on a function's derivative finds a
global maximum only if the function is **unimodal**, and that was asserted, not shown. The claim is
withdrawn.

What is true:

**Lemma 1 (monotonicity).** For a CFMM, `amm_out(s)` is non-decreasing in `s`; therefore
`amm_out(N − x)` is non-increasing in `x`. Proof: adding input to a constant-function market never
reduces output. Holds for pm-AMM by construction (`compute_swap_output` is monotone in `delta_in`).

**Lemma 2 (linear-leg monotonicity).** For `PARTIAL_LINEAR` with `FLOOR`, `mm_out(x) = floor(x·p)`
is non-decreasing in `x` and `mm_out(x) ≤ x·p`.

**Lemma 3 (concavity ⇒ unimodality — conditional, not assumed).** If `amm_out(s)` is concave in
`s`, then `total_out(x) = mm_out(x) + amm_out(N−x)` is concave in `x` (sum of a linear function and
a concave function composed with an affine map), hence **unimodal**, and ternary search over the
integer domain returns the exact integer maximiser.

> **Concavity of pm-AMM's `amm_out` is NOT assumed here.** It is a hypothesis about the deployed
> curve. It must be verified numerically before the ternary search may be relied on. The
> verification is a test, not a proof: `routing/amm-concavity.test.ts` samples the quote primitive
> across the tradeable range for many market states and asserts second differences ≤ 0 within a
> stated tolerance.

**Therefore the algorithm is specified as:**

```
if CONCAVITY_VERIFIED(state):
    x* = integer ternary search over [x_lo, x_hi]      // exact integer optimum, by Lemma 3
else:
    x* = exhaustive search over a bounded candidate lattice   // optimal *within the lattice*
    record policy_flag "concavity_unverified_fallback"
```

And the claim made is exactly one of:

- _"optimal within the enumerated candidate set, verified by exhaustion"_ — always true, because
  the set is finite and fully evaluated; or
- _"the exact integer optimum"_ — **only** when the concavity precondition test passes for that
  market state, and the test result is recorded in the routing decision.

**No unqualified "provably optimal" claim appears in the product, the API, or the UI.**

### 5.3 Exhaustive bounded verification (the test that backs the claim)

The optimiser is verified against brute force:

```
for 200 randomised market states × 4 directions × 50 quote shapes:
    brute = argmax over ALL x in [0, N]  (integer, full enumeration)
    fast  = router_optimise(...)
    assert total_out(fast) == total_out(brute)          // exact equality, integer
```

This is a **finite, exhaustive** check. It does not prove correctness for all inputs, and it is not
described as doing so. It proves the optimiser agrees with brute force on 40,000 cases, which is the
strongest statement available without a machine-checked proof.

For large `N` the brute-force reference is only feasible on a reduced domain; the test uses
`N ≤ 10^6` base units (1.0 token at 6 dp) with a documented reduction, and the reduction itself is
asserted to preserve the argmax on the cases where both are computable.

### 5.4 Determinism

Same inputs (intent + quote set + market state + config) ⇒ same plan. Total order for ties:
higher `total_out` → larger AMM notional → lower `source_id` lexicographically. Required so a
routing decision can be replayed in a dispute.

---

## 6. Quote freshness — defined at all four stages

A quote that is valid when selected but stale when submitted is a failed trade after the trader has
committed. Freshness is therefore a **per-stage** predicate, re-evaluated at each transition, not a
single check at selection.

| Stage                      | Predicate                                                                                                                                                                                                           | On failure                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **S1 — RFQ opening**       | `quote.valid_until > now + routing.mm_quote_ttl_seconds` at the moment the quote is **accepted into the RFQ**. Rejects quotes that arrive already near expiry.                                                      | `QUOTE_EXPIRED` — not stored                                                    |
| **S2 — Route selection**   | `quote.valid_until > now` when the routing decision is computed **and** `amm_baseline` was produced at the current `lastAccrualTs`.                                                                                 | candidate rejected `QUOTE_EXPIRED` / `AMM_BASELINE_STALE`; recorded             |
| **S3 — Transaction build** | `quote.valid_until > now + expected_confirm_budget` at build time. The baseline is **re-quoted**; if the AMM's output at the residual moved below the plan's `amm_min_out`, the plan is **rebuilt**, not submitted. | `PLAN_STALE` → re-route from S2                                                 |
| **S4 — Submission**        | Immediately before `sendRawTransaction`: `quote.valid_until > now`, `blockhash.lastValidBlockHeight ≥ currentHeight`, and the MM's co-signature is over **this exact message**.                                     | `SUBMISSION_WINDOW_EXPIRED` — intent returns to `QUOTE_SELECTED`, bounded retry |

**Bound on retries:** at most `routing.max_requotes` (default 2). Beyond that the intent fails with
`REQUOTE_BUDGET_EXHAUSTED`. This prevents an unbounded re-quote loop that could be used to grind a
trader's intent against changing prices.

**`valid_until` is an absolute unix timestamp**, not a duration, so it is unambiguous across
processes and survives a restart. It is part of the signed quote, so an MM cannot have its expiry
extended by the platform.

---

## 7. Configuration — `REQUIRE_AMM_LEG` is removed

All routing policy is configuration, never a literal in code.

| Variable                               | Type         | Default | Meaning                                                             |
| -------------------------------------- | ------------ | ------- | ------------------------------------------------------------------- |
| `SHROUDX_ROUTING_MAX_LEGS`             | int 1..2     | `2`     | v1 supports at most AMM + 1 MM                                      |
| `SHROUDX_ROUTING_ALLOW_SPLIT`          | bool         | `true`  | Enables the AMM+MM split candidate                                  |
| `SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS`  | int 0..10000 | `0`     | MM leg must beat the AMM by this much. **Not a floor on AMM share** |
| `SHROUDX_ROUTING_MAX_MM_QUOTES`        | int > 0      | `8`     | Fan-out cap                                                         |
| `SHROUDX_ROUTING_MM_QUOTE_TTL_SECONDS` | int > 0      | `45`    | Quote lifetime granted to MMs                                       |
| `SHROUDX_ROUTING_MAX_REQUOTES`         | int 0..5     | `2`     | Bounded re-route budget (§6)                                        |

### 7.1 Why `SHROUDX_ROUTING_REQUIRE_AMM_LEG` is deleted, not defaulted off

Revision 1 kept it as a defaulted-off operator override. That was wrong for three reasons:

1. **It is a floor with extra steps.** Setting it true reproduces exactly the rejected 25%
   behaviour, with a different name.
2. **A defaulted-off switch that must never be turned on is dead configuration.** It adds a boot
   validation surface, a test surface, and a `policy_flags` code path — all for a state the product
   must never enter.
3. **It creates a false impression of product flexibility.** The product's guarantee is best
   execution under the trader's constraints. A switch that can silently degrade every fill to
   protect the sponsor's metric is precisely the anti-pattern this ADR exists to prevent.

**Removed from `packages/config`, `.env.example`, and the test suite.** If a future requirement
genuinely demands an AMM leg in every settlement, it needs its own ADR citing that requirement and
measuring its cost to the trader.

---

## 8. Feasibility rules (each a typed rejection reason)

**Baseline and market eligibility come first.** They are checked before any candidate is generated,
so a market that cannot be priced or cannot execute is refused before the router looks at quotes.
These are the R3-05 / R3-06 additions; the canonical prerequisite list is
`13_DATABASE_DESIGN.md` §2.7.2.

| Rule                                                    | Reason code                   | Notes                                         |
| ------------------------------------------------------- | ----------------------------- | --------------------------------------------- |
| A baseline exists (`baseline_state = 'AVAILABLE'`)      | `AMM_BASELINE_REQUIRED`       | C1. **`PENDING`/`UNAVAILABLE` also map here** |
| The baseline is not stale                               | `BASELINE_STALE`              | `baseline_state = 'STALE'`; re-quote          |
| E1: market exists, unresolved, `end_ts` far enough away | `MARKET_NOT_EXECUTABLE`       |                                               |
| E2: `l_zero > 0` and reserves non-zero                  | `AMM_INSUFFICIENT_LIQUIDITY`  |                                               |
| E3: `dao_usdc` ATA exists on-chain                      | `MARKET_DAO_ATA_MISSING`      |                                               |
| E4: `creator_usdc` ATA exists on-chain                  | `MARKET_CREATOR_ATA_MISSING`  | F-15                                          |
| E5: trader can create both YES and NO ATAs              | `INSUFFICIENT_TRADER_BALANCE` |                                               |
| E6: a market-state snapshot exists                      | `MARKET_STATE_UNAVAILABLE`    |                                               |
| **E7: an exact quote primitive exists**                 | `AMM_BASELINE_REQUIRED`       | **fails today (OQ-1)**                        |
| E8: program-data hash matches                           | `PROGRAM_HASH_MISMATCH`       |                                               |

**Per-quote rules**, applied to each candidate once the market-level gates pass:

| Rule                                          | Reason code                 | Notes                   |
| --------------------------------------------- | --------------------------- | ----------------------- |
| Quote signature verifies over canonical bytes | `QUOTE_SIGNATURE_INVALID`   | ADR-0007                |
| Quote unexpired at this stage                 | `QUOTE_EXPIRED`             | §6                      |
| **Fill size authorised by the quote**         | `QUOTE_FILL_NOT_AUTHORIZED` | **§4.4 — the new one**  |
| Size within `[min_fill_in_raw, max_in_raw]`   | `QUOTE_SIZE_EXCEEDED`       |                         |
| Direction compatible                          | `INCOMPATIBLE_DIRECTION`    | §3.3                    |
| MM inventory on-chain at plan time            | `MM_INVENTORY_UNVERIFIED`   | ATA existence + balance |
| Plan output ≥ `min_out_raw`                   | `BELOW_TRADER_MIN_OUT`      | never relaxed           |
| Plan output ≥ MM's `min_out_floor_raw`        | `MM_FLOOR_VIOLATED`         | §4.2                    |
| MM improvement ≥ `min_improvement_bps`        | `INSUFFICIENT_IMPROVEMENT`  | default 0               |
| Atomicity class supported                     | `ATOMICITY_UNSUPPORTED`     | ADR-0004 §4             |
| `legs ≤ max_legs`                             | `TOO_MANY_LEGS`             |                         |

**Every reason code above is fail-closed:** no candidate, no plan, no transaction. There is no
"best effort" path, no approximate fallback, and no default that substitutes one reason for another.
`AMM_BASELINE_REQUIRED` and `BASELINE_STALE` are distinct on purpose: the first says "we have no
usable baseline for this RFQ", the second says "we had one and it aged out, re-quote". The
`baseline_reason` column (`13_DATABASE_DESIGN.md` §2.7.1) carries the finer distinction —
`QUOTE_PRIMITIVE_UNAVAILABLE`, `MARKET_STATE_UNAVAILABLE`, `MARKET_NOT_EXECUTABLE`,
`ACCRUAL_MODEL_UNAVAILABLE`, `BASELINE_STALE` — so an operator can tell "retry" from "escalate".
A product that collapsed these would be unable to say which.

---

## 9. Observability, and the correction to C4's verifiability claim

### 9.1 Every decision is recorded

A `routing_decisions` row is written for every routing attempt:

```
{ intent_id, attempt, candidates: [LegQuote + reject_reason…], chosen_plan,
  objective_value_raw, amm_baseline_out_raw, improvement_raw, improvement_bps,
  concavity_verified, policy_flags, config_snapshot, decided_at }
```

`config_snapshot` pins the routing config so a decision replays against the policy in force.
`attempt` is monotonic per intent, so re-routing appends rather than overwrites (§ P2).

### 9.2 The baseline is **not** currently "independently verifiable on-chain"

Revision 1 claimed a receipt makes "we improve on the AMM" falsifiable by anyone on-chain.
**That claim is withdrawn.** A third party cannot recompute the baseline from a receipt that only
stores `amm_baseline_out_raw`, because recomputing it requires the **inputs**:

- reserves as of `lastAccrualTs` (which are _not_ the stored reserves — F-05),
- `l_eff` at the quote's timestamp,
- the slot at which the state was read,
- the exact program version, and
- the quote primitive's semantics.

Until those are recorded **and bound to the receipt** (e.g. `receipts.amm_baseline_evidence` JSON
containing the above, with a hash committed in the memo), the honest statement is:

> The receipt records the baseline the platform computed. It lets a user or auditor check the
> platform's own arithmetic for internal consistency and detect a later change to the stored
> decision. It does **not** let an independent party recompute the baseline from chain data.

**Required to upgrade the claim** (tracked as **OQ-7**): implement `amm_baseline_evidence`,
commit its hash in the memo, and ship a verifier that recomputes the baseline from an archival RPC
at the recorded slot. Only then may "independently verifiable" be used.

### 9.3 What _is_ independently checkable today

| Fact                                                        | Independently verifiable?                      |
| ----------------------------------------------------------- | ---------------------------------------------- |
| The AMM leg's actual amounts                                | ✅ On-chain, from the transaction              |
| The MM leg's actual transfer amounts                        | ✅ On-chain                                    |
| The trade occurred, with these counterparties, at this slot | ✅ On-chain                                    |
| The **baseline** the platform claims                        | ❌ Platform-asserted (§9.2)                    |
| That the MM beat the baseline                               | ❌ Depends on the baseline                     |
| That the route was the best available                       | ❌ Depends on quotes that were never published |

This table is the honest limit of the "falsifiable" claim.

---

## 10. Deliberately out of scope for v1

| Deferred                         | Reason                                                                                                           | Trigger                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Multiple MM legs**             | Each MM adds a signer and two ATAs; a v0 message is capped at 1232 bytes and one non-signing MM aborts the trade | Separate reviewed ADR, with address lookup tables and an escrow design |
| MM inventory escrow program      | Unaudited custom on-chain code — forbidden by the brief                                                          | After an audit                                                         |
| Pre-approved SPL delegation      | Standing allowance is a persistent liability; co-signature has no standing authority                             | Only if co-sign latency proves a real blocker (OQ-4)                   |
| Cross-market / portfolio routing | No product requirement established                                                                               | Never, unless one appears                                              |
| `PARTIAL_TICK` / laddered quotes | Complexity without a demonstrated need; `PARTIAL_LINEAR` + `ALL_OR_NOTHING` cover v1                             | If MMs request it                                                      |

---

## 11. Consequences

**Positive**

- The trader gets the best execution **among fills their counterparty actually authorised**. No
  policy term can override their outcome.
- Integration depth is proven by C1–C5, which are code properties, not accounting ratios.
- AMM-only is a candidate **for every eligible market**, so the product works with zero market makers
  wherever the AMM can actually execute — and refuses explicitly where it cannot.
- Every rejection is typed and recorded, so "we route optimally" is inspectable.
- Removing `REQUIRE_AMM_LEG` removes a configuration state the product must never enter.

**Negative / accepted**

- A dominant MM can take 100% of flow. Disclosed; correct for the user.
- `ALL_OR_NOTHING`-only quotes cannot be split, so MMs that refuse partial fills lose split flow.
  This is their choice, not a platform limitation.
- The optimiser's exactness depends on a **runtime-verified** concavity precondition (§5.2). When
  it fails, the router falls back to a bounded lattice and says so in `policy_flags`.
- The baseline is not yet independently verifiable (§9.2), so the strongest current claim is
  internal consistency plus on-chain leg amounts.
- **While OQ-1 is open, no market is routable at all**, because C1 has no baseline to work with.
  This is the honest consequence of the conditional C1, and it is visible rather than papered over:
  `rfq_sessions.baseline_state = 'UNAVAILABLE'` with reason `QUOTE_PRIMITIVE_UNAVAILABLE`. The
  product must not describe this as "temporarily degraded" or promise a fallback.

---

## 12. Approval requested

1. **§2 / C4** — that nullable AMM-leg fields with a mandatory baseline is the correct encoding.
2. **§2.1** — that C1 and C3 are **conditional**, and that while OQ-1 is open no route can be
   produced (R3-05, R3-06).
3. **§2.1.1** — the four-state baseline gate that every candidate passes through, and that an intent
   may be accepted but not routed.
4. **§4** — the signed fill contract (`fill_mode`, `price_num/den`, `min_fill`, `max_in`,
   `min_out_floor_raw`) and the prohibition on prorating point quotes.
5. **§5.2** — the withdrawal of "provably optimal", replaced by a conditional proof + concavity
   precondition test + exhaustive bounded verification.
6. **§7** — that `SHROUDX_ROUTING_REQUIRE_AMM_LEG` is **deleted**, not defaulted off.
7. **§8** — the typed rejection codes, including the market-eligibility gates and the fail-closed
   rule that no approximate fallback exists.
8. **§9.2** — that the "independently verifiable baseline" claim stays withdrawn until OQ-7 is
   implemented.
9. **§10** — single-MM-leg routing is the correct v1 scope.
