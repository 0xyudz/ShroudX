# CHANGELOG

All notable changes to SHROUDX. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow [SemVer](https://semver.org/). This project is pre-release (`0.0.0`) and has no
deployed release.

---

## [Unreleased]

### Added

- **P1 foundation**: pnpm workspace (`apps/*`, `packages/*`), `pnpm@10.33.0`, Node `>=22 <25`.
- **Strict TypeScript** base config: `strict`, `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`,
  `noUnusedLocals/Parameters`, `verbatimModuleSyntax`.
- **ESLint 9 flat config** with architectural import boundaries: Solana/PREDICT SDK only in
  `packages/predict-adapter`; `@noble/*` only in `packages/crypto`. Plus `no-explicit-any`,
  `no-floating-promises`, `no-empty` (no empty catch), `no-console`.
- **`packages/config`**: typed, validated, fail-closed configuration with cross-field invariants
  (cluster/mint match, no localhost mainnet, key separation, 32-byte key length, 43–44-char
  pubkeys) and `redactConfig()` as the only loggable shape. **21 tests.**
- **`scripts/verify-deps.mjs`**: fail-closed dependency gate — one `@solana/web3.js` copy on the
  v1 line, no `@solana/kit`, `@pm-amm/sdk` pinned to `0.2.0`.
- **`scripts/scan-secrets.mjs`**: secret gate (keypair arrays, private key blocks, AWS ids,
  literal credentials), verified with negative controls.
- **CI workflow**: frozen install → dependency gate → format → lint → typecheck → tests →
  `pnpm audit --high` → secret scan. _(Written; not yet executed — no git remote.)_
- **`packages/predict-adapter`**: dependency shell (`@pm-amm/sdk` 0.2.0, `@solana/web3.js`
  ~1.99.0, `@solana/spl-token`, `@anchor-lang/core`) — **no product code yet**.
- **Evidence scripts** (`packages/predict-adapter/evidence/`), strict-typechecked and runnable
  against live devnet:
  - `evidence-swap-accounts.mts` — proves `pm_amm::swap` has exactly one signer and its token
    accounts are ATAs _of that signer_.
  - `evidence-settlement-shape.mts` — token-flow and per-instruction authority analysis.
  - `evidence-two-signer.mts` — proves a viable settlement composes: 2 instructions, 2 programs,
    2 signers, 703 bytes.
- **Reporting documents**: `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`,
  `SECURITY_STATUS.md`, `CHANGELOG.md`.

### Changed

- **`ADR-0008` rewritten** as an execution-routing architecture. The 25% `AMM_MIN_SHARE_BPS`
  floor is **rejected and removed**: routing is now a constrained optimizer over AMM-only,
  MM-only and AMM+MM split plans, with the pm-AMM mandatory as the _baseline quote_ and
  _counterparty of last resort_ (properties C1–C5). No percentage constraint exists anywhere.
- **`ADR-0004` revised** after falsification. The original claim that an MM could fund the
  trader's pm-AMM swap is **false**: `swap.rs` enforces
  `user_collateral.owner == user_yes.owner == user_no.owner == signer.key()`, and the shipped
  SDK builder derives all three from `p.signer`. Correct design: MM signs its own SPL transfer
  in the same transaction as the trader's swap.
- **`ADR-0006` expanded** to the nine required disclosures: backend visibility, participating-MM
  visibility, non-participating-MM visibility, public on-chain visibility, plaintext lifetime,
  key management/rotation, logging/analytics leakage prevention, DB/backup protection, and
  deletion/retention.
- **`08_PRIVACY_MODEL.md`** field table corrected: `outcome`/`side`/`expiry` reclassified as
  INTERNAL plaintext (they were wrongly labelled CONFIDENTIAL); the formal guarantee rewritten to
  claim only what is true.
- **`06_PRODUCT_REQUIREMENTS.md`** §2.1 no longer claims the AMM is in every execution.
- **`12_DOMAIN_MODEL.md`** routing rule replaced with the ADR-0008 optimizer; `ammLeg` and
  `mmLeg` are now nullable with an invariant that at least one is present.
- **`15_SEQUENCE_DIAGRAMS.md`** settlement diagram now shows plan-dependent instructions
  (AMM-only skips the MM round-trip) and the trader→MM payment leg; ranking algorithm replaced
  by the routing algorithm.
- **`packages/config`** gains `routing.maxLegs` and `routing.allowSplit`; a regression test
  asserts no minimum-AMM-share knob exists.
- **Evidence scripts moved** from `scripts/evidence/` to `packages/predict-adapter/evidence/` so
  they are typechecked against the SDK types they use.

### Fixed

- **Config rejected valid Solana pubkeys.** Asserted exactly 43 base58 chars; pubkeys are **43 or
  44** (`7xBof5AD…` = 43, `GV1FMGHR…` = 44). Now a 43–44 range. _Caught by tests._
- **Dependency gate silently passed.** `verify-deps.mjs` parsed `pnpm ls --json` line-by-line,
  but it emits a single JSON **array**; every line failed to parse and the bare `catch` swallowed
  it, so the gate printed `SKIP` and exited 0. Now parses the array and **fails closed** on an
  unreadable tree or a missing required package. _Caught by manual verification._
- **Secret scanner false positive.** `\s*` spanned newlines and matched the next line's variable
  name as a credential value. Now line-scoped (`[ \t]*`).
- **Secret scanner false negative.** Skipped `.scratch/`, so a negative control "passed" without
  scanning anything. Re-verified against a scanned path; both rules now fire correctly.
- **ESLint could not resolve root tooling files** (`projectService`). Added a root
  `tsconfig.json`.
- **Evidence scripts had real strict-mode type errors** (implicit `any` parameters, possibly
  undefined array indexing). Fixed rather than suppressed.

### Removed

- `AMM_MIN_SHARE_BPS` and the entire minimum-share concept.
- The claim that PREDICT pm-AMM is in the settlement path of every execution.
- Dead code in the evidence scripts (unused import, unused variable).

### Known issues / not done

- **No git repository.** No history, no CI execution, no provenance. (B4)
- **ADR-0004 and ADR-0008 are unapproved.** No settlement or routing code may be written. (B1, B2)
- **P2 database schema is unapproved.** No DDL, no migrations. (B3)
- **Devnet RPC faucet is closed** (HTTP 410); funded two-wallet tests are blocked. (TD-11)
- **No devnet transaction has been confirmed.** No signature is claimed anywhere.
- **CI has never run.** The workflow exists but is unproven.

---

## Documented decisions (ADRs)

| ADR  | Decision                                                                        | Status                            |
| ---- | ------------------------------------------------------------------------------- | --------------------------------- |
| 0001 | Modular monolith with lint-enforced layer boundaries                            | Accepted                          |
| 0002 | `@solana/web3.js` v1 path; no `@solana/kit`                                     | Accepted                          |
| 0003 | Postgres semantics; PGlite locally                                              | Accepted                          |
| 0004 | Settlement composition                                                          | **Revised — pending review**      |
| 0005 | Privacy construction (XChaCha20-Poly1305 + HKDF + Ed25519; ZK/TEE/FHE rejected) | Accepted                          |
| 0006 | Partial plaintext                                                               | Accepted as documented limitation |
| 0007 | MM authentication (hashed API key + Ed25519 per request)                        | Accepted                          |
| 0008 | Execution routing                                                               | **Revised — pending review**      |
| 0009 | In-process jobs, no broker in v1                                                | Accepted                          |
