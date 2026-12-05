# DOMAIN_MODEL.md — Phase 2

Status: **COMPLETE**
Pure-TypeScript domain. No framework, DB, or SDK types cross this boundary. Everything here
is unit-testable without I/O.

---

## 1. Value objects (branded, validated at construction)

```ts
// All amounts are integer base units. No floats in money paths. Ever.
type RawAmount = number & { readonly __brand: 'RawAmount' };   // 6-dp base units
type Bps       = number & { readonly __brand: 'Bps' };         // 0..10_000
type MarketId  = string & { readonly __brand: 'MarketId' };    // pm-AMM u64 as decimal string
type Signature = string & { readonly __brand: 'Signature' };   // base58 tx signature
type Hex       = string & { readonly __brand: 'Hex' };

RawAmount.fromHuman('5.5', 6) -> 5_500_000   // throws on >6 dp, negative, NaN
RawAmount.mulBps(a, bps)      -> floored integer math
```

`MarketId` is a **string** because it is a `u64` and JS numbers lose precision above 2^53.
This is a real bug source in Solana code; the type prevents it.

## 2. Entities

### 2.1 User / Wallet

```
User { id, createdAt, role: 'trader' | 'operator' | 'admin' }
WalletLink { id, userId, address, cluster, verifiedAt }
Session { id, walletAddress, role, expiresAt, nonce }
```

Invariant: a `Session` exists only after a verified `signMessage` over a domain-separated
payload.

### 2.2 Market (read model, never authoritative)

```
MarketSnapshot {
  marketId, pda, name, yesMint, noMint, vault, authority,
  endTs, resolved, winningSide: 0|1|2,
  yesPrice, lEff, poolValue,
  yesSupply, noSupply,
  fetchedAt, source: 'chain', programDataHash
}
```

Invariant: `source` is always `'chain'`; `fetchedAt` is always present. There is no
`source: 'mock'` variant — the type makes fake data unrepresentable.

### 2.3 TradingIntent (the core aggregate)

```
TradingIntent {
  id, commitment, ownerWallet,
  marketId, outcome: 'yes'|'no', side: 'buy'|'sell',
  amountRaw, minOutRaw, slippageBps, expiresAt,
  state: IntentState, mmAllowlist: string[],
  createdAt, updatedAt,
  // confidential — stored only as ciphertext:
  //   amountRaw, minOutRaw, slippageBps, outcome, expiresAt
}
```

**IntentState** (explicit, total):

```
DRAFT ──► SUBMITTED ──► RFQ_OPEN ──► QUOTE_SELECTED ──► EXECUTING ──► SETTLED
              │             │                │               │
              │             │                │               └──► FAILED
              │             │                └──► RFQ_OPEN (next candidate on MM timeout)
              │             └──► EXPIRED | CANCELLED | REJECTED
              └──► REJECTED
Terminal: SETTLED | CANCELLED | EXPIRED | FAILED | REJECTED
```

Transition table (the single source of truth; the UI has no opinion):

| From           | To             | Guard                                      |
| -------------- | -------------- | ------------------------------------------ |
| DRAFT          | SUBMITTED      | intent signed by owner, market valid       |
| SUBMITTED      | RFQ_OPEN       | RFQ created                                |
| SUBMITTED      | REJECTED       | market invalid / validation failed         |
| RFQ_OPEN       | QUOTE_SELECTED | ≥1 valid quote OR AMM-only plan            |
| RFQ_OPEN       | EXPIRED        | now > expiresAt                            |
| RFQ_OPEN       | CANCELLED      | owner cancelled                            |
| QUOTE_SELECTED | EXECUTING      | settlement tx built + MM signature present |
| QUOTE_SELECTED | RFQ_OPEN       | MM co-sign timeout → next candidate        |
| QUOTE_SELECTED | EXPIRED        | now > expiresAt                            |
| QUOTE_SELECTED | CANCELLED      | owner cancelled                            |
| EXECUTING      | SETTLED        | chain confirmed                            |
| EXECUTING      | FAILED         | permanent on-chain failure                 |
| EXECUTING      | EXECUTING      | transient failure, bounded retry           |

Any pair not in this table throws `InvalidTransition`.

### 2.4 RFQ

```
RfqSession {
  id, intentId, openedAt, closesAt, state: 'OPEN'|'CLOSED'|'EXPIRED'|'CANCELLED',
  ammBaseline: AmmQuote,            // snapshot at open, used for price improvement
  participants: RfqParticipant[]
}
RfqParticipant { rfqId, mmId, notifiedAt, respondedAt?, quoteId? }
```

Invariant: the RFQ payload sent to an MM contains **no** `ownerWallet`, `userId`,
`minOutRaw` or `slippageBps`. Enforced by constructing a dedicated `MmRfqView` type — the
MM serialization path cannot reach the intent entity.

### 2.5 MarketMaker

```
MarketMaker {
  id, displayName, pubkey (Ed25519), status: 'PENDING'|'ACTIVE'|'SUSPENDED',
  supportedMarkets: string[] | '*', supportedOutcomes: ('yes'|'no')[],
  declaredCapacityRaw, createdAt, approvedAt?
}
MmStats {  // computed from events only
  quotesSubmitted, quotesRejected, quotesSelected, fills, failures,
  medianResponseMs, fillRate, lastSeenAt
}
```

Invariant: `MmStats` has no stored counters that can drift — it is a projection over
`quote_events` and `executions`.

### 2.6 Quote

```
Quote {
  id, rfqId, mmId, version,
  marketId, direction: SwapDirection,
  inAmountRaw, outAmountRaw,           // what the MM offers
  expiresAt, nonce,
  signature, verifiedAt?,
  state: 'RECEIVED'|'VALID'|'REJECTED'|'EXPIRED'|'SELECTED',
  rejectionReason?: QuoteRejectionCode
}
```

Invariant: once `state === 'VALID'`, the row is immutable (domain guard + DB trigger).

### 2.7 Execution / Settlement

```
Execution {
  id, intentId, quoteId | null,     // null = AMM-only route
  state: 'BUILDING'|'AWAITING_MM_SIG'|'AWAITING_TRADER_SIG'|'SUBMITTED'|'CONFIRMED'|'EXPIRED'|'FAILED'|'UNKNOWN',
  plan: ExecutionPlan, unsignedTxB64, mmSignature?, txSignature?,
  lastValidBlockHeight?, errorCode?, errorDetail?,
  createdAt, confirmedAt?
}

ExecutionPlan {
  ammLeg: { direction, inAmountRaw, minOutRaw, expectedOutRaw } | null,   // null = MM-only route
  mmLeg:  { mmId, transferAmountRaw, fromAta, toAta } | null,             // null = AMM-only route
  commitment, totalInRaw, expectedTotalOutRaw, priceImprovementRaw,
  policyFlags: string[]                                                   // e.g. 'amm_required'
}
```

**At least one leg is always present.** A plan with both legs null is unrepresentable and is
rejected by the constructor.

**The routing rule (deterministic, documented, tested) — see `ADR-0008`:**

```
Given intent (input token A, amount N, minOut M) and candidate MM quotes Q1..Qn (all valid):

  1. BASELINE (mandatory, ADR-0008 C1):
       ammQuote = live pm-AMM quoteSwap() for the FULL amount N   // rescaled to lastAccrualTs
       baseline = ammQuote.out
     If no fresh baseline can be produced → reject the intent (AMM_BASELINE_REQUIRED).
     No MM quote may substitute for the baseline.

  2. CANDIDATES (exhaustive, ADR-0008 §4.2):
       AMM_ONLY  = { amm: quoteSwap(N) }
       MM_ONLY_i = { mm: Qi }                    for each Qi with Qi.inAmountRaw >= N
       SPLIT_i   = { mm: Qi(maxSize x), amm: quoteSwap(N - x) }
                   for each Qi with 0 < Qi.maxSize < N, sized on the real curve

  3. FILTER (ADR-0008 §5): signature, expiry, direction compatibility,
     on-chain inventory, capacity, atomicity class, |legs| <= maxLegs.
     Every rejection is recorded with a typed reason — candidates are never silently dropped.

  4. OBJECTIVE (ADR-0008 §4.1): maximise total out, subject to
       sum(in) == N  and  totalOut >= M.
     There is NO term that rewards routing to the AMM and NO minimum AMM share.

  5. DETERMINISM: ties broken by total order —
       higher totalOut → larger AMM notional → lower source_id (lexicographic).
     Same inputs must yield the same plan, so a decision can be replayed.

  6. If no candidate satisfies totalOut >= M → reject the intent
       (MIN_OUTPUT_UNREACHABLE). Never relax M, never execute a worse plan.
```

This guarantees: **every intent is priced against pm-AMM, and the MM can only improve on the
AMM's executable price at the traded size** — never merely substitute for it. A plan that omits
the AMM leg is valid _only_ because an MM beat the AMM's own quote for that size.

### 2.8 Receipt

```
Receipt {
  id, executionId, intentCommitment, marketId, mmPublicKey | null,
  txSignature, ammLegaInRaw, ammLegOutRaw, mmLegInRaw, mmLegOutRaw,
  feeRaw, priceImprovementRaw, executedAt,
  verification: { status: 'UNVERIFIED'|'VERIFIED'|'FAILED', checkedAt, evidence },
  schemaVersion
}
```

Invariant: a receipt is created **only** from a `CONFIRMED` execution, and
`verification.status` is `UNVERIFIED` until the chain is re-read.

## 3. Domain errors (typed, exhaustive)

```ts
type DomainError =
  | { code: "INVALID_TRANSITION"; from: IntentState; to: IntentState }
  | { code: "INTENT_EXPIRED" }
  | { code: "MARKET_RESOLVED" }
  | { code: "MARKET_EXPIRED" }
  | { code: "INSUFFICIENT_LIQUIDITY" }
  | { code: "MIN_OUTPUT_UNREACHABLE" }
  | { code: "QUOTE_EXPIRED" }
  | { code: "QUOTE_INVALID_SIGNATURE" }
  | { code: "QUOTE_BELOW_BASELINE" }
  | { code: "QUOTE_DUPLICATE" }
  | { code: "MM_NOT_ELIGIBLE" }
  | { code: "MM_SUSPENDED" }
  | { code: "AMM_SHARE_BELOW_FLOOR" }
  | { code: "SETTLEMENT_CONFIRMATION_TIMEOUT" }
  | { code: "PM_AMM_ERROR"; pmCode: number; name: string }
  | { code: "UNAUTHORIZED" }
  | { code: "RATE_LIMITED"; retryAfterMs: number };
```

Every error has a stable code; no free-form strings reach the API.

## 4. Aggregate boundaries & transactions

| Aggregate                   | Transaction boundary                                                   |
| --------------------------- | ---------------------------------------------------------------------- |
| TradingIntent (+ its state) | one DB tx per transition, with `SELECT … FOR UPDATE`                   |
| RfqSession                  | one tx for open, one per quote insert                                  |
| Execution                   | one tx for build→AWAITING_MM_SIG; one for submit; one for confirm      |
| Receipt                     | created in the same tx as `CONFIRMED`; verification updates separately |

**Double-execution is prevented at three independent layers:** the intent state guard, the
`UNIQUE(quote_id)` index on `executions`, and the on-chain signature itself.

## 5. Ubiquitous language

| Term              | Meaning                                                      |
| ----------------- | ------------------------------------------------------------ |
| Intent            | A trader's private, signed expression of desired trade       |
| RFQ               | Request-for-quote session opened for an intent               |
| Quote             | A market maker's signed price/size offer                     |
| Plan              | The deterministic blend of the best quote + pm-AMM leg       |
| Execution         | The lifecycle of turning a plan into a confirmed transaction |
| Settlement        | The confirmed on-chain transfer of value                     |
| Receipt           | The verifiable record binding intent → quote → transaction   |
| Baseline          | The pure pm-AMM output for the full notional                 |
| Price improvement | `blendedOut − baseline`                                      |
