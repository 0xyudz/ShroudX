# RESPONSIBILITY_MATRIX.md — Where each capability actually lives

**Revised 3 (unapproved).** Three corrections: §1's "Execution plan (AMM+MM blend)" row became
"AMM-only / MM-only / split" and is marked blocked on OQ-1; §2's single six-instruction transaction
became **three plan-dependent lists**, because an MM-only plan contains no `pm_amm::swap` and the
old list asserted one unconditionally; §5's MM-agent description no longer claims it prices against
a baseline it cannot compute, and no longer cites the removed `capacity_raw` column.

**Nothing in this matrix is implemented.** It records where each capability _will_ live, not where
it runs today.

Status: **COMPLETE**
Purpose: answer explicitly, per feature, what requires on-chain code, off-chain backend,
browser-side cryptography, market-maker infrastructure, or an external provider.

**Headline: SHROUDX ships no custom on-chain program in v1.** Every on-chain effect is
produced by the audited-in-principle pm-AMM program plus SPL token instructions. That is a
deliberate choice: an unaudited custom program holding value is prohibited by §12 of the
brief and would be the single largest security liability in the product.

---

## 1. Matrix

| Capability                                  | On-chain                                                                                          | Off-chain backend       | Browser crypto               | MM infrastructure                                 | External provider                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------- | ------------------------------------------------- | --------------------------------------------------------- |
| Market discovery / prices                   | pm-AMM read (existing)                                                                            | index + freshness       | —                            | —                                                 | RPC                                                       |
| Market validation before trade              | pm-AMM read                                                                                       | rules engine            | —                            | —                                                 | RPC                                                       |
| Intent creation                             | —                                                                                                 | ✅ state + persistence  | ✅ `signMessage` over intent | —                                                 | —                                                         |
| Intent confidentiality                      | —                                                                                                 | ✅ AEAD encrypt/decrypt | —                            | —                                                 | —                                                         |
| Intent commitment                           | —                                                                                                 | ✅ SHA-256              | —                            | —                                                 | —                                                         |
| Intent recovery                             | —                                                                                                 | ✅                      | ✅ re-sign to derive         | —                                                 | —                                                         |
| RFQ session                                 | —                                                                                                 | ✅                      | —                            | —                                                 | —                                                         |
| RFQ broadcast                               | —                                                                                                 | ✅                      | —                            | ✅ long-poll consumer                             | —                                                         |
| Quote signing                               | —                                                                                                 | verify                  | —                            | ✅ **Ed25519 signing in MM agent**                | —                                                         |
| Quote validation / ranking                  | —                                                                                                 | ✅ deterministic        | —                            | —                                                 | —                                                         |
| Execution plan (AMM-only / MM-only / split) | —                                                                                                 | ✅ (blocked: OQ-1)      | —                            | —                                                 | —                                                         |
| **Settlement transaction**                  | ✅ **memo always; `pm_amm::swap` iff the plan has an AMM leg; SPL transfer iff it has an MM leg** | build/verify/confirm    | ✅ wallet signature          | ✅ **MM partial signature when an MM leg exists** | RPC                                                       |
| ATA creation                                | ✅ SPL idempotent ix                                                                              | builds                  | —                            | —                                                 | —                                                         |
| Confirmation / reconciliation               | reads chain                                                                                       | ✅                      | —                            | —                                                 | RPC                                                       |
| Receipt generation                          | —                                                                                                 | ✅                      | —                            | —                                                 | —                                                         |
| Receipt verification                        | reads chain                                                                                       | ✅                      | —                            | —                                                 | RPC                                                       |
| Trader dashboard                            | —                                                                                                 | ✅                      | —                            | —                                                 | RPC                                                       |
| MM dashboard                                | —                                                                                                 | ✅                      | —                            | ✅                                                | —                                                         |
| Admin / ops                                 | —                                                                                                 | ✅                      | —                            | —                                                 | —                                                         |
| Notifications                               | —                                                                                                 | ✅                      | —                            | —                                                 | — (in-app only in v1)                                     |
| Market resolution                           | pm-AMM (authority)                                                                                | display only            | —                            | —                                                 | **none — no oracle exists**                               |
| Oracle / price feed                         | —                                                                                                 | —                       | —                            | —                                                 | **not used** (pm-AMM has no oracle; resolution is manual) |

## 2. On-chain surface (exactly what SHROUDX puts on chain)

The instruction list is **plan-dependent**. There is no single list that holds for every trade —
revision 3 corrected this section, which presented one fixed six-instruction transaction.

**AMM-only plan** (requires all of E1–E12, `13_DATABASE_DESIGN.md` §2.7.2):

```
ix 1  ComputeBudgetProgram.setComputeUnitLimit       (heavy path: 1.4M CU)
ix 2  createAssociatedTokenAccountIdempotent  (trader YES)
ix 3  createAssociatedTokenAccountIdempotent  (trader NO)     ← both required by ix.swap
ix 4  pm_amm::swap(direction, amount_in, min_output)          ← the AMM leg
ix 5  memo: "shroudx:v1:<intent_commitment>:<rfq_id>"
```

**MM-only plan** (no `pm_amm::swap` at all — C4, ADR-0004 §6.3):

```
ix 1  ComputeBudgetProgram.setComputeUnitLimit
ix 2  spl_token::transfer(MM → trader)                        ← the MM leg, exact signed amount
ix 3  memo: "shroudx:v1:<intent_commitment>:<rfq_id>"
```

**Split plan**: both of the above legs in one atomic transaction.

Signers: **trader** (fee payer) always; **market maker** only when the plan has an MM leg. No
SHROUDX key ever signs.

**Two things this section must not be read as promising.** (1) The AMM-only list is _not_ the
default path — it is currently unselectable, because E7 (an exact quote primitive) is not satisfied
(`ADR-0008` §2.1.1). (2) The MM-only list is _not_ a fallback for an inexecutable market: with no
baseline there is no route of any kind, because C2 measures the MM's quote against the baseline.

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
- long-polls for RFQs (minimized payloads: market, direction, **RFQ size** — R3-01),
- prices with a configurable strategy, bounded by its own `max_quote_in_raw`/`min_quote_in_raw`
  (commercial limits only — **not** an inventory guarantee; `capacity_raw` was removed because it
  had no defined meaning, `13_DATABASE_DESIGN.md` §2.6.1),
- signs quotes with its own Ed25519 key over the exact fill contract (Check A),
- co-signs settlement transactions **when the selected plan has an MM leg**,
- reports its own metrics, derived only from recorded events.

**Revision 3 correction.** This list previously said the agent prices "spread over the AMM
baseline". That is the intended strategy, but it cannot run today: the AMM baseline is
**uncomputable** (E7, OQ-1), so the agent has no reference price and no RFQ can be priced. The
strategy is specified, not working. It also said "capped by capacity", naming a column that was
removed.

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
