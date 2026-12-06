# 29 — AMM QUOTE FEASIBILITY (Revision 5, Workstream A)

**Status:** review artifact, **unapproved**. Nothing here closes OQ-1, approves an ADR, or authorises
an AMM-leg implementation.
**Scope:** can an exact, fee- and accrual-correct quote be produced against the **real** PREDICT
pm-AMM program — and by which method?
**Date:** 2026-12-06.
**Baseline:** Revision 4 at `1d5e60ba4b74c21886502ef04f805f0799c868e5`, verified as Git `HEAD` before
any probe.

---

## 0. The question and the disposition

OQ-1 asks how to obtain a quote that matches the executed `pm_amm::swap` result in **base units**, not
approximately. Revision 4 left three candidate methods (a) integer port, (b) simulation, (c)
conservative bound, and did not choose.

This revision **implemented and executed** the real program math and compared two independent
implementations bit-for-bit. Result:

| Claim                                                                                   | Disposition                   | Evidence                                                                          |
| --------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------- |
| An exact integer/JS port of the swap math (Approach A) can reproduce the program output | **VERIFIED WITH LIMITATIONS** | `T2` on 40/40 vectors; `T3` for the arithmetic semantics (see §3)                 |
| The port exists in the product tree and is wired to quoting                             | **NOT VERIFIED**              | No production port exists; `packages/predict-adapter/src/index.ts` is `export {}` |
| Simulation alone yields the baseline (Approach B)                                       | **REJECTED** as the primitive | No swap return value, no swap events, needs funded accounts (§5)                  |
| A conservative bound is an exact quote (Approach C)                                     | **REJECTED**                  | The margin is not derivable from the program (§6)                                 |
| OQ-1 is closed                                                                          | **NOT VERIFIED / still open** | Closure needs executed-program output on ≥100 random vectors (§7)                 |

**The short version: Approach A is proven feasible and bit-exact in a harness. OQ-1 is resolved in
principle but not closed, because the closure criterion is agreement with the program as executed, and
no production port exists and no E3/E4 run was possible.**

---

## 1. Canonical source and deployed identity

Everything below rests on a pinned source tree and a live read of both clusters. Nothing is taken from
the SDK's prose or from a prior revision's summary.

### 1.1 Source pin

| Item              | Value                                                                 |
| ----------------- | --------------------------------------------------------------------- |
| Repository        | `sparkfun-labs/pm-amm`                                                |
| Commit            | `d5b407b6dbb83272e7dcd5b767270d5fd64786f1`                            |
| Licence / commits | MIT / 167 at pin                                                      |
| Author HEAD time  | 2026-10-15T10:14:07Z                                                  |
| `fixed`           | **1.28.0**                                                            |
| `anchor-lang`     | 1.0.1 (`anchor_version` 1.0.1, `solana_version` 3.0.14)               |
| `solana-program`  | 3.0.0                                                                 |
| Integrity         | All 44 Rust files fetched and git-blob-SHA-1 verified (44 ok / 0 bad) |

The `fixed` version is load-bearing: `I80F48` `Mul`/`Div` in 1.28.0 **truncate toward zero**, they do
not round to nearest. A port written against the `fixed` documentation's rounding language diverges at
the last ULP (§3.2).

### 1.2 Live deployed identity (re-read 2026-12-06)

| Property               | Devnet                                                             | Mainnet-beta                                                       |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Program ID             | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`                     | same                                                               |
| ProgramData            | `4wBVEijk6s6F9NuYmTRxbMWPfAaFXRsNq54haAf88piF`                     | same derivation                                                    |
| Loader / discriminator | `BPFLoaderUpgradeab1e…` / `3`                                      | same                                                               |
| Last deploy slot       | `511,269,300`                                                      | `457,158,853`                                                      |
| Last deploy time       | 2026-10-15T07:11:19Z                                               | 2026-10-15T07:45:35Z                                               |
| **Upgrade authority**  | `ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y`                     | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7`                     |
| Program bytecode hash  | `f8c52a12d4355fd6f1b9d82fd1e593513d7492791ec47f7e293cf697f5063460` | `5507fbf835bdaefd8c734b7852ad91723ca795e9e93c47a05186d1af5e2540a0` |

Both clusters are **upgradeable** and run **different bytecode**. A quote port is therefore only
valid for the bytecode it was validated against; a cluster pin is mandatory. The Phase-0 documents
recorded the wrong authorities; that correction is **R5-DOC-01** (`00_REPOSITORY_AUDIT.md`,
`04_SECURITY_FINDINGS.md`, `05_INTEGRATION_VERIFICATION_PM_AMM.md`).

### 1.3 Does the pinned source describe the deployed math?

| Check                                    | Result                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| Last swap-math change                    | `021de971837b` (2026-09-23T15:00:40Z)                                               |
| Both deploys postdate it                 | yes (2026-10-15)                                                                    |
| Commits between last math change and pin | 20 ahead                                                                            |
| Swap-math-critical files touched since   | `pm_math.rs`, `lut.rs`, `accrual.rs`, `swap.rs`, `state.rs`, `errors.rs` — **none** |

This is a `T1` inference: the source at the pin is consistent with the deployed swap math, but it does
**not** prove the deployed BPF equals the pin. The bytecode hashes above are the only per-cluster
identity, and they differ from each other.

---

## 2. The actual swap algorithm (as implemented, not as documented)

The quote path is `swap.rs` → `accrue_first` → `compute_swap_output` → fee. The details that a port
must reproduce exactly:

### 2.1 Fixed-point

- Format `I80F48`; `F = 2^48`.
- `Mul` and `Div` **truncate toward zero**. Neither rounds half away from zero nor half to even.
- `from_num(f64)` is exact mantissa decomposition with round-half-even at the 48-bit boundary.

### 2.2 Accrual

`accrue_first(market, now)` runs **before every swap**. Stored reserves are as of `lastAccrualTs`; a
quote computed from stored reserves without accrual over-promises and the swap reverts with
`SlippageExceeded (6007)`.

Measured overstatement of a 100-USDC buy against un-accrued reserves:

| Price | 1 h          | 1 d          | 3 d          |
| ----- | ------------ | ------------ | ------------ |
| 0.5   | 0.01–0.06%   | 0.14–1.52%   | 0.57–5.98%   |
| 0.2   | (same order) | (same order) | (same order) |
| 0.8   | (same order) | (same order) | (same order) |

In **every** case the naive stored-reserve quote would have failed the slippage check
(`naive_would_revert = true`). The exact figures are in `.scratch/r5-vectors2.json` (§8).

### 2.3 The six directions (the map a port usually gets wrong)

| In → Out   | Path                                              | Output expression |
| ---------- | ------------------------------------------------- | ----------------- |
| USDC → YES | solver `find_x_from_y(y + Δ)`                     | `Δ + (x − x_new)` |
| USDC → NO  | solver `find_y_from_x(x + Δ)`                     | `Δ + (y − y_new)` |
| YES → USDC | LUT `new_z = (y − x − Δ)/L` then `xy_from_u_fast` | `y − y_new`       |
| NO → USDC  | LUT `new_z = (y − x + Δ)/L` then `xy_from_u_fast` | `x − x_new`       |
| YES → NO   | solver on x: `find_y_from_x(x + Δ)`               | `y − y_new`       |
| NO → YES   | solver on y: `find_x_from_y(y + Δ)`               | `x − x_new`       |

Two non-obvious properties:

1. **Only** `YesToUsdc` and `NoToUsdc` use the LUT `new_z` path. `YesToNo`/`NoToYes` use the solver.
2. **`find_y_from_x` uses the inverted comparison** (`x_mid > x_target → lo = mid`); `find_x_from_y`
   uses `y_mid < y_target → lo = mid`. A symmetric implementation diverges.

Both solvers: 6 bisection steps, then 3 Newton steps when `|u| < 3.0`, else 14 more bisection steps
(20 total).

### 2.4 Fee (2%)

`fee_of(a) = floor(a · 200 / 10000)` computed on `u128` then narrowed to `u64`.

| Direction | Fee applied to       | `min_output` check                          |
| --------- | -------------------- | ------------------------------------------- |
| USDC in   | the **input**        | output after fee must be `>= min_output`    |
| USDC out  | the **gross output** | `user_receives = gross − fee >= min_output` |
| YES ↔ NO  | **none**             | output `>= min_output`                      |

For USDC-out the vault must cover the **gross** output even though the user receives net.

---

## 3. What was executed, and what it proves

Two independent implementations were run against the same fixed inputs:

- the **verbatim** `pm_math.rs` / `lut.rs` / `accrual.rs` bytes, compiled in a two-crate Rust
  workspace (`.scratch/r5-harness/`), with `state.rs` mechanically derived by removing only the
  `#[account]` attribute and Anchor derives (bytes otherwise identical; sha256
  `c60e0798f5cf8ec1bca808ae7eaeca476da3b98b1889922c09c908a90be10488`);
- a **from-scratch** JavaScript `BigInt` port (`.scratch/r5-bitexact-full.mjs`, `.scratch/r5-bitexact.mjs`).

`CARGO_TARGET_DIR` had to be set outside the repo because Windows Defender blocks executing
freshly-built binaries inside the working directory (error 225). That is an environment constraint, not
a correctness caveat.

### 3.1 Results

```
$ node .scratch/r5-bitexact-full.mjs
=== 1. fixed mul/div semantics ===   10/10 MATCH
=== 2. full solver (USDC->YES) ===   x_new MATCH, output MATCH
=== 3. all six directions ===        every output/x_new/y_new MATCH
BIT-EXACT RESULT: 40 matched, 0 differed
```

Supporting runs:

| Probe                                                                  | Result                                                | File                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| LUT / `phi_lut` / `cdf_lut` / `hermite` / `mul_q48` / `xy_from_u_fast` | 80/80 bit-exact                                       | `.scratch/r5-bitexact.mjs`                             |
| `f64 → I80F48` conversion                                              | 10/10 bit-exact                                       | `.scratch/r5-bitexact.mjs`                             |
| `price_from_reserves`                                                  | 7/8 of PREDICT's own unit-test expectations replicate | (the miss is the solver's ~1e-9 limit, not a port bug) |

`price_from_reserves(0.5)` returns `0.5000000010000107`, i.e. the program itself is only accurate to
~1e-9 at the boundary. A port that "fixes" this to exactly `0.5` would be **wrong**.

### 3.2 Evidence class

| Claim                                            | Tier             | Why                                                                                                           |
| ------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `fixed` 1.28.0 I80F48 mul/div **truncate**       | `T3`             | Positive match **plus** a negative control: the round-to-nearest model diverges on two discriminating vectors |
| The port matches the verbatim math on 40 vectors | `T2`             | Executed agreement between two implementations on fixed vectors                                               |
| The port matches the **deployed BPF**            | **NOT VERIFIED** | The Rust harness is native compilation of the source, not the on-chain program                                |

**This is not `E2`, not `E3`, and not `E4`.** A unit/vector test is never promoted onto the chain
scale (D-027).

### 3.3 Golden vectors (captured for a production port)

At price `0.5`, `L = 1000 USDC`, 7-day accrual, `100 USDC` in (raw micro-units):

| Direction | Output      |
| --------- | ----------- |
| USDC→YES  | `190242588` |
| USDC→NO   | `190242589` |
| YES→USDC  | `48235835`  |
| NO→USDC   | `48235835`  |
| YES→NO    | `92242589`  |
| NO→YES    | `92242588`  |

LUT metadata: `LUT_N = 2048` (2049 sampled entries), `LUT_Z_MIN = −6`, `LUT_STEP = 5.859375e−3`,
`LUT_INV_STEP = 1.706666666666667e2`. Stored in `.scratch/r5-lut.json`, `.scratch/r5-solver.json`,
`.scratch/r5-exact.json`, `.scratch/r5-vectors2.json`.

The **only** correct source for golden vectors is the Rust execution. Generating them from a JS
implementation and then testing that JS implementation against them is circular.

---

## 4. Approach A — exact integer/JS port

**Mechanism.** Port `accrual.rs`, `pm_math.rs` and the `lut.rs` tables to TypeScript with `BigInt`
`I80F48`, replicating truncation, the direction map, the solver comparison senses, the LUT
interpolation and the fee. Quote by: `accrue_first(reserves, now)` → `compute_swap_output` → fee → the
exact integer output used as `min_output` (or as the baseline).

**What is proven.** The port is bit-exact against the verbatim math on 40 vectors across all six
directions, plus 80 LUT/interpolation vectors. The arithmetic semantics are pinned (`T3`), so a
plausible-but-wrong rounding model is detectable.

**What is not proven.** That the TypeScript implementation shipped in `packages/predict-adapter`
produces these bytes — **it does not exist yet**. That the harness output equals the deployed BPF —
it does not, by construction. That a future program upgrade preserves the math — it may not.

**Verdict: `VERIFIED WITH LIMITATIONS`.** This is the only method among the three that can be exact,
and it is the recommended resolution direction. It is not a finished quote primitive.

---

## 5. Approach B — simulation-based quote

**Mechanism.** Build the swap transaction, call `simulateTransaction`, and derive the output from the
simulated post-state.

**Why it cannot be the quoting primitive:**

1. **No return value and no swap event.** `pm_amm::swap` returns nothing and the program emits no
   swap event (PD-3). The output is not in the logs. It can only be read from the simulated token
   account post-balances, which requires the user's YES/NO/collateral ATAs to exist and be readable.
2. **The user's accounts must exist.** `swap` declares `user_collateral`, `user_yes`, `user_no`, each
   `owner == signer.key()`. Simulation of a swap for a wallet that has not created three ATAs cannot
   produce a meaningful result.
3. **The fee payer must be able to pay.** Our own probe returned `InvalidAccountForFee` on an unfunded
   payer and never reached program logic. That is an `E3` result about the fee payer, **not** about
   swap output, and it must not be reported as one.
4. **It does not help the pre-RFQ baseline.** The baseline is needed before a trader RFQ is priced; at
   that point there may be no funded wallet and no created ATAs.
5. **A simulation is not a commitment.** Market state (accrual, reserves, slot) can change between
   simulation and submission; the simulated output is a point-in-time observation, not a value the
   trader can rely on.

**Verdict: `REJECTED` as the quote primitive.** Simulation may be useful as an `E3`
**confirmation** of an Approach-A port once funded accounts exist. It is not the baseline.

---

## 6. Approach C — conservative bound

**Mechanism.** Compute a lower bound on the AMM output from stored reserves with a safety margin,
and quote the bound.

**Why it cannot be called an exact quote:**

1. **The margin is not derivable from the program.** The only way to bound the accrual effect exactly
   is to model accrual — which is Approach A. Without that, the margin is an assumption.
2. **The drift is time-unbounded.** Measured overstatement reaches ~6% at 3 days and grows with time
   until the market's end. A fixed margin is either unsafe or grossly conservative.
3. **It degrades every fill and hides the degradation.** A conservative bound under-promises; the
   trader is quoted worse than the AMM would pay, and the "improvement over the AMM" baseline becomes
   meaningless because the bound is not the AMM output.
4. **It still has to fail closed** when the bound is too loose to be useful. At that point it behaves
   like the existing "no baseline ⟹ no route" behaviour, with extra machinery.

**Verdict: `REJECTED`.** A bound is an approximation with an unproven margin, not an exact quote. It
must never be labelled exact or used as the baseline.

---

## 7. OQ-1 status after this workstream

**OQ-1 remains OPEN.** It is _resolved in principle_: Approach A is the chosen direction and is proven
bit-exact in a harness.

The closure criterion in `25_OPEN_QUESTIONS.md` is agreement with the **program's executed output** at
0 base-unit difference across ≥100 random sizes and directions. This workstream provides 40
harness vectors, not 100 executed-program vectors. Closing OQ-1 requires:

1. A production TypeScript port in `packages/predict-adapter` (does not exist).
2. A cluster build pinned by `SHROUDX_PREDICT_PROGRAM_DATA_HASH` and a golden-vector set generated by
   **that** build.
3. An `E3`/`E4` run comparing the port to the deployed program on ≥100 random vectors — blocked today
   by the devnet faucet delivering **0 SOL** (§8).

Until then: an intent can be accepted, but it **cannot be routed**, `baseline_state` cannot reach
`AVAILABLE`, and the router fails closed with `AMM_BASELINE_REQUIRED`. That is unchanged from
Revision 4.

---

## 8. Reproduction

```powershell
# 1. Fetch the pinned source and verify blob hashes (writes .scratch/pm-amm-src/)
node .scratch/r5-fetch-predict-src.mjs

# 2. Extract the LUTs from the pinned lut.rs (writes .scratch/r5-lut.json)
node .scratch/r5-extract-lut.mjs

# 3. Build and run the verbatim math harness (out-of-repo target dir on Windows)
$env:CARGO_TARGET_DIR = "C:\Users\<you>\r5target"
node .scratch/r5-build-harness.mjs
node .scratch/r5-write-probe4.mjs        # writes .scratch/r5-solver.json, r5-exact.json

# 4. Compare the JS port bit-for-bit
node .scratch/r5-bitexact.mjs
node .scratch/r5-bitexact-full.mjs
```

These are **local, gitignored probes** (`.scratch/`). They are reproducible by procedure, not by CI.
Wiring the bit-exact comparison into `pnpm run verify` would require committing the LUT and the
harness, and generating the golden vectors from the pinned Rust build — that is the next step, and it
is not done.

**What this workstream does not claim:** that a production quote exists; that the quote is correct
against the deployed BPF; that OQ-1 is closed; that the AMM baseline is available. Each is `NOT
VERIFIED` or `BLOCKED`, above.
