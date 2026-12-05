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

| ID   | Assumption                                                                                                                               | If false                                                                             | Disclosed?                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| T-11 | **The application server is honest and uncompromised.** It must decrypt intent terms to route them and build the settlement transaction. | Intent terms leak to whoever compromises the server                                  | **Yes — this is the central trust assumption of v1** |
| T-12 | The platform master key is not compromised                                                                                               | All stored intents become readable                                                   | Yes (operator policy)                                |
| T-13 | Market makers hold real inventory and co-sign in good faith                                                                              | A selected quote may fail to settle; handled as a typed failure + reputation penalty | Yes                                                  |
| T-14 | Market makers do not collude with the trader                                                                                             | Wash trading / fake volume                                                           | Yes (operator monitoring)                            |
| T-15 | Operators do not abuse privileged access                                                                                                 | Intent snooping                                                                      | Yes (audit trail)                                    |
| T-16 | The database is not compromised                                                                                                          | Ciphertext exposed (confidentiality of _stored_ terms still requires T-12 to break)  | Yes                                                  |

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

> SHROUDX hides your trading intent from the public and from market makers until your trade
> settles on Solana. Your intent is encrypted at rest and is shown to a market maker only to
> the extent needed to quote, and never together with your wallet address. To route your
> trade, our server must be able to read your intent while it is live — so SHROUDX is not
> trustless. After settlement your trade is public on Solana. Prediction markets on PREDICT
> are resolved by the market creator, not by an oracle, and the PREDICT program can be
> upgraded by its maintainers. SHROUDX never holds your funds or your keys.

## 6. Changes requiring this document to be re-reviewed

- Adding a new external service that sees intent data.
- Any change that moves decryption earlier or keeps plaintext longer.
- Any move toward mainnet.
- Any change to the market-maker settlement flow.
