# TRUST_ASSUMPTIONS.md — Phase 1

Status: **COMPLETE**
Every system that SHROUDX depends on, what we assume about it, what happens if the
assumption fails, and whether the user is told. This document exists so that no later
marketing or documentation can overstate the guarantee.

---

## 1. Assumptions about PREDICT pm-AMM

| ID   | Assumption                                                                                                       | If false                                                                          | Disclosed to user?                                       |
| ---- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| T-01 | The on-chain program at `GV1FMG…N16y` implements the pm-AMM curve as documented                                  | Prices/quotes would be wrong; settlement could lose funds                         | Yes — program id + hash shown on receipt                 |
| T-02 | The program's solvency guard holds (`claim_winnings` always pays 1 USDC per winning token)                       | Winning positions could be unredeemable                                           | Yes — stated in market detail                            |
| T-03 | **The program is upgradeable by a third party** (`7xBof…` devnet, `5EUs…` mainnet) and may change without notice | Behaviour changes under us; receipts may become unverifiable against new bytecode | **Yes — must be visible in the UI and in every receipt** |
| T-04 | Market resolution is performed honestly by the market `authority`; there is no oracle                            | A trader's payout depends on one key holder                                       | **Yes — resolver identity displayed**                    |
| T-05 | The program has not been independently audited and has no bug bounty                                             | Unknown vulnerability class in the settlement path                                | Yes                                                      |
| T-06 | Devnet and mainnet may run different bytecode (different upgrade authorities, different deploy slots)            | Devnet test results do not automatically certify mainnet                          | Yes (operator-facing)                                    |

## 2. Assumptions about Solana

| ID   | Assumption                                                                                  | If false                                                      | Disclosed?                                             |
| ---- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------ |
| T-07 | The cluster is live and produces blocks; transactions confirm within `lastValidBlockHeight` | Settlement stalls; SHROUDX reports `UNKNOWN`, never "success" | Yes (status states)                                    |
| T-08 | A transaction signature is unique and final once rooted                                     | Double-spend confusion                                        | N/A — protocol guarantee                               |
| T-09 | Wallet `signMessage` produces an Ed25519 signature over the exact bytes given               | Auth/replay controls break                                    | No (implementation detail)                             |
| T-10 | The RPC provider returns truthful account data                                              | Forged prices, wrong mints, wrong balances                    | Partially — mitigated by validation, dual-RPC optional |

## 3. Assumptions about SHROUDX's own operation

| ID   | Assumption                                                                                                                               | If false                                                                                                                                                   | Disclosed?                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| T-11 | **The application server is honest and uncompromised.** It must decrypt intent terms to route them and build the settlement transaction. | Intent terms leak to whoever compromises the server                                                                                                        | **Yes — this is the central trust assumption of v1** |
| T-12 | The platform master key is not compromised                                                                                               | All stored intents become readable                                                                                                                         | Yes (operator policy)                                |
| T-13 | Market makers hold real inventory and co-sign in good faith                                                                              | A selected quote may fail to settle; handled as a typed failure + reputation penalty                                                                       | Yes                                                  |
| T-14 | Market makers do not collude with the trader                                                                                             | Wash trading / fake volume                                                                                                                                 | Yes (operator monitoring)                            |
| T-15 | Operators do not abuse privileged access                                                                                                 | Intent snooping                                                                                                                                            | Yes (audit trail)                                    |
| T-16 | The database is not compromised                                                                                                          | Ciphertext **and** the plaintext derived artifacts are exposed; a DB reader learns size, floor and plan (T-02 in `07_THREAT_MODEL.md`)                     | Yes — see `ADR-0006` §2.3                            |
| T-17 | **The commitment salt is not exfiltrated from `intent_commitments`**                                                                     | Combined with a candidate-term guess set, an attacker could confirm historical trade terms offline. The salt is permanent and cannot be rotated or deleted | Yes — `ADR-0006` §5.1.1                              |

## 4. What SHROUDX does **not** trust

- **It does not trust the frontend.** Every authorization decision is server-side.
- **It does not trust market makers' self-reported data.** Reputation is computed from
  recorded events only.
- **It does not trust its own database as proof of execution.** Receipts are verified against
  the chain.
- **It does not trust cached market data as live.** Staleness is explicit.
- **It does not trust the trader's browser** for amount arithmetic: raw amounts are
  recomputed and validated server-side.

## 5. Honest summary for users (the wording the UI must use)

> SHROUDX hides your trading intent from the public and from market makers **that are not
> quoting it**. Your intent is encrypted at rest and is shown to a market maker only to the extent
> needed to quote — which includes **the market, the direction and the size of your trade**. It is
> never shown together with your wallet address, your limit price, or another market maker's quote.
> **Your wallet address becomes visible on Solana when you submit the transaction**, because you pay
> the fee — not before. To route your trade, our server must be able to read your intent while it is
> live, so **we can see your trade too**: SHROUDX is not trustless and does not protect your
> information from us. After settlement your trade is public on Solana. Prediction markets on
> PREDICT are resolved by the market creator, not by an oracle, and the PREDICT program can be
> upgraded by its maintainers. SHROUDX never holds your funds or your keys.

**Why this wording and not the revision-2 wording (R3-01).** Revision 2 said SHROUDX hides the
intent "from market makers until your trade settles". That was false for a market maker that quotes
it: an MM that is told the market, the direction and the size already knows most of what matters,
and it knows it at RFQ open. The sentence also said "encrypted at rest" without qualification, which
is true of `intent_secrets` and false of the derived tables. Both are corrected above.

**Three statements the UI must never make**, because each is false:

| Forbidden UI statement                                        | Why                                                                          |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| "Your trade is completely private / anonymous / untraceable." | The settled transaction is fully public.                                     |
| "Even we can't see your trade."                               | The operator holds the master key and must decrypt to build the transaction. |
| "Your size is never shared with market makers."               | A **participating** MM receives the RFQ size; without it, it cannot price.   |

`06_PRODUCT_REQUIREMENTS.md` §2.1 carries the same prohibition for the product surface, and
`08_PRIVACY_MODEL.md` §8.2 lists the full set of retired claims.

**What SHROUDX genuinely does provide, in one sentence:** it prevents a market maker from learning
_which wallet_ is trading and _what price floor_ it will accept, before the trader submits — and it
prevents every non-participating market maker from learning anything at all. That is a real,
bounded, pre-submission linkage protection. It is not anonymity, and it is not confidentiality
against the operator.

## 6. Changes requiring this document to be re-reviewed

- Adding a new external service that sees intent data.
- Any change that moves decryption earlier or keeps plaintext longer.
- Any move toward mainnet.
- Any change to the market-maker settlement flow.
