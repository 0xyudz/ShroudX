# IMPLEMENTATION_STATUS.md

**Last updated:** 2026-12-05
**Phase:** P1 (foundation) — **complete and green**. P2 (database) — **designed, awaiting approval**.
**Overall gate:** `pnpm run verify` → **exit 0**

This file reports what is actually built and verified. Anything not verified is marked
`NOT VERIFIED` rather than assumed. Every claim below has a command, a test name, or an
evidence script behind it.

---

## 1. Phase status

| Phase | Scope                                             | Status                                    | Evidence                                                      |
| ----- | ------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| 0     | Repository & dependency audit                     | **Complete**                              | `docs/00_REPOSITORY_AUDIT.md`, `docs/03_DEPENDENCY_AUDIT.md`  |
| 1     | Requirements, threat model, privacy, architecture | **Complete**                              | `docs/06`–`docs/21`, 9 ADRs                                   |
| 2     | Database schema (DDL + migrations)                | **Designed — validated, awaiting review** | `docs/13_DATABASE_DESIGN.md`; `pnpm run verify:schema` → PASS |
| 3     | Foundation: workspace, config, CI, gates          | **Complete**                              | §2 below                                                      |
| 4     | PREDICT adapter (read path)                       | **Not started**                           | blocked on ADR-0004/0008 review                               |
| 5     | Core trading lifecycle                            | **Not started**                           | —                                                             |

**Nothing in Phase 4+ is implemented.** There is no trading code, no mock, and no stub that
returns fabricated data. This is deliberate: ADR-0004 and ADR-0008 are unapproved.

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

**Tests: 21 passing** (`packages/config/src/index.test.ts`), including:

- `produces a frozen, typed config from a valid environment`
- `reports every problem at once, not just the first`
- `rejects a master key that is not exactly 32 bytes`
- `rejects a plaintext http RPC that is not localhost`
- `rejects the devnet mint on mainnet-beta` / `rejects the mainnet mint on devnet`
- `rejects reusing the master key as the session secret`
- `never exposes secrets` / `strips RPC credentials and query parameters before logging`
- `defaults split routing on and legs to 2 when unspecified`
- `rejects a max-legs value beyond the v1 capability (ADR-0008 §8)`
- `exposes no minimum-AMM-share knob (ADR-0008 supersedes the 25% floor)`

### 2.4 Gates

| Gate                           | Command                         | Status      |
| ------------------------------ | ------------------------------- | ----------- |
| Dependency constraints         | `pnpm run verify:deps`          | ✅ exit 0   |
| **Schema validation (P2)**     | `pnpm run verify:schema`        | ✅ **PASS** |
| Format                         | `pnpm run format:check`         | ✅ exit 0   |
| Lint (incl. import boundaries) | `pnpm run lint`                 | ✅ exit 0   |
| Typecheck                      | `pnpm run typecheck`            | ✅ exit 0   |
| Tests                          | `pnpm run test`                 | ✅ 21/21    |
| Secret scan                    | `node scripts/scan-secrets.mjs` | ✅ exit 0   |
| Full gate                      | `pnpm run verify`               | ✅ exit 0   |

#### 2.4.1 Schema validation evidence (P2 review package)

`scripts/validate-schema.mjs` extracts every ```sql block from `docs/13_DATABASE_DESIGN.md` and
executes them **in document order** against PGlite (a real Postgres engine), then asserts the
documented invariants.

```
found 10 sql block(s)
  block 1..10: OK
tables created (17): audit_events, auth_nonces, domain_events, executions, market_makers,
  markets, mm_api_keys, notifications, protocol_config, quotes, receipts, rfq_participants,
  rfq_sessions, routing_decisions, trading_intents, users, wallet_links
foreign keys (14)   check constraints (22)

--- invariant behaviour ---
  ✓ receipt with neither AMM nor MM leg: rejected
  ✓ receipt with amm_in but no amm_out: rejected
  ✓ receipt with MM leg only (no AMM leg): accepted — required by ADR-0008
  ✓ routing_decision without a config snapshot: rejected

PASS: P2 schema applies and its invariants behave as documented.
```

This validator found **two real defects** that reading the document had not caught:

1. **DDL was not in dependency order.** `rfq_participants` (in §2.4) referenced
   `market_makers`, which was only created in §2.5, so applying the schema top-to-bottom failed
   with `relation "market_makers" does not exist`. Sections reordered; a note explains why.
2. **A duplicated section number** (`2.8` used for both Executions and Receipts). Renumbered.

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
validation** → **dependency audit gate** → format → lint → typecheck → tests → secret scan.

**The repository now exists** (git initialized, one branch `main`, committed). The workflow has
not yet run on GitHub because **no remote is configured** — that is the only remaining gap.

What _has_ been proven is stronger than "the workflow file parses": the exact CI command
sequence was executed against a **fresh clone** of the repository, on a clean install, and passed:

```
git clone <repo> %TEMP%\shroudx-clone2
pnpm install --frozen-lockfile     -> exit 0
pnpm run verify                    -> exit 0
   verify-deps: all dependency constraints satisfied.
   PASS: P2 schema applies and its invariants behave as documented.
   dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
   All matched files use Prettier code style!
   Tests  21 passed (21)
```

That clean-room run **caught a real defect** that the working tree did not reveal: a document
edited after the last format pass was committed unformatted, so `format:check` failed on the
clone. Fixed and re-verified. This is why the clone test is now part of the definition of done.

### 2.7.1 Line endings (a Windows-only failure mode, fixed)

The repo is developed on Windows (`core.autocrlf=true`) and CI runs on Linux, while Prettier
enforces `endOfLine: "lf"`. Without intervention, a Windows checkout would commit CRLF and break
`format:check` on Linux.

`.gitattributes` now forces `text=auto eol=lf` for the whole tree. Verified:

- `node scripts/check-index-eol.mjs` → `staged text files checked: 64 · with CRLF: none`
- A fresh clone contains **0** CRLF files across 63 text files.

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

| #   | Gap                                                 | Impact                                                                    | Blocked on                                                                        |
| --- | --------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| B1  | **ADR-0004 not approved**                           | No settlement code may be written                                         | Reviewer sign-off on instruction sequence, token flow, test plan                  |
| B2  | **ADR-0008 not approved**                           | No router code may be written                                             | Reviewer sign-off on C1–C5, split sizing, `REQUIRE_AMM_LEG` retention             |
| B3  | **P2 DB not approved**                              | No schema, no migrations                                                  | Reviewer sign-off on the DDL (already validated: `pnpm run verify:schema` → PASS) |
| B4  | ~~No git repository~~ **RESOLVED**                  | Repo initialised, main committed, clean-room clone passes pnpm run verify | Remote + first GitHub Actions run                                                 |
| B5  | **Devnet faucet closed** (HTTP 410)                 | Cannot fund the two devnet signing wallets programmatically               | Manual faucet claim (TD-11)                                                       |
| B6  | **Public RPC is flaky** (`UND_ERR_CONNECT_TIMEOUT`) | Intermittent evidence-script failures                                     | Authenticated RPC provider (Helius/OrbitFlare hackathon plans)                    |

---

## 5. What is explicitly NOT claimed

- No claim of full anonymity, full confidentiality, or trustlessness. See `ADR-0006` §4.
- No claim that the AMM is in every settlement transaction. With no share floor, an MM can take
  100% of an intent if it beats the AMM (`ADR-0008` §2).
- No claim that settlement is audited. The PREDICT program has no published audit (F-02).
- No claim that GitHub Actions has run. It has not — there is no remote yet (B4). The same commands _have_ been proven to pass on a fresh clone.
