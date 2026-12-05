# SEQUENCE_DIAGRAMS.md — Phase 2

Status: **COMPLETE — revised 3, unapproved**

**Revision 3 changes.** §4 no longer shows the receipt being updated; verification **appends** to
`receipt_verifications`, because `receipts` is append-only by trigger. §5's baseline step no longer
names the nonexistent `quoteSwap()`/`marketState()` helpers and states that the exact quote is
unimplemented (OQ-1), so **step 1 currently always fails and no candidate is generated**. Diagrams
describe intended behaviour; none of this code exists.

---

## 1. Authentication (wallet signature, replay-safe)

```
Trader            Frontend                API                    DB
  │                  │                     │                      │
  │ connect wallet   │                     │                      │
  │─────────────────►│                     │                      │
  │                  │ GET /auth/nonce     │                      │
  │                  │────────────────────►│── insert nonce ─────►│
  │                  │◄─── nonce ──────────│                      │
  │ signMessage(     │                     │                      │
  │  "shroudx.login.v1|devnet|<nonce>|    │                      │
  │   <issuedAt>|<expiresAt>")            │                      │
  │─────────────────►│                     │                      │
  │                  │ POST /auth/wallet   │                      │
  │                  │────────────────────►│ verify Ed25519       │
  │                  │                     │ mark nonce used ────►│
  │                  │                     │ upsert user/wallet ─►│
  │                  │◄── session cookie ──│                      │
```

Replay defence: nonce single-use + expiry + domain + cluster in the signed payload.

## 2. Intent → RFQ → Quote → Select (the core flow)

```
Trader        API/domain        crypto        predict-adapter       MM agent(s)
  │               │                │                 │                  │
  │ POST /intents │                │                 │                  │
  │──────────────►│ validate market (live)            │                  │
  │               │──────────────────────────────────►│ fetch market     │
  │               │◄──────────── MarketSnapshot ──────│                  │
  │               │ validate: not resolved/expired,   │                  │
  │               │ liquidity ok, minOut reachable    │                  │
  │               │                │                 │                  │
  │               │ AMM baseline quote (rescaled)     │                  │
  │               │──────────────────────────────────►│ exactAmmQuote()  │
  │               │◄──────────── AmmQuote ────────────│                  │
  │               │                │                 │                  │
  │               │ encrypt terms  │                 │                  │
  │               │───────────────►│ AEAD+AAD        │                  │
  │               │◄── ciphertext ─│                 │                  │
  │               │ persist intent(RFQ_OPEN) + rfq + participants         │
  │               │                │                 │                  │
  │               │ broadcast MmRfqView: market, dir, RFQ SIZE ──────────►│
  │◄── 201 intent │                │                 │                  │
  │               │                │                 │   sign quote     │
  │               │◄───────── POST /mm/rfqs/:id/quotes (signed) ─────────│
  │               │ verify Ed25519 │                 │                  │
  │               │ check expiry, direction, notional, nonce replay      │
  │               │ persist quote(VALID) + event      │                  │
  │               │                │                 │                  │
  │               │ on RFQ close (timer or all-responded):               │
  │               │ route → build ExecutionPlan (ADR-0008)               │
  │               │   baseline = exactAmmQuote(full N) [mandatory, OQ-1]│
  │               │   enumerate AMM-only / MM-only / AMM+MM split        │
  │               │   filter, then maximise total out (no share floor)   │
  │               │ persist routing decision + intent(QUOTE_SELECTED)    │
  │◄── quote comparison + explanation ────────────────────────────────── │
```

## 3. Settlement (atomic; AMM-only or two-signer with an MM leg)

```
Trader        API/domain      predict-adapter        MM agent        Solana
  │               │                  │                  │              │
  │ POST /execute │                  │                  │              │
  │──────────────►│ re-validate: intent, quote, expiry, market, plan   │
  │               │─────────────────►│ build tx (plan-dependent):      │
  │               │                  │  1. createATA idempotent YES     │
  │               │                  │  2. createATA idempotent NO      │
  │               │                  │  3. pm_amm::swap  [if ammLeg]    │
  │               │                  │  4. spl transfer MM → trader     │
  │               │                  │     [if mmLeg]                   │
  │               │                  │  5. spl transfer trader → MM     │
  │               │                  │     (payment, same tx)           │
  │               │                  │  6. memo: commitment|rfqId       │
  │               │◄─ unsignedTx ────│  (feePayer = trader)             │
  │               │ persist execution(AWAITING_MM_SIG)   [MM leg only]  │
  │               │                  │                  │              │
  │               │ POST /mm/executions/:id/sign ──────►│              │
  │               │◄──── MM Ed25519 partial signature ──│              │
  │               │ verify partial sig against message   │              │
  │               │ persist execution(AWAITING_TRADER_SIG)             │
  │◄── unsignedTx │                  │                  │              │
  │ wallet.signTransaction           │                  │              │
  │ POST /submit  │                  │                  │              │
  │──────────────►│ validate sigs    │                  │              │
  │               │─────────────────►│ sendRawTransaction ─────────────►│
  │               │                  │◄──── signature ──────────────────│
  │               │ persist execution(SUBMITTED) + tx_signature         │
  │               │─────────────────►│ confirmTransaction(              │
  │               │                  │   sig, lastValidBlockHeight) ───►│
  │               │                  │◄──── confirmed / expired ────────│
  │               │ if expired → poll signature to lastValidBlockHeight │
  │               │   → CONFIRMED | EXPIRED | UNKNOWN (never guess)     │
```

**AMM-only plans skip steps 4–5 and the MM signature round-trip entirely** — the trader signs
alone. This is the default path when no MM quote is available or none beats the AMM.

**Atomicity:** every step above is one transaction. If the `pm_amm::swap` leg fails (e.g.
`SlippageExceeded 6007`), **the MM transfer and the trader's payment do not happen either**. If
the MM's transfer fails (insufficient inventory), the AMM swap does not happen. There is no
partial fill across legs, ever.

## 4. Receipt generation and verification

```
API/domain          DB             Solana
   │                 │                │
   │ execution CONFIRMED (single tx) │
   │────────────────►│ insert receipt (immutable) + intent SETTLED + event
   │                 │                │
   │ verify request  │                │
   │─────────────────────────────────►│ getTransaction(sig)
   │◄────────────────────────────────│ decoded tx
   │ checks:                          │
   │  • program id GV1FMG… in ix list  │
   │  • memo == SHA256(intent terms)   │
   │  • swap direction/amounts match plan
   │  • MM SPL transfer present        │
   │  • trader + MM signatures present │
   │  • confirmation status finalized  │
   │────────────────►│ APPEND receipt_verifications (seq = max+1)
   │                 │ (no UPDATE of the receipt row — append-only trigger)
```

A DB row alone is **never** presented as proof. `GET /receipts/:id/verify` re-derives
everything from chain data and fails closed.

**Revision 3 correction (Check C).** This diagram previously showed the receipt inserted as
`UNVERIFIED` and then `update verification_status + evidence` — an `UPDATE` to the receipt row. That
is impossible now: `receipts` is append-only, enforced by a `reject_mutation()` `BEFORE UPDATE OR
DELETE` trigger, and verification state is _derived_ from the latest `receipt_verifications` row
(`13_DATABASE_DESIGN.md` §2.11). The old diagram described the exact contradiction that table
resolves: a row cannot be both append-only and carry a mutable status field.

## 5. Routing algorithm (deterministic — the spec the tests encode)

Supersedes the earlier ranking algorithm, which enforced an AMM share floor. See `ADR-0008`.

**Revision 3 correction (R3-05/R3-06).** Step 1 below previously read
`quoteSwap(marketState(), full N)`. **Neither helper exists** in `@pm-amm/sdk` 0.2.0 — there is only
`estimateSwapOutput`, typed `number` and documented "client-side, for preview" — and substituting it
would produce a baseline that can be wrong by more than the trader's slippage tolerance. The exact
quote is an unimplemented contract (OQ-1), and because it is missing, **step 1 currently always
fails**, so no candidate is generated. The pseudo-code is a specification of intent, not a
description of running behaviour.

```
INPUT: intent I (input token, amount N, minOut M), verified quotes Q[], live market state
OUTPUT: RoutingDecision { candidates[], chosenPlan, objectiveValue, rejections[] }

1. BASELINE (mandatory):
     B = exactAmmQuote(snapshot, full N)      // curve-rescaled; NEVER stored reserves
     // exactAmmQuote is NOT implemented. OQ-1. estimateSwapOutput is NOT a substitute.
     if B unavailable or stale -> reject intent (AMM_BASELINE_REQUIRED)

2. ENUMERATE candidates (exhaustive over the enumerated set):
     AMM_ONLY  = { amm: B }
     for each q in Q:
       if q.inAmountRaw >= N   -> MM_ONLY(q) = { mm: q }
       if 0 < q.maxSize < N    -> SPLIT(q)   = { mm: q(x), amm: exactAmmQuote(N - x) }
                                 where x is solved on the real curve (ADR-0008 4.3)

3. FILTER each candidate; record a typed rejection reason for every drop:
     QUOTE_SIGNATURE_INVALID | QUOTE_EXPIRED | INCOMPATIBLE_DIRECTION
     QUOTE_SIZE_EXCEEDED | MM_INVENTORY_UNVERIFIED | ATOMICITY_UNSUPPORTED
     TOO_MANY_LEGS | INSUFFICIENT_IMPROVEMENT

4. SELECT the feasible candidate with the highest totalOut, subject to:
     sum(in) == N  and  totalOut >= M
   Tie-break (total order, no ties): higher totalOut, then larger AMM notional,
   then lower source_id lexicographically.

5. If no feasible candidate reaches M -> reject intent (MIN_OUTPUT_UNREACHABLE)
   Never relax M. Never substitute a worse plan.
```

Properties proven by tests: deterministic under input permutation; never omits the baseline
quote; never selects an MM leg that fails to beat the AMM at the traded size; never violates
`minOut`; **never applies a minimum AMM share**; every rejected candidate is explainable.

## 6. Failure paths

| Failure                | Path                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| No MM quotes           | RFQ closes → AMM-only plan → execute normally (labelled "AMM only")                                                        |
| MM quote invalid       | Rejected with code, recorded, excluded from ranking                                                                        |
| MM fails to co-sign    | Timeout → quote void, MM penalised, next candidate or AMM-only                                                             |
| AMM `SlippageExceeded` | Whole tx reverts atomically → `FAILED` with `PM_AMM_ERROR 6007`; intent returns to `QUOTE_SELECTED` for re-quote (bounded) |
| Confirmation timeout   | Poll to `lastValidBlockHeight`; `EXPIRED` or `UNKNOWN`; never `CONFIRMED`                                                  |
| RPC down               | `UPSTREAM_RPC_UNAVAILABLE`; execution stays `SUBMITTED`/`UNKNOWN`, reconciled later                                        |
