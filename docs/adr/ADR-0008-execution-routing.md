# ADR-0008 (REVISED) — Execution routing: a constrained optimizer, not a percentage floor

**Status:** **SUPERSEDES the original ADR-0008. NOT APPROVED — pending review.**
**Date:** 2026-12-05
**Superseded decision:** _"every settlement plan must route at least `AMM_MIN_SHARE_BPS`
(default 2500) of the input notional through `pm_amm::swap`."_
**Rejected by the product owner** as an arbitrary constraint that can force a worse fill.

---

## 1. Why the original decision was rejected

The original ADR rested on a sponsor requirement it never verified. It has now been verified,
and the requirement it assumed **does not exist**.

### 1.1 What the sponsor bounty actually says

**The full verified text, the verbatim quotes and the negative finding are recorded in
`docs/23_SPONSOR_REQUIREMENTS.md`.** That file is the citation of record; this section is the
summary.

Source (fetched 2026-12-05, primary): `hackathons.solana.com/hackathons/perps-and-prediction-markets`,
bounty _"Best use of the pm-AMM by PREDICT — Spark — $1,000"_.

> "Build a product that uses the $PREDICT pm-AMM as a core part of how it works."
> **Eligibility:** "The pm-AMM must be a core part of the product, not a side feature or a mock.
> Working code with a public repo and a short demo."
> **Judging criteria:** Traction (biggest weight — "number of users, trades, volume, and **fees
> generated on the pm-AMM**"); Why the pm-AMM; Narrative; **Depth of pm-AMM integration**;
> Product today; Standalone potential.

**There is no percentage, ratio, share, or minimum-volume requirement anywhere in the bounty.**
The original ADR's premise — that a floor was needed to satisfy the sponsor — was invented. The
requirement is _architectural depth_, judged qualitatively, plus on-chain fees.

Two further facts matter and are easy to miss:

1. The prize is **a $1,000 investment, not a grant**, and "if no submission meets the eligibility
   bar, no winner will be selected." It is also funded by a treasury futarchy proposal, i.e. it is
   discretionary — not a spec we can engineer to deterministically.
2. **Traction is the biggest weight**, measured in on-chain pm-AMM volume and fees. A floor that
   degrades fills would _reduce_ the metric being judged. The floor was not merely unnecessary; it
   was mildly counter-productive against the stated criteria.

**Process rule (from `23_SPONSOR_REQUIREMENTS.md` §6):** a claim of the form "the sponsor requires
X" must be quotable there before it may justify a design decision. This ADR exists because that
rule was violated once.

### 1.2 Why a floor is wrong on the merits, independent of the bounty

- It is **not incentive-compatible with the user**. The product's promise is best execution under
  the trader's constraints. A floor deliberately executes worse than an available better quote.
- It is **not a real guarantee**. `AMM_MIN_SHARE_BPS` constrained _notional routed_, not _fees
  generated_ or _integration depth_. An implementation could satisfy it and still be decorative.
- It **distorts the split logic**: the router would reduce a good MM fill to hit a number, which
  means the router's objective is no longer the trader's outcome — it becomes a policy engine.
  Mixing a policy constraint into an optimizer is how "best execution" claims become unfalsifiable.

**Decision: no percentage constraint exists anywhere in the routing path.** This ADR defines what
replaces it.

---

## 2. What "PREDICT as a core part" means without a floor

The sponsor's real requirement — depth of integration — is met by making the pm-AMM the
**pricing substrate and the guaranteed counterparty**, not by forcing a share of flow. Five
mechanically-checkable properties:

| #   | Property                                                                              | Why it is not decorative                                                                             | How it is verified                                                                                  |
| --- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| C1  | **Every intent is priced against the AMM.** No MM-only intent may skip the AMM quote. | The AMM is the reference price for 100% of flow, including flow the AMM does not win.                | Router rejects any plan lacking a fresh `quoteSwap` baseline (typed error `AMM_BASELINE_REQUIRED`). |
| C2  | **An MM fill must beat the AMM at that size**, or it is discarded.                    | The AMM is the incumbent that every MM quote is measured against; the AMM's real curve sets the bar. | `out_mm > out_amm` strictly, evaluated on executable amounts (§4).                                  |
| C3  | **The AMM is always executable as the counterparty of last resort.**                  | The product functions with zero market makers. MMs are an optimization, never a dependency.          | AMM-only path is the default route and is covered by its own integration test.                      |
| C4  | **Every receipt exposes the AMM leg and the improvement over it.**                    | The claim "we improve on the AMM" is falsifiable on-chain by anyone.                                 | `receipts.amm_in_raw`, `amm_out_raw`, `price_improvement_raw` (all NOT NULL).                       |
| C5  | **Split execution re-quotes the AMM at the residual size**, using the curve.          | Proves the integration is a real CFMM integration, not a linear "AMM = fixed price" stub.            | Split planner calls `quoteSwap` per candidate split point; golden test against the curve.           |

C1–C5 are what the original ADR was trying to buy with a number. They are stronger, because each
is a property of the code rather than an accounting ratio that can be satisfied superficially.

**Honest consequence, stated up front:** with no floor, a sufficiently competitive market maker can
take **100% of a given intent**. That is the correct outcome for the trader and it is disclosed in
the UI and in `08_PRIVACY_MODEL.md`/`09_TRUST_ASSUMPTIONS.md`. We do not hide it, and we do not
claim the AMM is in every transaction. Claiming otherwise would be false.

---

## 3. Model: the routing problem

### 3.1 Intent (what the trader wants)

```
Intent = { market, outcome ∈ {yes,no}, side ∈ {buy,sell},
           amount_raw, min_out_raw, slippage_bps, expires_at }
```

The trader's **input token** and **output token** are derived, not stored:

| outcome | side | input token | output token |
| ------- | ---- | ----------- | ------------ |
| yes     | buy  | USDC        | YES          |
| yes     | sell | YES         | USDC         |
| no      | buy  | USDC        | NO           |
| no      | sell | NO          | USDC         |

`min_out_raw` is denominated in the **output token** and is the trader's hard floor. It is never
revealed to a market maker (`08_PRIVACY_MODEL.md` §2).

### 3.2 Candidate legs

Two leg kinds, both normalized to the same shape:

```
LegQuote = {
  kind: "amm" | "mm",
  source_id,                     // null for AMM; mm_id for MM
  in_amount_raw,                 // input token consumed by this leg
  out_amount_raw,                // output token produced, NET of that leg's fees
  fee_raw,                       // fees taken inside the leg (informational)
  valid_until,                   // absolute expiry
  executable: boolean,           // see §5
  reject_reason?: RouteRejectReason,
}
```

- **AMM leg** — produced _only_ by `quoteSwap()`/`marketState()` from the vendored official
  helpers at the current `lastAccrualTs`. Quoting stored reserves directly is forbidden (F-05:
  over-promises 15–80% and fails with `SlippageExceeded (6007)`).
- **MM leg** — produced from a verified, signed MM quote. Direction is expressed from the
  **market maker's** perspective (`mm_gives`, `mm_receives`) and must satisfy the compatibility
  matrix in §5.2. The MM leg's `out_amount_raw` is what the trader receives from the MM.

### 3.3 Direction compatibility (a filter, not a heuristic)

The intent's output token must be what the MM **gives**, and the intent's input token must be what
the MM **receives**. Any other combination is rejected as `INCOMPATIBLE_DIRECTION`. This prevents
the pathological case where a split would have the trader both buying and selling the same outcome
in one transaction (a self-cross that pays two spreads for zero position change).

| intent   | acceptable MM leg (`mm_gives` → `mm_receives`) | rejected examples                          |
| -------- | ---------------------------------------------- | ------------------------------------------ |
| buy YES  | YES → USDC                                     | USDC → YES (MM also buying YES), NO → USDC |
| sell YES | USDC → YES                                     | YES → USDC                                 |
| buy NO   | NO → USDC                                      | USDC → NO, YES → USDC                      |
| sell NO  | USDC → NO                                      | NO → USDC                                  |

---

## 4. Objective and algorithm

### 4.1 Objective

Maximize the trader's **net output**, subject to hard constraints:

```
maximize   Σ_legs out_amount_raw
subject to Σ_legs in_amount_raw  = intent.amount_raw        (exact fill, no dust)
           Σ_legs out_amount_raw ≥ intent.min_out_raw       (trader's floor)
           ∀ leg: now ≤ leg.valid_until ≤ intent.expires_at
           ∀ leg: leg.executable = true
           |legs| ≤ routing.max_legs                        (config, default 2)
```

**No term in the objective rewards routing to the AMM.** That is the entire point of this ADR: the
AMM earns flow by being competitive, and it is competitive often because it is the only
counterparty that always exists.

### 4.2 Candidate enumeration (v1)

The feasible set is small and enumerated exhaustively — no heuristic, so the result is provably
optimal within the enumerated set:

1. **AMM-only** — always present (C1/C3).
2. **MM-only**, one per eligible quote — only if the quote covers the full size.
3. **AMM + one MM** (split) — only if `routing.allow_split` and the MM quote's max size is
   `0 < mm_size < amount_raw`. Multiple MM legs are **out of scope for v1** (§8).

### 4.3 Split sizing must use the curve, not a constant price

Because pm-AMM is a CFMM, the AMM's _marginal_ output per unit input worsens with size. A split of
`x` to the MM leaves `amount_raw − x` for the AMM, whose output must be re-quoted at that size:

```
out_total(x) = mm_out(x) + quoteSwap(amount_raw − x).out
```

The router solves this on the real curve. For a fixed-price MM quote `mm_out(x) = p · x`, the
optimum is where the AMM's marginal price equals `p`; the router finds it by evaluating
`quoteSwap` at candidate residuals (bounded bisection over integer base units, deterministic
tie-break: prefer the smaller AMM leg on ties, then the lower `mm_id` lexicographically).

**Do not** approximate the AMM as a linear price for split sizing. That is exactly the F-05 bug in
a different disguise, and it produces plans that revert with `SlippageExceeded`.

### 4.4 Determinism

Given the same inputs (intent + quote set + market state), the router **must** return the same
plan. All ties are broken by a total order: higher `out_amount_raw` → larger AMM notional → lower
`source_id`. Determinism is required so a routing decision can be replayed in a dispute and
verified by a third party.

### 4.5 Worked example (illustrative arithmetic, not a test fixture)

Intent: buy YES, `amount_raw = 1,000,000` (1.000000 USDC), `min_out_raw = 900,000`.

| candidate       | composition                        | `out_amount_raw`            | feasible                        |
| --------------- | ---------------------------------- | --------------------------- | ------------------------------- |
| AMM-only        | 1,000,000 → AMM                    | 950,000                     | ✅ baseline                     |
| MM-only         | 1,000,000 → MM @ 0.96              | 960,000                     | ✅ beats baseline by 100 bps    |
| split           | 400,000 → MM @ 0.96, 600,000 → AMM | 384,000 + 574,000 = 958,000 | ✅ but < MM-only                |
| MM-only (worse) | 1,000,000 → MM @ 0.94              | 940,000                     | ❌ loses to baseline → rejected |

Winner: **MM-only, 960,000**. The AMM leg is absent from the settlement — and that is the correct
answer. The AMM still did its job: it priced the intent and set the bar the MM had to clear.

---

## 5. Feasibility rules (each maps to a typed rejection reason)

| Rule                                                     | Reason code                | Notes                                               |
| -------------------------------------------------------- | -------------------------- | --------------------------------------------------- |
| AMM baseline quote present and fresh                     | `AMM_BASELINE_REQUIRED`    | C1. Freshness = quoted at current `lastAccrualTs`.  |
| MM quote signature verifies over canonical bytes         | `QUOTE_SIGNATURE_INVALID`  | ADR-0007.                                           |
| MM quote not expired at plan build **and** at submission | `QUOTE_EXPIRED`            | Uses `valid_until`, not receipt time.               |
| MM quote size ≤ MM declared capacity                     | `QUOTE_SIZE_EXCEEDED`      | Partial fill allowed only in a split.               |
| MM direction compatible (§3.3)                           | `INCOMPATIBLE_DIRECTION`   |                                                     |
| MM inventory actually on-chain at plan time              | `MM_INVENTORY_UNVERIFIED`  | Prevents quoting tokens it cannot deliver.          |
| Plan output ≥ `min_out_raw`                              | `BELOW_TRADER_MIN_OUT`     | Hard floor; never violated, never silently relaxed. |
| MM improvement ≥ `routing.min_improvement_bps`           | `INSUFFICIENT_IMPROVEMENT` | Config, **default 0**.                              |
| Atomicity class supported (§6)                           | `ATOMICITY_UNSUPPORTED`    |                                                     |
| `                                                        | legs                       | ≤ routing.max_legs`                                 | `TOO_MANY_LEGS` |     |

A rejected candidate is **recorded**, not dropped. The routing decision row stores every candidate
and its rejection reason so the decision is auditable (§7).

---

## 6. Atomicity: what may be composed in one transaction

This is the binding constraint on routing, and it comes from ADR-0004 (verified, not assumed):
`pm_amm::swap` has **exactly one signer** and forces `user_collateral.owner == user_yes.owner ==
user_no.owner == signer.key()`. Therefore:

| Composition                                   | Signers        | Atomic?         | Verdict                                                                                                                                   |
| --------------------------------------------- | -------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| AMM-only                                      | trader         | ✅              | **Supported** (default path)                                                                                                              |
| MM-only                                       | trader + 1 MM  | ✅              | **Supported**                                                                                                                             |
| AMM + 1 MM                                    | trader + 1 MM  | ✅              | **Supported** — proven: 2 instructions, 2 programs, 2 signatures, 703 bytes (`packages/predict-adapter/evidence/evidence-two-signer.mts`) |
| AMM + N MMs                                   | trader + N MMs | ✅ in principle | **Not in v1** — transaction size and per-signer coordination; see §8                                                                      |
| MM leg requiring an AMM swap funded by the MM | —              | ❌              | **Impossible** — falsified in ADR-0004 §1                                                                                                 |

A split plan is atomic in the same sense as any Solana transaction: either every leg lands or none
does. There is **no partial fill across legs**, ever.

---

## 7. Configuration (validated at boot, fail-closed)

All routing policy is configuration, never a literal in code. Extends `packages/config`.

| Variable                               | Type         | Default     | Meaning                                                                         |
| -------------------------------------- | ------------ | ----------- | ------------------------------------------------------------------------------- |
| `SHROUDX_ROUTING_MAX_LEGS`             | int 1..2     | `2`         | v1 supports at most AMM + 1 MM.                                                 |
| `SHROUDX_ROUTING_ALLOW_SPLIT`          | bool         | `true`      | Enables the AMM+MM split candidate.                                             |
| `SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS`  | int 0..10000 | `0`         | MM leg must beat the AMM by this much to be used. **Not a floor on AMM share.** |
| `SHROUDX_ROUTING_MAX_MM_QUOTES`        | int >0       | `8`         | Fan-out cap.                                                                    |
| `SHROUDX_ROUTING_MM_QUOTE_TTL_SECONDS` | int >0       | `45`        | Quote lifetime granted to MMs.                                                  |
| `SHROUDX_ROUTING_REQUIRE_AMM_LEG`      | bool         | **`false`** | Operator override; see below.                                                   |

### 7.1 `REQUIRE_AMM_LEG` — an operator policy, defaulted OFF, and flagged for review

This boolean exists only so an operator _could_ pin the AMM into every transaction. **It defaults
to `false` and the product never enables it.** When `true`, the feasible set is restricted to plans
containing an AMM leg, and every execution under it is tagged `policy:amm_required` in the routing
decision so the degraded fill is visible rather than hidden.

I am **not** proposing to turn it on. It is included because the alternative — hardcoding its
absence — would make a future operator policy change require a code change and a deploy. If the
reviewer prefers it removed entirely, that is a one-line deletion and the router is simpler.

### 7.2 What is deliberately NOT configurable

There is no `AMM_MIN_SHARE_BPS`, and there must never be one. If a future requirement genuinely
demands one, it needs its own ADR, with the requirement cited and its cost to the trader measured.

---

## 8. Deliberately out of scope for v1 (and why)

| Deferred                                                  | Reason                                                                                                                                                                                                               | Trigger to build                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Multiple MM legs per intent**                           | Each MM adds a signer and 2 token accounts; a v0 transaction is capped at 1232 bytes. Two MMs + AMM approaches that limit and multiplies coordination failure modes (any one MM not signing aborts the whole trade). | Post-v1, with address lookup tables and an escrow design. |
| **MM inventory escrow program**                           | Would require unaudited custom on-chain code — forbidden by the brief.                                                                                                                                               | After an audit.                                           |
| **Pre-approved SPL delegation instead of a co-signature** | A standing allowance is a persistent security liability and moves risk onto the trader; the co-signature model has no standing authority.                                                                            | Only if MM latency proves to be a real product blocker.   |
| **Cross-market / multi-leg portfolio routing**            | Not in the product scope; no user need established.                                                                                                                                                                  | Never, unless a product requirement appears.              |

---

## 9. Observability: every decision is explainable

A `routing_decisions` row is written for every intent that reaches routing:

```
{ intent_id, candidates: [LegQuote + reject_reason…], chosen_plan, objective_value,
  amm_baseline_out_raw, improvement_raw, improvement_bps, policy_flags, config_snapshot }
```

`config_snapshot` pins the routing config used, so a decision can be replayed against the config in
force at the time. A CLI/API surface (`route:explain <intent_id>`) renders it. This is what makes
"we route optimally" falsifiable rather than marketing.

---

## 10. Consequences

**Positive**

- The trader always gets the best enumerated execution. No policy term can override their outcome.
- PREDICT integration depth is proven by C1–C5, which are code properties, not accounting ratios.
- The AMM-only path is the default, so the product works with zero market makers.
- The split planner exercises the real curve, which is a much deeper pm-AMM integration than a
  fixed-price stub would be.
- Routing is auditable and deterministic; disputes are resolvable from stored data.

**Negative / accepted**

- A dominant MM can take 100% of flow. Disclosed; correct for the user.
- Split optimization costs extra `quoteSwap` evaluations per intent. Bounded (see §4.3); acceptable
  because intents are not high-frequency.
- The bounty's "fees generated on the pm-AMM" metric depends on MMs _not_ being able to beat the
  AMM at every size. In practice the AMM wins flow on markets without competitive MM coverage,
  which is the common case. We report this honestly rather than engineering flow to flatter a metric.

---

## 11. Alternatives considered

| Alternative                              | Verdict                       | Why                                                                                                       |
| ---------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Hard 25% AMM floor (`AMM_MIN_SHARE_BPS`) | **Rejected by product owner** | Arbitrary; degrades fills; unsupported by any sponsor requirement (verified §1.1).                        |
| Soft floor with penalty scoring          | Rejected                      | Same defect, harder to explain; still trades the user's outcome for a policy goal.                        |
| AMM-only routing                         | Rejected                      | Discards genuine price improvement and makes the RFQ/MM layer pointless.                                  |
| MM-only routing                          | Rejected                      | Breaks the product when MMs are absent; abandons the sponsor protocol as the counterparty of last resort. |
| Random/round-robin split                 | Rejected                      | Non-deterministic, unauditable, and not optimal.                                                          |
| Optimizer with no baseline quote         | Rejected                      | Violates C1; makes the AMM decorative, which is the actual thing the bounty forbids.                      |

---

## 12. Approval requested

1. **§2** — that C1–C5 are accepted as the definition of "pm-AMM is core", replacing a percentage.
2. **§4.3** — that split sizing must re-quote the curve (accepting the extra `quoteSwap` cost).
3. **§7.1** — whether `SHROUDX_ROUTING_REQUIRE_AMM_LEG` is retained (default `false`) or removed.
4. **§8** — that single-MM-leg routing is the correct v1 scope.
