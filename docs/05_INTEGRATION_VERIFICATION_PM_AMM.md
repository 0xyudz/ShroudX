# INTEGRATION_VERIFICATION_PM_AMM.md

Status: **COMPLETE — amended in revision 3**
Purpose: satisfy §2.4 (documentation-first) — every external fact SHROUDX relies on, the
source it came from, and whether it was _verified_ or remains _unverified_.

**Revision 3 amendment (R3-05).** §2.3 previously marked `quoteSwap`, `minOutput` and
`marketState` as ✅ verified from a vendored `helpers/pm-amm-helpers.ts`. **That file does not exist
in `@pm-amm/sdk` 0.2.0.** Three rows were corrected to ❌ and a new §2.3.1 records the package
enumeration that establishes it. The rest of this document is unchanged — every remaining ✅ is
backed by Rust source, the IDL, the `.d.ts`, or a direct chain query. Integration decision 2
("vendor the official quote helper verbatim") is **withdrawn**: there is nothing to vendor.

Legend: ✅ verified from primary source · ⚠️ verified but ambiguous/inconsistent ·
❌ unverified — must not be relied upon · 🔬 verified by direct on-chain query

---

## 1. Source hierarchy (established because the official docs disagree)

When sources conflict, SHROUDX resolves in this order:

1. **On-chain program state** (`getAccountInfo`, `getProgramAccounts`) — reality.
2. **Shipped IDL** `@pm-amm/sdk/src/idl/pm_amm.json` — instruction names, accounts, args.
3. **Shipped TypeScript declarations** `@pm-amm/sdk/dist/index.d.ts` — call signatures.
4. **Rust source** `anchor/programs/pm_amm/src/**` — semantics.
5. **`doc/api-reference.md`** — prose reference (hints).
6. **`llms.txt` / `hackathon.md`** — agent-oriented summaries (hints only).

| `estimateSwapOutput` is fee-unaware, `number`-typed, and covers buys only | `dist/math.d.ts`; `hackathon.md` | ⚠️ must NOT be used for settlement quotes |

> that reserves must be rescaled — yet its own quickstart script does not rescale. Prose is
> not a contract. **Types and IDL are.**

## 2. Verified facts

### 2.1 Deployment

| Fact                          | Value                                                         | Source                                                            | Status |
| ----------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- | ------ |
| Program ID (devnet + mainnet) | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`                | `declare_id!` in `lib.rs`; 🔬 account executable on both clusters | ✅     |
| Program is upgradeable        | yes, BPF Upgradeable Loader                                   | 🔬 `getAccountInfo`                                               | ✅     |
| Upgrade authority devnet      | `ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y`                | 🔬 ProgramData                                                    | ✅     |
| Upgrade authority mainnet     | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7`                | 🔬 ProgramData                                                    | ✅     |
| mUSDC (devnet)                | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, 6 dp          | `hackathon.md`; 🔬 mint account                                   | ✅     |
| USDC (mainnet)                | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, 6 dp          | `llms.txt`                                                        | ✅     |
| Protocol DAO fee sink         | `4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph`                | `PROTOCOL_DAO` const in `.d.ts`                                   | ✅     |
| Swap fee                      | 200 bps (2%) on the USDC leg                                  | `SWAP_FEE_BPS = 200` in `.d.ts`; `lib.rs`                         | ✅     |
| Devnet faucet                 | `POST https://pm-amm-devnet.vercel.app/api/faucet` `{wallet}` | `hackathon.md`; probe returned 405 to GET                         | ✅     |
| Mainnet live market count     | 18 (`dataSize 443`)                                           | 🔬 `getProgramAccounts`                                           | ✅     |
| Devnet market count           | 8,070 (`dataSize 443`)                                        | 🔬 `getProgramAccounts`                                           | ✅     |

> **R5-DOC-01 correction (Revision 5).** The upgrade-authority values were previously fixture strings,
> not chain reads; `7xBof5AD…` is `const W1` in `scripts/validate-schema.mjs`. Both authorities were
> re-read directly from `ProgramData` on 2026-12-06 and the values above are the live ones.
>
> **R5-OBS-01 observation.** A fresh `getProgramAccounts` on 2026-12-06 counted **9,785** accounts of
> `dataSize 443` (1,288 with >10 min to expiry), against the 8,070 recorded here on 2026-12-05. This may
> be market creation over a day or a different filter; it is recorded as an observation, not a
> correction, because neither query is archived. It does not affect any quote or settlement claim.

### 2.2 Interface

| Fact                                                                       | Value                                                    | Source                                        | Status                                |
| -------------------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------- | ------------------------------------- |
| Instruction count                                                          | **34**                                                   | IDL `instructions[]`                          | ✅                                    |
| Docs claim instruction count                                               | 26 (api-reference), 34 (hackathon)                       | prose                                         | ⚠️ superseded by IDL                  |
| Events                                                                     | exactly one: `LZeroSuggestion`                           | IDL `events[]`                                | ✅                                    |
| Error codes                                                                | 6000–6054 (55)                                           | IDL `errors[]`                                | ✅                                    |
| `Market` account size                                                      | 443 bytes                                                | `fetchAllMarkets(443)` convention + 🔬 filter | ✅                                    |
| Reserves/shares encoding                                                   | I80F48 (Q64.64), convert via `i80f48ToNumber`            | api-reference §4; `.d.ts` math                | ✅                                    |
| `winningSide`                                                              | 0 = unresolved, 1 = YES, 2 = NO                          | `hackathon.md` §6                             | ✅                                    |
| `ix.*` builders return `TransactionInstruction`, no signing, no CU, no ATA | yes                                                      | `.d.ts` `BoundIx`; api-reference §5           | ✅                                    |
| `ix.initializeMarket` accepts explicit `marketId` (uses `accountsPartial`) | yes                                                      | `dist/index.js` builder body                  | ✅                                    |
| `send.swap` signature                                                      | `swap(market, direction, amountInMicro, minOutputMicro)` | `.d.ts`                                       | ⚠️ conflicts with api-reference prose |
| `send.*` requires an `AnchorProvider`                                      | yes                                                      | `.d.ts` `requireProvider()`                   | ✅                                    |

### 2.3 Semantics that SHROUDX depends on

| Fact                                                                                        | Source                                                   | Status                                                   |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| Stored reserves date from `lastAccrualTs`; every swap accrues first                         | `accrual.rs`; `hackathon.md` §6                          | ✅                                                       |
| Quoting stored reserves over-promises by 15–80% on idle markets → `SlippageExceeded (6007)` | `accrual.rs`; `hackathon.md` §6                          | ✅                                                       |
| **Exact quote in all 6 directions incl. fee**                                               | **no such primitive is shipped**                         | ❌ **does not exist — see §2.3.1**                       |
| Buy: fee off the input; Sell: fee off the curve output; YES↔NO free                         | `swap.rs`; `SWAP_FEE_BPS = 200` in `.d.ts`               | ✅                                                       |
| `estimateSwapOutput` is fee-unaware, `number`-typed, and covers buys only                   | `dist/math.d.ts`; `hackathon.md`                         | ⚠️ must NOT be used for settlement quotes                |
| `swap` needs both YES and NO ATAs in every direction (else 3012)                            | `hackathon.md` §6; api-reference                         | ✅                                                       |
| Solvency guard: post-trade `vault ≥ max(yes_supply+reserve_yes, no_supply+reserve_no)`      | api-reference §1; `swap.rs`                              | ✅                                                       |
| `claim_winnings` pays 1 USDC per winning token; `amount` arg ignored                        | api-reference §3.1; `claim_winnings.rs`                  | ✅                                                       |
| Resolution is authority-only, after `endTs`, no oracle                                      | `resolve_market.rs`; `hackathon.md` §6                   | ✅                                                       |
| Market duration ≥ 300 s; name 1..64 bytes; `initialPriceBps` 0 or 100..9900                 | `hackathon.md` §6; `initialize_market.rs`                | ✅                                                       |
| `marketId` is caller-supplied `u64`; PDA is `["market", u64_le]`                            | `lib.rs`; `deriveMarketPda`                              | ✅                                                       |
| `swap` has exactly ONE signer; `user_collateral`/`user_yes`/`user_no` must be owned by it   | `swap.rs` struct constraints; built ix (evidence script) | ✅ An MM can never fund the trader's AMM swap            |
| `creator_usdc` is `Option<TokenAccount>`; `None` only when swapper is the creator           | `swap.rs`; `buildSwap` in `dist/index.js`                | ✅ Semantics; ⚠️ builder passes `Some` for others → F-15 |
| Swap fee is 200 bps (2%) on the USDC leg, split 50/50 DAO / creator; YES↔NO is fee-free     | `swap.rs` (`SWAP_FEE_BPS = 200`, `PROTOCOL_DAO`)         | ✅                                                       |
| Protocol DAO fee sink is a hardcoded constant                                               | `swap.rs` `PROTOCOL_DAO = 4qXyczAr…8QEph`                | ✅ Config asserts this account                           |
| Memo v4 program `Memo4c2p…3oAH` is executable and current; `MemoSq4gq…` is legacy v1        | `solana-program/memo`; live `getAccountInfo`             | ✅ Both live; use v4                                     |
| Devnet RPC `requestAirdrop` is closed (HTTP 410)                                            | Live call, 2026-12-05                                    | ✅ TD-11                                                 |

#### 2.3.1 Correction (revision 3, R3-05) — there is no `quoteSwap`/`marketState` helper

This table previously listed `quoteSwap`, `minOutput` and `marketState` as facts **verified from
`helpers/pm-amm-helpers.ts` (vendored, 154 lines)** with status ✅. **That file is not part of
`@pm-amm/sdk` 0.2.0.** The correction matters because those ✅ marks were _evidence claims_, not
prose: a reviewer relying on them would conclude SHROUDX already had an exact, fee-aware,
accrual-correct quote primitive. It does not, and no document may cite one.

What was actually verified by enumerating the installed package
(`node_modules/.pnpm/@pm-amm+sdk@0.2.0_*/node_modules/@pm-amm/sdk`) and grepping `dist/`:

| Check                             | Result                                                                   |
| --------------------------------- | ------------------------------------------------------------------------ |
| Files shipped                     | `llms.txt`, `README.md`, `package.json`, `dist/*`, `src/idl/pm_amm.json` |
| `grep "quoteSwap" dist/`          | **0 hits**                                                               |
| `grep "marketState" dist/`        | **0 hits**                                                               |
| `grep "estimateSwapOutput" dist/` | hits in `math.js`, `math.d.ts`, `index.js`, `chunk-*.js`                 |
| `estimateSwapOutput` signature    | `(reserveYes, reserveNo, lEff, amountIn, side) => number`                |
| Its own source comment            | "Client-side pm-AMM math (float64, for display / off-chain preview)"     |

Consequences, stated plainly:

1. **The fee model, the accrual rescaling and the six-direction quote are specifications SHROUDX
   must implement or obtain — not facts it may cite.** `swap.rs` and `accrual.rs` remain the
   authoritative source for the semantics; the _helper that packaged them_ does not exist.
2. **`estimateSwapOutput` cannot stand in.** It returns IEEE-754 `number` (not exact integer
   `u64`), does not model `lastAccrualTs` accrual (the 15–80% error in the row above), and is not
   fee-aware. Substituting it would produce a baseline wrong by more than the trader's slippage
   tolerance — a fail-open in the one number the product's pricing claim rests on.
3. **Resolving this is OQ-1** (integer port of `accrual.rs`/`pm_math.rs`, a
   `simulateTransaction`-based quote, or a conservative bound — undecided). It blocks the AMM
   baseline (C1) and therefore **every route, including MM-only** (`ADR-0008` §2.1.1).

The ✅ rows that remain above are unchanged because each is backed by Rust source, the IDL, the
`.d.ts`, or a direct chain query — none of them depended on the missing helper.

#### 2.3.2 Account-level verification (revision 4, R4-08) — what `swap` actually requires

R4-08 asked whether the prerequisite list covered **every account the composition needs**. It did
not. The evidence below is taken from the canonical IDL and the SDK builder, not from prose, because
prose is what got E5 wrong.

| Check                                                                          | Source                                                                  | Result                                                          |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| `swap` declares **12** accounts                                                | `src/idl/pm_amm.json`, `instructions[swap].accounts`                    | 12 (11 named + `token_program` with fixed address)              |
| `user_collateral`, `user_yes`, `user_no` are **all required and non-optional** | same                                                                    | ✅ all three `{writable: true}`, none `optional`                |
| `creator_usdc` is `optional: true`                                             | same                                                                    | ✅ — so E4 is conditional                                       |
| `dao_usdc` is required (not optional)                                          | same                                                                    | ✅ — E3 is unconditional                                        |
| `market`, `vault`, `yes_mint`, `no_mint`, `collateral_mint` are required       | same                                                                    | ✅ — E9                                                         |
| `buildSwap` derives **three** trader ATAs from `p.signer`                      | `dist/index.js` `buildSwap`                                             | ✅ `userCollateral`, `userYes`, `userNo`                        |
| `buildSwap` passes `creatorUsdc = authority.equals(signer) ? null : ATA`       | same                                                                    | ✅ — corrects E4's unconditional wording                        |
| `buildSwap` passes `daoUsdc = ATA(collateralMint, PROTOCOL_DAO, true)`         | same                                                                    | ✅ — E3                                                         |
| Trader ATA ownership is enforced **inside the program**                        | `swap.rs` `Swap` struct: `constraint = user_*.owner == signer.key()`    | ✅ — SHROUDX cannot substitute another payer                    |
| Anchor deserialises every declared `Box<Account<TokenAccount>>`                | `swap.rs` struct definition                                             | ✅ both YES and NO ATAs must be **initialised**, even if unused |
| `createAssociatedTokenAccountIdempotent` is a no-op when the ATA exists        | SPL Associated Token Account program                                    | ✅ — so "can create" ≠ "must pay rent"                          |
| ATA rent per account                                                           | SPL token account size (165 bytes) at 6960 lamports/byte-year + 2 years | 2,039,280 lamports → max 6,117,840 for three                    |

**What this changes in the documents.** E5 in `13_DATABASE_DESIGN.md` §2.7.2 and `ADR-0008` §2.1 is
corrected to count three ATAs and to condition the rent requirement on the _missing_ set; E4 is
corrected to allow the trader-is-creator case; E9–E12 are added. `ADR-0004` §7 carries the corrected
rent table. The prerequisite→instruction map is `ADR-0008` §2.1.3.

**What remains unproven, and must not be described as proven.** Every row above is a **source
inspection** (`T1`). None of it is an executed test: no transaction has been built, simulated or
confirmed against a live market (`TECHNICAL_DEBT.md` TD-11 — devnet faucet closed). The claim "the
prerequisite list is complete" is therefore a claim about _the IDL and the SDK builder as read_, and a
devnet integration test is required to close it. Tracked as OQ-10 and OQ-11.

### 2.4 SDK packaging

| Fact                                                            | Value                                                                              | Status |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| Version                                                         | `0.2.0` (only version published)                                                   | ✅     |
| Peer deps                                                       | `@solana/web3.js ^1.98.4`, `@anchor-lang/core ^1.0.1`, `@solana/spl-token ^0.4.14` | ✅     |
| Exports                                                         | `.`, `./math`, `./idl/pm_amm.json`                                                 | ✅     |
| ESM + CJS + types                                               | yes; ESM fails under raw Node (CJS `BN`)                                           | ✅     |
| Wallet-adapter peer (`^1.99.0`) intersects SDK peer (`^1.98.4`) | yes → single web3.js copy                                                          | ✅     |
| `@solana/web3.js` `latest` = 3.2.1 (incompatible)               | must pin `~1.99.0`                                                                 | ✅     |

## 3. Unverified — SHROUDX must not depend on these

| Item                                          | Why unverified                                            | Treatment                                                         |
| --------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------- |
| Deployed bytecode ↔ repository commit         | No verifiable-build instructions; no published build hash | Record observed ProgramData hash; disclose (F-14)                 |
| Mainnet program behaviour parity with devnet  | Different upgrade authorities, different deploy slots     | Treat mainnet as a separate release with its own verification run |
| `send.swap` exact argument semantics vs prose | Docs conflict                                             | SHROUDX does not use `send.swap`; uses `ix.swap` (raw, typed)     |
| Any historical/APR/reputation figure          | Not derivable from on-chain data at launch                | Compute only from SHROUDX's own recorded events                   |
| Whether pm-AMM will add swap events           | No commitment published                                   | Design the indexer for transaction parsing                        |

## 4. Integration decisions recorded from this verification

1. **Use `ix.*` builders, not `send.*`, for settlement.** SHROUDX settlement is a composed
   two-signer transaction (trader + MM) with ATA setup and a memo commitment.
   `send.swap` signs and sends a single-instruction tx with the provider wallet — it cannot
   express this. → `adr/ADR-0004`
2. ~~**Vendor the official quote helper verbatim** into `packages/predict-adapter/src/quote/`
   with attribution, plus a golden-file test against live devnet markets.~~
   **WITHDRAWN (revision 3, R3-05):** there is no official quote helper to vendor (§2.3.1). The
   exact-quote primitive must be _built_ — integer port of `accrual.rs`/`pm_math.rs`, a
   `simulateTransaction`-based quote, or a conservative bound. Undecided; **OQ-1**.
3. **Never use `estimateSwapOutput`** in any path that produces `minOutput`. It is `number`-typed
   and accrual-unaware, so it can be wrong by more than the trader's slippage tolerance.
4. **All amounts branded** (`RawAmount` / `HumanAmount`) at the adapter boundary.
5. **Read markets batched** via `fetchMarkets(client, pdas)` (one RPC call), never
   one-call-per-market.
6. **Program-data hash pinned per cluster** and checked at boot + on a schedule.
