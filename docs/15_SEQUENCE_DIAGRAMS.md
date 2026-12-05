# SEQUENCE_DIAGRAMS.md — Phase 2

Status: **COMPLETE**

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
  │               │──────────────────────────────────►│ quoteSwap()      │
  │               │◄──────────── AmmQuote ────────────│                  │
  │               │                │                 │                  │
  │               │ encrypt terms  │                 │                  │
  │               │───────────────►│ AEAD+AAD        │                  │
  │               │◄── ciphertext ─│                 │                  │
  │               │ persist intent(RFQ_OPEN) + rfq + participants         │
  │               │                │                 │                  │
  │               │ broadcast MmRfqView (no wallet, no minOut) ──────────►│
  │◄── 201 intent │                │                 │                  │
  │               │                │                 │   sign quote     │
  │               │◄───────── POST /mm/rfqs/:id/quotes (signed) ─────────│
  │               │ verify Ed25519 │                 │                  │
  │               │ check expiry, direction, notional, nonce replay      │
  │               │ persist quote(VALID) + event      │                  │
  │               │                │                 │                  │
  │               │ on RFQ close (timer or all-responded):               │
  │               │ route → build ExecutionPlan (ADR-0008)               │
  │               │   baseline = quoteSwap(full N)  [mandatory]          │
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
   │────────────────►│ insert receipt (UNVERIFIED) + intent SETTLED + event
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
   │────────────────►│ update verification_status + evidence
   │                 │ (no UPDATE of receipt terms — append-only)
```

A DB row alone is **never** presented as proof. `GET /receipts/:id/verify` re-derives
everything from chain data and fails closed.

## 5. Routing algorithm (deterministic — the spec the tests encode)

Supersedes the earlier ranking algorithm, which enforced an AMM share floor. See `ADR-0008`.

```
INPUT: intent I (input token, amount N, minOut M), verified quotes Q[], live market state
OUTPUT: RoutingDecision { candidates[], chosenPlan, objectiveValue, rejections[] }

1. BASELINE (mandatory):
     B = quoteSwap(marketState(), full N)     // curve-rescaled; NEVER stored reserves
     if B unavailable or stale -> reject intent (AMM_BASELINE_REQUIRED)

2. ENUMERATE candidates (exhaustive over the enumerated set):
     AMM_ONLY  = { amm: B }
     for each q in Q:
       if q.inAmountRaw >= N   -> MM_ONLY(q) = { mm: q }
       if 0 < q.maxSize < N    -> SPLIT(q)   = { mm: q(x), amm: quoteSwap(N - x) }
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
