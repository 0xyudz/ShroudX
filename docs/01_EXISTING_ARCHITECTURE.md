# EXISTING_ARCHITECTURE.md — Phase 0

Status: **COMPLETE**
Scope: there is no SHROUDX code. This document therefore records the architecture of the
**one pre-existing system SHROUDX must integrate with** — the PREDICT pm-AMM program and
SDK — as verified from the published IDL, the published package, the source repository and
live chain state. Everything here is evidence-backed; see `05_INTEGRATION_VERIFICATION_PM_AMM.md`
for the full evidence log.

---

## 1. System under audit: PREDICT pm-AMM

A single Anchor program on Solana that prices binary YES/NO outcome tokens with the
Paradigm pm-AMM curve (`L_eff = L_0·√(T−t)`), plus a TypeScript SDK (`@pm-amm/sdk@0.2.0`)
that wraps every instruction, PDA, decode and the float-64 pricing math.

```
application ──► @pm-amm/sdk ──► Anchor program (34 instructions) ──► Solana
                client.send.*     (rules + money live on-chain)
                client.ix.*
                client.flows.*
                client.fetch*
                @pm-amm/sdk/math  (pure, no RPC)
```

## 2. Verified on-chain interface

### 2.1 Instructions (34, from the shipped IDL `src/idl/pm_amm.json`)

```
accrue                      initialize_market           resolve_group
attach_leg_to_group         initialize_vault            resolve_group_leg
bet_commit                  initialize_vault_group      resolve_market
cancel_group_market         launch_bet_vault            settle_bet_vault
claim_bet                   launch_vault_group_leg      suggest_l_zero
claim_committer             launch_vault_group_market   swap
claim_committer_group       launch_vault_market         vault_commit
claim_lp_residuals          redeem_pair                 vault_commit_group
claim_winnings              refund_bet                  void_bet_vault
deposit_liquidity           refund_commit               withdraw_liquidity
initialize_bet_vault        refund_commit_group
initialize_group_market     resolve_bet_vault
```

### 2.2 Events

**One** event: `LZeroSuggestion`. No swap/trade/position event exists.
→ Trade history is only obtainable by parsing transactions (§5, finding F-04).

### 2.3 Errors

55 typed errors, codes `6000`–`6054`. The ones SHROUDX must branch on:

| Code | Name                    | SHROUDX handling                                |
| ---- | ----------------------- | ----------------------------------------------- |
| 6000 | `MarketAlreadyResolved` | block intent creation; mark market stale        |
| 6002 | `MarketExpired`         | block intent; expire open RFQs                  |
| 6007 | `SlippageExceeded`      | re-quote; never silently retry with worse terms |
| 6015 | `InsufficientVault`     | route less through the AMM, or fail             |
| 6008 | `Unauthorized`          | surface as permanent failure                    |
| 6031 | `CommitPhaseNotEnded`   | lifecycle guard                                 |
| 6036 | `AlreadyClaimed`        | settlement idempotency                          |

### 2.4 Accounts (decoded shapes relevant to SHROUDX)

- `Market` (443 bytes): `authority, marketId, collateralMint, yesMint, noMint, vault,
startTs, endTs, lZero, reserveYes, reserveNo, lastAccrualTs, cumYesPerShare,
cumNoPerShare, totalYesDistributed, totalNoDistributed, totalLpShares, resolved,
winningSide(0/1/2), bump, name[64], initialPriceBps, group`
- `LpPosition`, `GroupMarket`, `CommitmentVault`, `CommitPosition`,
  `CommitmentVaultGroup`, `CommitPositionGroup`, `BetVault`, `BetPosition`

Reserves and shares are **I80F48 (Q64.64)** and must be converted with
`i80f48ToNumber`; treating them as integers is a correctness bug.

### 2.5 PDAs (all derived from the program id)

`Market ["market", u64_le]` · `LpPosition ["lp", market, owner]` ·
`GroupMarket ["group", u64_le]` · YES/NO mints `["yes_mint"|"no_mint", market]` ·
market vault `["vault", market]` · `CommitmentVault ["vault", u64_le]` ·
`CommitPosition ["commit", vault, owner]` · vault-group equivalents `["vault_group", …]`,
`["commit_group", …]`.

## 3. Economic / correctness properties that shape SHROUDX

1. **Fee:** 2% (`SWAP_FEE_BPS=200`) on the **USDC leg** of a swap — off the input on a buy,
   off the curve output on a sell. YES↔NO is free. Split 50% protocol DAO
   (`4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph`) / 50% market creator.
2. **Solvency guard:** a swap reverts if post-trade `vault < max(yes_supply + reserve_yes,
no_supply + reserve_no)`. A winning token is always redeemable for 1 USDC.
3. **Liquidity decays:** `L_eff = L_0·√(T−t)`. Stored reserves are as of `lastAccrualTs`;
   every mutative instruction accrues first.
   → **A quote computed from stored reserves over-promises output by ~15–80% on an idle
   market and fails with `SlippageExceeded (6007)`.** Reserves MUST be rescaled to `now`
   before quoting. **There is no `marketState()` helper to do it** — revision 3 corrected this
   line, which cited one (`05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3.1, OQ-1).
4. **Resolution is manual and authority-only.** There is **no oracle**. The market
   `authority` decides the outcome. This is a trust assumption SHROUDX must surface, not
   hide (`09_TRUST_ASSUMPTIONS.md` T-07).
5. **ATAs:** `client.send.*` creates missing ATAs and prepends a compute budget;
   `client.ix.*` does neither. `swap` requires **both** the YES and NO ATAs to exist
   (else `AccountNotInitialized 3012`) in every direction.
6. **Units:** `send.*` uses human units **except** `send.swap` and `send.redeemPair`, which
   take **raw 6-dp** units; `ix.*` is always raw. This asymmetry is the single most likely
   source of production fund-loss bugs → SHROUDX will wrap all amounts in a branded
   `RawAmount` type at the integration boundary.

## 4. Integration surface SHROUDX will use

| Purpose                      | SDK entry point                                                       | Notes                                         |
| ---------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| Read markets                 | `PmAmmClient.readOnly` + `fetchMarkets(client, pdas)`                 | batched, one RPC call                         |
| Exact quotes (6 directions)  | **none shipped** — must be built (OQ-1)                               | no `quoteSwap`/`marketState` exists; see §4.1 |
| Build settlement tx          | `client.ix.swap` (raw builder)                                        | needed because settlement is a _composed_ tx  |
| Ensure ATAs                  | `createAssociatedTokenAccountIdempotentInstruction` ×2                | required by `ix.swap`                         |
| SPL legs (MM inventory fill) | `@solana/spl-token` `createTransferInstruction`                       | real token movement                           |
| Confirmation                 | `Connection.confirmTransaction` with blockhash + lastValidBlockHeight | no fire-and-forget                            |

`client.send.swap` is **not** usable for SHROUDX settlement: it signs and sends a
single-instruction transaction with the wallet provider, whereas SHROUDX needs a
two-signer atomic transaction (trader + market maker) carrying a memo commitment.
This is a deliberate architectural divergence and is recorded in `adr/ADR-0004`.

### 4.1 The exact-quote gap (revision 3, R3-05)

The "Exact quotes" row above was corrected from `quoteSwap`/`minOutput`/`marketState` helpers to
**"none shipped"**. The reasons, from enumerating the installed `@pm-amm/sdk` 0.2.0 package:

- `grep -r "quoteSwap" dist/` → **0 hits**; `grep -r "marketState" dist/` → **0 hits**.
- The only quote-shaped export is `estimateSwapOutput(reserveYes, reserveNo, lEff, amountIn, side)`,
  typed `number`, whose own source comment reads "Client-side pm-AMM math (float64, for display /
  off-chain preview)".
- The semantics SHROUDX needs — `SWAP_FEE_BPS = 200` taken off the input on a buy and off the curve
  output on a sell, and reserves rescaled from `lastAccrualTs` to the target slot — exist in
  `swap.rs`/`accrual.rs`, **not** in a callable SDK helper.

So an exact quote must be **built**, not called. The three candidate approaches are an integer port
of `accrual.rs` + `pm_math.rs`, a `simulateTransaction`-based quote, or a conservative bound —
**undecided (OQ-1)**. This is not a convenience gap: `ADR-0008` C1 makes the AMM baseline
mandatory for every route, so with no exact quote **no route of any kind can be produced**, including
MM-only. The full package-enumeration evidence is in
`05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3.1.

## 5. Structural observations

- Program and SDK are MIT-licensed, source-available, and auditable
  (`anchor/programs/pm_amm/src/**`), which is a precondition for SHROUDX's verifiable
  receipts.
- `SECURITY.md` exists but states **"No formal bug bounty program exists at this time"**
  and publishes **no audit report**.
- Repository activity: 5 stars, last push 2026-10-15, 5 open issues. The platform is
  young and single-team maintained — a platform risk, not a defect.
- The repository ships an `oracle/` Python component and a `Bet Vault v2` feature set that
  SHROUDX does not need; SHROUDX must integrate only the binary-market primitives.
