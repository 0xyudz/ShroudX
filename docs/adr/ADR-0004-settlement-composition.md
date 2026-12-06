# ADR-0004 (REVISED 5) — Settlement composition across four directions and three execution modes

**Status:** **ADOPTED (pending review) — NOT APPROVED.** This revision responds to the architecture
review, the ten-finding review, and the Revision 5 independent validation.
**Date:** 2026-12-05 (Revision 5 note added 2026-12-06)
**Supersedes:** ADR-0004 (original), (revision 1) and (revision 2).

**Retained from revision 1 (verified, not reopened):** `pm_amm::swap` requires the trader's **own**
token accounts, and a market maker cannot fund another user's swap. Falsified against the shipped
program — see §1.

**Corrected in revision 2:** the previous draft claimed quoting used "vendored official
`marketState()`/`quoteSwap()` helpers". **No such helper exists in `@pm-amm/sdk` 0.2.0.** This
is a material correction and it changes the quoting design — see §11.

**Corrections in revision 4 (R4 findings from the ten-finding review):**

| #         | Finding                                                                                                                                                                                                                                                                                                                                                           | Where       |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **R4-08** | §4's prerequisite table was the **obsolete E1–E8 list**, including E5 "trader can create **both** YES and NO ATAs (~0.00204 SOL each)" and an E4 that was not conditional on the trader being the market creator. Replaced with the canonical E1–E12 (`13_DATABASE_DESIGN.md` §2.7.2); three ATAs, 6,117,840 lamports, charged only for accounts actually missing | §4, §7, §14 |

**Revision 5 note (R5-B, D-042) — no status change.** This ADR's §1 finding was re-validated against
live devnet data and the canonical IDL: `pm_amm::swap` has **12 accounts, one signer, and three
signer-owned ATAs**; a two-instruction/two-signer message compiles (703 bytes, `E2`); the MM still
cannot fund the trader's AMM swap in one transaction, and the trader-as-delegate path needs a prior
`approve`. **No settlement was simulated to program logic or confirmed** — the devnet faucet delivered
0 SOL, so `E3`/`E4` are blocked. Settlement readiness remains `NOT VERIFIED`. See
`30_SETTLEMENT_FEASIBILITY.md`.

**Corrections in revision 3:**

| #         | Finding                                                                                                                                                                              | Where    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| **R3-05** | §6.3 labelled C-A "Exact. Complete on-chain protection" while §11 says `E_amm` cannot be computed. Both cannot hold; the table now states the rows are unreachable until OQ-1 closes | §6.3     |
| **R3-06** | §4 C-A was described as "the default and **always-available** path". It is not: AMM eligibility has eight prerequisites and **E7 (exact quote) fails today**                         | §4 (C-A) |

---

## 1. Retained finding: the MM cannot fund the trader's AMM swap

**Source of truth:** `anchor/programs/pm_amm/src/instructions/swap.rs`, `struct Swap`.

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

All three user token accounts must be owned by **`signer`**, and `signer` is the only signer in
the struct. **The shipped SDK builder confirms it derives all three from `p.signer`
unconditionally, in every direction** (`dist/index.js`, `buildSwap`):

```js
userCollateral: await getAssociatedTokenAddress(collateralMint, p.signer),
userYes:        await getAssociatedTokenAddress(yesMint, p.signer),
userNo:         await getAssociatedTokenAddress(noMint, p.signer),
```

Note the builder takes **no direction-dependent branch**: YES and NO ATAs are derived for every
swap regardless of which one the direction actually uses. This drives §7.

**Consequence (unchanged):** an MM's only possible contribution is a **direct SPL transfer of
outcome tokens to the trader**, paid for by a **direct SPL transfer of USDC from the trader to the
MM**, in the same transaction. There is no path by which an MM supplies the AMM leg.

---

## 2. The four trade directions

An intent is `{ market, outcome ∈ {yes,no}, side ∈ {buy,sell}, amount_raw, min_out_raw,
slippage_bps, expires_at }`. Input and output tokens are **derived**, never stored:

| #   | Direction    | Input token       | Output token | `pm_amm::swap` direction |
| --- | ------------ | ----------------- | ------------ | ------------------------ |
| D1  | **Buy YES**  | USDC (collateral) | YES          | `usdcToYes`              |
| D2  | **Sell YES** | YES               | USDC         | `yesToUsdc`              |
| D3  | **Buy NO**   | USDC              | NO           | `usdcToNo`               |
| D4  | **Sell NO**  | NO                | USDC         | `noToUsdc`               |

`@pm-amm/sdk` 0.2.0 defines six directions (`usdcToYes`, `usdcToNo`, `yesToUsdc`, `noToUsdc`,
`yesToNo`, `noToYes` — `dist/index.d.ts:306`). SHROUDX uses **only the four above**. `yesToNo` /
`noToYes` are conversions between outcomes, not trades against a market, and no product
requirement exists for them. They are explicitly **out of scope** and the router must reject them.

`amount_raw` is denominated in the **input token**; `min_out_raw` in the **output token**.

---

## 3. AMM leg semantics, per direction (verified from `swap.rs` handler)

The 2% fee (`SWAP_FEE_BPS = 200`) applies **only to the USDC leg**, and its direction depends on
whether USDC is the input or the output. This asymmetry must be modelled or every quote will be
wrong.

| Direction                 | Fee treatment                                                         | What the vault receives / pays | User receives            |
| ------------------------- | --------------------------------------------------------------------- | ------------------------------ | ------------------------ |
| D1 Buy YES (`usdcToYes`)  | Fee **skinned off input**: `swap_in = amount_in − fee_of(amount_in)`  | vault `+swap_in`               | `output` (no fee on YES) |
| D2 Sell YES (`yesToUsdc`) | Fee **skinned off output**: `user_receives = output − fee_of(output)` | vault `−output` (full gross)   | `user_receives`          |
| D3 Buy NO (`usdcToNo`)    | Same as D1                                                            | vault `+swap_in`               | `output`                 |
| D4 Sell NO (`noToUsdc`)   | Same as D2                                                            | vault `−output`                | `user_receives`          |

`fee_of(a) = floor(a × 200 / 10_000)` (u128 intermediate — `swap.rs` `fn fee_of`), split 50/50
between `dao_usdc` (owner `PROTOCOL_DAO`) and `creator_usdc` (owner `market.authority`).

**Program-enforced preconditions** (all directions, all modes with an AMM leg):

```rust
require!(amount_in > 0);                 // InvalidBudget
require!(!market.resolved);              // MarketAlreadyResolved
require!(market.l_zero > 0);             // InsufficientLiquidity
require!(market.end_ts - now > 0);       // MarketExpired
require!(output_u64 > 0);                // InsufficientOutput
require!(user_receives >= min_output);   // SlippageExceeded (6007)
```

**The `min_output` parameter is compared against the user's _net_ receipt** — i.e. after the fee
in D2/D4. The router must never compute `min_output` from a gross figure.

---

## 4. The three execution compositions

### C-A — AMM-only

The trader alone. **This is the default path, and it is available only when every AMM eligibility
prerequisite E1–E12 holds** (`13_DATABASE_DESIGN.md` §2.7.2, the canonical list). It is **not**
unconditionally available: today **E7 fails**, because no exact quote primitive exists (OQ-1), so
C-A cannot be _quoted_ and therefore cannot be selected. The unconditional "always-available" claim
in revision 2 was wrong and is withdrawn (R3-06).

| #   | Instruction                                                  | Program       | Signer(s)       | Notes                            |
| --- | ------------------------------------------------------------ | ------------- | --------------- | -------------------------------- |
| 1   | `createAssociatedTokenAccountIdempotent` (trader YES)        | SPL ATA       | trader (payer)  | No-op if it exists               |
| 2   | `createAssociatedTokenAccountIdempotent` (trader NO)         | SPL ATA       | trader (payer)  | **Required even for D1/D3** (§7) |
| 3   | `createAssociatedTokenAccountIdempotent` (trader collateral) | SPL ATA       | trader (payer)  | No-op if it exists               |
| 4   | `pm_amm::swap(dir, N, min_out_raw)`                          | `GV1FMG…N16y` | **trader only** | 12 accounts                      |
| 5   | `memo` (commitment ‖ rfq_id)                                 | Memo v4       | —               | Binds receipt to intent          |

**Signers: 1 (trader). Fee payer: trader.**

**Prerequisites that make C-A executable** — all twelve are checked before a C-A candidate may enter
the candidate set. **Their canonical statement is `13_DATABASE_DESIGN.md` §2.7.2 (E1–E12); that table
governs if this summary ever diverges from it.**

| #   | Prerequisite                                                                                    | Failure code                  | Status today                              |
| --- | ----------------------------------------------------------------------------------------------- | ----------------------------- | ----------------------------------------- |
| E1  | Market exists, unresolved, `end_ts` at least `min_time_to_expiry_s` away                        | `MARKET_NOT_EXECUTABLE`       | checkable from chain                      |
| E2  | `market.l_zero > 0` and reserves non-zero (program liquidity guard)                             | `AMM_INSUFFICIENT_LIQUIDITY`  | checkable from chain                      |
| E3  | `dao_usdc` ATA exists on-chain                                                                  | `MARKET_DAO_ATA_MISSING`      | checkable from chain                      |
| E4  | `creator_usdc` ATA exists — **only when the trader is not `market.authority`** (F-15)           | `MARKET_CREATOR_ATA_MISSING`  | checkable from chain                      |
| E5  | Trader holds SOL for **the three ATAs actually missing** (≤ 3 × 2,039,280 = 6,117,840 lamports) | `INSUFFICIENT_TRADER_BALANCE` | checkable from balance                    |
| E6  | A `market_state_snapshots` row exists at the baseline slot                                      | `MARKET_STATE_UNAVAILABLE`    | checkable                                 |
| E7  | **An exact, fee- and accrual-correct quote can be computed**                                    | `AMM_BASELINE_REQUIRED`       | **NOT SATISFIED** — no exact quote (OQ-1) |
| E8  | Program-data hash matches the configured expected hash                                          | `PROGRAM_HASH_MISMATCH`       | checkable via `verifyProgramDataHash()`   |
| E9  | `market`, `vault`, `yes_mint`, `no_mint`, `collateral_mint` accounts are readable               | `MARKET_NOT_EXECUTABLE`       | checkable via `getMultipleAccountsInfo`   |
| E10 | Every MM-side ATA the plan touches exists **and** holds the required balance                    | `MM_INVENTORY_UNVERIFIED`     | checkable per candidate MM                |
| E11 | The trader's fee payer covers the transaction fee + priority fee                                | `INSUFFICIENT_TRADER_BALANCE` | checkable via `getFeeForMessage`          |
| E12 | The composed v0 message fits 1232 bytes for this direction and leg count                        | `ATOMICITY_UNSUPPORTED`       | checkable via a size model                |

**Because E7 fails, C-A is currently unselectable.** The router must not fall back to an approximate
quote, and must not present `estimateSwapOutput` as an exact one (R3-05). An intent can still be
**accepted** — acceptance is a commitment to try, not a promise to route — but routing fails closed
with `AMM_BASELINE_REQUIRED` (§13.1, OQ-1).

### C-B — MM-only

No `pm_amm::swap` at all. Two instructions move tokens in opposite directions, each signed by its
own authority.

_Example shown for D1 Buy YES (MM gives YES, receives USDC):_

| #   | Instruction                                             | Program   | Signer(s)  | Notes                        |
| --- | ------------------------------------------------------- | --------- | ---------- | ---------------------------- |
| 1   | `createATAIdempotent` (trader YES)                      | SPL ATA   | trader     | Receive leg                  |
| 2   | `createATAIdempotent` (trader collateral)               | SPL ATA   | trader     | Pay leg                      |
| 3   | `spl_token::transfer(MM YES → trader YES, mm_out_raw)`  | SPL Token | **MM**     | MM's YES ATA must pre-exist  |
| 4   | `spl_token::transfer(trader USDC → MM USDC, mm_in_raw)` | SPL Token | **trader** | MM's USDC ATA must pre-exist |
| 5   | `memo` (commitment ‖ rfq_id)                            | Memo v4   | —          |                              |

**Signers: 2 (trader + MM). Fee payer: trader.** No AMM instruction is present — this is a valid,
disclosed outcome under ADR-0008.

### C-C — AMM + one MM (split)

The trader's input is divided: `x` to the MM leg, `N − x` to the AMM leg.

_Example for D1 Buy YES:_

| #   | Instruction                                            | Program       | Signer(s)  | Notes                      |
| --- | ------------------------------------------------------ | ------------- | ---------- | -------------------------- |
| 1   | `createATAIdempotent` (trader YES)                     | SPL ATA       | trader     |                            |
| 2   | `createATAIdempotent` (trader NO)                      | SPL ATA       | trader     | Required by the AMM struct |
| 3   | `createATAIdempotent` (trader collateral)              | SPL ATA       | trader     |                            |
| 4   | `pm_amm::swap(usdcToYes, N−x, amm_min_out)`            | `GV1FMG…N16y` | trader     | `amm_min_out` per §6       |
| 5   | `spl_token::transfer(MM YES → trader YES, mm_out_raw)` | SPL Token     | **MM**     |                            |
| 6   | `spl_token::transfer(trader USDC → MM USDC, x)`        | SPL Token     | **trader** |                            |
| 7   | `memo` (commitment ‖ rfq_id)                           | Memo v4       | —          |                            |

**Signers: 2 (trader + MM). Fee payer: trader.** Ordering between 4/5/6 is not semantically
significant (all-or-nothing), but the canonical build order above is fixed so that a routing
decision can be replayed byte-for-byte (§9.4).

**Multiple MM legs are out of v1.** Each MM adds a signer and two token accounts; a v0 message is
capped at 1232 bytes and one non-signing MM aborts the whole trade. Changing this requires its own
reviewed ADR.

---

## 5. Token flow, per direction, per composition

`T` = trader, `M` = market maker, `V` = market vault (program PDA), `DAO`/`CR` = fee sinks.
All amounts are raw base units (6 dp). `fee(x) = floor(x × 200 / 10000)`.

### D1 — Buy YES (input USDC → output YES)

```
C-A  T: −N USDC (of which fee(N) → DAO/CR, N−fee(N) → V)      T: +amm_out YES
C-B  T: −mm_in USDC → M        M: −mm_out YES → T
C-C  T: −x USDC → M            M: −mm_out YES → T
     T: −(N−x) USDC (fee → DAO/CR, net → V)                  T: +amm_out YES
```

### D2 — Sell YES (input YES → output USDC)

```
C-A  T: −N YES (burned)       V: −amm_gross USDC; T: +amm_gross − fee(amm_gross)
C-B  T: −mm_in YES → M        M: −mm_out USDC → T
C-C  T: −x YES → M            M: −mm_out USDC → T
     T: −(N−x) YES (burned)   V: −amm_gross USDC; T: +amm_gross − fee(amm_gross)
```

### D3 — Buy NO (input USDC → output NO)

Identical to D1 with the NO mint substituted; the AMM direction is `usdcToNo`.

### D4 — Sell NO (input NO → output USDC)

Identical to D2 with the NO mint substituted; the AMM direction is `noToUsdc`.

### Ownership and authority (all directions)

| Account                          | Owner              | Authority that may debit it           | Enforced by                              |
| -------------------------------- | ------------------ | ------------------------------------- | ---------------------------------------- |
| trader collateral / YES / NO ATA | **trader**         | trader                                | pm-AMM (`owner == signer`) and SPL Token |
| MM collateral / YES / NO ATA     | **MM**             | MM                                    | SPL Token (transfer authority = owner)   |
| market vault                     | **program PDA**    | program only                          | pm-AMM                                   |
| YES / NO mints                   | **program PDA**    | program only                          | pm-AMM                                   |
| `dao_usdc`                       | `PROTOCOL_DAO`     | never debited by a swap (credit only) | pm-AMM constraint                        |
| `creator_usdc`                   | `market.authority` | never debited (credit only)           | pm-AMM handler check                     |

**SHROUDX holds no authority over any account.** There is no delegation, no `approve`, no
allowance. Every token movement is authorised by the owner's signature in the same transaction.

---

## 6. Enforcing the trader's single `min_out_raw` across composed legs

`min_out_raw` is **one number in the output token**, but a composed settlement produces output from
two independent legs. The AMM instruction's `min_output` is per-instruction, and the MM leg has no
program-enforced minimum. A naive implementation therefore silently under-protects the trader.

### 6.1 The rule

Let `E_amm` = the AMM's expected net output for the residual `N − x`, and `M_out` = the MM's
committed output. The AMM instruction's `min_output` is set to:

```
amm_min_out = max( ceil(E_amm × (10000 − slippage_bps) / 10000),  min_out_raw − M_out )
```

and the plan is rejected at build time unless:

```
E_amm + M_out ≥ min_out_raw        (plan-time feasibility, integer arithmetic)
amm_min_out ≤ E_amm                (the floor must be reachable, else the tx would always revert)
```

### 6.2 Why this is the correct construction

The two legs are protected by two different mechanisms, and the sum is what the trader cares about:

| Leg | Protection mechanism                                                             | Strength                                                                                                                                                      |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AMM | `require!(user_receives >= min_output)` inside the program                       | **Program-enforced.** Violation reverts the whole transaction.                                                                                                |
| MM  | The transfer amount is a **fixed immediate** in the transaction the trader signs | **Signature-enforced.** The MM cannot deliver less without producing a different transaction, which changes the message hash and invalidates every signature. |

Therefore, on a confirmed transaction, the trader receives at least
`amm_min_out + M_out ≥ min_out_raw`. The first term is guaranteed by the program, the second by
the fixed transfer amount. **The `max(...)` is what makes the total guarantee hold even when the
MM's leg alone could have covered `min_out_raw`** — without it, `amm_min_out` could be 1 and the
AMM leg could execute at an arbitrarily bad price while still technically satisfying `min_out_raw`.

### 6.3 Composition-specific cases

| Composition  | `amm_min_out`          | Note                                                           |
| ------------ | ---------------------- | -------------------------------------------------------------- |
| C-A AMM-only | `min_out_raw`          | Exact. Complete on-chain protection.                           |
| C-C split    | §6.1 formula           | Both mechanisms active.                                        |
| C-B MM-only  | _(no AMM instruction)_ | **See §6.4 — this is the weakest path and must be disclosed.** |

**R3-05 caveat on every row above.** The formula in §6.1 and the "exact" label in the C-A row both
require a value for `E_amm` — the AMM's **expected net output**. Today **there is no way to compute
it exactly** (§11, OQ-1): the SDK exposes only `estimateSwapOutput`, which is `number`-typed,
documented as client-side preview, and does not model the stored-reserve accrual. Therefore:

- `E_amm` is **undefined**, and every plan requiring it is **unbuildable** — not approximately
  buildable.
- The router must **not** substitute `estimateSwapOutput` for `E_amm`, and must **not** label a
  plan "exact" when it was derived from a preview.
- When `rfq_sessions.baseline_state` is not `AVAILABLE`, no AMM-dependent candidate (C-A, C-C) may
  enter the candidate set at all (`13_DATABASE_DESIGN.md` §2.7.2). `AMM_BASELINE_REQUIRED` is the
  fail-closed outcome.

This is not a caveat about precision; it is a statement that **the C-A and C-C rows of this table
are currently unreachable**, and the table documents the construction that will apply once OQ-1 is
closed — not a capability the system has today.

### 6.4 Honest limitation of MM-only (C-B)

In C-B there is **no program-enforced minimum output**. The trader's protection is that the
transaction they sign contains a transfer of exactly `mm_out_raw` to them. That is a real
guarantee against the _counterparty_, but it is **not** a guarantee against the _builder_: a
malicious or compromised SHROUDX backend could construct a transaction paying the trader less than
`min_out_raw`, and a wallet that does not display transfer amounts would not surface it.

Mitigations, all of which must be implemented:

1. The MM quote is signed over canonical terms including `mm_out_raw` (ADR-0007); the built
   transaction must match the signed quote, and the MM **re-verifies the whole message** before
   co-signing.
2. The API returns a human-readable summary (`you give`, `you receive`, `minimum acceptable`) and
   the client displays it **before** the wallet prompt.
3. The receipt records `mm_out_raw` and the intent commitment, so a shortfall is detectable after
   the fact.
4. `min_out_raw` is checked at plan time against `M_out`; a plan where `M_out < min_out_raw` is
   rejected with `BELOW_TRADER_MIN_OUT`.

**Disclosure:** the UI must state that in an MM-only execution the minimum-output guarantee is
enforced by the transaction's contents and the MM's signature, **not** by an on-chain program
check. This is a weaker guarantee than the AMM path and is not presented as equivalent.

---

## 7. ATA prerequisites — every account, who creates it, who pays

`createAssociatedTokenAccountIdempotent` costs ≈0.00204 SOL rent (2,039,280 lamports), **refundable
only if the account is later closed**. The payer is the fee payer of that instruction.

| ATA                   | Needed for                                                         | Must pre-exist?           | Created by                      | Rent paid by           |
| --------------------- | ------------------------------------------------------------------ | ------------------------- | ------------------------------- | ---------------------- |
| **trader YES**        | D1 receive; D2 send; **and every AMM leg regardless of direction** | No — created idempotently | SHROUDX build, signed by trader | **trader** (disclosed) |
| **trader NO**         | D3 receive; D4 send; **and every AMM leg regardless of direction** | No — created idempotently | SHROUDX build, signed by trader | **trader** (disclosed) |
| **trader collateral** | D1/D3 pay; D2/D4 receive; every AMM leg                            | No — created idempotently | SHROUDX build, signed by trader | **trader** (disclosed) |
| **MM YES**            | D1 send; D2 receive                                                | **YES**                   | MM, out of band                 | **MM**                 |
| **MM NO**             | D3 send; D4 receive                                                | **YES**                   | MM, out of band                 | **MM**                 |
| **MM collateral**     | D1/D3 receive; D2/D4 send                                          | **YES**                   | MM, out of band                 | **MM**                 |
| **`dao_usdc`**        | every AMM leg                                                      | **YES, protocol-wide**    | PREDICT, out of band            | n/a                    |
| **`creator_usdc`**    | every AMM leg **unless the trader is `market.authority`**          | **YES, per market**       | market creator, out of band     | n/a                    |

**R4-08 — the maximum rent exposure is three ATAs, not two.** Revisions 1–3 listed "trader YES and
trader NO (~0.00204 SOL rent each)" and omitted `trader collateral`, which `pm_amm::swap` also
declares with `constraint = user_collateral.owner == signer.key()`. A trader with exactly 2× rent in
their wallet would build a transaction that fails at the third ATA creation. The correct maximum is
**3 × 2,039,280 = 6,117,840 lamports**, and it applies only to the ATAs that are actually missing —
an existing ATA costs nothing to "create" because the instruction is idempotent and returns early.

**R4-08 — `creator_usdc` is conditionally required.** The SDK's `buildSwap` computes
`authority.equals(p.signer) ? null : getAssociatedTokenAddress(...)`, so when the trader _is_ the
market creator the account is passed as `None` and need not exist. The prerequisite (E4) is therefore
"exists **or** the trader is `market.authority`", and a router that demanded it unconditionally would
refuse a market its own creator can trade.

### 7.1 Why the trader's YES **and** NO ATAs are always required for an AMM leg

The `Swap` struct takes `user_yes` and `user_no` as required `Box<Account<TokenAccount>>` accounts.
Anchor must **deserialize** both, so both must be **initialised on-chain**, even in D1 where
`user_no` is never read or written. A trader who has never held NO tokens still needs a NO ATA to
buy YES. The SDK builder makes this unavoidable by deriving both unconditionally.

**This is a cost the trader did not previously expect and it must be disclosed in the quote
preview**, alongside the network fee.

### 7.2 MM-side ATAs are an eligibility check, not something SHROUDX creates

SHROUDX must **never** pay rent for an MM's account. Before a quote is admissible, the router
verifies `getAccountInfo(MM ATA) != null` for the exact ATAs the leg will use. Failure is a typed
`MM_INVENTORY_UNVERIFIED` rejection (ADR-0008 §5) — recorded, not silently dropped.

### 7.3 `dao_usdc` and `creator_usdc` are market-eligibility prerequisites (F-15 retained)

Neither is created by SHROUDX or the trader. If `creator_usdc` does not exist, every swap in that
market fails with `AccountNotInitialized (3012)` — _inside_ a composed settlement, which would
revert the MM leg too and be misattributed to the MM.

**Retained treatment (unchanged from revision 1):**

1. Pre-flight `getAccountInfo(ATA(collateralMint, market.authority, true))` before building any
   plan containing an AMM leg.
2. Missing → typed **`MARKET_CREATOR_ATA_MISSING`**, surfaced as a _market-level_ condition, not a
   trade failure.
3. **v1 refuses the market.** It does not spend the trader's SOL to create a third party's token
   account. Same rule for `dao_usdc`.
4. Covered by an integration test (§10, T2).

---

## 8. Atomicity

| Property                                            | Status | Mechanism                               |
| --------------------------------------------------- | ------ | --------------------------------------- |
| All instructions succeed or none                    | ✅     | Solana transaction semantics            |
| MM tokens move only if the AMM leg succeeds (C-C)   | ✅     | Same transaction                        |
| Trader USDC reaches the MM only if the MM delivered | ✅     | Same transaction                        |
| No partial fill across legs                         | ✅     | No intermediate commit                  |
| MM cannot take payment without delivering           | ✅     | Its transfer is in the same transaction |
| Trader cannot receive MM tokens without paying      | ✅     | Same transaction                        |

**No rollback logic is written by SHROUDX.** Atomicity is the chain's. SHROUDX classifies and
reports outcomes; it never "compensates" a partially-executed settlement because that state cannot
occur.

---

## 9. Failure and rollback behaviour

| Failure                                       | Result                                                                         | Recorded as                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| AMM `SlippageExceeded (6007)`                 | Whole tx reverts; MM transfer and payment never occur                          | `PM_AMM_ERROR 6007`                                             |
| AMM `MarketExpired` / `MarketAlreadyResolved` | Whole tx reverts                                                               | typed, market-level                                             |
| `creator_usdc` / `dao_usdc` missing           | Swap fails `AccountNotInitialized (3012)`                                      | `MARKET_CREATOR_ATA_MISSING` (pre-flight should have caught it) |
| MM ATA insufficient balance                   | SPL `insufficient funds`; whole tx reverts                                     | `MM_INVENTORY_UNVERIFIED` at runtime                            |
| Trader insufficient USDC / YES / NO           | SPL `insufficient funds`; whole tx reverts                                     | `INSUFFICIENT_TRADER_BALANCE`                                   |
| MM does not co-sign                           | Transaction cannot be submitted                                                | `MM_SIGNATURE_TIMEOUT`; quote void; MM penalised                |
| Trader does not sign                          | Nothing happens; no MM funds at risk                                           | `TRADER_SIGNATURE_TIMEOUT`                                      |
| Confirmation timeout                          | Poll to `lastValidBlockHeight` → `EXPIRED` or `UNKNOWN`; **never** `CONFIRMED` | reconciliation job                                              |
| Duplicate submit                              | Identical signature; chain accepts at most once                                | `UNIQUE(tx_signature)`                                          |

### 9.1 Deterministic build order

For a given `(intent, plan, blockhash, ATA-set)`, the builder **must** produce a byte-identical
message. Instruction order is fixed per §4 (ATA creates ascending by mint → AMM swap → MM transfer
→ trader payment → memo). This is what allows a routing decision to be replayed in a dispute
(ADR-0008 §9) and is asserted by a golden test.

---

## 10. Evidence tiers — what is actually proven

**This ADR does not claim a confirmed devnet settlement. None exists.** The distinction is
load-bearing for every "verified" label in this repository.

| Tier                           | Meaning                                                   | What it proves                                                  | What it does NOT prove                                            |
| ------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| **E0 — Design assumption**     | Reasoned, not executed                                    | Nothing empirically                                             | Anything                                                          |
| **E1 — Source/IDL inspection** | Read the shipped Rust/IDL/SDK                             | The program's constraints and account layout                    | That a transaction using them succeeds                            |
| **E2 — Compiled message**      | Instruction builds, message compiles, signatures assemble | Account derivation is correct; the tx is well-formed; size fits | That the runtime accepts it (balances, rent, program constraints) |
| **E3 — Simulation**            | `simulateTransaction` against devnet                      | Program constraints pass given current state                    | That it confirms; no state change occurs                          |
| **E4 — Confirmed on-chain**    | Confirmed transaction with a signature                    | Everything, for that input                                      | Nothing about other inputs                                        |

### 10.1 Current evidence per claim

Read the `Scope` column carefully. **Only one of the twelve settlement cells has ever been
compiled** — `usdcToYes` (D1) with an AMM+MM split (C-C). Every other direction and composition is
E1 (derived from source) and has **not** been built, compiled, simulated, or confirmed.

| Claim                                                                                    | Tier           | Scope                                                        | Evidence                                                                                                                   |
| ---------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `swap` has exactly one signer; user ATAs are ATAs of that signer                         | **E1 + E2**    | D1 `usdcToYes` only                                          | `swap.rs` struct; `packages/predict-adapter/evidence/evidence-swap-accounts.mts` → `exactly one signer: true`              |
| A 2-signer tx with `pm_amm::swap` + MM `spl_token::transfer` compiles and both keys sign | **E2**         | D1 `usdcToYes` × C-C split only                              | `evidence-two-signer.mts` → `instructions: 2 · signers: 2 · trader signed: true · mm signed: true · serialized bytes: 703` |
| The 4 directions' account derivations are as documented                                  | **E1**         | All four — **none compiled except D1**                       | `dist/index.d.ts:306` (direction enum); `buildSwap` body (all three ATAs from `p.signer`)                                  |
| Fee semantics per direction                                                              | **E1**         | All four                                                     | `swap.rs` handler: `fee_in` for `is_usdc_in`, `fee_out` for `is_usdc_out`, `user_receives >= min_output`                   |
| `creator_usdc` may be absent, failing the swap                                           | **E1 + E2**    | E1 from source; E2 is a live account probe, not a settlement | `swap.rs` `Option<...>`; `buildSwap` passes `Some` for non-creators; live probe in `evidence-two-signer.mts`               |
| Any of the above **succeeds end-to-end on devnet**                                       | **NOT PROVEN** | —                                                            | Blocked: devnet RPC faucet closed (HTTP 410, TD-11)                                                                        |

**The single compiled message proves the composition is _possible_, not that it _works_.** It does
not prove the AMM leg's `min_output` is satisfiable at the quoted size (OQ-1), that the MM's
inventory exists, that the ATAs are funded, or that the program accepts the account set at runtime
(E3). Those are the twelve T1–T12 cells in §12, and every one of them is `BLOCKED (TD-11)`.

**No E4 evidence exists anywhere in this project.** `TESTING_STATUS.md` records this explicitly.

---

## 11. Correction: there is no `marketState()` / `quoteSwap()` helper to vendor

Revision 1 of this ADR, and `05_INTEGRATION_VERIFICATION_PM_AMM.md`, claimed quoting used
"vendored official helpers (`helpers/pm-amm-helpers.ts`)". **That file is not part of
`@pm-amm/sdk` 0.2.0.** Verified by enumerating every file in the installed package:

```
dist/{index.js,index.cjs,index.d.ts,math.js,math.cjs,math.d.ts,…}, llms.txt, README.md,
src/idl/pm_amm.json
```

Grep for `marketState`, `quoteSwap`, `l_effective`, `lastAccrualTs` across the SDK source:
**zero occurrences** of the first three; `lastAccrualTs` appears only as a _field name_ in the
generated `Market` type.

What the SDK **does** provide is `estimateSwapOutput(reserveYes, reserveNo, lEff, amountIn, side)`
in `@pm-amm/sdk/math`, documented in its own type declaration as **"Estimate swap output
(client-side, for preview)"** and typed in **`number`** (IEEE-754 doubles), not integer base units.

### 11.1 Consequence for the router

A float "preview" helper is **not** acceptable for computing an on-chain `min_output` or for
split-size optimisation:

- It does not apply the 2% fee correctly per direction (fee is direction-dependent, §3).
- It does not perform the time-based accrual that `accrue_first` applies on-chain before every
  swap. Stored reserves are **as of `lastAccrualTs`**; quoting them un-rescaled over-promises
  materially and produces `SlippageExceeded (6007)` (F-05).
- Float rounding cannot be reconciled with the program's `I80F48` fixed-point arithmetic, so a
  quote and the executed result can differ by more than the trader's slippage tolerance.

### 11.2 Required design decision (escalated, not silently chosen)

Exact quoting requires **one** of:

| Option                                                                                                                                                                                | Work                                                                                                     | Risk                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **(a) Port `accrual.rs` + `pm_math.rs` to TypeScript using integer/fixed-point arithmetic**                                                                                           | High — `pm_math.rs` is 57 KB incl. a 112 KB LUT; `accrual.rs` is 23 KB. Must be bit-exact with `I80F48`. | Divergence from the deployed program if the program is upgraded (F-01)    |
| **(b) Read the quote from the program** — there is no on-chain quote instruction, so this means **simulating** the swap via `simulateTransaction` and reading the return value / logs | Moderate                                                                                                 | One RPC round-trip per quote; simulation is not a commitment; rate limits |
| **(c) Conservative bound** — derive `min_output` from stored reserves with a safety margin, accepting worse fills and occasional reverts                                              | Low                                                                                                      | Degrades every trade; the margin is guesswork                             |

**This ADR does not choose.** It is **open question OQ-1** (§13) and blocks ADR-0008's split
optimiser, which is specified in terms of an exact `quoteSwap(N)` primitive that does not exist.

---

## 12. Test matrix (expanded)

Every cell requires a **confirmed devnet signature** to be marked passing (E4). Until funded
wallets exist, cells are `BLOCKED (TD-11)`, not `PASS`.

### 12.1 Direction × composition (12 cells)

**Status: T3 (D1 × C-C) has been _compiled_ only. Every cell below is `BLOCKED (TD-11)` for
execution — none has been simulated (E3) or confirmed (E4).** No cell is marked passing, and no
document may describe this table as "tested".

| #   | Direction   | Composition  | Key assertion                                                             | Executed?              |
| --- | ----------- | ------------ | ------------------------------------------------------------------------- | ---------------------- |
| T1  | D1 Buy YES  | C-A AMM-only | YES balance +`amm_out`; USDC −`N`; fee split to `dao_usdc`+`creator_usdc` | **No**                 |
| T2  | D1 Buy YES  | C-B MM-only  | YES +`mm_out`; USDC −`mm_in`; **no** `pm_amm::swap` in tx                 | **No**                 |
| T3  | D1 Buy YES  | C-C split    | YES +`amm_out+mm_out`; USDC −`N`; both legs present                       | **Compiled only (E2)** |
| T4  | D2 Sell YES | C-A          | YES −`N`; USDC +`gross−fee`                                               | **No**                 |
| T5  | D2 Sell YES | C-B          | YES −`mm_in`; USDC +`mm_out`                                              | **No**                 |
| T6  | D2 Sell YES | C-C          | YES −`N`; USDC +`mm_out + (gross−fee)`                                    | **No**                 |
| T7  | D3 Buy NO   | C-A          | NO +`amm_out`; USDC −`N`                                                  | **No**                 |
| T8  | D3 Buy NO   | C-B          | NO +`mm_out`; USDC −`mm_in`                                               | **No**                 |
| T9  | D3 Buy NO   | C-C          | both legs                                                                 | **No**                 |
| T10 | D4 Sell NO  | C-A          | NO −`N`; USDC +`gross−fee`                                                | **No**                 |
| T11 | D4 Sell NO  | C-B          | NO −`mm_in`; USDC +`mm_out`                                               | **No**                 |
| T12 | D4 Sell NO  | C-C          | both legs                                                                 | **No**                 |

### 12.2 Cross-cutting (must pass for every composition)

| #   | Test                                                  | Assertion                                                                                                     |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| T13 | **Atomic rollback** — force `SlippageExceeded` in C-C | tx fails; **MM YES balance unchanged**; trader USDC unchanged; no receipt row                                 |
| T14 | **Insufficient MM inventory**                         | pre-flight rejects with `MM_INVENTORY_UNVERIFIED`; **no tx submitted**                                        |
| T15 | **MM ATA missing**                                    | rejected before build; MM never asked to sign                                                                 |
| T16 | **Duplicate submission**                              | second submit → same signature or rejected; exactly **one** `CONFIRMED` execution                             |
| T17 | **Receipt verification**                              | re-read chain: memo commitment matches intent; both signatures present; amounts equal plan                    |
| T18 | **`creator_usdc` missing**                            | typed `MARKET_CREATOR_ATA_MISSING`; market refused; no trader SOL spent                                       |
| T19 | **`dao_usdc` missing**                                | typed `MARKET_DAO_ATA_MISSING`; market refused                                                                |
| T20 | **`min_out_raw` composed**                            | C-C with `M_out < min_out_raw`: `amm_min_out` satisfies §6.1; a crafted tx with `amm_min_out` too low reverts |
| T21 | **Deterministic build**                               | same inputs → byte-identical message (golden fixture)                                                         |
| T22 | **Trader NO ATA required for D1**                     | buying YES with no NO ATA: idempotent create succeeds; omitting it reverts `AccountNotInitialized`            |

### 12.3 Funding prerequisite (verified constraint, unchanged)

The devnet RPC faucet is **closed**:

```
POST https://api.devnet.solana.com  requestAirdrop
-> {"error":{"code":410,"message":"The RPC faucet is closed on this cluster.
    Request test SOL at https://faucet.solana.com"}}
```

T1–T22 cannot be automated in CI. A human claims devnet SOL for two wallets; balances are recorded
here before funded tests run (**TD-11**). Unfunded tests (T15, T18, T21, message construction,
signature assembly) run without SOL at tiers E1–E2.

---

## 13. Open questions — with the evidence needed to close each

| ID       | Question                                                                                                | Evidence required to close                                                                                                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **OQ-1** | **How is an exact, fee- and accrual-correct AMM quote obtained?** (§11.2)                               | A decision between (a) integer port, (b) simulation-based quote, (c) conservative bound — plus a test showing the chosen method matches the program's executed output within 0 integer units on ≥100 random sizes, or an explicitly accepted tolerance |
| **OQ-2** | Does the trader's wallet display SPL transfer amounts well enough for C-B's guarantee to be meaningful? | Test with Phantom/Solflare on devnet: does the prompt show "you receive X YES"? If not, C-B requires an additional on-chain min-output mechanism or must be restricted                                                                                 |
| **OQ-3** | Should C-B (MM-only) be enabled at all in v1, given it has no program-enforced min-out?                 | Product decision. If disabled, the router's feasible set is AMM-only ∪ split, and C2 (MM must beat AMM) still holds                                                                                                                                    |
| **OQ-4** | Is `approve`-based delegation (trader-only tx, MM pre-approves) preferable to MM co-signing?            | Latency measurement of the co-sign round-trip vs. the standing-allowance risk; security review of a persistent delegation                                                                                                                              |
| **OQ-5** | Does the 1232-byte v0 limit hold for C-C with all ATAs + memo?                                          | Measured serialized size of the full 7-instruction C-C message across D1–D4; add address lookup tables if over                                                                                                                                         |
| **OQ-6** | What happens if the market resolves between quote and submission?                                       | Simulation showing `MarketAlreadyResolved` reverts atomically and the intent is re-routed, not silently failed                                                                                                                                         |

### 13.1 What OQ-1 blocks, and what the system does while it is open

OQ-1 is not a precision question. It is the question of whether **any** AMM quote can be produced.
Until it is closed:

| Capability                                        | State while OQ-1 is open                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Accept an intent                                  | **Works.** Acceptance commits to an attempt, not to a route.                                                              |
| Open an RFQ and collect MM quotes                 | **Works.** MM quoting does not need an AMM baseline to be _collected_.                                                    |
| Compute `E_amm`                                   | **Impossible.** No exact primitive exists (§11.2).                                                                        |
| Produce `rfq_sessions.baseline_state='AVAILABLE'` | **Impossible.** The state is representable — `UNAVAILABLE` with reason `QUOTE_PRIMITIVE_UNAVAILABLE` is the honest value. |
| Route to C-A (AMM-only)                           | **Prohibited.** E7 fails.                                                                                                 |
| Route to C-C (split)                              | **Prohibited.** C1 requires a baseline; there is none.                                                                    |
| Route to C-B (MM-only)                            | **Prohibited by C2**, which also requires the AMM baseline the MM must beat. **MM-only is not an escape hatch.**          |
| Fail closed with a typed error                    | **This is the designed behaviour.** `AMM_BASELINE_REQUIRED`.                                                              |

**Can an intent be accepted but not routed?** Yes, and that is the correct design. The alternative —
refusing to accept an intent at all — would make the product unusable the moment any one
prerequisite is missing, and would conflate "we cannot price this now" with "this intent is
invalid". Acceptance is bounded by `intents.expires_at`; an intent that never becomes routable
expires and is reported as `EXPIRED` with the blocking reason, never as a silent success.

**No document may state that SHROUDX guarantees execution, or that the AMM is available.** The
conditional phrasing is the accurate one, and §4 C-A now carries the twelve prerequisites rather than
an availability claim.

---

## 14. Approval requested

- [ ] §2 four-direction model and the explicit exclusion of `yesToNo`/`noToYes`
- [ ] §3 fee asymmetry per direction (`is_usdc_in` vs `is_usdc_out`)
- [ ] §4 three compositions, including that C-B contains no AMM instruction, and that **C-A is
      conditional on E1–E12** with E7 unsatisfied today (R3-06, R4-08)
- [ ] §6 composed `min_out_raw` construction, **and** the disclosed weakness of C-B (§6.4)
- [ ] §6.3 that C-A and C-C are **currently unreachable** because `E_amm` is undefined (R3-05)
- [ ] §7 ATA table, including that the trader pays rent for **three** ATAs (YES, NO, collateral) in every AMM leg, and only for those actually missing
- [ ] §7.3 F-15 retained as a market-eligibility prerequisite (v1 refuses the market)
- [ ] §10 evidence tiers — no claim of a confirmed devnet settlement
- [ ] §11 correction (no `marketState`/`quoteSwap` helper) and **OQ-1** as a blocking decision
- [ ] §13.1 that an intent may be **accepted but not routed** while OQ-1 is open, and that MM-only
      is not an escape hatch
- [ ] §12 test matrix (12 direction×composition cells + 10 cross-cutting)
