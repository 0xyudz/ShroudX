# IMPLEMENTATION_STATUS.md

**Last updated:** 2026-12-05 (revision 2 — architecture-review response)
**Phase:** P1 (foundation) — **complete and green**. P2 (database) — **designed, validated,
awaiting review**. P3/P4 — **not started**.
**Overall gate:** `pnpm run verify` → **exit 0**

This file reports what is actually built and verified. Anything not verified is marked
`NOT VERIFIED` rather than assumed. Every claim below has a command, a test name, or an
evidence script behind it.

**Revision 2 changes:** the schema validator grew from 4 to 48 behavioural assertions, a negative
control for it was added (`verify:schema:negtest`, 9/9), the config suite went 21 → 22 tests, and
the review response added `docs/24_TRACEABILITY_MATRIX.md`, `docs/25_OPEN_QUESTIONS.md` and
`docs/26_DECISION_LOG.md`. Counts below are from the revision-2 gate run, not from revision 1.

---

## 1. Phase status

| Phase | Scope                                             | Status                                    | Evidence                                                      |
| ----- | ------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| 0     | Repository & dependency audit                     | **Complete**                              | `docs/00_REPOSITORY_AUDIT.md`, `docs/03_DEPENDENCY_AUDIT.md`  |
| 1     | Requirements, threat model, privacy, architecture | **Complete — revised, unapproved**        | `docs/06`–`docs/21`, 9 ADRs, `docs/24`–`docs/26`              |
| 2     | Database schema (DDL + migrations)                | **Designed — validated, awaiting review** | `docs/13_DATABASE_DESIGN.md`; `pnpm run verify:schema` → PASS |
| 3     | Foundation: workspace, config, CI, gates          | **Complete**                              | §2 below                                                      |
| 4     | PREDICT adapter (read path)                       | **Not started**                           | blocked on ADR-0004/0008 review                               |
| 5     | Core trading lifecycle                            | **Not started**                           | —                                                             |

**Nothing in Phase 4+ is implemented.** There is no trading code, no mock, and no stub that
returns fabricated data. This is deliberate: ADR-0004 and ADR-0008 are unapproved.

**No phase is `APPROVED`.** `docs/26_DECISION_LOG.md` §5 records that every ADR, the architecture
document and the schema are `ADOPTED (pending review)`. Nothing carries `APPROVED` status, and no
document in this repository claims otherwise.

---

## 2. What is implemented (P1)

### 2.1 Workspace and toolchain

| Item            | Detail                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Package manager | `pnpm@10.33.0`, workspace `apps/*` + `packages/*`                                                                                                                              |
| Node            | `>=22 <25` (engines-enforced)                                                                                                                                                  |
| TypeScript      | 5.9.3, `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noUnusedLocals/Parameters`, `verbatimModuleSyntax` |
| Lint            | ESLint 9 flat config, `recommendedTypeChecked`                                                                                                                                 |
| Format          | Prettier 3, `format:check` in CI                                                                                                                                               |

### 2.2 Architectural enforcement (lint rules, not conventions)

`eslint.config.mjs` makes ADR-0001/0002 mechanically true rather than aspirational:

- `@pm-amm/sdk`, `@pm-amm/sdk/math`, `@solana/web3.js`, `@solana/spl-token`,
  `@anchor-lang/core` may only be imported inside `packages/predict-adapter`.
- `@noble/*` may only be imported inside `packages/crypto`.
- `no-explicit-any`, `no-floating-promises`, `no-misused-promises`, `require-await`,
  `switch-exhaustiveness-check`, `no-empty` (no empty catch), `no-console`.

Verified: `pnpm run lint` → exit 0.

### 2.3 Strict configuration (`packages/config`)

Typed, validated, **fail-closed** configuration. `loadConfig()` throws `ConfigError` listing
**every** problem at once. Cross-field invariants enforced:

| Invariant                                            | Why                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| Collateral mint must match the selected cluster      | A cluster/mint mismatch would silently trade the wrong asset                |
| `mainnet-beta` cannot use a `localhost` RPC          | Prevents a mainnet config from being satisfied by a local validator         |
| Secondary RPC must differ from primary               | Otherwise the "cross-check" is meaningless                                  |
| Session secret must differ from the master key       | Operational key separation                                                  |
| Master key / session secret must be exactly 32 bytes | Wrong length = broken crypto                                                |
| Pubkeys validated as base58, **43 or 44 chars**      | Solana keys are 43 _or_ 44 (verified: `7xBof5AD…` is 43, `GV1FMGHR…` is 44) |

`redactConfig()` is the only loggable shape: secrets → `[redacted]`, RPC URLs stripped of
credentials and query parameters.

**Tests: 22 passing** (`packages/config/src/index.test.ts`), including:

- `produces a frozen, typed config from a valid environment`
- `reports every problem at once, not just the first`
- `rejects a master key that is not exactly 32 bytes`
- `rejects a plaintext http RPC that is not localhost`
- `rejects the devnet mint on mainnet-beta` / `rejects the mainnet mint on devnet`
- `rejects reusing the master key as the session secret`
- `never exposes secrets` / `strips RPC credentials and query parameters before logging`
- `defaults split routing on and legs to 2 when unspecified`
- `rejects a max-legs value beyond the v1 capability (ADR-0008 §8)`
- `bounds the re-route budget (ADR-0008 §6)` — `SHROUDX_ROUTING_MAX_REQUOTES` in `0..5`, default 2
- `exposes no minimum-AMM-share knob and no require-AMM-leg knob (ADR-0008 §7)`
- `does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all`

The last two are the regression guards for the deleted routing floor. `requireAmmLeg` was
**removed from the schema, the type and the environment example** — not defaulted to `false` —
because a retained knob that can only be `false` is dead configuration that falsely implies the
product can be configured to pin an AMM leg.

### 2.4 Gates

| Gate                           | Command                          | Status      |
| ------------------------------ | -------------------------------- | ----------- |
| Dependency constraints         | `pnpm run verify:deps`           | ✅ exit 0   |
| **Schema validation (P2)**     | `pnpm run verify:schema`         | ✅ **PASS** |
| **Schema negative control**    | `pnpm run verify:schema:negtest` | ✅ **9/9**  |
| Dependency audit               | `pnpm run verify:audit`          | ✅ exit 0   |
| Format                         | `pnpm run format:check`          | ✅ exit 0   |
| Lint (incl. import boundaries) | `pnpm run lint`                  | ✅ exit 0   |
| Typecheck                      | `pnpm run typecheck`             | ✅ exit 0   |
| Tests                          | `pnpm run test`                  | ✅ 22/22    |
| Secret scan                    | `node scripts/scan-secrets.mjs`  | ✅ exit 0   |
| Full gate                      | `pnpm run verify`                | ✅ exit 0   |

#### 2.4.1 Schema validation evidence (P2 review package)

`scripts/validate-schema.mjs` extracts every ```sql block from `docs/13_DATABASE_DESIGN.md` and
executes them **in document order** against PGlite (a real Postgres engine), then asserts the
documented invariants **behaviourally** — 48 assertions, each tied to a review finding.

```
document: docs/13_DATABASE_DESIGN.md
found 17 sql block(s)
  block 1..17: OK

tables created (22):
  audit_events, auth_nonces, domain_events, executions, intent_secrets, intents,
  market_makers, market_state_snapshots, markets, mm_api_keys, notifications,
  protocol_config, quotes, receipt_verifications, receipts, rfq_participants,
  rfq_sessions, routing_decision_legs, routing_decisions, state_transitions,
  users, wallet_links

foreign keys (25)   check constraints (83)
critical partial unique indexes (5)
transition triggers (3): intents_state_guard, quotes_state_guard, executions_state_guard

--- invariant behaviour ---
48 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
```

**Exit code is trustworthy.** The script sets `process.exitCode` after `await db.close()` instead
of calling `process.exit()`: PGlite's WASM runtime holds live libuv async handles, and forcing exit
during teardown trips `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c,
line 94` on Windows, which masks a passing run as exit code `0xC0000409`. Verified: a passing run
returns `EXITCODE=0`, and every negative control returns `1`.

This validator found **five real defects** across both revisions — each one would have shipped:

1. **DDL was not in dependency order** (revision 1). `rfq_participants` referenced
   `market_makers` before it existed.
2. **`routing_decisions.superseded_by` was unsatisfiable** (revision 2). The self-FK requires the
   successor to exist before the predecessor is superseded; the one-live partial index requires
   the predecessor to be superseded before the successor is inserted. No ordering works. Removed;
   successor is `(intent_id, attempt + 1)`.
3. **A single quotes index forbade price revisions.** One index over
   `('RECEIVED','VALID','SELECTED')` rejects a revision that arrives while the prior quote is
   still `VALID`. Split into two partial indexes.
4. **`BUILDING → SUBMITTED` was the wrong fix for a failing assertion.** The validator's failure
   was a test bug (an AMM-only execution must pass through `AWAITING_TRADER_SIG`); adding the edge
   would have permitted submitting an unsigned transaction. The test was fixed, not the state
   machine.
5. **Zero-row `UPDATE`s reported as passes.** An `UPDATE` matching no rows "succeeds" in Postgres,
   so a typo'd fixture id could masquerade as a satisfied invariant. Every mutating assertion now
   proves its target row exists first.

#### 2.4.2 Schema negative control (`scripts/validate-schema.negtest.mjs`)

A validator that has never been observed to fail is not evidence. This harness mutates a **copy**
of the schema document in `.scratch/schema-negtest/mutant.md` — the tracked document is never
written, so a crash cannot corrupt it — removing exactly one review-mandated guarantee per case:

```
PASS  drop executions_one_unresolved_per_intent       exit=1 (want non-zero)
PASS  drop the intent transition trigger              exit=1 (want non-zero)
PASS  drop the receipt at-least-one-leg CHECKs        exit=1 (want non-zero)
PASS  drop UNIQUE(rfq_id, mm_id, version)             exit=1 (want non-zero)
PASS  drop routing_decisions_one_live                 exit=1 (want non-zero)
PASS  make intent mirrors NOT NULL (retention breaks) exit=1 (want non-zero)
PASS  allow UNKNOWN -> BUILDING retry                 exit=1 (want non-zero)
PASS  drop UNIQUE(idempotency_key)                    exit=1 (want non-zero)
PASS  unmutated schema still passes                   exit=0 (want 0)

PASS: 9/9 schema negative controls behaved correctly.
```

Control 3 originally failed for an instructive reason: the "at least one leg" invariant is enforced
by **two** `CHECK`s (a leg must consume input and produce output), so removing one was masked by
the other. The control now removes both — the guarantee, not one of its two enforcements.

The final case matters as much as the mutations: if the unmutated document also failed, every
control above would be vacuous.

### 2.5 Dependency verification (`scripts/verify-deps.mjs`)

**Fail-closed**: if the tree cannot be read, or a required package is absent, it exits non-zero.
(A verification gate that silently skips is worse than no gate — this was a real bug, now fixed.)

Enforced: one copy of `@solana/web3.js` (R2), on the v1 line (R3), no `@solana/kit` (R4),
`@pm-amm/sdk` pinned to `0.2.0` (R5).

```
verify-deps: OK    @solana/web3.js 1.99.0 (single copy, v1 line)
verify-deps: OK    @pm-amm/sdk 0.2.0
verify-deps: OK    @solana/spl-token 0.4.15
verify-deps: OK    @anchor-lang/core 1.2.2
verify-deps: all dependency constraints satisfied.
```

### 2.6 Secret scanning (`scripts/scan-secrets.mjs`)

Detects Solana keypair arrays, private key blocks, AWS key ids, and literal credential
assignments. **Verified with negative controls** (both rules fire on planted secrets, and the
files were removed afterwards):

```
leaktest_probe.txt:1  [generic-api-key-assignment] A credential appears to be assigned a literal value.
leaktest_probe.txt:1  [solana-keypair-json] Looks like a Solana secret key array. Never commit keypairs.
```

Two real bugs were found and fixed during verification: `\s*` spanned newlines (false positive
on the _next_ line's variable name), and the scanner skipped `.scratch/` so an early negative
control silently passed.

### 2.7 CI

`.github/workflows/ci.yml`: frozen-lockfile install → dependency constraints → **schema
validation** → **schema negative control** → **dependency audit gate** → format → lint → typecheck
→ tests → secret scan.

**The repository now exists** (git initialized, one branch `main`, committed). The workflow has
not yet run on GitHub because **no remote is configured** — that is the only remaining gap.

What _has_ been proven is stronger than "the workflow file parses": the exact CI command
sequence was executed against a **fresh clone** of the repository, on a clean install, and passed —
twice for revision 1, and twice more as revision 2 was corrected.

The first **revision-2** clone run (commit `106f9e1`, 71 tracked files, empty install cache):

```
git clone <repo> %TEMP%\shroudx-rev2-clone
node scripts/check-index-eol.mjs     -> PASS: index is LF-clean
pnpm install --frozen-lockfile      -> exit 0 (15.6s)
pnpm run verify                     -> exit 0
   verify-deps: OK    @solana/web3.js 1.99.0 (single copy, v1 line)
   verify-deps: OK    @pm-amm/sdk 0.2.0
   verify-deps: OK    @solana/spl-token 0.4.15
   verify-deps: OK    @anchor-lang/core 1.2.2
   found 17 sql block(s)
   tables created (22)   foreign keys (25)   check constraints (83)
   critical partial unique indexes (5)   transition triggers (3)
   48 passed, 0 failed
   PASS: P2 schema applies and its invariants behave as documented.
   PASS: 9/9 schema negative controls behaved correctly.
   dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
   All matched files use Prettier code style!
   Tests  22 passed (22)
```

Every count quoted elsewhere in these documents is the number printed by **that** run, not by the
working tree.

The **final** clone run, after the second review pass corrected the evidence-tier defect and the
overstated compiled-coverage claims, repeated the same sequence and printed identical counts —
`48 passed, 0 failed`, `9/9` controls, `22 passed (22)`, `exit 0`. Both runs are real; the second is
the one that matches the tree being presented for review.

**On citing a commit hash here.** These documents deliberately do **not** pin the final run to a
hash. A commit that records "verified at `<hash>`" changes the tree and therefore changes the hash,
so any pinned value is stale the moment it is written — and re-pinning it recurses forever. What is
claimed instead is checkable: the tree at `HEAD` of `main` (6 commits, 71 tracked files) is the one
that was cloned, installed with `--frozen-lockfile`, and verified. The counts above are what that
run printed. A reviewer reproduces it with the three commands in `TESTING_STATUS.md` §6.

The revision-1 clean-room run **caught a real defect** that the working tree did not reveal: a
document edited after the last format pass was committed unformatted, so `format:check` failed on
the clone. Fixed and re-verified. This is why the clone test is now part of the definition of done —
and it is why the revision-2 commits were each preceded by a full format pass.

**What this is not:** a GitHub Actions run. The workflow has never executed on GitHub because no
remote is configured (B4). A local clone of a local repository proves reproducibility of the
commands; it does not prove the workflow file itself is correct on a hosted runner.

### 2.7.1 Line endings (a Windows-only failure mode, fixed)

The repo is developed on Windows (`core.autocrlf=true`) and CI runs on Linux, while Prettier
enforces `endOfLine: "lf"`. Without intervention, a Windows checkout would commit CRLF and break
`format:check` on Linux.

`.gitattributes` now forces `text=auto eol=lf` for the whole tree. Verified on the revision-2 clone:

- `node scripts/check-index-eol.mjs` → `with CRLF in the index: none (all LF)` → exit 0
- The clone contains **0** CRLF files.

### 2.7.2 Generated files are not formatted

`.prettierignore` excludes `pnpm-lock.yaml`, `dist/`, `coverage/`, `*.tsbuildinfo` and
`.scratch/`. Without it, every `pnpm install` rewrote the lockfile in pnpm's own style, which then
failed `prettier --check` — a self-inflicted, recurring red build.

---

## 3. Evidence artifacts

| Script                                                            | Purpose                                                                                      | Result                                                                                                     |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `packages/predict-adapter/evidence/evidence-swap-accounts.mts`    | Prove `pm_amm::swap` has exactly one signer and its token accounts are ATAs _of that signer_ | Built against live devnet market `3wW37bDR…`; 1 signer confirmed                                           |
| `packages/predict-adapter/evidence/evidence-settlement-shape.mts` | Token-flow and delegation analysis for candidate settlements                                 | 2 instructions, per-instruction authorities proven independent                                             |
| `packages/predict-adapter/evidence/evidence-two-signer.mts`       | Prove a viable 2-signer settlement compiles and signs                                        | **2 instructions, 2 programs, 2 signers, both signatures 64 bytes, 703 bytes**; creator-ATA probe included |

These are throwaway evidence scripts, not product code. They are kept because they are the
proof behind ADR-0004 and they must be re-runnable when the SDK version changes.

---

## 4. Known gaps and blockers

| #   | Gap                                                 | Impact                                                                                                | Blocked on                                                                      |
| --- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| B1  | **ADR-0004 not approved**                           | No settlement code may be written                                                                     | Reviewer sign-off on instruction sequence, token flow, test plan                |
| B2  | **ADR-0008 not approved**                           | No router code may be written                                                                         | Reviewer sign-off on C1–C5, split sizing, quote fill contract, freshness stages |
| B3  | **P2 DB not approved**                              | No schema, no migrations                                                                              | Reviewer sign-off on the DDL (validated: `verify:schema` 48/48, `negtest` 9/9)  |
| B4  | ~~No git repository~~ **RESOLVED**                  | Repo initialised, `main` committed; **revision-2 clean-room clone passes `pnpm run verify`** (exit 0) | Remote + first GitHub Actions run                                               |
| B5  | **Devnet faucet closed** (HTTP 410)                 | Cannot fund the two devnet signing wallets programmatically                                           | Manual faucet claim (TD-11)                                                     |
| B6  | **Public RPC is flaky** (`UND_ERR_CONNECT_TIMEOUT`) | Intermittent evidence-script failures                                                                 | Authenticated RPC provider (Helius/OrbitFlare hackathon plans)                  |
| B7  | **No exact AMM quote primitive** (OQ-1)             | The AMM leg, the baseline (C1) and the split optimizer cannot be priced                               | OQ-1 decision: integer port, simulation quote, or conservative bound            |
| B8  | **`amm_baseline_evidence` is NULL** (OQ-7)          | "We beat the AMM" is internally consistent only, not independently checkable                          | OQ-1 first, then populate evidence + commit its hash in the memo                |

**B2 was corrected in revision 2.** The previous wording said the reviewer must sign off on
"`REQUIRE_AMM_LEG` retention". That knob is now **deleted** (ADR-0008 §7.1), not retained — it was
a minimum-AMM floor with extra steps, and a configuration state the product must never enter. The
sign-off is on the quote fill contract and the four-stage freshness model instead.

---

## 5. What is explicitly NOT claimed

- No claim of full anonymity, full confidentiality, or trustlessness. See `ADR-0006` §2.1.
- **No claim that amounts are never persisted in plaintext.** They are persisted from RFQ open
  onward in five places (`ADR-0006` §3, `11_SYSTEM_ARCHITECTURE.md` §7.1). The AEAD envelope
  protects `intent_secrets` only.
- No claim that the AMM is in every settlement transaction. With no share floor, an MM can take
  100% of an intent if it beats the AMM (`ADR-0008` §2). The AMM is the mandatory **pricing
  baseline** (C1), not a mandatory execution leg.
- **No claim that the AMM baseline is independently verifiable on-chain.** A third party cannot
  recompute it from a receipt; `amm_baseline_evidence` is NULL in v1 (OQ-7).
- No claim that the router is "provably optimal". The claim was withdrawn (`ADR-0008` §5.2); it is
  optimal over an enumerated candidate set, conditional on a **tested** concavity hypothesis.
- No claim that settlement is audited. The PREDICT program has no published audit (F-02).
- **No claim of any confirmed on-chain transaction.** No devnet transaction has been submitted or
  confirmed; no transaction signature appears in any document. There is **no E4 evidence**.
- No claim that GitHub Actions has run. It has not — there is no remote yet (B4). The same commands
  _have_ been proven to pass on a **fresh clone of revision 2** (§2.7), which is the strongest
  available substitute for a CI run; it is not the same thing as a CI run.
- No claim that the settlement test matrix (T1–T22) has been executed. Every cell is
  `BLOCKED (TD-11)`.
- No claim that the P2 migration exists. `drizzle/0000_init.sql` has **not been written**; the DDL
  is a design document, and approval is what unblocks producing it.
