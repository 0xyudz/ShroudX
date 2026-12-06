# 30 — SETTLEMENT FEASIBILITY (Revision 5, Workstream B)

**Status:** review artifact, **unapproved**. This does **not** approve ADR-0004, does not claim
settlement readiness, and does not add settlement code.
**Scope:** against the real `pm_amm::swap` program, what accounts and signers does a settlement
require, and which composition shapes are actually expressible?
**Date:** 2026-12-06.
**Baseline:** Revision 4 at `1d5e60ba4b74c21886502ef04f805f0799c868e5`.

---

## 0. Dispositions

| Claim                                                                                | Disposition                   | Evidence tier                                      |
| ------------------------------------------------------------------------------------ | ----------------------------- | -------------------------------------------------- |
| `pm_amm::swap` has exactly one signer and requires three signer-owned ATAs           | **VERIFIED WITH LIMITATIONS** | `E1` (IDL + `buildSwap`)                           |
| A two-instruction, two-signer settlement message compiles                            | **VERIFIED WITH LIMITATIONS** | `E2` (compiled, 703 bytes)                         |
| The MM can fund the trader's AMM swap inside one transaction                         | **REJECTED**                  | `E1` + `E2` (program constraint)                   |
| The trader-as-delegate path works without a prior `approve` transaction              | **REJECTED**                  | `E1`/`E2` (approve is a separate authority action) |
| Settlement is ready to implement / deploy                                            | **NOT VERIFIED**              | No `E3` about swap output; no `E4`                 |
| Any settlement transaction has been simulated to program logic or confirmed on-chain | **NOT VERIFIED / BLOCKED**    | Fee payer unfunded; faucet gave 0 SOL (§6)         |

**Short version: the account graph and signer rules are established from the canonical IDL and a
compiled message. The composition is _constrained_ exactly as Revision 4 said. No settlement has been
executed, simulated to program logic, or confirmed.**

---

## 1. The canonical `swap` account list

From the canonical IDL (`pm-amm` at the pin in `29_AMM_QUOTE_FEASIBILITY.md` §1) and the SDK's
`buildSwap`, in IDL order:

| #   | Account           | Writable | Signer  | Constraint / note                                                        |
| --- | ----------------- | -------- | ------- | ------------------------------------------------------------------------ |
| 0   | `signer`          | yes      | **yes** | the only signer                                                          |
| 1   | `market`          | yes      | no      | 443-byte `Market`, 26 fields                                             |
| 2   | `collateral_mint` | no       | no      | mUSDC (devnet) / USDC (mainnet)                                          |
| 3   | `yes_mint`        | yes      | no      |                                                                          |
| 4   | `no_mint`         | yes      | no      |                                                                          |
| 5   | `vault`           | yes      | no      | must cover the **gross** output on USDC-out                              |
| 6   | `user_collateral` | yes      | no      | ATA of `signer`; `owner == signer.key()`                                 |
| 7   | `user_yes`        | yes      | no      | ATA of `signer`; `owner == signer.key()`                                 |
| 8   | `user_no`         | yes      | no      | ATA of `signer`; `owner == signer.key()`                                 |
| 9   | `dao_usdc`        | yes      | no      | `owner == PROTOCOL_DAO` (`4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph`) |
| 10  | `creator_usdc`    | yes      | no      | **`None` when the swapper is `market.authority`**, else the creator ATA  |
| 11  | `token_program`   | no       | no      | SPL Token                                                                |

Two consequences that a settlement builder must encode:

1. **Three trader ATAs, not two.** `user_collateral`, `user_yes` **and** `user_no` are all declared,
   and all three must be owned by the signer — even when one is unused for the chosen direction.
2. **`creator_usdc` is conditional.** The SDK passes `None` when the swapper is the market authority.
   A builder that unconditionally passes the creator ATA is wrong for authority-swappers; a builder
   that unconditionally passes `None` is wrong for everyone else.

---

## 2. What was executed (`E1` / `E2`)

The probes are tracked at `packages/predict-adapter/evidence/` and each exits `0`:

### 2.1 `evidence-swap-accounts.mts` — account graph from a real market

```
markets(443)=9785  live(>10min left)=1288
sample market 3wW37bDRXWWPk9L6aeMU4JjAtVbaYJxBmLUMYBKmsGwU
buildSwap with signer=TRADER:
  accounts (IDL order): signer(0, W, SIGNER), market(1), collateral_mint(2),
    yes_mint(3), no_mint(4), vault(5), user_collateral(6), user_yes(7),
    user_no(8), dao_usdc(9), creator_usdc(10), token_program(11)
  derived user_collateral owner: <trader>
  derived user_yes       owner: <trader>
  derived user_no        owner: <trader>
  dao_usdc owner: 4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph
  compiled message signers: <trader>
  -> exactly one signer: true
```

**Conclusion from the built instruction, not from prose:** `signer` is the only signer, and all three
`user_*` accounts are ATAs of that signer. The program additionally enforces
`owner == signer.key()` on all three. **The MM cannot supply `user_yes` for the trader's swap.**

### 2.2 `evidence-two-signer.mts` — a two-signer message compiles

```
market creator ATA ok : true
instructions          : 2  (pm_amm::swap + SPL transfer)
programs              : GV1FMGHRYBjQ… | TokenkegQfeZ…
signers in message    : 2  -> <trader>, <mm>
trader signed         : true
mm signed             : true
serialized bytes      : 703
simulation of the swap alone: err = "InvalidAccountForFee"
logs (last 4): (none)
```

This is an **`E2`** result: a two-instruction, two-signer settlement compiles, both signatures are 64
bytes, and the message is 703 bytes (well under the 1232-byte v0 limit).

The simulation line is **not** `E3` evidence about the swap. `InvalidAccountForFee` is rejected before
program logic because the simulated fee payer is unfunded. It tells us nothing about swap output or
settlement success.

### 2.3 `evidence-settlement-shape.mts` — the delegate path

```
pm_amm::swap (trader)                  signers=[trader]
spl_token::approve (MM)                signers=[MM]
spl_token::transfer (trader as delegate) signers=[trader]
```

For the MM to move its own tokens on the trader's behalf, the MM must first **approve** the trader as
a delegate in a **prior transaction** (which the MM signs). A single transaction that both creates the
allowance and spends it is not expressible with the shipped SPL Token program in the way the
settlement needs.

---

## 3. The composition shapes, precisely

| Shape                                              | Expressible?          | Authority reality                                                        |
| -------------------------------------------------- | --------------------- | ------------------------------------------------------------------------ |
| One tx, one signer, trader funds own AMM swap      | yes                   | trader signs `swap`                                                      |
| One tx, two signers, MM **funds** the AMM swap     | **no**                | program forces `user_*.owner == signer`; the swap's signer is the trader |
| One tx, two signers, trader swap + MM leg transfer | yes (`E2`)            | each instruction's authority signs for **its own** accounts              |
| Trader-as-delegate MM transfer in the same tx      | **no**                | requires a prior `approve`; the allowance is not created atomically      |
| Prior `approve` tx + settlement tx                 | yes (`E1`/`E2` shape) | MM signs the `approve`; trader signs the settlement                      |

**The atomicity limit is structural, not a bug in our builder.** Two signatures on one message work
only if both keys sign that message — that is expressible. What is not expressible is the MM funding
the AMM swap, because the program derives the swap's debit accounts from the single signer.

This is the shipped-program confirmation of **W-001** in `26_DECISION_LOG.md` §2.

---

## 4. Implications carried forward (not new decisions)

These are consequences of the account graph above; none is approved here.

1. **The MM leg is a separate authority action.** The MM must be online to sign its own transfer (or
   have pre-approved a delegate). This is TD-8, unchanged.
2. **ATA creation is conditional on the missing set.** Three trader ATAs may need creating; the idem-
   potent create is a no-op when they exist. The rent figure and predicate remain OQ-11.
3. **`creator_usdc` must be resolved per swapper.** If the trader is the market authority, pass
   `None`; otherwise the creator ATA. A wrong choice fails inside a composed settlement and is easily
   misattributed.
4. **The vault must cover the gross output on USDC-out**, even though the user receives net of the 2%
   fee (`29_AMM_QUOTE_FEASIBILITY.md` §2.4).

---

## 5. What is NOT established

| Not established                                                    | Why it matters                                                     | Blocked by            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------- |
| That a settlement reaches program logic in simulation              | `E2` proves compilation, not execution                             | Funded fee payer (§6) |
| That a settlement succeeds on devnet (`E4`)                        | No signature exists                                                | No SOL (§6)           |
| That the E1–E12 prerequisite list is complete                      | Source-inspected only                                              | OQ-10, OQ-11          |
| That the ATA rent figure is exact on the target cluster            | Derived from account size, not `getMinimumBalanceForRentExemption` | OQ-11                 |
| That concurrent settlements cannot double-spend a trader's balance | Not modelled; no E3/E4                                             | OQ-10, P2-Q3          |

---

## 6. Why no `E3`/`E4` was possible

The devnet RPC faucet returns HTTP 410 ("The RPC faucet is closed on this cluster"). The PREDICT
devnet faucet (`POST https://pm-amm-devnet.vercel.app/api/faucet` `{wallet}`) returned HTTP 200 and a
landed transaction (`4LSsWL8X…`, slot `530,031,106`) that delivered **1000 mUSDC and 0 SOL**
(`solSkipped: "reserve"`). The test wallet holds the mUSDC ATA
(`Ch4u9R6L8Hkdh52UEtDP94DRC24CbmDFdpMPiGgCFTvL`, raw `1000000000`) but **0 lamports**, so it cannot
pay a transaction fee.

**Consequence:** no settlement transaction was submitted, simulated to program logic, or confirmed.
Any statement that settlement "works" would be unsupported. `E3` and `E4` are `BLOCKED`, not passed.

Reproduction:

```powershell
cd packages/predict-adapter
node --experimental-strip-types evidence/evidence-swap-accounts.mts
node --experimental-strip-types evidence/evidence-two-signer.mts
node --experimental-strip-types evidence/evidence-settlement-shape.mts
```

---

## 7. Verdict

**`VERIFIED WITH LIMITATIONS` for the account/signer graph; `REJECTED` for "MM funds the AMM swap in
one transaction"; `NOT VERIFIED` for settlement readiness.**

The composition is implementable in the shapes the documents describe (trader-signed AMM swap plus a
co-signed MM leg, or a prior `approve` plus a settlement). It is **not** implementable as "one atomic
transaction in which the MM funds the trader's AMM swap". Any statement to the contrary is falsified
by the shipped program, and this workstream re-confirms it against live devnet data.
