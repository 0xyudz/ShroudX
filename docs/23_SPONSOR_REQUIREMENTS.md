# SPONSOR REQUIREMENTS — pm-AMM bounty, verified against the primary source

**Status:** **COMPLETE** (verified 2026-12-05)
**Purpose:** record, in one durable place, what the sponsor bounty actually requires — because a
requirement that lives only inside an ADR gets lost the next time the ADR is rewritten, and
because the previous version of `ADR-0008` invented a requirement that was never there.

**This document is the citation for every sponsor-driven decision in SHROUDX.** If a design
choice is justified by "the sponsor wants it", the justification must appear here, quoted, with a
URL. If it is not here, the sponsor did not ask for it.

---

## 1. The bounty

| Field   | Value                                                           |
| ------- | --------------------------------------------------------------- |
| Event   | Perps and Prediction Markets (Solana hackathon)                 |
| Bounty  | _Best use of the pm-AMM by PREDICT — Spark_                     |
| Prize   | **$1,000**                                                      |
| Funding | Discretionary (treasury proposal) — **not** a guaranteed grant  |
| Source  | `hackathons.solana.com/hackathons/perps-and-prediction-markets` |
| Fetched | 2026-12-05 (primary source, not a secondary summary)            |

## 2. What it requires — verbatim

> "Build a product that uses the $PREDICT pm-AMM as a core part of how it works. The pm-AMM is an
> automated market maker built for outcome tokens on Solana."

**Eligibility:**

> "The pm-AMM must be a core part of the product, not a side feature or a mock. Working code with
> a public repo and a short demo."

**Judging criteria (in the order stated, with the stated weight):**

1. **Traction (biggest weight)** — "how many users did you actually bring? We judge real,
   on-chain results, not plans or projections: number of users, trades, volume, and **fees
   generated on the pm-AMM**. Show us the numbers."
2. **Why the pm-AMM** — "show you understand the tech (docs). Explain why th…"
3. **Narrative**
4. **Depth of pm-AMM integration**
5. **Product today**
6. **Standalone potential**

## 3. What it does NOT require — the critical negative finding

**There is no percentage, ratio, share, fraction, or minimum-volume requirement anywhere in the
bounty text.** No clause states that any portion of flow must be routed to the pm-AMM, that the
AMM must appear in every transaction, or that MM fills must be capped.

This matters because the original `ADR-0008` asserted the opposite:

> "The sponsor bounty requires the pm-AMM to be _'a core part of how it works'_ … **Decision:**
> every settlement plan must route at least `AMM_MIN_SHARE_BPS` (default 2500 = 25%) …"

That was an invented requirement. It was rejected by the product owner, and the floor was removed
from the codebase. `docs/adr/ADR-0008-execution-routing.md` §1 records the reversal.

## 4. What the bounty means operationally

| Requirement                                  | How SHROUDX satisfies it                                                                                                                                                                                                                                                                   | Where it is verifiable                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| pm-AMM is "core", not a side feature or mock | The AMM is the **mandatory pricing baseline** for every routable intent (C1) and the **counterparty of last resort when the market is executable** (C3). An MM leg is admissible only if it beats the AMM's own curve at the traded size (C2). Split sizing re-quotes the real curve (C5). | `ADR-0008` §2, C1–C5; router tests                                           |
| "Working code", "public repo", "short demo"  | Real `pm_amm::swap` instructions on devnet; no mocks anywhere in a production path. Public repo and demo are submission artifacts, not code properties. **Status: not yet demonstrated** — no devnet transaction has been submitted or confirmed (TD-11).                                  | Evidence scripts; `TESTING_STATUS.md`                                        |
| "Fees generated on the pm-AMM" (traction)    | **Honestly reported, not engineered.** Fees accrue when the AMM wins flow — which happens whenever MM coverage is thin or uncompetitive. SHROUDX does **not** distort routing to inflate this metric.                                                                                      | `receipts.fee_raw`; routing decisions record the AMM's share of every intent |

### 4.1 The uncomfortable part of this table, stated rather than hidden

Two of the three rows above describe a capability the system **does not currently have**:

1. **C1 and C3 are conditional.** Both require an exact AMM quote, and **no exact quote primitive
   exists** (`ADR-0004` §11.2, OQ-1). Until it does, no intent can be routed at all — not to the
   AMM, not to an MM, not split. The "core" claim is therefore a claim about the _design_, not about
   a running system.
2. **"Working code" on devnet is not proven.** No transaction has been submitted or confirmed
   anywhere in this project; the devnet RPC faucet is closed (HTTP 410, TD-11). The settlement path
   has been _compiled_ for exactly one of twelve direction×composition cells.

**Why this is written here rather than left to the status documents.** The bounty requires the
pm-AMM to be core. It is tempting to present the architecture as though it already satisfies that,
because the design genuinely does make the AMM central. But a judge — or a reviewer — is entitled to
know the difference between _"the AMM is central to this design"_ and _"the AMM is settling trades
today"_. The first is true. The second is not yet true, and no document in this repository may
claim it.

**What would close the gap:** OQ-1 (a decision on the exact quote primitive) and TD-11 (funded
devnet wallets). Neither is a documentation problem, and neither can be closed by writing.

## 5. Consequences we accepted, stated plainly

1. **An MM may take 100% of an intent.** If an MM beats the AMM at the traded size, the AMM leg is
   absent from that settlement. This is the correct outcome for the trader. The product must not
   claim the AMM is in every transaction (`SECURITY_STATUS.md` §5, forbidden claims).
2. **The "fees generated on the pm-AMM" metric is not guaranteed.** It depends on real market
   conditions. We report the number we get rather than manufacturing it.
3. **The prize is discretionary.** "If no submission meets the eligibility bar, no winner will be
   selected." We cannot engineer to a deterministic outcome, so no design decision may depend on
   winning. Depth of integration is pursued because it is the right architecture, not because it
   is a scoring lever.
4. **No percentage floor was added, and none will be.** The bounty contains no ratio requirement
   (§3), so a floor would be an invented constraint that degrades the trader's fill. `AMM_MIN_SHARE_BPS`
   does not exist in this codebase and must never be reintroduced.
5. **The AMM can be unavailable, and the product says so.** A market whose eligibility
   prerequisites fail is not tradeable in v1. Promising an AMM fallback for an inexecutable market
   would be a false claim, and it is forbidden by `06_PRODUCT_REQUIREMENTS.md` §2.1.

## 6. Rule for future contributors

Any claim of the form _"the sponsor requires X"_ must be added to this file with a quote and a
source URL **before** it may justify a design decision. A requirement that cannot be quoted here
does not exist, and a design that depends on it is arbitrary.
