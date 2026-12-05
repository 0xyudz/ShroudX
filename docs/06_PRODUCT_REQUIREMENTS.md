# PRODUCT_REQUIREMENTS.md — Phase 1

Status: **COMPLETE — awaiting approval**
Codename: SHROUDX (working name; not approved for release)

---

## 1. Problem

A trader who wants to buy YES on a Solana prediction market must broadcast a transaction
that reveals, before it lands: which market, which outcome, how much, and from which wallet.
On a thin AMM that is exploitable — the trade is visible, the price impact is knowable, and
the wallet is linkable to a history of positions. Separately, a trader has exactly one
execution venue (the AMM curve) and no way to solicit better prices.

## 2. Product

A **private intent execution layer** in front of PREDICT pm-AMM:

1. Trader expresses an intent ("buy YES on market M with ≤ N USDC, min output X, expires T").
2. The intent is **confidential at rest and confidential from market makers' identity view**;
   only the terms required to quote are disclosed, and only to approved market makers.
3. Approved market makers return **sealed, signed quotes** competing to fill all or part of it.
4. A **deterministic router** evaluates three candidate plans — AMM-only, MM-only, and an
   AMM+MM split — against the live pm-AMM curve and the verified MM quotes, and selects the
   plan that maximises the trader's net output under their constraints (`ADR-0008` §4).
5. Settlement executes as **one atomic transaction**: the real pm-AMM `swap` instruction when
   the plan contains an AMM leg, plus real SPL transfers from the market maker, signed by both
   parties (`ADR-0004`).
6. A **verifiable receipt** binds the intent, the selected quote and the on-chain transaction.

### 2.1 Non-negotiable product truth

- **PREDICT pm-AMM is the pricing substrate for every routable intent and the counterparty of last
  resort _when the market is executable_.** No intent may be routed without a fresh, curve-derived
  AMM baseline quote, and an MM leg is only admissible if it beats that baseline at the traded
  size. **The AMM-only plan is available only when the AMM eligibility prerequisites hold**
  (`13_DATABASE_DESIGN.md` §2.7.2, E1–E12) — it is not unconditionally available, and the product
  must not say it is.
- **There is no minimum AMM share.** A market maker that beats the AMM at the traded size may
  take 100% of an intent; forcing an inferior fill to satisfy a ratio would violate the
  product's core promise (best execution under the trader's constraints). See `ADR-0008`,
  which supersedes the rejected 25% floor.
- If no market maker quotes **and the baseline is available**, the trade still executes against
  pm-AMM. This is a normal degraded path, not a mock.
- **If the baseline is unavailable, no route is produced.** The product fails closed with a typed
  reason. It does not fall back to an approximate price, does not substitute a preview helper for an
  exact quote, and **does not promise an AMM fallback when the market is not executable**. A market
  missing `creator_usdc` or `dao_usdc`, or one whose reserve snapshot has aged out, is not tradeable
  in v1 — and the UI says so rather than failing at signature time.
- **A participating market maker receives the market, the direction and the RFQ size.** This is
  required to quote and is disclosed to the user, not buried. A market maker never receives the
  trader's wallet address before broadcast, the trader's limit price, or another MM's quote.
- **The backend operator can read every intent term.** SHROUDX does not protect a user's
  information from the operator, and no product surface may imply otherwise.
- Privacy claims are bounded and stated in `08_PRIVACY_MODEL.md`. The product is **not**
  described as anonymous, untraceable, fully confidential, or trustless.

**Why the availability wording is this careful (R3-05, R3-06).** Revision 2 said the AMM-only plan
was "always available, so the product works with zero market makers". That claim is false today:
there is **no exact AMM quote primitive** (OQ-1), so no baseline can be computed, so no plan can be
routed. It is also false in principle for markets that fail an eligibility prerequisite. Stating it
unconditionally would have put a promise in the product requirements that the architecture cannot
keep — exactly the class of defect this revision exists to remove.

**The honest v1 position:** an intent can be **accepted** while OQ-1 is open, but it cannot be
**routed**. Acceptance commits to an attempt; routing fails closed with `AMM_BASELINE_REQUIRED`.
The UI must present this as "we cannot price this market yet", never as "your trade is in progress".

## 3. Users

| Group        | Need                                           | Success signal                                    |
| ------------ | ---------------------------------------------- | ------------------------------------------------- |
| Trader       | Trade without pre-trade exposure; better fills | Fill ≥ AMM baseline; no pre-trade leak            |
| Market maker | Authenticated, reliable flow; fair competition | Quotes validated; settlement never fails silently |
| Operator     | Control, observability, incident response      | Every action audited; abuse stoppable             |
| Integrator   | Stable API/SDK                                 | Documented contracts + working examples           |

## 4. Functional requirements

Requirement IDs are stable and referenced by `12_FEATURE_ACCEPTANCE_CRITERIA.md`.

### MODULE A — Market discovery

- **A1** List markets read live from pm-AMM (`fetchMarkets` batched), never fabricated.
- **A2** Search by name; filter by status (open / expiring / expired / resolved) and category.
- **A3** Detail view: YES/NO price from rescaled reserves, expiry, liquidity (`L_eff`, pool
  value), resolution status and resolver (market authority).
- **A4** Distinguish **live chain data** from **indexed data** with an explicit freshness
  timestamp and a stale badge.
- **A5** Market validation before trading: not resolved, not expired, ≥ 300 s remaining,
  liquidity above threshold, program-data hash matches config.
- **A6** Explicit unavailable state when RPC fails; never fall back to cached-as-live.

### MODULE B — Private trading intent

- **B1** Create intent: market, outcome, side (buy/sell), input amount, min output,
  slippage bps, expiry, optional MM restriction.
- **B2** Intent is persisted with sensitive fields encrypted (AEAD); only a commitment hash
  is public-facing.
- **B3** States: `DRAFT → SUBMITTED → RFQ_OPEN → QUOTE_SELECTED → EXECUTING → SETTLED`,
  terminal `CANCELLED | EXPIRED | FAILED | REJECTED`. Invalid transitions are rejected by
  the domain layer (not the UI).
- **B4** Cancel before `QUOTE_SELECTED`; expiry enforced by the server on every read/write.
- **B5** Intent history for the owner only.
- **B6** Recovery: an intent's plaintext is recoverable by the owner via wallet-signature
  re-derivation of the intent key (see `07_PRIVACY_MODEL.md` §4).

### MODULE C — Privacy & cryptography

- **C1** Formal data classification (public / internal / confidential / secret).
- **C2** AEAD (XChaCha20-Poly1305) envelope per intent, AAD-bound to intent id + version.
- **C3** Commitment `H(intent ‖ quote ‖ settlement)` recorded in the settlement memo.
- **C4** Domain-separated Ed25519 signatures for every authenticated message.
- **C5** Replay protection: nonce + domain + expiry + cluster in every signed message.
- **C6** No sensitive field in logs, URLs, analytics, or error messages.
- **C7** Key rotation with versioned key ids; old ciphertexts remain decryptable.

### MODULE D — RFQ engine

- **D1** Open RFQ for an intent; **attempt** to snapshot the AMM baseline quote at open time and
  record the outcome as an explicit state (`PENDING`/`AVAILABLE`/`STALE`/`UNAVAILABLE` with a typed
  reason). **Today the outcome is `UNAVAILABLE` with reason `QUOTE_PRIMITIVE_UNAVAILABLE`** — there
  is no exact quote primitive (OQ-1). The RFQ may still open; routing will fail closed.
- **D2** Select eligible MMs (supported market/outcome, healthy, not suspended, rate budget).
- **D3** Broadcast a **minimized** RFQ payload: **market, direction, RFQ size, quote window — and
  nothing else.** No trader identity, no wallet, no limit price, no other MM's quote, no salt. The
  payload is an allow-list, not a denylist, so a new field cannot leak by default.
- **D4** Accept only Ed25519-signed quotes from registered MM keys.
- **D5** Validate: signature, nonce, expiry, market match, direction match, notional cap,
  min-output floor, duplicate submission.
- **D6** Reject invalid quotes with a typed reason; record the rejection (never silently drop).
- **D7** Ranking: deterministic, documented, unit-tested (§`11_SEQUENCE_DIAGRAMS.md` §5).
- **D8** Handle no-response, partial availability, and malicious submissions.
- **D9** RFQ auto-expires; a quote selected after expiry is invalid.

### MODULE E — Market-maker network

- **E1** Registration + operator approval; API key issued once, stored hashed.
- **E2** Per-MM Ed25519 signing key registered; public key on file.
- **E3** Declared supported markets/outcomes and inventory capacity.
- **E4** Metrics computed **only** from recorded events: quote latency, fill rate, rejection
  rate, uptime. No synthetic reputation.
- **E5** Health monitoring, rate limiting, abuse detection, operator suspension.
- **E6** MM dashboard shows only that MM's own data.
- **E7** An MM sees only the RFQs it participates in. It cannot enumerate other RFQs, other MMs, or
  any intent it was not notified about.

### MODULE F — Quote selection & price improvement

- **F1** Best valid quote selection, deterministic.
- **F2** Enforce min output, slippage, expiry, fee transparency.
- **F3** Price improvement = total plan output − AMM baseline output, computed and displayed.
  **The baseline is mandatory and must be `AVAILABLE`; without it there is no improvement figure and
  no route.** The calculation must reflect the actual execution mode (AMM-only, MM-only or split)
  and must never imply the AMM executed when it did not.
- **F4** Selection is explainable: every candidate, its score, and why it lost.
- **F5** Quote is immutable once validated; any field change invalidates the signature.

### MODULE G — pm-AMM execution

- **G1** Quote the AMM with an **exact, fee- and accrual-correct primitive in integer base units**.
  **No such primitive exists in `@pm-amm/sdk` 0.2.0** — `estimateSwapOutput` is `number`-typed and
  documented "client-side, for preview", and must **not** be substituted. Resolution is OQ-1; until
  it is closed, no AMM leg can be quoted or built.
- **G2** Build a real transaction: ATA idempotent ix ×2, `pm_amm::swap`, SPL transfers,
  memo with commitment. Verified against the shipped IDL.
- **G3** Validate accounts, mints, decimals, program id before signing.
- **G4** Two-signer flow: MM signs first, trader signs second, then submit.
- **G5** Confirm with blockhash + `lastValidBlockHeight`; never report success before
  confirmation.
- **G6** Idempotency: one settlement per quote; duplicate submit returns the same result.
- **G7** Classify failures: transient (retry) vs permanent (fail fast); map pm-AMM error
  codes to user-facing reasons.
- **G8** Reconcile: if confirmation times out, poll the signature until found or expired;
  record the true outcome.

### MODULE H — Receipts & verification

- **H1** Receipt for every settled execution, keyed by on-chain signature.
- **H2** Verification endpoint re-checks the transaction on-chain: program id present,
  direction/amounts match, memo commitment matches, both signatures present.
- **H3** Explorer link; downloadable JSON receipt.
- **H4** A DB row is never presented as proof; the chain is the proof.
- **H5** Correction policy: receipts are append-only; corrections are new records linked to
  the original, never silent edits.

### MODULE I — Trader dashboard

- **I1** Positions, history, pending intents, RFQ history, receipts, failures.
- **I2** Explicit loading / empty / error / stale states.
- **I3** Privacy settings: default intent TTL, MM allow-list.

### MODULE J — MM dashboard

- **J1** Pending RFQs, submitted quotes, fills, latency, reliability, revenue.
- **J2** API credential management (rotate/revoke).
- **J3** No cross-MM data exposure.

### MODULE K — Administration

- **K1** MM approval/suspension, RFQ monitoring, failed-execution monitoring, system health.
- **K2** Config management with validation and audit; incident log; security events.
- **K3** Role checks enforced server-side on every request.

### MODULE L — Notifications

- **L1** Durable events for the 10 lifecycle moments in §5 of the brief.
- **L2** Notifications contain no confidential intent fields (market + status only).

## 5. Non-functional requirements

| ID  | Requirement                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| N1  | Strict TypeScript; no `any` in domain/integration code                                                                                                                                                                         |
| N2  | All config validated at boot; fail closed on missing/invalid                                                                                                                                                                   |
| N3  | Every mutating route authenticated + authorized + rate limited                                                                                                                                                                 |
| N4  | p95 API latency < 400 ms (excluding RPC)                                                                                                                                                                                       |
| N5  | Bounded retries with exponential backoff + circuit breaker on RPC                                                                                                                                                              |
| N6  | Graceful shutdown; in-flight settlements never abandoned mid-sign                                                                                                                                                              |
| N7  | Structured JSON logs with an allow-listed field set                                                                                                                                                                            |
| N8  | 100% of domain state transitions covered by unit tests                                                                                                                                                                         |
| N9  | Devnet end-to-end test proves a real pm-AMM swap + receipt verification. **Status: NOT PROVEN** — no devnet transaction has been submitted or confirmed; the RPC faucet is closed (TD-11). This requirement is unmet, not met. |
| N10 | No mainnet execution without explicit written approval                                                                                                                                                                         |

## 6. Explicit non-goals (v1)

- No custom on-chain program (no unaudited custody/escrow).
- No ZK proofs; no claim of anonymity.
- No YES↔NO swaps (only USDC↔YES / USDC↔NO).
- No market creation by SHROUDX (PREDICT markets only) — avoids becoming a resolution authority.
- No fiat, no cross-chain, no leverage.
- No mobile app.

## 7. Scope decision recorded for the deadline

The hackathon closes **2026-12-08 16:00 ET**. Judging weights _real on-chain traction_.
Therefore v1 prioritises, in order: (1) a genuinely working private-RFQ → pm-AMM settlement
path, (2) verifiable receipts, (3) trader UI usable by a judge in one click, (4) MM tooling.
Multi-outcome groups, vaults and bet-vaults are explicitly out of scope for v1.
