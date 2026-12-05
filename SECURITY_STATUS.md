# SECURITY_STATUS.md

**Last updated:** 2026-12-05 (revision 2 — architecture-review response)
**Posture:** **Not production-ready.** No trading code exists yet; this records the security
controls that are actually in place, the findings that constrain the design, and the gates that
must pass before any mainnet use.

Nothing here is a claim that the system is secure. It is a claim about what has been built and
verified so far.

**Revision 2 corrections.** Two statements in revision 1 were false and are withdrawn:
F-05's mitigation named a `marketState()`/`quoteSwap()` helper **that does not exist** in
`@pm-amm/sdk` 0.2.0 (see `ADR-0004` §11, OQ-1), and R-03 cited `UNIQUE(quote_id)` as a duplicate-
settlement control when that constraint is **inoperative for AMM-only plans** (`NULL` never
conflicts with `NULL`). Both are corrected below. The "no plaintext persisted" position is also
withdrawn — see §5.

---

## 1. Controls implemented and verified

| Control                           | Implementation                                                                                                                                 | Verification                                                                                                                  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Fail-closed configuration**     | `packages/config` — `ConfigError` lists every issue at once; no silent defaults for cluster, mint, RPC, keys                                   | 22 tests; `pnpm run typecheck` + `pnpm run test` exit 0                                                                       |
| **No cross-cluster trading**      | Collateral mint is validated against the selected cluster; a mismatch refuses to start                                                         | `rejects the devnet mint on mainnet-beta`, `rejects the mainnet mint on devnet`                                               |
| **No localhost mainnet**          | `mainnet-beta` + `localhost` RPC refuses to start                                                                                              | `rejects a localhost RPC for mainnet-beta`                                                                                    |
| **Secret redaction**              | `redactConfig()` is the only loggable shape; secrets → `[redacted]`; RPC URLs stripped of credentials/query                                    | `never exposes secrets`, `strips RPC credentials and query parameters before logging`                                         |
| **Key separation**                | Session secret must differ from the master encryption key                                                                                      | `rejects reusing the master key as the session secret`                                                                        |
| **No share-floor configuration**  | `AMM_MIN_SHARE_BPS` and `SHROUDX_ROUTING_REQUIRE_AMM_LEG` **do not exist** in the schema, type or `.env.example`                               | `exposes no minimum-AMM-share knob and no require-AMM-leg knob`, `does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all`     |
| **Secret scanning gate**          | `scripts/scan-secrets.mjs` — keypair arrays, private key blocks, AWS ids, literal credentials                                                  | Verified with **negative controls**: both rules fire on planted secrets                                                       |
| **Dependency gate (fail-closed)** | `scripts/verify-deps.mjs` — one web3.js copy, v1 line, no `@solana/kit`, pinned PREDICT SDK                                                    | Exits non-zero on unreadable tree or missing package; verified output shows real versions                                     |
| **Import boundaries**             | ESLint `no-restricted-imports`: Solana SDK only in `predict-adapter`, `@noble/*` only in `crypto`                                              | `pnpm run lint` exit 0                                                                                                        |
| **No `any`, no empty catch**      | ESLint `no-explicit-any`, `no-empty` (`allowEmptyCatch: false`)                                                                                | `pnpm run lint` exit 0                                                                                                        |
| **No `console.*` in server code** | ESLint `no-console: error`                                                                                                                     | `pnpm run lint` exit 0                                                                                                        |
| **No secrets in repo**            | `.gitignore` excludes `.env`, `.env.*`, keypairs, `devnet-wallet*.json`; only `.env.example` is tracked and contains no values                 | `.env.example` reviewed; secret scan clean; verified nothing sensitive was staged before the first commit                     |
| **Dependency audit gate**         | `scripts/audit-deps.mjs` — fails on any critical, any un-allowlisted high, and any stale allowlist entry; fails closed if the audit cannot run | **5/5 negative controls pass** (`pnpm run verify:audit:negtest`). Current: `critical=0, high=1` allowlisted                   |
| **Schema invariant gate**         | `scripts/validate-schema.mjs` — 48 behavioural assertions over the P2 DDL (uniqueness, transitions, retention)                                 | **48 passed, 0 failed**, exit 0                                                                                               |
| **Schema gate has teeth**         | `scripts/validate-schema.negtest.mjs` — 8 mutations, each removing one review-mandated guarantee                                               | **9/9 behaved correctly** (each mutation forces a non-zero exit)                                                              |
| **Line endings**                  | `.gitattributes` forces `eol=lf` in the index, so a Windows checkout cannot break Linux CI formatting                                          | `node scripts/check-index-eol.mjs` → 64 files, 0 CRLF; fresh clone → 0 CRLF                                                   |
| **Clean-room reproducibility**    | The exact CI sequence is executed against a fresh clone before any claim of "CI-ready"                                                         | Fresh clone of rev 2 final (`HEAD` of `main`): `pnpm install --frozen-lockfile` → 0, `pnpm run verify` → 0, 22/22, 48/48, 9/9 |

### 1.1 Dependency vulnerabilities found and fixed

The audit gate was added and immediately found **3 critical and 8 high** advisories. Two were
genuine defects, fixed rather than suppressed:

| Package                              | Severity     | Issue                                                                                | Action                                                                                |
| ------------------------------------ | ------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `vitest` < 3.2.6, `tinypool` ≤ 2.1.0 | **critical** | Vitest UI arbitrary file read/execute; tinypool prototype pollution → RCE            | Upgraded to `vitest`/`@vitest/coverage-v8` **5.1.2**; added `vite` 8.4.1 for the peer |
| `toml` ≤ 5.0.0                       | **high**     | Prototype pollution, uncontrolled recursion, quadratic DoS (via `@anchor-lang/core`) | `pnpm.overrides` → `toml ^5.0.1`                                                      |
| `uuid`, `stream-json`                | moderate     | Bounds-check / DoS / prototype pollution (via `@solana/web3.js` → `jayson`)          | `pnpm.overrides`                                                                      |

**Remaining accepted risk:** `bigint-buffer` ≤ 1.1.5 (GHSA-3gc7-fjrx-p6mg, high) has **no patched
version** (`patched: <0.0.0`). It is transitive via `@solana/spl-token`. SHROUDX never calls
`toBigIntLE()` on attacker-controlled buffers — amounts are decoded from on-chain account data
written by the PREDICT program. Documented in `docs/18_SECURITY_DEPENDENCIES.md` §4.2 and tracked
by the gate, which fails if a fix ships and the entry is not removed.

## 2. Findings that constrain the design

Full detail in `04_SECURITY_FINDINGS.md`. The ones that shape the architecture:

| ID       | Severity   | Finding                                                                                                                            | Effect on SHROUDX                                                                                                                                                                                                                                                                         |
| -------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01     | Critical   | PREDICT program is **upgradeable**, with different authorities on devnet and mainnet                                               | Config pins an expected ProgramData hash; boot fails on mismatch; receipts record the verification slot. Never claim immutability                                                                                                                                                         |
| F-02     | High       | **No published audit, no bug bounty**                                                                                              | Treat the AMM as untrusted; never describe it as audited or safe                                                                                                                                                                                                                          |
| F-03     | High       | **Resolution is manual and authority-only**; no oracle                                                                             | Surface resolver identity and resolution status; never present a payout as "verified" beyond "the chain says so"                                                                                                                                                                          |
| F-05     | High       | Quoting stored reserves over-promises by **15–80%** → `SlippageExceeded 6007`                                                      | **No exact quote primitive exists** (OQ-1). `@pm-amm/sdk` 0.2.0 ships only `estimateSwapOutput`, typed `number` and documented "client-side, for preview"; the previously cited `marketState()`/`quoteSwap()` helpers **do not exist**. The AMM leg cannot be priced until OQ-1 is closed |
| F-06     | High       | Three official docs contradict each other (e.g. 26 vs 34 instructions)                                                             | Code against the shipped IDL + `.d.ts`; docs are hints                                                                                                                                                                                                                                    |
| F-10     | Medium     | SDK unit asymmetry: `send.*` human **except** `swap`/`redeemPair` (raw)                                                            | Branded `RawAmount`/`HumanAmount` types; bare `number` forbidden at the boundary                                                                                                                                                                                                          |
| F-12     | High (env) | Public RPC is flaky and rate-limited here                                                                                          | Authenticated RPC mandatory; bounded retry + circuit breaker                                                                                                                                                                                                                              |
| **F-15** | **High**   | `creator_usdc` ATA may not exist → every swap in that market fails with `AccountNotInitialized 3012`, inside a composed settlement | Pre-flight check; typed `MARKET_CREATOR_ATA_MISSING`; v1 refuses the market rather than spending the trader's SOL on a third party's account                                                                                                                                              |

## 3. Threat-model risks and their status

From `04_SECURITY_FINDINGS.md` Part B (`R-01`…`R-12`). Status is honest: most controls are
**designed but not implemented**, because the modules they protect do not exist yet.

| ID   | Risk                                      | Status                                                                                                                                                                                                                                                                                                                     |
| ---- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Backend compromise leaks intent plaintext | **Accepted limitation**, disclosed in `ADR-0006` §2.1/§2.3. Mitigated at rest for `intent_secrets` only; derived artifacts are plaintext (OQ-8). Not removable without TEE/threshold (rejected, ADR-0005)                                                                                                                  |
| R-02 | MM front-runs on the AMM                  | **Designed**: sealed-bid RFQ, no trader identity pre-selection, short quote TTL, min-output bound. Not implemented                                                                                                                                                                                                         |
| R-03 | Replayed / duplicated settlement          | **Designed**: one-unresolved and one-confirmed partial unique indexes per intent, `UNIQUE(tx_signature)`, intent state machine, `UNIQUE(idempotency_key)`. **The revision-1 control `UNIQUE(quote_id)` was inoperative** — an AMM-only plan has `quote_id IS NULL` and `NULL` never conflicts with `NULL`. Not implemented |
| R-04 | Quote tampering after validation          | **Designed**: canonical bytes + Ed25519, immutable quote terms (trigger), versioned `SUPERSEDED` history, commitment pinned in the memo. Not implemented                                                                                                                                                                   |
| R-05 | MM never settles after selection          | **Designed**: atomic co-signed tx, co-sign deadline, reputation penalty. Note: the AMM-only _candidate_ remains available, but a plan is never silently downgraded to it — that is a routing decision, not a fallback. Not implemented                                                                                     |
| R-09 | Sensitive data in logs/URLs/analytics     | **Partially in place**: `no-console` lint, `redactConfig()` tested. The allow-list logger and the log/URL tests are not written                                                                                                                                                                                            |
| R-12 | Frontend role checks trusted by server    | **Policy recorded**: all authz server-side. Not implemented                                                                                                                                                                                                                                                                |

## 4. Cryptographic posture

| Property                         | Status                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Cipher                           | XChaCha20-Poly1305 (192-bit random nonce), AEAD — **selected, not yet implemented**                                                      |
| KDF                              | HKDF-SHA-256, per-intent key from master key — **selected, not yet implemented**                                                         |
| Commitment                       | SHA-256 over canonical JSON **with a random 32-byte salt** (`intent_secrets.commitment_salt`) — **selected, not yet implemented**        |
| Signatures                       | Ed25519 (`@noble/curves`) for MM quotes; wallet `signMessage` for traders — **selected, not yet implemented**                            |
| Custom cryptography              | **None.** No hand-rolled MAC, no "encryption" that is base64                                                                             |
| ZK / TEE / FHE / threshold / MPC | **Rejected with stated reasons** (ADR-0005). ZK was rejected as theatre: the server must decrypt to build a transaction the trader signs |
| Key custody                      | **No custody of user funds or keys.** SHROUDX never holds a private key or seed phrase                                                   |

**Why the commitment must be salted.** Revision 1 defined
`intent_commitment = SHA256(canonical_json({intent_id, market, outcome, side, amount_raw,
min_out_raw, expiry, mm_allowlist}))`. That commitment is published in the on-chain memo and
retained permanently, and it is computed over the two fields the AEAD envelope protects. Anyone
holding it can brute-force plausible `(amount_raw, min_out_raw)` pairs **without any key** and
confirm the exact values — a key-independent offline oracle sitting next to the encryption it
undermines. `ADR-0006` §7.2 records the defect; the salt is the fix (OQ-9 for the demonstration
test). A 32-byte salt removes the offline oracle but does not make this a zero-knowledge
commitment — an attacker holding **both** the salt and the commitment can still enumerate
(TD-15). Stated, not glossed.

`packages/crypto` does not exist yet. No cryptographic claim in these documents is backed by
running code.

## 5. Claims the product is forbidden from making

Enforced by review, and by the tests in `08_PRIVACY_MODEL.md` §9 once they exist:

- ❌ "Anonymous" / "untraceable" — **false**. Settlement is public on Solana.
- ❌ "Fully confidential" — **false**. The backend decrypts; the DB stores direction and market.
- ❌ **"Amounts are never persisted in plaintext"** — **false, and withdrawn.** Derived amounts are
  persisted in plaintext from RFQ open onward in five places: `rfq_sessions.amm_quote_json`,
  `quotes.in_amount_raw`/`out_amount_raw`, `routing_decisions.candidates_json`/`chosen_plan_json`,
  `executions.plan_json`/`unsigned_tx_b64`, and `executions.error_detail`. Only
  `intent_secrets` is encrypted. Full per-field inventory: `ADR-0006` §3. Encrypting the rest is
  OQ-8.
- ❌ "`unsigned_tx_b64` contains only public transaction data" — **false**. A transaction is public
  _after broadcast_; an unsigned message is a pre-settlement artifact encoding every amount.
- ❌ "Trustless" — **false**. The operator, the RPC provider, and the market creator's resolution
  authority are all trusted to some degree (`09_TRUST_ASSUMPTIONS.md`).
- ❌ "Audited" — **false**. The PREDICT program has no published audit (F-02).
- ❌ "The AMM is in every trade" — **false** under ADR-0008. An MM may take 100% if it beats the AMM.
  The AMM is the mandatory **pricing baseline**, not a mandatory execution leg.
- ❌ **"The AMM baseline is independently verifiable on-chain"** — **withdrawn**. A receipt records
  what the platform computed; `amm_baseline_evidence` is NULL in v1 (OQ-7).
- ❌ **"Provably optimal routing"** — **withdrawn**. Optimal over an enumerated candidate set,
  conditional on a _tested_ concavity hypothesis (`ADR-0008` §5.2).
- ❌ "Funds are safe" — no such guarantee exists.

## 6. Gates before any mainnet use

From `04_SECURITY_FINDINGS.md` Part C. **All unchecked.**

- [ ] Threat model signed off (`07_THREAT_MODEL.md`)
- [ ] Replay / duplicate-settlement test suite green
- [ ] Crypto review of the AEAD + commitment format
- [ ] Secrets management review (no secret in repo, logs, or client bundle)
- [ ] Dependency audit clean at `high` — **now a real gate** (`pnpm run verify:audit`, 5/5 negative controls). Current: `critical=0, high=1` allowlisted with a documented reason. GitHub Actions has not run (no remote, B4)
- [ ] RPC trust review (response validation, not blind trust)
- [ ] Incident response plan (`20_OPERATIONS.md`)
- [ ] Explicit deployment approval; **devnet-only until then**

Additional gates introduced by this review:

- [ ] ADR-0004 approved (settlement composition)
- [ ] ADR-0008 approved (routing policy)
- [ ] P2 DDL approved and migrations reviewed
- [ ] F-15 pre-flight check implemented and tested
- [ ] OQ-1 resolved — no AMM leg can be priced without it
- [ ] OQ-8 decided — encrypt or explicitly accept plaintext pre-settlement artifacts
- [ ] OQ-9 closed — demonstrate the salted commitment defeats enumeration
- [ ] Transition trigger verified under real concurrency (P2-Q3, blocked on TD-1)

## 7. Open security questions

1. **MM co-signature over a partially-signed transaction.** The MM signs a message whose fee
   payer is the trader. The MM must therefore verify the _entire_ message, not just its own
   instruction — otherwise a malicious builder could include instructions draining the MM. This
   needs an explicit verification routine and a test before ADR-0004 is implemented.
2. **Trader wallet address disclosure at settlement.** The MM learns the counterparty when it
   co-signs. Unavoidable without an escrow program (ADR-0004 §5). Disclosed.
3. **Pre-settlement amounts are plaintext at rest** (TD-10, OQ-8). Five tables plus
   `error_detail`. This is the largest gap between the privacy claim and the storage.
4. **The intent commitment was an offline oracle** (ADR-0006 §7.2). Salted in the design; the
   demonstration test is OQ-9 and does not exist yet.
5. **Master key loss is unrecoverable by design.** Documented; needs an operator runbook.
6. **MM inventory is unverified until plan time** (TD-14, P2-Q6). Nothing prevents an MM from
   over-committing across concurrent RFQs; the affected trades void atomically but latency is lost.
7. **MM-only (C-B) has no program-enforced minimum output** (ADR-0004 §6.4). The trader's
   protection is the signed transfer amount, which depends on the wallet displaying it (OQ-2). If
   it does not, C-B must be disabled or given an on-chain bound (OQ-3).
