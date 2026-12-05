# DOMAIN_MODEL.md — Phase 2

Status: **COMPLETE — revised 3, unapproved**
Pure-TypeScript domain. No framework, DB, or SDK types cross this boundary. Everything here
is unit-testable without I/O.

**Revision 3 changes (R3-05/R3-06, Check C).** §2.7's guarantee is now explicitly conditional on an
AMM baseline existing, and states that **no plan of any kind is produced today** (E7 fails, OQ-1).
§2.8 moves verification off the receipt onto an append-only `ReceiptVerification` record, makes the
AMM leg fields nullable while keeping `ammBaselineOutRaw` mandatory (C4), and states why writing `0`
for an MM-only trade would fabricate an AMM execution. §3 drops `AMM_SHARE_BELOW_FLOOR` — a domain
error for the rejected minimum-share floor — and aligns the routing codes with ADR-0008 §8. **No
decision here is approved; this document is `ADOPTED (pending review)`.**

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
       ammQuote = exactAmmQuote(snapshot, N)   // rescaled to lastAccrualTs; NOT IMPLEMENTED (OQ-1)
       baseline = ammQuote.out
     If no fresh baseline can be produced → reject the routing attempt (AMM_BASELINE_REQUIRED).
     No MM quote may substitute for the baseline.
     `estimateSwapOutput` is NOT a substitute: it is `number`-typed, "client-side, for preview",
     and does not model accrual. Using it would yield a baseline wrong by more than slippage.

  2. CANDIDATES (exhaustive, ADR-0008 §4.2):
       AMM_ONLY  = { amm: exactAmmQuote(N) }
       MM_ONLY_i = { mm: Qi }                    for each Qi with Qi.inAmountRaw >= N
       SPLIT_i   = { mm: Qi(maxSize x), amm: exactAmmQuote(N - x) }
                   for each Qi with 0 < Qi.maxSize < N, sized on the real curve

     Because step 1 currently always fails, NO candidate below is ever generated today.

  3. FILTER (ADR-0008 §5): signature, expiry, direction compatibility,
     on-chain inventory, capacity, atomicity class, |legs| <= maxLegs.
     Every rejection is recorded with a typed reason — candidates are never silently dropped.

  4. OBJECTIVE (ADR-0008 §4.1): maximise total out, subject to
       sum(in) == N  and  totalOut >= M.
     There is NO term that rewards routing to the AMM and NO minimum AMM share.

  5. DETERMINISM: ties broken by total order —
       higher totalOut → larger AMM notional → lower source_id (lexicographic).
     Same inputs must yield the same plan, so a decision can be replayed.

  6. If no candidate satisfies totalOut >= M → no route (MIN_OUTPUT_UNREACHABLE).
       Never relax M, never execute a worse plan. Today this is unreachable in practice:
       step 1 fails first, so the outcome is AMM_BASELINE_REQUIRED, not MIN_OUTPUT_UNREACHABLE.
```

This guarantees: **every intent that is routed at all is priced against pm-AMM, and the MM can only
improve on the AMM's executable price at the traded size** — never merely substitute for it. A plan
that omits the AMM leg is valid _only_ because an MM beat the AMM's own quote for that size.

**Revision 3 (R3-05/R3-06) — the conditional that this paragraph used to omit.** The guarantee above
holds only **when an AMM baseline exists**. A baseline requires all eight AMM eligibility
prerequisites E1–E12 (`13_DATABASE_DESIGN.md` §2.7.2), and **E7 — an exact quote primitive — is not
satisfied today**, so in the current tree **no baseline can be computed and no plan of any kind is
produced**. An intent can be **accepted** (step 1 above) but not routed; the router fails closed with
`AMM_BASELINE_REQUIRED`. MM-only is **not** an escape hatch, because step 4's objective is defined
relative to a baseline. Reading the paragraph above as an unconditional promise — "every intent gets
a plan, priced against the AMM" — would be the exact claim `ADR-0008` §2.1.1 withdrew.

### 2.8 Receipt

```
Receipt {
  id, executionId, intentCommitment, marketId, mmPublicKey | null,
  txSignature, ammLegaInRaw | null, ammLegOutRaw | null, ammBaselineOutRaw,
  mmLegInRaw | null, mmLegOutRaw | null,
  feeRaw, priceImprovementRaw, executedAt,
  schemaVersion
}

ReceiptVerification {              // append-only, N per receipt, never on the receipt row
  receiptId, seq, status: 'VERIFIED'|'FAILED', checkedAt, evidenceJson
}
```

Invariant: a receipt is created **only** from a `CONFIRMED` execution, and it is **never updated**.
Its verification state is _derived_ — `ORDER BY seq DESC LIMIT 1` over `receipt_verifications` — not
stored on the receipt. Re-verification appends a new row, so a receipt checked at slot _N_ against an
RPC later shown to serve stale data remains re-checkable without rewriting history
(`13_DATABASE_DESIGN.md` §2.11).

**Revision 3 (C4) — the AMM leg fields are nullable, and the baseline is not.** A receipt with only
an MM leg has no AMM amounts to report, so `ammLegaInRaw`/`ammLegOutRaw` are `null`; `ammBaselineOutRaw`
is `NOT NULL`, because C1 says no route exists without a baseline. Writing `0` into the AMM columns
for an MM-only trade would fabricate an AMM execution that did not happen. The earlier single
`verification` field on the receipt is what forced `receipts` to be both append-only and mutable —
that contradiction is what `receipt_verifications` resolves (Check C, `ADR-0006` §8).

## 3. Domain errors (typed, exhaustive)

```ts
type DomainError =
  | { code: "INVALID_TRANSITION"; from: IntentState; to: IntentState }
  | { code: "INTENT_EXPIRED" }
  | { code: "MARKET_RESOLVED" }
  | { code: "MARKET_EXPIRED" }
  | { code: "MIN_OUTPUT_UNREACHABLE" }
  | { code: "QUOTE_EXPIRED" }
  | { code: "QUOTE_INVALID_SIGNATURE" }
  | { code: "QUOTE_BELOW_BASELINE" }
  | { code: "QUOTE_DUPLICATE" }
  | { code: "MM_NOT_ELIGIBLE" }
  | { code: "MM_SUSPENDED" }
  | { code: "MM_FLOOR_VIOLATED" }
  | { code: "BELOW_TRADER_MIN_OUT" }
  // Routing rejection codes — canonical set, ADR-0008 §8. `13_DATABASE_DESIGN.md`
  // §2.7.2 is the single home of the E1–E12 prerequisites these map to.
  | { code: "AMM_BASELINE_REQUIRED" } // no usable baseline, incl. E7 (fails today, OQ-1)
  | { code: "BASELINE_STALE" } // baseline exists but aged out; re-quote
  | { code: "MARKET_NOT_EXECUTABLE" } // E1
  | { code: "AMM_INSUFFICIENT_LIQUIDITY" } // E2
  | { code: "MARKET_DAO_ATA_MISSING" } // E3
  | { code: "MARKET_CREATOR_ATA_MISSING" } // E4 (F-15)
  | { code: "INSUFFICIENT_TRADER_BALANCE" } // E5
  | { code: "MARKET_STATE_UNAVAILABLE" } // E6
  | { code: "PROGRAM_HASH_MISMATCH" } // E8
  | { code: "SETTLEMENT_CONFIRMATION_TIMEOUT" }
  | { code: "PM_AMM_ERROR"; pmCode: number; name: string }
  | { code: "UNAUTHORIZED" }
  | { code: "RATE_LIMITED"; retryAfterMs: number };
```

Every error has a stable code; no free-form strings reach the API.

**Revision 3 correction to this union.** It previously carried **`AMM_SHARE_BELOW_FLOOR`**. That
code encoded the 25% `AMM_MIN_SHARE_BPS` floor, which was rejected and deleted (ADR-0008 §7) — a
domain error for a policy the product does not have is dead code that implies the policy exists.
`INSUFFICIENT_LIQUIDITY` was also replaced by the canonical `AMM_INSUFFICIENT_LIQUIDITY`, and the
six other E-gate codes were added, so this union and ADR-0008 §8 cannot drift apart. The finer
causes of an absent baseline live in `rfq_sessions.baseline_reason`, not in this union.

## 4. Aggregate boundaries & transactions

| Aggregate                   | Transaction boundary                                                       |
| --------------------------- | -------------------------------------------------------------------------- |
| TradingIntent (+ its state) | one DB tx per transition, with `SELECT … FOR UPDATE`                       |
| RfqSession                  | one tx for open, one per quote insert                                      |
| Execution                   | one tx for build→AWAITING_MM_SIG; one for submit; one for confirm          |
| Receipt                     | created in the same tx as `CONFIRMED`; verification **appends** separately |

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
