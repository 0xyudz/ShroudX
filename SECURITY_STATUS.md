# SECURITY_STATUS.md

**Last updated:** 2026-12-05
**Posture:** **Not production-ready.** No trading code exists yet; this records the security
controls that are actually in place, the findings that constrain the design, and the gates that
must pass before any mainnet use.

Nothing here is a claim that the system is secure. It is a claim about what has been built and
verified so far.

---

## 1. Controls implemented and verified

| Control                           | Implementation                                                                                                                 | Verification                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| **Fail-closed configuration**     | `packages/config` — `ConfigError` lists every issue at once; no silent defaults for cluster, mint, RPC, keys                   | 21 tests; `pnpm run typecheck` + `pnpm run test` exit 0                                   |
| **No cross-cluster trading**      | Collateral mint is validated against the selected cluster; a mismatch refuses to start                                         | `rejects the devnet mint on mainnet-beta`, `rejects the mainnet mint on devnet`           |
| **No localhost mainnet**          | `mainnet-beta` + `localhost` RPC refuses to start                                                                              | `rejects a localhost RPC for mainnet-beta`                                                |
| **Secret redaction**              | `redactConfig()` is the only loggable shape; secrets → `[redacted]`; RPC URLs stripped of credentials/query                    | `never exposes secrets`, `strips RPC credentials and query parameters before logging`     |
| **Key separation**                | Session secret must differ from the master encryption key                                                                      | `rejects reusing the master key as the session secret`                                    |
| **Secret scanning gate**          | `scripts/scan-secrets.mjs` — keypair arrays, private key blocks, AWS ids, literal credentials                                  | Verified with **negative controls**: both rules fire on planted secrets                   |
| **Dependency gate (fail-closed)** | `scripts/verify-deps.mjs` — one web3.js copy, v1 line, no `@solana/kit`, pinned PREDICT SDK                                    | Exits non-zero on unreadable tree or missing package; verified output shows real versions |
| **Import boundaries**             | ESLint `no-restricted-imports`: Solana SDK only in `predict-adapter`, `@noble/*` only in `crypto`                              | `pnpm run lint` exit 0                                                                    |
| **No `any`, no empty catch**      | ESLint `no-explicit-any`, `no-empty` (`allowEmptyCatch: false`)                                                                | `pnpm run lint` exit 0                                                                    |
| **No `console.*` in server code** | ESLint `no-console: error`                                                                                                     | `pnpm run lint` exit 0                                                                    |
| **No secrets in repo**            | `.gitignore` excludes `.env`, `.env.*`, keypairs, `devnet-wallet*.json`; only `.env.example` is tracked and contains no values | `.env.example` reviewed; secret scan clean                                                |
| **Dependency audit gate**         | CI runs `pnpm audit --audit-level=high`                                                                                        | **Not yet executed** — no CI run has occurred                                             |

## 2. Findings that constrain the design

Full detail in `04_SECURITY_FINDINGS.md`. The ones that shape the architecture:

| ID       | Severity   | Finding                                                                                                                            | Effect on SHROUDX                                                                                                                            |
| -------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01     | Critical   | PREDICT program is **upgradeable**, with different authorities on devnet and mainnet                                               | Config pins an expected ProgramData hash; boot fails on mismatch; receipts record the verification slot. Never claim immutability            |
| F-02     | High       | **No published audit, no bug bounty**                                                                                              | Treat the AMM as untrusted; never describe it as audited or safe                                                                             |
| F-03     | High       | **Resolution is manual and authority-only**; no oracle                                                                             | Surface resolver identity and resolution status; never present a payout as "verified" beyond "the chain says so"                             |
| F-05     | High       | Quoting stored reserves over-promises by **15–80%** → `SlippageExceeded 6007`                                                      | Only quote via the vendored `marketState()`/`quoteSwap()` helpers; golden test required                                                      |
| F-06     | High       | Three official docs contradict each other (e.g. 26 vs 34 instructions)                                                             | Code against the shipped IDL + `.d.ts`; docs are hints                                                                                       |
| F-10     | Medium     | SDK unit asymmetry: `send.*` human **except** `swap`/`redeemPair` (raw)                                                            | Branded `RawAmount`/`HumanAmount` types; bare `number` forbidden at the boundary                                                             |
| F-12     | High (env) | Public RPC is flaky and rate-limited here                                                                                          | Authenticated RPC mandatory; bounded retry + circuit breaker                                                                                 |
| **F-15** | **High**   | `creator_usdc` ATA may not exist → every swap in that market fails with `AccountNotInitialized 3012`, inside a composed settlement | Pre-flight check; typed `MARKET_CREATOR_ATA_MISSING`; v1 refuses the market rather than spending the trader's SOL on a third party's account |

## 3. Threat-model risks and their status

From `04_SECURITY_FINDINGS.md` Part B (`R-01`…`R-12`). Status is honest: most controls are
**designed but not implemented**, because the modules they protect do not exist yet.

| ID   | Risk                                      | Status                                                                                                                                              |
| ---- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Backend compromise leaks intent plaintext | **Accepted limitation**, disclosed in ADR-0006 §4.1. Mitigated at rest (AEAD) and in logs; not removable without TEE/threshold (rejected, ADR-0005) |
| R-02 | MM front-runs on the AMM                  | **Designed**: sealed-bid RFQ, no trader identity pre-selection, short quote TTL, min-output bound. Not implemented                                  |
| R-03 | Replayed / duplicated settlement          | **Designed**: `UNIQUE(quote_id)`, `UNIQUE(tx_signature)`, intent state machine, idempotency keys. Not implemented                                   |
| R-04 | Quote tampering after validation          | **Designed**: canonical bytes + Ed25519, immutable quote row, commitment pinned in the memo. Not implemented                                        |
| R-05 | MM never settles after selection          | **Designed**: atomic co-signed tx, co-sign deadline, reputation penalty, AMM-only fallback. Not implemented                                         |
| R-09 | Sensitive data in logs/URLs/analytics     | **Partially in place**: `no-console` lint, `redactConfig()` tested. The allow-list logger and the log/URL tests are not written                     |
| R-12 | Frontend role checks trusted by server    | **Policy recorded**: all authz server-side. Not implemented                                                                                         |

## 4. Cryptographic posture

| Property                         | Status                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Cipher                           | XChaCha20-Poly1305 (192-bit random nonce), AEAD — **selected, not yet implemented**                                                      |
| KDF                              | HKDF-SHA-256, per-intent key from master key — **selected, not yet implemented**                                                         |
| Commitment                       | SHA-256 over canonical JSON — **selected, not yet implemented**                                                                          |
| Signatures                       | Ed25519 (`@noble/curves`) for MM quotes; wallet `signMessage` for traders — **selected, not yet implemented**                            |
| Custom cryptography              | **None.** No hand-rolled MAC, no "encryption" that is base64                                                                             |
| ZK / TEE / FHE / threshold / MPC | **Rejected with stated reasons** (ADR-0005). ZK was rejected as theatre: the server must decrypt to build a transaction the trader signs |
| Key custody                      | **No custody of user funds or keys.** SHROUDX never holds a private key or seed phrase                                                   |

`packages/crypto` does not exist yet. No cryptographic claim in these documents is backed by
running code.

## 5. Claims the product is forbidden from making

Enforced by review, and by the tests in `08_PRIVACY_MODEL.md` §9 once they exist:

- ❌ "Anonymous" / "untraceable" — **false**. Settlement is public on Solana.
- ❌ "Fully confidential" — **false**. The backend decrypts; the DB stores direction and market.
- ❌ "Trustless" — **false**. The operator, the RPC provider, and the market creator's resolution
  authority are all trusted to some degree (`09_TRUST_ASSUMPTIONS.md`).
- ❌ "Audited" — **false**. The PREDICT program has no published audit (F-02).
- ❌ "The AMM is in every trade" — **false** under ADR-0008. An MM may take 100% if it beats the AMM.
- ❌ "Funds are safe" — no such guarantee exists.

## 6. Gates before any mainnet use

From `04_SECURITY_FINDINGS.md` Part C. **All unchecked.**

- [ ] Threat model signed off (`07_THREAT_MODEL.md`)
- [ ] Replay / duplicate-settlement test suite green
- [ ] Crypto review of the AEAD + commitment format
- [ ] Secrets management review (no secret in repo, logs, or client bundle)
- [ ] Dependency audit clean at `high` (CI has never run — B4)
- [ ] RPC trust review (response validation, not blind trust)
- [ ] Incident response plan (`20_OPERATIONS.md`)
- [ ] Explicit deployment approval; **devnet-only until then**

Additional gates introduced by this review:

- [ ] ADR-0004 approved (settlement composition)
- [ ] ADR-0008 approved (routing policy)
- [ ] P2 DDL approved and migrations reviewed
- [ ] F-15 pre-flight check implemented and tested

## 7. Open security questions

1. **MM co-signature over a partially-signed transaction.** The MM signs a message whose fee
   payer is the trader. The MM must therefore verify the _entire_ message, not just its own
   instruction — otherwise a malicious builder could include instructions draining the MM. This
   needs an explicit verification routine and a test before ADR-0004 is implemented.
2. **Trader wallet address disclosure at settlement.** The MM learns the counterparty when it
   co-signs. Unavoidable without an escrow program (ADR-0004 §10). Disclosed.
3. **`executions.plan_json` plaintext** (TD-10). Contains amounts for plans that may never settle.
4. **Master key loss is unrecoverable by design.** Documented; needs an operator runbook.
