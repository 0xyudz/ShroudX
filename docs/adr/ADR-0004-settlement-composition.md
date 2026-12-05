# ADR-0004 (REVISED) — Settlement transaction composition

**Status:** **SUPERSEDES the original ADR-0004. NOT APPROVED — pending review.**
**Date:** 2026-12-05
**Superseded claim:** _"the market maker's inventory can fund the trader's pm-AMM swap in one
atomic two-signer transaction."_ **This was wrong.** It is falsified by the shipped program,
not by opinion.

---

## 1. What the original ADR got wrong

The original ADR-0004 assumed that because a Solana transaction can carry two signatures, an
MM could supply `user_yes` for the trader's `pm_amm::swap`. The program forbids this.

**Evidence — `anchor/programs/pm_amm/src/instructions/swap.rs`, `struct Swap`:**

```rust
#[account(mut, constraint = user_collateral.mint == market.collateral_mint,
          constraint = user_collateral.owner == signer.key())]
pub user_collateral: Box<Account<'info, TokenAccount>>,
#[account(mut, constraint = user_yes.mint == market.yes_mint,
          constraint = user_yes.owner == signer.key())]
pub user_yes: Box<Account<'info, TokenAccount>>,
#[account(mut, constraint = user_no.mint == market.no_mint,
          constraint = user_no.owner == signer.key())]
pub user_no: Box<Account<'info, TokenAccount>>,
```

All three token accounts must be **owned by `signer`**. There is no path by which a market
maker's token account can appear as `user_yes`/`user_collateral` for a trade someone else
initiates.

**Evidence — the shipped SDK builder does the same** (`dist/index.js`, `buildSwap`):

```js
userCollateral: await getAssociatedTokenAddress(collateralMint, p.signer),
userYes:        await getAssociatedTokenAddress(yesMint, p.signer),
userNo:         await getAssociatedTokenAddress(noMint, p.signer),
```

**Evidence — live devnet, `packages/predict-adapter/evidence/evidence-swap-accounts.mts`:**

```
ix program: GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y  (pm-AMM: true)
   0 SIGNER W signer           CFM49mbugKUVAPWhJcytqPf2Lzo39Q7rm8sQTb2o2yAb
   6        W user_collateral  7M8MSiDFisgzd1mNC2Jj9ATa76PTQ1qCEgfkyjkrCgZ2
   7        W user_yes         7KLcHxaSnUyUJXZdNCBnVT6VAmzrQmbW55mxtu4Y6vvL
   8        W user_no          Hz2gLghPmd6Q6wLVm9mDDFQW6imdXVhg99bZXpJfHjR4
compiled message signers: CFM49...yAb
-> exactly one signer: true
```

`signer` is the **only** signer, and all three token accounts are ATAs **of the signer**.

## 2. Consequence for the product (stated plainly)

The AMM leg of a trade is necessarily executed **by the trader, from the trader's own
accounts**. Therefore:

- An MM **cannot** "fill" a trade by supplying tokens to the AMM swap.
- The MM's only possible contribution is a **direct transfer of outcome tokens to the trader**,
  paid for by a **direct transfer of USDC from the trader to the MM**.

This is not a limitation we can engineer around without a custom on-chain program, which
§12 of the brief forbids shipping unaudited. It is a property of the sponsor protocol.

## 3. The instruction sequence (verified, not invented)

A settlement transaction that uses an MM quote is:

| #   | Instruction                                           | Program              | Signers                      | Writable accounts (relevant)                                                                       |
| --- | ----------------------------------------------------- | -------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | `createAssociatedTokenAccountIdempotent` (trader YES) | SPL Associated Token | trader (payer)               | trader YES ATA                                                                                     |
| 2   | `createAssociatedTokenAccountIdempotent` (trader NO)  | SPL Associated Token | trader (payer)               | trader NO ATA                                                                                      |
| 3   | `pm_amm::swap(direction, amount_in, min_output)`      | `GV1FMG…N16y`        | **trader only**              | market, yes_mint, no_mint, vault, trader_collateral, trader_yes, trader_no, dao_usdc, creator_usdc |
| 4   | `spl_token::transfer(MM YES → trader YES, amount)`    | SPL Token            | **MM only** (authority = MM) | MM YES ATA, trader YES ATA                                                                         |
| 5   | `spl_token::transfer(trader USDC → MM USDC, amount)`  | SPL Token            | **trader only**              | trader collateral ATA, MM collateral ATA                                                           |
| 6   | `memo` (intent commitment + rfq id)                   | Memo v4              | none                         | —                                                                                                  |

**Signers: exactly two — the trader and the market maker.** Verified:

```
=== VIABLE two-signer settlement ===
instructions          : 2   (swap + MM transfer, without the ATA/memo ix)
programs              : GV1FMGHRYBjQ…  |  TokenkegQfeZ…
signers in message    : 2 -> A23gM1ag…, EMQRf37f…
trader signed         : true
mm signed             : true
serialized bytes      : 703
```

Both parties sign **the same message**; each instruction's authority is satisfied
independently. This is the correct mechanism and it is proven to compile and sign.

## 4. Account ownership and token-flow diagram

```
                      ┌──────────────────────────────────────────┐
                      │  pm-AMM program  GV1FMG…N16y             │
                      │  (authority over mints + vault)          │
                      └───────┬──────────────────────┬───────────┘
                              │ mint YES/NO          │ hold USDC
                              ▼                      ▼
   ┌───────────────┐   ┌─────────────┐        ┌──────────────┐
   │  YES mint     │   │  NO mint    │        │ market vault │
   │  owner: PDA   │   │ owner: PDA  │        │ owner: PDA   │
   └───────┬───────┘   └──────┬──────┘        └──────▲───────┘
           │                  │                      │
           ▼                  ▼                      │ (3) swap: trader USDC → vault
   ┌───────────────┐  ┌───────────────┐              │
   │ trader YES ATA│  │ trader NO ATA │              │
   │ owner: TRADER │  │ owner: TRADER │              │
   └──────▲───▲────┘  └───────────────┘              │
          │   │                                     │
   (3) mint│   │(4) MM transfer                      │
          │   └──────────────────┐                  │
          │                      │                  │
   ┌──────┴────────┐      ┌──────┴─────────┐   ┌────┴──────────────┐
   │ trader USDC   │      │  MM YES ATA    │   │  MM USDC ATA      │
   │ owner: TRADER │──────► owner: MM      │   │  owner: MM        │
   └───────────────┘ (5)  └────────────────┘   └───────────────────┘
      trader pays MM for the MM's YES tokens
```

**Every account owner is enforced by either the pm-AMM program or the SPL Token program.**
SHROUDX cannot and does not bypass these constraints.

## 5. Atomicity analysis

| Property                                                     | Status                                        |
| ------------------------------------------------------------ | --------------------------------------------- |
| All six instructions succeed or none do                      | ✅ Guaranteed by Solana transaction semantics |
| MM tokens move only if the AMM leg succeeds                  | ✅ Same transaction                           |
| Trader USDC reaches the MM only if the MM transferred tokens | ✅ Same transaction                           |
| No partial fill                                              | ✅ Single transaction, no intermediate commit |
| MM cannot take payment without delivering                    | ✅ Its transfer is in the same transaction    |
| Trader cannot receive MM tokens without paying               | ✅ Same transaction                           |

**This is strictly stronger than the original ADR's claim**, because it no longer depends on
the MM funding an AMM swap it cannot fund.

## 6. Failure and rollback behaviour

| Failure                                          | Result                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `pm_amm::swap` returns `SlippageExceeded (6007)` | Entire tx reverts; MM transfer and payment never occur                                      |
| MM's ATA has insufficient balance                | Entire tx reverts (SPL `insufficient funds`)                                                |
| Trader has insufficient USDC                     | Entire tx reverts                                                                           |
| `creator_usdc` ATA missing on-chain              | Swap fails (`AccountNotInitialized`) — **operational hazard, see §8**                       |
| MM does not sign                                 | Transaction cannot be submitted; SHROUDX times out the quote and penalises the MM           |
| Trader does not sign                             | Nothing happens; no funds at risk for the MM                                                |
| Confirmation timeout                             | Poll to `lastValidBlockHeight`; state `EXPIRED` or `UNKNOWN`; **never** reported as success |

No rollback logic is written by SHROUDX — atomicity is the chain's. SHROUDX only classifies
and reports outcomes.

## 7. Compatibility evidence against the shipped IDL and SDK

| Check                                    | Method                                                                                       | Result                                                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `swap` argument types                    | IDL `instructions[swap].args`                                                                | `direction: SwapDirection`, `amount_in: u64`, `min_output: u64` ✅                                                                                             |
| `swap` account list                      | IDL `instructions[swap].accounts`                                                            | 12 accounts, matches Rust struct order ✅                                                                                                                      |
| `creator_usdc` is `Option<TokenAccount>` | Rust `Option<Box<Account<...>>>`; handler validates `owner == market.authority` when present | `None` is only valid when the swapper **is** the creator; the shipped SDK passes `Some` for everyone else, which may not exist on-chain → **F-15** ⚠️          |
| Amount units                             | SDK `.d.ts` + Rust `u64`                                                                     | **raw base units** (6 dp) ✅                                                                                                                                   |
| Both YES and NO ATAs required            | Rust struct (both are required accounts)                                                     | Must exist → idempotent ATA ix required ✅                                                                                                                     |
| Memo program id                          | `@solana/spl-memo` 0.3.1 + live `getAccountInfo`                                             | `Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH` — executable, `BPFLoaderUpgradeab1e…`, space 36 ✅ (canonical v4; legacy v1 `MemoSq4gq…` is also live and valid) |
| Two-signer compile                       | `packages/predict-adapter/evidence/evidence-two-signer.mts`                                  | 2 signers, both sigs 64 bytes ✅                                                                                                                               |

## 8. Operational hazard discovered during verification

`client.ix.swap` derives `creator_usdc = getAssociatedTokenAddress(collateralMint, market.authority, true)`
and passes it as `Some(...)` for every swapper who is **not** the creator. The account is
`Option` in the program, but the builder never passes `None` on the trader's behalf, and the
handler validates `creator_usdc.owner == market.authority` when it is present.

If the market creator has never created that ATA, the swap fails with `AccountNotInitialized`.
SHROUDX must therefore:

1. check the creator ATA exists **before** building a settlement, and
2. surface a typed `MARKET_CREATOR_ATA_MISSING` error rather than a raw program error, and
3. **not** silently create the creator's ATA (that spends the trader's SOL on a third party's
   account, a cost the trader did not authorise). v1 refuses the market instead.

Recorded as a new finding (**F-15**) in `04_SECURITY_FINDINGS.md`.

## 9. Devnet integration-test plan (two real signing wallets)

### 9.0 Funding prerequisite (verified constraint)

The devnet RPC faucet is **closed**. Verified 2026-12-05:

```
POST https://api.devnet.solana.com  requestAirdrop
-> {"error":{"code":410,"message":"The RPC faucet is closed on this cluster.
    Request test SOL at https://faucet.solana.com"}}
```

Consequence: T1 cannot be automated inside CI. It is a **documented manual prerequisite** — a
human claims devnet SOL at `faucet.solana.com` for two generated wallets, and the resulting
balances are recorded here before the funded tests run. This is tracked as **TD-11**. The
unfunded tests (T2's ATA probe, message construction, signature assembly) run without SOL.

| #   | Test                                                          | Assertion                                                                |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| T1  | Fund trader (USDC + SOL) and MM (YES tokens + SOL) via faucet | balances > 0, recorded. **Manual — faucet is closed (§9.0)**             |
| T2  | Select a market whose creator USDC ATA exists                 | `getAccountInfo(creatorAta) != null`; else `MARKET_CREATOR_ATA_MISSING`  |
| T3  | Trader alone swaps USDC→YES (no MM)                           | tx confirmed; YES balance increases by `output`                          |
| T4  | Trader + MM settlement (both sign)                            | tx confirmed; **both** balances change by exactly the planned amounts    |
| T5  | MM refuses to sign                                            | no tx submitted; intent returns to `QUOTE_SELECTED`; MM failure recorded |
| T6  | Force `SlippageExceeded` (minOutput too high)                 | tx fails; **MM balance unchanged**; trader balance unchanged             |
| T7  | Duplicate submit of the same signed tx                        | second submit rejected/identical signature; exactly one state change     |
| T8  | Receipt verification re-reads the chain                       | memo commitment matches; both signatures present; amounts match plan     |

Each test records the real transaction signature in `TESTING_STATUS.md`. **No test may pass
without a confirmed devnet signature.**

## 10. Open questions for the reviewer

1. **Two-phase delegation alternative.** An MM could pre-approve the trader via
   `spl_token::approve`, allowing a trader-only transaction. This adds a setup transaction and
   a standing allowance (a security trade-off). Recommend **not** adopting it for v1;
   flagging it for the decision record.
2. **MM payment timing.** §3 places the trader→MM payment in the same transaction as the MM's
   token transfer, which is atomic and requires no trust. Confirm this is the intended
   economic model versus a pre-funded escrow (which would need a custom program).
3. **Should the MM leg be optional per-intent?** If `requireAmmLeg` is false (current config),
   an intent may settle AMM-only. Confirm the product default.

**Approval requested for §3 (instruction sequence), §4 (token flow) and §9 (test plan).**
