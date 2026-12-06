# 37 — PREDICT AMM QUOTE ENGINE IMPLEMENTATION

**Status:** engineering record, **unapproved**. Nothing here is `APPROVED`, `RATIFIED`,
`PRODUCTION READY`, or `SETTLEMENT READY`.
**Date:** 2026-12-07.
**Baseline:** Revision 5 at `01a9f0dcf2fb6bd3884884e11b041f0ee9881d45`, verified as Git `HEAD` and
`origin/main` before any change.
**Scope:** WS-C of Revision 6 — a production TypeScript port of the PREDICT pm-AMM swap math, validated
bit-exactly against native execution of the pinned upstream source.

---

## 0. What this document does and does not claim

Revision 5 proved that a JavaScript `BigInt` port of the pm-AMM math could match native execution
40/40, but the port lived in a gitignored `.scratch/` directory (**TD-21**). It was evidence that the
approach worked, not an artifact anything could depend on.

Revision 6 moves that work into `packages/predict-adapter/src/amm/` as production TypeScript and
expands the validation from 40 vectors to **1314 quote vectors plus 8 rejection cases**, all bit-exact.

**The claim, stated precisely:** the TypeScript engine agrees **bit-for-bit** with **native execution of
the pinned upstream Rust source** across every vector in the committed fixture.

**It does not claim** agreement with the deployed BPF program, and §5 explains why that distinction is
the whole reason `OQ-1` stays open.

---

## 1. Where the engine lives, and why

```
packages/predict-adapter/src/amm/
  fixed.ts        I80F48 fixed-point arithmetic (flooring Mul, truncating Div)
  math.ts         erf/CDF/quantile/LUT paths, exp, sqrt, ln
  lut-data.ts     the two 2049-entry tables, as exact integer bit patterns
  swap.ts         six swap directions, both solvers
  accrual.ts      time accrual (dC_t), the no-op guards, applyAccrual
  quote.ts        top-level quoteAmmSwap(), guards in shipped order
  index.ts        barrel
```

`packages/predict-adapter` already owned the PREDICT boundary, so the engine lives there rather than in
a new package. **No new package, no new dependency** — the engine is `BigInt` and integer tables only.

### 1.0 Why the entry point is called `quoteAmmSwap`

The obvious name for a function that quotes a swap is already taken, and the collision is not cosmetic.
It is the name of the **`PredictPort` contract method** in `docs/11_SYSTEM_ARCHITECTURE.md` §4.2 — the
async method this project _must_ implement and which is **not implemented**; the whole of `OQ-1` exists
because that method has no correct implementation. The banned-claim rule **B-05** additionally bans that
identifier in prose, because an earlier revision claimed it was a vendored `@pm-amm/sdk` helper that does
not exist.

The engine in this directory is a **different thing**: a synchronous, pure, integer-only primitive that
takes already-fetched reserves. It is not the async `PredictPort` method, which must fetch account state
over RPC and return a `Promise<SwapQuote>`. Reusing that identifier for the primitive would make two
unrelated functions share a name the documentation is actively trying to disambiguate — so the primitive
is called `quoteAmmSwap`, and the banned-claim gate stays satisfied without a new baseline exception.

### 1.1 Why `I80F48` had to be ported, not approximated

The program stores reserves and prices in `fixed::types::I80F48`. Two facts make a floating-point
implementation unusable:

1. **Resolution is fixed and absolute: 2⁻⁴⁸.** Every value is an exact multiple of `2⁻⁴⁸`. A `number`
   has 53 bits of mantissa and cannot represent the 128-bit integer range at that scale.
2. **Rounding is not round-to-nearest.** In `fixed` 1.28.0, `I80F48::Mul` **floors**
   (`(a*b) >> 48`, arithmetic shift) and `Div` **truncates toward zero**. Revision 5's report stated
   both truncate toward zero, which was **half wrong**. The difference is one ULP per multiply, and the
   solvers iterate — so it accumulates.

Revision 6 verified this directly with a Rust probe on 8/8 discriminating operands for each operation
before writing the port. A round-to-nearest port diverges at the last ULP and then diverges further at
every Newton step.

---

## 2. The fixture, and why it is the only source of expected values

`__fixtures__/amm-reference-vectors.json` — 1.11 MB — carries its own provenance:

```json
"provenance": {
  "repository": "sparkfun-labs/pm-amm",
  "commit": "d5b407b6dbb83272e7dcd5b767270d5fd64786f1",
  "fixed": "1.28.0",
  "generator": "pm_core/src/bin/gen_vectors.rs (Revision 6)",
  "note": "Produced by native execution of the pinned upstream math. Not BPF, not E3/E4."
}
```

Every expected value is a raw `I80F48` **bit pattern** or an exact integer, so agreement is bit-exact
rather than approximate. **No expected value was produced by the TypeScript engine under test.** That
would make the suite a tautology — it would pass for any implementation, including a wrong one.

| Family                       | Count    | What it varies                                                         |
| ---------------------------- | -------- | ---------------------------------------------------------------------- |
| `deterministic`              | 960      | 6 directions × 9 amounts × 4 price/liquidity states × 5 accrual ages   |
| `deterministic-accrual`      | 180      | Stale `last_accrual_ts`, so accrual releases reserves before the swap  |
| `deterministic-fee-boundary` | 54       | Amounts at and around the 50-raw-unit point where the 2% floor bites   |
| `random`                     | 120      | Seeded pseudo-random states, seed `6001137004157622273` in the fixture |
| **Quote total**              | **1314** |                                                                        |
| `lut`                        | 28       | Exact-index and interpolated probes on both LUTs                       |
| `arith`                      | 20       | `mul`/`div` rounding on discriminating operands                        |

`__fixtures__/amm-rejection-vectors.json` — 8 cases with an explicit `expected_reason`, **two of which
are `null`** and must succeed. The two successes matter: without them, a port that rejected everything
would pass the rejection suite.

| Label                          | Expected reason   |
| ------------------------------ | ----------------- |
| `zero amount`                  | `ZERO_AMOUNT`     |
| `one raw usdc-in`              | `null` (succeeds) |
| `market expired by one second` | `MARKET_EXPIRED`  |
| `zero l_zero`                  | `ZERO_L_ZERO`     |
| `resolved market`              | `MARKET_RESOLVED` |
| `stale and expired`            | `MARKET_EXPIRED`  |
| `dust yes-to-usdc`             | `ZERO_OUTPUT`     |
| `dust usdc-to-no`              | `null` (succeeds) |

---

## 3. The behaviours that had to be reproduced exactly

These are the places where a plausible-looking port is wrong. Each is covered by a named test and by a
mutation in the negative-control harness.

### 3.1 `Mul` floors, `Div` truncates

`mul(a,b) = (a*b) >> 48` — an **arithmetic** shift, so negative products floor toward −∞.
`div(a,b) = (a << 48) / b` — `/` truncates toward zero. They disagree for negative operands, which the
`arith` fixture exercises on discriminating pairs. A port using one rule for both fails exactly there.

### 3.2 `erf_fixed(0)` is NOT zero

`erf_fixed` is Abramowitz & Stegun 7.1.26, whose coefficients sum to `1 + 1e-9` rather than `1`.
Therefore:

- `erf_fixed(0) = 281476` bits ≈ `1.0000036e-9`, not zero.
- `capitalPhiFixed(0) = 140737488496066` ≈ `0.5000000005`, **not** 0.5.
- `capitalPhiInvFixed(0.5) = 352781` ≈ `1.25e-9`, **not** 0.

This is upstream behaviour, not a port defect. A test asserting `toBeCloseTo(0.5, 12)` would fail
against a correct port, and "fixing" the port to return 0.5 would break **every** swap vector, because
`capitalPhiInvFixed` runs Newton iteration against this same function.

### 3.3 `Phi_inv` is not exactly antisymmetric

`Phi_inv(0.35) = −108458111091349` but `Phi_inv(0.65) = +108458111091348` — a 1-ULP gap. The Acklam
central polynomial is exactly odd, so the asymmetry comes from the Newton step, where `(cdf − p) / phi`
is not symmetric in fixed point. At `0.2`/`0.8` the gap is 6 ULP. The **outer tails are exactly
antisymmetric**, because that branch negates explicitly.

### 3.4 `phiFixed` reaches zero by underflow, not by the cutoff

`phi_fixed` computes `exp(−z²/2)`, and `exp_fixed` returns `ZERO` for arguments below `−20`. So the real
zero point is `z²/2 = 20`, i.e. `|z| = √40 ≈ 6.3246`. Probes: `phi(6.3) = 270256` bits,
`phi(6.4) = 0`.

The `TAIL_CUTOFF = 8` guard is therefore **unreachable for `phi`** — but it is **live for
`capitalPhiFixed`**, which returns exact `ZERO`/`ONE` beyond 8. The guard is kept and documented so
nobody "simplifies" it away.

### 3.5 The LUT paths and the erf paths differ

`cdfLut` and `capitalPhiFixed` agree to ~1e-8 but are **not identical**; `phiLut` and `phiFixed` agree to
~1e-12 but are not identical. The fixtures carry both columns as separate Rust output, so a refactor
that aliased one to the other fails on the bit pattern even though the values look right.

`phiLut` **clamps** its argument to `[−6, 6]` and returns the endpoint value beyond the grid — it never
returns zero. `cdfLut` **saturates** to exact `ZERO`/`ONE`.

### 3.6 The solvers narrow in opposite directions

`findXFromY` narrows `yMid < yTarget → lo`; `findYFromX` narrows `xMid > xTarget → lo`. Both run 6
bisections, then 3 Newton steps if `|u| < 3.0`, else 14 further bisections. Copy-pasting one into the
other inverts the comparison and silently returns a plausible but wrong root — which is why both are
separate mutants.

### 3.7 Guard order is observable

The shipped `swap.rs` order is:

```
amount_in > 0 → fee → swap_in > 0 → !resolved → l_zero > 0 → accrue → end_ts − now > 0 → l_eff → curve → output_u64 > 0
```

Because a rejection discards its work, the ordering was **unobservable** until `QuoteRejection` was
changed to carry `accrual: AccrualResult | null`. Now `MARKET_EXPIRED` carries the accrual it performed
(the handler accrues before it checks expiry), while `ZERO_AMOUNT`, `MARKET_RESOLVED` and `ZERO_L_ZERO`
carry `null`. A port that checked expiry first produces the same reason code but a different
`accrual`, and the test catches it.

### 3.8 The fee is on one side only

`floor(amount × 200 / 10000)` on `u128`. USDC-in charges on **input**; USDC-out charges on **gross
output**; YES↔NO charges **nothing**. `swap_in = amount_in − fee_in`. The floor is zero below 50 raw
units, which is why the fixture includes 49/50/51.

---

## 4. Test and control counts

| Suite             | Tests   | What it covers                                                           |
| ----------------- | ------- | ------------------------------------------------------------------------ |
| `fixed.test.ts`   | 65      | `I80F48` arithmetic, rounding sense, conversions                         |
| `math.test.ts`    | 136     | Every primitive bit-exact against the Rust dump, LUT paths, solvers      |
| `accrual.test.ts` | 14      | The no-op guards unreachable through `quoteAmmSwap`, clamp, full release |
| `quote.test.ts`   | 22      | All 1314 vectors, all 8 rejections, invariants                           |
| **Total**         | **237** |                                                                          |

The whole repository suite is **307 tests across 6 files**.

`scripts/verify-quote-engine.negtest.mjs` runs **18 mutants**, each requiring a **named** test to fail:

| Mutant                                             | Detected by                                                 |
| -------------------------------------------------- | ----------------------------------------------------------- |
| `mul` truncates instead of flooring (the R5 error) | split-multiply vs direct-floor definition                   |
| `div` floors instead of truncating                 | `div truncates: one ULP above the flooring answer`          |
| `to_u64` rounds instead of truncating              | floors rather than rounding                                 |
| `findXFromY` comparison inverted                   | `every quote succeeds and is bit-exact`                     |
| `findYFromX` comparison inverted                   | `every quote succeeds and is bit-exact`                     |
| fee charged on output for USDC-in                  | `USDC-out swaps pay a fee on output; …`                     |
| fee omitted on USDC-in                             | `USDC-in swaps pay a fee on input; …`                       |
| fee denominator off by a power of ten              | `USDC-in swaps pay a fee on input; …`                       |
| swap trades stored instead of accrued reserves     | `every quote succeeds and is bit-exact`                     |
| expiry checked before accrual                      | `accrual runs BEFORE the expiry guard, …`                   |
| resolved check moved after accrual                 | `a resolved market is reported as resolved`                 |
| zero-output check removed                          | `a dust input that truncates to zero output is ZERO_OUTPUT` |
| accrual resolved no-op guard removed               | `is a no-op for a resolved market`                          |
| `phiLut` saturates to zero beyond the grid         | `phiLut clamps its argument to [-6, 6] …`                   |
| `cdfLut` saturates at the table endpoint           | `cdfLut saturates to exact 0 and 1 beyond the grid`         |
| `exp` Taylor loop terminates one term early        | `exp(-281474976710656)`                                     |
| Acklam upper-tail sign not negated                 | `Phi_inv(281193501733945)`                                  |
| Newton iteration count changed                     | `Phi_inv(0.5) is 1.25e-9, not 0`                            |

Result: **18/18 caught, 0 survived, 0 wrong-reason.**

Two of the `caughtBy` names (`exp(-281474976710656)`, `Phi_inv(281193501733945)`) are generated by
template literals — `it(\`exp(${argBits})\`, …)`— so they appear in the vitest output but not as
literal strings in`math.test.ts`. A grep for them will not find them; the operand tables will.

The harness found two **real** coverage gaps on its first run (§4 of `docs/36`): guard order was
unobservable, and the accrual resolved-guard was unreachable through `quoteAmmSwap`. Both were fixed by
changing production code and adding a direct accrual suite, not by weakening the control.

---

## 5. What this does NOT prove — and why `OQ-1` stays open

This section is the reason the disposition is not `VERIFIED`.

### 5.1 Agreement is with the pinned source, not the deployed program

| Cluster      | Program bytecode hash (sha256)                                     |
| ------------ | ------------------------------------------------------------------ |
| devnet       | `f8c52a12d4355fd6f1b9d82fd1e593513d7492791ec47f7e293cf697f5063460` |
| mainnet-beta | `5507fbf835bdaefd8c734b7852ad91723ca795e9e93c47a05186d1af5e2540a0` |

Both clusters are **upgradeable** and run **different bytecode**. Program ID
`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` is the same on both, but the bytecode is not.

The fixtures come from **native compilation** of `sparkfun-labs/pm-amm@d5b407b6…`. That is the canonical
source, and all 44 Rust files were git-blob-SHA-1 verified against it. But source-level agreement does
not establish that the **deployed** bytecode was built from that source, and even if it was, native
`x86-64` arithmetic and `BPF` arithmetic are different execution environments.

**Therefore no BPF-parity claim is made.** A cluster pin is mandatory for any future validation, and the
claim must name the cluster and the bytecode hash it was validated against.

### 5.2 No simulation, no transaction, no signature

There is **no `E3`** and **no `E4`** evidence here. The evidence tiers (`D-027`) are:

| Tier | Meaning                           | Present? |
| ---- | --------------------------------- | -------- |
| E0   | Design                            | yes      |
| E1   | Source / IDL / package inspection | yes      |
| E2   | Compiled message                  | **no**   |
| E3   | Simulated execution               | **no**   |
| E4   | Confirmed on-chain                | **no**   |

The only simulation attempted in Revision 5 returned `InvalidAccountForFee` **before program logic**,
which is not `E3` evidence about settlement. A unit test is never `E2`, and this document does not
claim otherwise.

### 5.3 `OQ-1` is not closed

`OQ-1` asked which quoting method matches the program's executed output. Revision 5 narrowed it to
"Approach A, direction understood, cluster-pinned". Revision 6 makes the port **real and bit-exact
against source**. That is a substantial narrowing — but the closure criterion is agreement with the
**executed** program on ≥100 random vectors, and that has not happened.

**`OQ-1` remains open: "resolved in principle, not closed."** A production port that matches source
exactly is necessary for closure; it is not sufficient.

### 5.4 The engine is not wired into routing

`quoteAmmSwap` is a pure function. Nothing calls it from the router, no RFQ path uses it, and
`receipts.amm_baseline_evidence` is still `NULL` (`TD-13`). The split optimizer stays blocked. The
engine is a **verified primitive**, not a working baseline path.

### 5.5 The fee arithmetic is integer-exact, not float

`floor(a × 200 / 10000)` is computed on `u128`/`bigint`, matching the program. This is correct for the
shipped program but is not a general fee model — if the program's fee changes, the constant must change
with it.

---

## 6. Files

| File                                                   | Change                                       |
| ------------------------------------------------------ | -------------------------------------------- |
| `packages/predict-adapter/src/amm/fixed.ts`            | New. `I80F48` port                           |
| `packages/predict-adapter/src/amm/math.ts`             | New. erf/CDF/quantile/exp/sqrt/ln            |
| `packages/predict-adapter/src/amm/lut-data.ts`         | New. Two 2049-entry tables                   |
| `packages/predict-adapter/src/amm/swap.ts`             | New. Six directions, both solvers            |
| `packages/predict-adapter/src/amm/accrual.ts`          | New. `computeAccrual`, `applyAccrual`        |
| `packages/predict-adapter/src/amm/quote.ts`            | New. `quoteAmmSwap`, guards in shipped order |
| `packages/predict-adapter/src/amm/*.test.ts`           | New. 237 tests                               |
| `packages/predict-adapter/src/amm/__fixtures__/*.json` | New. 1314 + 8 + 28 + 20 expected values      |
| `scripts/verify-quote-engine.negtest.mjs`              | New. 18 mutants                              |

**No dependency was added.** The engine is `BigInt` and integer tables.

---

## 7. Disposition

**WS-C: `VERIFIED WITH LIMITATIONS`.**

Verified: 1314 quote vectors and 8 rejection cases reproduce **bit-exactly** against native execution of
the pinned upstream source; 28 LUT and 20 arithmetic probes match; 237 tests pass; 18/18 mutants are
caught by named tests; and the two coverage gaps the harness found were repaired in production code.

Limited because: agreement is with the **pinned source**, not the deployed BPF program, whose bytecode
differs between devnet and mainnet; there is no `E2`/`E3`/`E4` evidence; **`OQ-1` remains open**; and
the engine is not wired into any routing or settlement path, so `TD-13` and the split optimizer remain
blocked.
