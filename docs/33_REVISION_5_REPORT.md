# 33 — REVISION 5 REPORT

**Status:** review response artifact, **unapproved**. Revision 5 approves nothing.
**Scope:** independent technical validation of the Revision 4 architecture against the **real** PREDICT
pm-AMM program, across five workstreams (A–E).
**Date:** 2026-12-06.
**Baseline:** Revision 4 at `1d5e60ba4b74c21886502ef04f805f0799c868e5`, verified as Git `HEAD` before
any change. Every finding below was reproduced against the files or the chain; none is taken from a
prior report.

---

## 0. The headline

Revision 5 asked one question per workstream: **is the Revision 4 design implementable against the
actual program, database and CI?** The answer is **"partly: two workstreams are verified with
limitations, one is blocked, and three new defects were found."**

| #   | Workstream                       | Disposition                   | One-line result                                                                   |
| --- | -------------------------------- | ----------------------------- | --------------------------------------------------------------------------------- |
| A   | Exact AMM quote (OQ-1)           | **VERIFIED WITH LIMITATIONS** | Approach A is bit-exact in a harness (40/40); no production port; OQ-1 stays open |
| B   | Settlement accounts & signers    | **VERIFIED WITH LIMITATIONS** | Account/signer graph confirmed at `E1`/`E2`; `E3`/`E4` blocked                    |
| C   | PostgreSQL runtime & concurrency | **BLOCKED**                   | No PostgreSQL server exists; PGlite only                                          |
| D   | Commitment & privacy lifecycle   | **NOT VERIFIED**              | Golden vector contradicts formula; gate is blind; salt policy is prose            |
| E   | CI & evidence reproducibility    | **VERIFIED WITH LIMITATIONS** | Gates pass and fail closed; three gates unwired; EOL vacuous; R5 not in CI        |

Two document corrections were also made: **R5-DOC-01** (the recorded upgrade authorities were fixture
constants, not chain reads) and **R5-OBS-01** (a devnet market-count observation). Three new defects in
the commitment layer: **R5-D-01** (high), **R5-D-02** (medium), **R5-D-03** (high).

**No ADR is approved. OQ-1 is not closed. P2 DB, ADR-0004, ADR-0006 and ADR-0008 remain unapproved.
No `E4` evidence exists. No transaction was submitted or confirmed.**

---

## 1. Evidence discipline

Two scales, never mixed (`D-027`):

| Scale     | Tier | Meaning                                                               |
| --------- | ---- | --------------------------------------------------------------------- |
| Chain     | E0   | design assumption                                                     |
| Chain     | E1   | source / IDL / package inspection                                     |
| Chain     | E2   | compiled message                                                      |
| Chain     | E3   | simulation                                                            |
| Chain     | E4   | **confirmed on-chain transaction + signature**                        |
| Off-chain | T1   | source inspection                                                     |
| Off-chain | T2   | executed test passes                                                  |
| Off-chain | T3   | executed test **plus** a negative control proving it fails if removed |

A unit or vector test is never graded `E2`. The Revision 5 results are reported per engine and per
tier, separately:

- **PGlite results** are labelled PGlite.
- **PostgreSQL server results** do not exist (§3).
- **Application test results** are 22/22 config tests — none covers a Revision 5 finding.
- **Source inspection** is `T1`.
- **Transaction compilation** is `E2`.
- **Simulation** is `E3`; the only simulation attempted returned `InvalidAccountForFee` before program
  logic, so it is not `E3` about settlement.
- **Confirmed on-chain** is `E4`; none exists.

---

## 2. Workstream A — exact AMM quote (OQ-1)

Full detail: `29_AMM_QUOTE_FEASIBILITY.md`.

### 2.1 What was done

- Pinned the canonical source (`sparkfun-labs/pm-amm` @ `d5b407b6…`, `fixed` 1.28.0) and verified all 44
  Rust files by git-blob SHA-1.
- Re-read both clusters' `ProgramData`, last deploy slot, bytecode hash and upgrade authority.
- Compiled the **verbatim** `pm_math.rs` / `lut.rs` / `accrual.rs` in a two-crate Rust harness and
  executed the real swap path.
- Wrote an independent JavaScript `BigInt` port and compared raw `i128` bits.

### 2.2 Results

```
$ node .scratch/r5-bitexact-full.mjs
=== 1. fixed mul/div semantics ===   10/10 MATCH
=== 2. full solver (USDC->YES) ===   x_new MATCH, output MATCH
=== 3. all six directions ===        every output/x_new/y_new MATCH
BIT-EXACT RESULT: 40 matched, 0 differed
```

Supporting: LUT/interpolation 80/80; `f64 → I80F48` 10/10; `price_from_reserves` 7/8 of PREDICT's own
expectations (the miss is the program's ~1e-9 solver limit).

Key semantics pinned: `fixed` 1.28.0 `I80F48` `Mul`/`Div` **truncate toward zero**; only
`YesToUsdc`/`NoToUsdc` use the LUT `new_z` path; `find_y_from_x` uses the **inverted** comparison;
`Yes↔No` uses the solver; the 2% fee is off the input for USDC-in and off the gross output for
USDC-out.

### 2.3 Disposition

**`VERIFIED WITH LIMITATIONS`.** Approach A is the only exact method and is proven bit-exact in a
harness. It is not a production quote: no TypeScript port exists, and the harness is native compilation
of the pinned source, not the deployed BPF. **OQ-1 remains open** until a production port matches the
**executed program** on ≥100 random vectors (`E3`/`E4`). Approaches B (simulation) and C (conservative
bound) are **`REJECTED`** as the quoting primitive, with reasons in `29` §5–§6.

**Accrual is mandatory before every quote.** Un-accrued stored-reserve quotes overstate by 0.01–6% over
1 h–3 d and **would revert** in every measured case.

---

## 3. Workstream B — settlement accounts and signers

Full detail: `30_SETTLEMENT_FEASIBILITY.md`. Evidence: `packages/predict-adapter/evidence/*.mts`
(each exits 0).

### 3.1 What was established

- `pm_amm::swap` has **12 accounts**, exactly **one signer**, and `user_collateral`, `user_yes`,
  `user_no` are all owned by that signer — **three** trader ATAs, not two.
- `dao_usdc.owner == PROTOCOL_DAO`; `creator_usdc` is **`None` when the swapper is the market
  authority**.
- A two-instruction, two-signer settlement **compiles** (703 bytes, `E2`).
- The MM **cannot** fund the trader's AMM swap in one transaction; the program forces
  `user_*.owner == signer`. This re-confirms **W-001**.
- The trader-as-delegate MM transfer requires a **prior** `approve` transaction signed by the MM.

### 3.2 Disposition

**`VERIFIED WITH LIMITATIONS`** for the account/signer graph (`E1`/`E2`); **`REJECTED`** for "one
atomic transaction in which the MM funds the AMM swap"; **`NOT VERIFIED`** for settlement readiness.

**`E3`/`E4` are blocked.** The devnet RPC faucet is closed; the PREDICT faucet delivered 1000 mUSDC and
**0 SOL**, so the test wallet cannot pay a fee. No settlement was simulated to program logic or
confirmed.

---

## 4. Workstream C — PostgreSQL runtime and concurrency

**Disposition: `BLOCKED`. Production database readiness is `NOT VERIFIED`.**

### 4.1 The blocker, re-probed on 2026-12-06

| Probe                      | Result                |
| -------------------------- | --------------------- |
| `psql`                     | not found             |
| `pg_ctl` / `postgres`      | not found             |
| `docker` / `podman`        | not found             |
| `pg_isready`               | not found             |
| Windows PostgreSQL service | none                  |
| TCP `127.0.0.1:5432`       | closed                |
| Engine available           | **PGlite 0.6.1 only** |

### 4.2 What this means

- **PGlite results are real but are not PostgreSQL results.** The schema validator applies the DDL and
  runs its 119 assertions against PGlite. That proves the **document's** SQL parses and behaves as
  asserted in PGlite. It does not prove a PostgreSQL server behaves identically (extensions, `CREATE
ROLE` semantics, partial-index planner behaviour, `jsonb` collation, WAL/backup behaviour).
- **Concurrency is not tested.** PGlite is single-connection. The transition trigger under a race
  (`P2-Q3`), the `FOR UPDATE` mutex on `rfq_participants` (`P2-Q4`), and concurrent MM inventory
  (`P2-Q10`) are **unproven**. This is TD-1 and TD-16, unchanged.
- **No migration file exists.** `drizzle/0000_init.sql` is not written (TD-20). The DDL has only ever
  run as extracted `sql` blocks.

### 4.3 Reproducible procedure (so the blocker is actionable)

1. Install PostgreSQL 16 and start it on `localhost:5432`.
2. Create a database and a non-superuser role that can `CREATE TABLE`, `CREATE TRIGGER`, `CREATE ROLE`.
3. Extract the `sql` blocks from `docs/13_DATABASE_DESIGN.md` in document order and apply them with
   `psql -v ON_ERROR_STOP=1 -f`.
4. Run a PostgreSQL-backed variant of `scripts/validate-schema.mjs` (the shipped script embeds PGlite;
   a `pg` client connector is the missing piece, and writing it is part of the work).
5. Run two concurrent sessions that attempt the same transition and the same quote-revision allocation;
   assert exactly one succeeds and the other fails with the documented code.
6. Run the migration against the same server and diff the resulting catalog against the document.

**Until step 4–6 run on a server, no document may state that the schema is PostgreSQL-verified.**

### 4.4 Disposition

**`BLOCKED`.** The production DB path is unresolved. **P2 DB is not approved.** Nothing in Revision 5
promotes PGlite behaviour to PostgreSQL evidence.

---

## 5. Workstream D — commitment and privacy lifecycle

Full detail: `31_COMMITMENT_AND_PRIVACY_VERIFICATION.md`.

An independent verifier built from `docs/08_PRIVACY_MODEL.md` §4.3 alone returned **21 passed, 5 failed,
3 findings**.

### 5.1 R5-D-01 (high) — golden vector contradicts formula

§4.3.5's published inner digests are **not** the output of §4.3.1's formula. They reproduce only with
separator `0x7c` (`|`); the spec mandates `0x00`. The published outer digest reproduces only over the
published (wrong) inners; over the formula-derived inners it is `fc40892a…`, not `d9218c85…`. The
vector mixes two conventions.

**Not silently overwritten.** An erratum was added to `08` §4.3.5; the formula and constants were left
unchanged because resolving it is a reviewed decision affecting `D-036`, the validator and the seed rows.

### 5.2 R5-D-03 (high) — the gate is blind to the inner formula

`scripts/validate-schema.mjs` hardcodes `G_AMOUNT`/`G_MM` and recomputes only the **outer** digest. It
reports "golden vector reproduces" while the inner digests are wrong. **119/119 is not evidence that
§4.3.1 is correct.**

### 5.3 R5-D-02 (medium) — salt policy is documentation-only

`08` §4.3.7's reader matrix has no enforcing mechanism: `packages/predict-adapter/src/index.ts` is
`export {}`. Per process rule 9 this is `T1`, not a control.

### 5.4 What still holds

The formula's structural properties pass: salt is load-bearing, 32 bytes enforced, amounts absent from
the outer preimage, inner binds both amounts and `intent_id`, canonical JSON is 8 strings in fixed order,
reorder-stable, post-retention outer verification works, preimage is 409 bytes.

### 5.5 Disposition

**`NOT VERIFIED`.** No privacy claim is strengthened; two are bounded. **`OQ-9` stays open**, and
**`ADR-0006` is not approved.**

---

## 6. Workstream E — CI and evidence reproducibility

Full detail: `32_CI_AND_EVIDENCE_AUDIT.md`.

### 6.1 Results (`pnpm run verify`, clean local run)

```
verify-deps: all dependency constraints satisfied.
119 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
PASS: 31/31 schema negative controls behaved correctly.
dependency-audit: OK    critical=0  high=1 (all allowlisted)
banned-claim gate: 48 files, 155 hits, 155 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
PASS: the banned-claim gate fails when it should, for the stated reason.
All matched files use Prettier code style!
Tests  22 passed (22)
```

Unwired but passing: `verify:audit:negtest` 5/5, `verify:claims:selftest` 32/32, `verify:eol` 0 files.

### 6.2 Fail-closed proofs (observed)

Isolated empty dependency tree → exit 1; injected validator crash → exit 1; deleted baseline → exit 1;
stale baseline → exit 1; new planted claim → exit 1; planted keypair → exit 1; empty test discovery →
exit 1.

### 6.3 Gaps

- **R5-E-01:** `verify:audit:negtest`, `verify:claims:selftest` and `verify:eol` are defined but not in
  `verify` or `ci.yml`.
- **R5-E-02:** `verify:eol` reads `git diff --cached`; in a fresh CI checkout the staged set is empty, so
  it always passes. It is not a CI control.
- The Revision 5 probes are in `.scratch/` (gitignored) and are not in CI. Workstream D's verifier is
  self-contained; Workstream A's needs the pinned repo and Rust; Workstream B's needs a funded wallet.
- `verify:schema` runs against **PGlite**, not PostgreSQL (§4).
- GitHub Actions has **one green run** (id `47615174314`) on the Revision 4 head. Revision 5 has **not**
  run in CI yet.

### 6.4 Disposition

**`VERIFIED WITH LIMITATIONS`.** The gates that run are real and fail closed. Three gates are unwired,
one is vacuous in CI, and the R5 evidence is reproducible by procedure, not by CI.

---

## 7. Document corrections

### 7.1 R5-DOC-01 — recorded upgrade authorities were fixtures

`00_REPOSITORY_AUDIT.md:84`, `04_SECURITY_FINDINGS.md:18-19` and
`05_INTEGRATION_VERIFICATION_PM_AMM.md:43-44` recorded:

- devnet `7xBof5ADwU75DQU9MarHyRi4WEJ74on13SRUbNCM5ce`
- mainnet `5EUssB3bhsBs7b59WEAQQEirnR2A3x1QKe1bDgQTjYX`

`7xBof5AD…` is literally `const W1` in `scripts/validate-schema.mjs:203` — a fixture wallet, not a chain
read. Direct `ProgramData` reads on 2026-12-06 returned:

| Cluster      | Upgrade authority                              |
| ------------ | ---------------------------------------------- |
| devnet       | `ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y` |
| mainnet-beta | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7` |

All three documents now carry the correct values **and** an explicit correction note. This is a
`T1` correction; the chain read is the source.

### 7.2 R5-OBS-01 — devnet market-count drift (observation, not correction)

`05` records 8,070 devnet markets (`dataSize 443`) on 2026-12-05. A fresh `getProgramAccounts` on
2026-12-06 counted **9,785** (1,288 with >10 min left). This may be market creation over a day or a
different filter; it is recorded as an observation because neither query is archived. It affects no
quote or settlement claim.

---

## 8. Changed files

| File                                                                                  | Change                                                                                                     | Finding              |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------- |
| `docs/29_AMM_QUOTE_FEASIBILITY.md`                                                    | **New.** Workstream A: exact algorithm, bit-exact proof, A/B/C evaluation, OQ-1 status, reproduction       | A, OQ-1              |
| `docs/30_SETTLEMENT_FEASIBILITY.md`                                                   | **New.** Workstream B: 12-account graph, single signer, two-signer message, delegate path, `E3`/`E4` block | B                    |
| `docs/31_COMMITMENT_AND_PRIVACY_VERIFICATION.md`                                      | **New.** Workstream D: R5-D-01, R5-D-02, R5-D-03, what passes, reproduction                                | D                    |
| `docs/32_CI_AND_EVIDENCE_AUDIT.md`                                                    | **New.** Workstream E: gates, fail-closed proofs, CI gaps, reproducibility                                 | E, R5-E-01/02        |
| `docs/33_REVISION_5_REPORT.md`                                                        | **New.** This report, including Workstream C                                                               | all                  |
| `docs/08_PRIVACY_MODEL.md`                                                            | R5-D-01 erratum under §4.3.5 (formula/constants unchanged)                                                 | R5-D-01              |
| `docs/00_REPOSITORY_AUDIT.md`                                                         | corrected upgrade authorities + R5-DOC-01 note                                                             | R5-DOC-01            |
| `docs/04_SECURITY_FINDINGS.md`                                                        | corrected upgrade authorities + R5-DOC-01 note                                                             | R5-DOC-01            |
| `docs/05_INTEGRATION_VERIFICATION_PM_AMM.md`                                          | corrected upgrade authorities + R5-DOC-01 + R5-OBS-01 notes                                                | R5-DOC-01, R5-OBS-01 |
| `docs/25_OPEN_QUESTIONS.md`                                                           | OQ-1 status (resolved in principle, not closed); R5 findings cross-reference                               | A, D                 |
| `docs/26_DECISION_LOG.md`                                                             | D-041…D-043, W-024, DF-013, process rule 10, §5 approval state                                             | all                  |
| `docs/24_TRACEABILITY_MATRIX.md`                                                      | Revision 5 rows and recount                                                                                | all                  |
| `docs/02_TECHNICAL_DEBT.md`                                                           | TD-21…TD-23; PD-5 overstatement figure replaced with measured values                                       | A, C, E              |
| `docs/adr/ADR-0002-predict-sdk-path.md`                                               | Revision 5 note: no exact SDK quote helper; OQ-1 direction is a first-party port                           | A                    |
| `docs/adr/ADR-0004-settlement-composition.md`                                         | Revision 5 note: R5-B re-validation; `E3`/`E4` blocked                                                     | B                    |
| `docs/adr/ADR-0006-partial-plaintext.md`                                              | Revision 5 note: R5-D-01/02/03; commitment layer on hold pending OQ-12                                     | D                    |
| `docs/README.md`                                                                      | Revision 5 index                                                                                           | all                  |
| `IMPLEMENTATION_STATUS.md`, `SECURITY_STATUS.md`, `TESTING_STATUS.md`, `CHANGELOG.md` | Revision 5 counts and non-claims                                                                           | all                  |

**No source code was added. No script gate was changed. No ADR status changed.**

---

## 9. Reviewer's checklist

1. **`29` §2–§3** — is the direction map right, and does the 40/40 bit-exact result convince you that
   Approach A is feasible? Do you accept that it does **not** close OQ-1?
2. **`30` §1–§3** — is the 12-account graph complete, and do you agree the MM cannot fund the AMM swap?
3. **`31` §2–§3** — recompute the golden vector yourself. The published inner digests should not match
   §4.3.1; decide whether the formula or the vector is authoritative.
4. **`32` §4** — do you accept that three gates are unwired and one is vacuous in CI?
5. **`33` §4** — do you accept `BLOCKED` for PostgreSQL, or do you have a server the team can use?
6. **Approve nothing on the basis of this report alone.** It is a map of what was executed and what was
   not. The documents and the chain are the artifact.

---

## 10. Closing note

The pattern in Revision 5 is different from Revisions 3 and 4. Those were dominated by **claims that were
not true**. Revision 5 is dominated by **claims that cannot be checked where they are needed**:

- The AMM math is correct and we can reproduce it — but not yet from the deployed program, and not from
  a production port.
- The settlement graph is right — but the only way to prove it is a devnet transaction the wallet cannot
  pay for.
- The commitment formula is structurally sound — but its own published test vector contradicts it, and
  the gate that should have caught that recomputes the wrong half.
- The database is well-tested — against an engine that is not the one production will run.
- The CI is honest about failing closed — for the gates that run, which is not all of them.

None of these is a reason to weaken a claim. Each is a reason to state the claim more narrowly, which
is what this report does. **The most useful sentence in it is the list of things that are `BLOCKED`,
`NOT VERIFIED` or `REJECTED`**, because that is what a reviewer needs in order to decide what to fund
next.
