# RESPONSIBILITY_MATRIX.md — Where each capability actually lives

Status: **COMPLETE**
Purpose: answer explicitly, per feature, what requires on-chain code, off-chain backend,
browser-side cryptography, market-maker infrastructure, or an external provider.

**Headline: SHROUDX ships no custom on-chain program in v1.** Every on-chain effect is
produced by the audited-in-principle pm-AMM program plus SPL token instructions. That is a
deliberate choice: an unaudited custom program holding value is prohibited by §12 of the
brief and would be the single largest security liability in the product.

---

## 1. Matrix

| Capability                     | On-chain                                     | Off-chain backend       | Browser crypto               | MM infrastructure                  | External provider                                         |
| ------------------------------ | -------------------------------------------- | ----------------------- | ---------------------------- | ---------------------------------- | --------------------------------------------------------- |
| Market discovery / prices      | pm-AMM read (existing)                       | index + freshness       | —                            | —                                  | RPC                                                       |
| Market validation before trade | pm-AMM read                                  | rules engine            | —                            | —                                  | RPC                                                       |
| Intent creation                | —                                            | ✅ state + persistence  | ✅ `signMessage` over intent | —                                  | —                                                         |
| Intent confidentiality         | —                                            | ✅ AEAD encrypt/decrypt | —                            | —                                  | —                                                         |
| Intent commitment              | —                                            | ✅ SHA-256              | —                            | —                                  | —                                                         |
| Intent recovery                | —                                            | ✅                      | ✅ re-sign to derive         | —                                  | —                                                         |
| RFQ session                    | —                                            | ✅                      | —                            | —                                  | —                                                         |
| RFQ broadcast                  | —                                            | ✅                      | —                            | ✅ long-poll consumer              | —                                                         |
| Quote signing                  | —                                            | verify                  | —                            | ✅ **Ed25519 signing in MM agent** | —                                                         |
| Quote validation / ranking     | —                                            | ✅ deterministic        | —                            | —                                  | —                                                         |
| Execution plan (AMM+MM blend)  | —                                            | ✅                      | —                            | —                                  | —                                                         |
| **Settlement transaction**     | ✅ **`pm_amm::swap` + SPL transfers + memo** | build/verify/confirm    | ✅ wallet signature          | ✅ **MM partial signature**        | RPC                                                       |
| ATA creation                   | ✅ SPL idempotent ix                         | builds                  | —                            | —                                  | —                                                         |
| Confirmation / reconciliation  | reads chain                                  | ✅                      | —                            | —                                  | RPC                                                       |
| Receipt generation             | —                                            | ✅                      | —                            | —                                  | —                                                         |
| Receipt verification           | reads chain                                  | ✅                      | —                            | —                                  | RPC                                                       |
| Trader dashboard               | —                                            | ✅                      | —                            | —                                  | RPC                                                       |
| MM dashboard                   | —                                            | ✅                      | —                            | ✅                                 | —                                                         |
| Admin / ops                    | —                                            | ✅                      | —                            | —                                  | —                                                         |
| Notifications                  | —                                            | ✅                      | —                            | —                                  | — (in-app only in v1)                                     |
| Market resolution              | pm-AMM (authority)                           | display only            | —                            | —                                  | **none — no oracle exists**                               |
| Oracle / price feed            | —                                            | —                       | —                            | —                                  | **not used** (pm-AMM has no oracle; resolution is manual) |

## 2. On-chain surface (exactly what SHROUDX puts on chain)

Per settlement transaction, and nothing else:

```
ix 1  ComputeBudgetProgram.setComputeUnitLimit       (heavy path: 1.4M CU)
ix 2  createAssociatedTokenAccountIdempotent  (trader YES)
ix 3  createAssociatedTokenAccountIdempotent  (trader NO)     ← both required by ix.swap
ix 4  pm_amm::swap(direction, amount_in, min_output)          ← the core integration
ix 5  spl_token::transfer(MM → trader)                        ← MM leg (when a quote is used)
ix 6  memo: "shroudx:v1:<intent_commitment>:<rfq_id>"
```

Signers: **trader** (fee payer) and **market maker**. No SHROUDX key ever signs.

## 3. Off-chain surface

- Intent state machine, encryption, commitments.
- RFQ orchestration and MM eligibility.
- Deterministic quote ranking and AMM/MM routing.
- Transaction assembly, preflight simulation, submission, confirmation, reconciliation.
- Receipts and independent verification.
- Admin, audit, observability, notifications.

## 4. Browser-side cryptography

Deliberately minimal, because the browser is not a trust boundary we control:

| Operation            | Where                           | Why                                          |
| -------------------- | ------------------------------- | -------------------------------------------- |
| Login signature      | browser (wallet)                | proves wallet control                        |
| Intent signature     | browser (wallet)                | binds the trader to the intent               |
| Settlement signature | browser (wallet)                | **the only signature that moves funds**      |
| Amount review screen | browser                         | user sees exact raw amounts before signing   |
| Envelope encryption  | **server**                      | the browser never handles the platform key   |
| Quote verification   | server (and optionally browser) | receipts must be verifiable by third parties |

The browser holds **no long-lived secret** of SHROUDX's. Nothing to steal beyond the session.

## 5. Market-maker infrastructure (a first-class deliverable)

`packages/market-maker-agent` is a real, separate process:

- authenticates with an MM API key,
- long-polls for RFQs (minimized payloads),
- prices with a configurable strategy (spread over the AMM baseline, capped by capacity),
- signs quotes with its own Ed25519 key,
- co-signs settlement transactions,
- reports its own metrics.

It exists so the demo is honest: **two independent processes with independent keys must both
sign before a trade settles.** The judge can run it.

## 6. External providers

| Provider                                 | Used for               | Trust                                                                             | Failure mode                                          |
| ---------------------------------------- | ---------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Solana RPC (configurable, authenticated) | all chain reads/writes | **untrusted** — responses validated (program id, owner, PDA derivation, dataSize) | explicit `UPSTREAM_RPC_UNAVAILABLE`; no mock fallback |
| pm-AMM faucet (devnet)                   | funding demo wallets   | devnet only                                                                       | explicit error; no fake balance                       |
| Wallet adapter                           | user signing           | trusted for signing only                                                          | user-facing error                                     |

## 7. What is deliberately **not** on chain

| Not on chain                  | Why                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| Intent terms                  | They are the private data; putting them on chain would defeat the product          |
| Quote terms                   | Only the winner's terms become visible via the settled transaction                 |
| SHROUDX registry / reputation | Off-chain, derived from events; an on-chain registry would need an audited program |
| Custody / escrow              | SHROUDX never holds funds                                                          |
| Custom settlement program     | pm-AMM + SPL already express the trade; adding unaudited code would be a liability |
