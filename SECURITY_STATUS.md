# SECURITY_STATUS.md

**Last updated:** 2026-12-07 (revision 6 — bounded implementation revision)
**Posture:** **Not production-ready.** No trading code exists yet; this records the security
controls that are actually in place, the findings that constrain the design, and the gates that
must pass before any mainnet use.

Nothing here is a claim that the system is secure. It is a claim about what has been built and
verified so far.

**Revision 6 corrections and bounds.** Revision 6 shipped the commitment primitive and the AMM quote
engine. Neither makes the system more secure in the sense of "safe to run"; both narrow what may be
claimed, and one raises a new limitation:

1. **A commitment primitive is not a privacy layer.** `packages/crypto` now computes and verifies the
   two-level commitment (48 tests, 11/11 mutants). It has **no AEAD and no Ed25519** — the
   `intent_secrets` envelope and MM signature verification specified in `docs/08` §4.1/§4.4 are
   **unimplemented**. This is **TD-24**. Any statement that the envelope works, or that MM quotes are
   authenticated, is unsupported.
2. **The canonicalization decision is `PROPOSED — PENDING REVIEW` (D-044).** The formula is treated as
   authoritative and every preimage boundary uses `0x00`, but this changes a normative contract and has
   not been reviewed. **OQ-12 stays open**, and no receipt, seed row or on-chain memo may cite a
   commitment digest as settled.
3. **The R4-02 gate defect is fixed (R5-D-03).** The gate now derives both inner digests from their own
   preimages and asserts all four separator combinations are pairwise distinct — **124/124**, with 6/6
   inner-preimage mutants caught and the old blindness reproduced as a positive control.
4. **The salt policy is still documentation, but the salt's storage is now verified on a real server.**
   The reader matrix remains 3 yes / 6 no (reproduced from `08` §4.3.7). What is new: on a real
   **PostgreSQL 19.0** server, the retention role holds **zero** privileges on `intent_commitments`,
   the append-only trigger refuses `DELETE` and `UPDATE`, and the 32-byte salt `CHECK` rejects 16 and 33
   bytes (`docs/38`). This is a storage control, not an access-control implementation — there is still
   no route, no query layer and no policy code.
5. **Two defects were found in Revision 6's own new gate** (R6-SELF-01): a privilege assertion that
   passed **vacuously** because a cluster-global `CREATE ROLE` abort took all 18 GRANTs with it, and a
   salt `CHECK` that could be deleted undetected. Both were caught by negative controls and fixed. They
   are recorded because a green gate that cannot fail is the same defect class as R5-D-03.
6. **The AMM engine is bit-exact against source, not the deployed program.** 1314 vectors match native
   execution of the pinned source. Devnet and mainnet run **different bytecode**, and neither has been
   compared with the port. **No BPF-parity claim is made**, and **OQ-1 stays open**.
7. **The CI gaps are closed in the workflow file and now observed green.** All gates are wired (17 in
   `verify`, 19 named steps in `ci.yml`, plus a `real-postgres` job), the EOL gate is no longer vacuous,
   and run [47654303290](https://github.com/0xyudz/ShroudX/actions/runs/47654303290) on the final SHA
   `a51f7a0` completed with **both jobs `success`**. A green CI run establishes that the workflow is
   correct on a hosted runner; it is not a security proof and it does not close any open question.

**Revision 6 adds no positive privacy claim.** Anonymity, complete erasure and trustlessness remain
unclaimed. TD-24 means the storage-confidentiality story is _specified_ and _not implemented_, and this
file says so rather than implying otherwise.

**Revision 5 corrections and bounds.** The independent validation found **three defects in the
commitment layer** and **two CI gaps**, and corrected two Phase-0 facts. None approves a security
control; two bound a privacy claim more narrowly:

1. **R5-D-01 (high) — the commitment golden vector contradicts the formula.** §4.3.5's inner digests
   reproduce only with `0x7c`; §4.3.1 mandates `0x00`. The outer digest reproduces only over the
   wrong inners. **OQ-12 is open**, and the commitment layer is on hold (`D-043`). An erratum was
   added; the formula and constants were not changed (`docs/31` §2).
2. **R5-D-03 (high) — the R4-02 gate cannot detect it.** `validate-schema.mjs` hardcodes the inner
   digests and recomputes only the outer. **119/119 is not evidence that §4.3.1 is correct**
   (`docs/31` §3).
3. **R5-D-02 (medium) — the salt-reader matrix is prose.** `packages/predict-adapter/src/index.ts`
   is `export {}`; per process rule 9 the MM-facing and public-API rows are `T1`, not controls
   (`docs/31` §5).
4. **R5-E-01/02 — three gates are unwired and `verify:eol` is vacuous in CI.** A regression that
   only `verify:audit:negtest`, `verify:claims:selftest` or `verify:eol` would catch does not fail
   the build (`docs/32` §4).
5. **R5-DOC-01 — the recorded upgrade authorities were fixture constants, not chain reads.** Corrected
   in `00`, `04`, `05`. The live devnet authority is `ETGKSFc7…`; mainnet is `2TBg1fas…`.
6. **R5-A / R5-B bound two capabilities.** The exact quote is bit-exact in a harness but not built;
   the settlement graph is `E1`/`E2` but `E3`/`E4` are blocked. **Neither is a security claim.**

**Revision 5 adds no positive privacy claim.** Anonymity, complete erasure and trustlessness remain
unclaimed, and R5-D-02 reinforces that the salt policy is currently documentation.

**Revision 4 corrections.** Ten findings were reproduced against the revision-3 tree. **Four of them
were claims in this file, or in documents this file summarises, that were not true** — and all four
made the system sound more private or more verifiable than it was:

1. **R4-06 — "the commitment salt never leaves the platform" was false, and is withdrawn.** `14_API_SPECIFICATION.md`
   §3.14 returns the salt to the owning trader via `GET /api/v1/intents/:id/commitment`. The claim
   and its refutation shipped in the same tree. Replaced by a **nine-row reader table**: never
   on-chain, never in a receipt, never MM-facing; owner + audited service role only (D-037, §4).
2. **R4-07 — "every field in a receipt is readable from the chain" was false, and is withdrawn.**
   `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` describe what the AMM
   _would_ have paid — a counterfactual present in no transaction. Now classified
   `SHROUDX-COMPUTED`; `fee_raw` is `DERIVED-FROM-CHAIN`; `baselineIndependentlyVerifiable` stays
   **`false`** (D-038, §5).
3. **R4-10 — "purging `owner_wallet` anonymises the trader" was false, and is withdrawn.**
   `owner_user_id`, `wallet_links.address` and `auth_nonces.wallet` all survive, and
   backups/WAL/replicas/restored backups can re-disclose the purged field. Five operations are now
   distinguished and only **wallet-field purge** and **partial pseudonymisation** are asserted —
   **anonymisation is not claimed** (D-039, §5).
4. **R4-08 — the AMM eligibility list had eight prerequisites and the composition needs twelve.**
   `pm_amm::swap` declares **three** trader ATAs, not two, so the rent figure and the "can create"
   predicate were both wrong (W-023). Extended to **E1–E12**; completeness is **not** claimed
   (`OQ-10`, `OQ-11`, TD-19, §6).

**R4-01, R4-02, R4-03, R4-04, R4-05 and R4-09 did not change a security claim** — they made claims
that were _already written_ true at the database layer. R4-02 is the exception in kind: the
commitment formula in five documents was mutually inconsistent, and the `ADR-0006` form covered the
two fields retention destroys, so **post-retention verification was impossible as specified**.
That is a security regression that would have surfaced only when someone needed a receipt checked.

**Revision 3 corrections (retained for provenance).** Six cross-document findings changed the
security posture, and four of them were **claims in this file or in documents this file summarises
that were not true**:

1. **R3-01 — participating market makers see the RFQ size.** Any statement implying size is withheld
   from market makers was false for the set of MMs actually invited to quote. Only _non-participating_
   MMs are blind (`ADR-0006` §2.3.1; §5 below).
2. **R3-02 — the commitment salt would have been deleted 90 days after every trade.** It lived in
   `intent_secrets`, the row the retention job deletes, so historical receipt verification would have
   failed silently and irreversibly. Moved to `intent_commitments`, which has no delete path
   (`ADR-0006` §5.1.1; §4 below).
3. **R3-04 — `owner_wallet` was claimed purged and was not.** `NOT NULL`, no purge statement. Now
   nullable with a paired marker, and explicitly **not** anonymisation (§5 below).
4. **R3-05/R3-06 — the AMM was described as unconditionally available.** It has eight eligibility
   prerequisites and **E7 (an exact quote primitive) fails today**, so no route can be produced at
   all. Availability is now stated conditionally everywhere (§2 F-05, §3 R-05, §7).

**Revision 2 corrections (retained).** Two statements in revision 1 were false and are withdrawn:
F-05's mitigation named a `marketState()`/`quoteSwap()` helper **that does not exist** in
`@pm-amm/sdk` 0.2.0 (see `ADR-0004` §11, OQ-1), and R-03 cited `UNIQUE(quote_id)` as a duplicate-
settlement control when that constraint is **inoperative for AMM-only plans** (`NULL` never
conflicts with `NULL`). The "no plaintext persisted" position is also withdrawn — see §5.

---

## 1. Controls implemented and verified

| Control                                     | Implementation                                                                                                                                                                                                                                         | Verification                                                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fail-closed configuration**               | `packages/config` — `ConfigError` lists every issue at once; no silent defaults for cluster, mint, RPC, keys                                                                                                                                           | 22 tests; `pnpm run typecheck` + `pnpm run test` exit 0                                                                                                        |
| **No cross-cluster trading**                | Collateral mint is validated against the selected cluster; a mismatch refuses to start                                                                                                                                                                 | `rejects the devnet mint on mainnet-beta`, `rejects the mainnet mint on devnet`                                                                                |
| **No localhost mainnet**                    | `mainnet-beta` + `localhost` RPC refuses to start                                                                                                                                                                                                      | `rejects a localhost RPC for mainnet-beta`                                                                                                                     |
| **Secret redaction**                        | `redactConfig()` is the only loggable shape; secrets → `[redacted]`; RPC URLs stripped of credentials/query                                                                                                                                            | `never exposes secrets`, `strips RPC credentials and query parameters before logging`                                                                          |
| **Key separation**                          | Session secret must differ from the master encryption key                                                                                                                                                                                              | `rejects reusing the master key as the session secret`                                                                                                         |
| **No share-floor configuration**            | `AMM_MIN_SHARE_BPS` and `SHROUDX_ROUTING_REQUIRE_AMM_LEG` **do not exist** in the schema, type or `.env.example`                                                                                                                                       | `exposes no minimum-AMM-share knob and no require-AMM-leg knob`, `does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all`                                      |
| **Secret scanning gate**                    | `scripts/scan-secrets.mjs` — keypair arrays, private key blocks, AWS ids, literal credentials                                                                                                                                                          | Verified with **negative controls**: both rules fire on planted secrets                                                                                        |
| **Dependency gate (fail-closed)**           | `scripts/verify-deps.mjs` — one web3.js copy, v1 line, no `@solana/kit`, pinned PREDICT SDK                                                                                                                                                            | Exits non-zero on unreadable tree or missing package; verified output shows real versions                                                                      |
| **Import boundaries**                       | ESLint `no-restricted-imports`: Solana SDK only in `predict-adapter`, `@noble/*` only in `crypto`                                                                                                                                                      | `pnpm run lint` exit 0                                                                                                                                         |
| **No `any`, no empty catch**                | ESLint `no-explicit-any`, `no-empty` (`allowEmptyCatch: false`)                                                                                                                                                                                        | `pnpm run lint` exit 0                                                                                                                                         |
| **No `console.*` in server code**           | ESLint `no-console: error`                                                                                                                                                                                                                             | `pnpm run lint` exit 0                                                                                                                                         |
| **No secrets in repo**                      | `.gitignore` excludes `.env`, `.env.*`, keypairs, `devnet-wallet*.json`; only `.env.example` is tracked and contains no values                                                                                                                         | `.env.example` reviewed; secret scan clean; verified nothing sensitive was staged before the first commit                                                      |
| **Dependency audit gate**                   | `scripts/audit-deps.mjs` — fails on any critical, any un-allowlisted high, and any stale allowlist entry; fails closed if the audit cannot run                                                                                                         | **5/5 negative controls pass** (`pnpm run verify:audit:negtest`). Current: `critical=0, high=1` allowlisted                                                    |
| **Schema invariant gate**                   | `scripts/validate-schema.mjs` — **124** behavioural assertions over the P2 DDL (uniqueness, transitions, retention, append-only, baseline state, tx_state matrix, composite-FK relationships, commitment preimage, archive-then-delete, fill contract) | **119 passed, 0 failed**, exit 0                                                                                                                               |
| **Schema gate has teeth**                   | `scripts/validate-schema.negtest.mjs` — **31** mutations, each removing one review-mandated guarantee, each required to fail **for the right reason**                                                                                                  | **31/31 behaved correctly**; each prints the assertion it broke, and a parse failure is rejected as a pass reason                                              |
| **Salt cannot be deleted**                  | Three independent mechanisms: no statement in the retention job, no grant to `shroudx_retention`, and a `reject_mutation()` trigger on `intent_commitments`                                                                                            | `R3-02: retention role has NO privilege on permanent tables`; `R3-02: DELETE on intent_commitments rejected`; N-11                                             |
| **Salt cannot be read by an MM**            | Reader table, not a slogan (D-037): the salt is not selected by any MM-facing route, is absent from receipts and from the public API, and every privileged read is audited (`commitment_salt.read`)                                                    | **`T1` — documentation only.** No route exists to test, and the app role holds the privilege directly (§7 open question 8). Enforced by banned-claim rule B-11 |
| **Append-only receipts**                    | `reject_mutation()` `BEFORE UPDATE OR DELETE` on `receipts`, `receipt_verifications`, `intent_commitments`, `domain_events_archive`, `audit_events_archive` — row-level, not grant-level                                                               | `receipts UPDATE/DELETE rejected (append-only trigger)`; `receipt_verifications UPDATE rejected`; N-12, N-30                                                   |
| **One blocking execution**                  | `executions_one_blocking_per_intent` partial unique index over the six blocking states, **plus** `executions_block_after_success` (R4-03) — the index alone would still allow a `FAILED` row after a `CONFIRMED` settlement                            | `R4-03: no new BUILDING after CONFIRMED`; `R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index)`; N-16, N-17               |
| **Referential integrity across settlement** | Five composite foreign keys + three binding triggers bind execution→decision→intent, leg→quote→RFQ→MM, and forbid rebinding a historical execution (R4-05)                                                                                             | Seven `R4-05:` assertions, all passing; N-21…N-25                                                                                                              |
| **Retention preserves evidence**            | R8 retains any RFQ referenced by a decision, leg or execution; R9 archives before it deletes and refuses to delete an unarchived row; watermarks advance monotonically (R4-01, R4-04)                                                                  | `R4-01: R8 retained the referenced RFQ …`; `R4-04: an unarchived event was deleted` fails under N-20; N-18, N-19, N-20                                         |
| **Quote terms are immutable**               | `quotes_terms_immutable` `BEFORE UPDATE` trigger — the mutable set is exactly `{state, superseded_by, rejection_code, verified_at}` (R4-09). This trigger did **not exist** in revision 3 despite §2.8 claiming it                                     | `R4-09: a VALID quote's expiry cannot be extended`; N-28                                                                                                       |
| **Withdrawn claims cannot return**          | `scripts/check-banned-claims.mjs` — **15** rules over 43 markdown files with a **155**-entry reviewed baseline ratchet, 32 self-test fixtures and a narrow `unless` retraction guard                                                                   | **0 new, 0 stale**; `--self-test` **32/32**; `verify:claims:negtest` **7/7**                                                                                   |
| **Line endings**                            | `.gitattributes` forces `eol=lf` in the index, so a Windows checkout cannot break Linux CI formatting                                                                                                                                                  | `node scripts/check-index-eol.mjs` → 64 files, 0 CRLF; fresh clone → 0 CRLF                                                                                    |
| **Clean-room reproducibility**              | The exact CI sequence is executed against a fresh clone before any claim of "CI-ready"                                                                                                                                                                 | Fresh clone of rev 3 final: `pnpm install --frozen-lockfile` → 0, `pnpm run verify` → 0. Rev 4 working tree: 22/22, 119/119, 31/31, 151/0/0, exit 0            |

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

| ID       | Severity   | Finding                                                                                                                            | Effect on SHROUDX                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01     | Critical   | PREDICT program is **upgradeable**, with different authorities on devnet and mainnet                                               | Config pins an expected ProgramData hash; boot fails on mismatch; receipts record the verification slot. Never claim immutability                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F-02     | High       | **No published audit, no bug bounty**                                                                                              | Treat the AMM as untrusted; never describe it as audited or safe                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| F-03     | High       | **Resolution is manual and authority-only**; no oracle                                                                             | Surface resolver identity and resolution status; never present a payout as "verified" beyond "the chain says so"                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| F-05     | High       | Quoting stored reserves over-promises by **15–80%** → `SlippageExceeded 6007`                                                      | **No exact quote primitive exists** (OQ-1). `@pm-amm/sdk` 0.2.0 ships only `estimateSwapOutput`, typed `number` and documented "client-side, for preview"; the previously cited `marketState()`/`quoteSwap()` helpers **do not exist**. The AMM leg cannot be priced until OQ-1 is closed                                                                                                                                                                                                                                                                                               |
| F-06     | High       | Three official docs contradict each other (e.g. 26 vs 34 instructions)                                                             | Code against the shipped IDL + `.d.ts`; docs are hints                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| F-10     | Medium     | SDK unit asymmetry: `send.*` human **except** `swap`/`redeemPair` (raw)                                                            | Branded `RawAmount`/`HumanAmount` types; bare `number` forbidden at the boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| F-12     | High (env) | Public RPC is flaky and rate-limited here                                                                                          | Authenticated RPC mandatory; bounded retry + circuit breaker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **F-15** | **High**   | `creator_usdc` ATA may not exist → every swap in that market fails with `AccountNotInitialized 3012`, inside a composed settlement | Pre-flight check; typed `MARKET_CREATOR_ATA_MISSING`; v1 refuses the market rather than spending the trader's SOL on a third party's account. **R4-08 widened this:** the swap needs **three** trader ATAs (`user_collateral`, `user_yes`, `user_no`), each constrained `owner == signer.key()`, so a missing YES _or_ NO account fails the same way — and both must be initialized even when one side is unused. Max ATA rent is 3 × 2,039,280 = **6,117,840 lamports**, charged only for ATAs actually missing. **The list is source-inspected, not executed** (E1–E12, OQ-10, TD-19) |

## 3. Threat-model risks and their status

From `04_SECURITY_FINDINGS.md` Part B (`R-01`…`R-12`). Status is honest: most controls are
**designed but not implemented**, because the modules they protect do not exist yet.

| ID   | Risk                                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Backend compromise leaks intent plaintext | **Accepted limitation**, disclosed in `ADR-0006` §2.1/§2.3/§2.4. Mitigated at rest for `intent_secrets` only; derived artifacts are plaintext (OQ-8). **R3-01 correction:** the operator is explicitly _inside_ the trust boundary — ShroudX does not protect information from its own backend operator, and no product surface may claim otherwise. Not removable without TEE/threshold (rejected, ADR-0005)                                                                                                                                                                                                                                                                                                                       |
| R-02 | MM front-runs on the AMM                  | **Designed**: sealed-bid RFQ, no trader identity pre-selection, short quote TTL, min-output bound. Not implemented                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| R-03 | Replayed / duplicated settlement          | **Designed**: `executions_one_blocking_per_intent` (one partial unique index over `BUILDING`/`AWAITING_MM_SIG`/`AWAITING_TRADER_SIG`/`SUBMITTED`/`UNKNOWN`/`CONFIRMED`) plus the `executions_block_after_success` trigger, `UNIQUE(tx_signature)`, intent state machine, `UNIQUE(idempotency_key)`. **The revision-1 control `UNIQUE(quote_id)` was inoperative** — an AMM-only plan has `quote_id IS NULL` and `NULL` never conflicts with `NULL`. **R4-03 found the index alone was insufficient:** it does not block a `FAILED` row appended after a `CONFIRMED` settlement, so a second attempt could exist beside a successful one. The trigger closes that; both are proven (N-16, N-17). Not implemented in application code |
| R-04 | Quote tampering after validation          | **Designed**: canonical bytes + Ed25519, immutable quote terms enforced by the `quotes_terms_immutable` `BEFORE UPDATE` trigger, versioned `SUPERSEDED` history, commitment pinned in the memo. **R4-09 found §2.8 claimed that trigger and it did not exist** — a prose-only guarantee; it is now real and N-28 proves it is load-bearing. The exact fill contract (`ALL_OR_NOTHING` exact size, `PARTIAL_LINEAR` `floor(in×num/den)`, size interval) is now a `CHECK`, so a prorated fill outside the signed terms is refused by the database, not by the router's good behaviour. Not implemented in application code                                                                                                            |
| R-05 | MM never settles after selection          | **Designed**: atomic co-signed tx, co-sign deadline, reputation penalty. A plan is never silently downgraded to an AMM leg — that would be a routing decision, not a fallback, and the router fails closed instead. **R3-05/R3-06 correction:** the earlier wording said the AMM-only _candidate_ "remains available"; it does not. With OQ-1 open no baseline exists, so **no candidate of any kind is generated** (`ADR-0008` §2.1.1). Not implemented                                                                                                                                                                                                                                                                            |
| R-09 | Sensitive data in logs/URLs/analytics     | **Partially in place**: `no-console` lint, `redactConfig()` tested. The allow-list logger and the log/URL tests are not written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| R-12 | Frontend role checks trusted by server    | **Policy recorded**: all authz server-side. Not implemented                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## 4. Cryptographic posture

| Property                         | Status                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Cipher                           | XChaCha20-Poly1305 (192-bit random nonce), AEAD — **selected, not yet implemented**                                                           |
| KDF                              | HKDF-SHA-256, per-intent key from master key — **selected, not yet implemented**                                                              |
| Commitment                       | **Two-level salted SHA-256** (`08_PRIVACY_MODEL.md` §4.3.1 is the single authoritative definition; D-036) — **selected, not yet implemented** |
| Signatures                       | Ed25519 (`@noble/curves`) for MM quotes; wallet `signMessage` for traders — **selected, not yet implemented**                                 |
| Custom cryptography              | **None.** No hand-rolled MAC, no "encryption" that is base64                                                                                  |
| ZK / TEE / FHE / threshold / MPC | **Rejected with stated reasons** (ADR-0005). ZK was rejected as theatre: the server must decrypt to build a transaction the trader signs      |
| Key custody                      | **No custody of user funds or keys.** SHROUDX never holds a private key or seed phrase                                                        |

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

**R4-02 found the fix was specified five different ways, and one of them was unsatisfiable.** The
formula appeared in `08`, `ADR-0006`, `13`, `14` and the receipt docs with different field sets and
different orderings; the `ADR-0006` form covered `in_amount_raw` and `min_out_raw`, which the
retention job **destroys** 90 days after an intent goes terminal — so historical receipt
verification was impossible as written. `08_PRIVACY_MODEL.md` §4.3.1–§4.3.8 is now the one
authoritative definition, with a golden test vector (`R4-02: golden vector reproduces`), and the
construction is **two-level** so the published digest is not a direct function of the amounts:

```
amount_commitment = SHA-256("shroudx.intent.amount.v1" ‖ 0x00 ‖ intent_id ‖ 0x00 ‖ in_amount_raw ‖ 0x00 ‖ min_out_raw)
mm_allowlist_hash = SHA-256("shroudx.intent.mm_allowlist.v1" ‖ 0x00 ‖ join(sorted(mm_ids), ","))
commitment        = SHA-256("shroudx.intent.commitment.v1" ‖ 0x00 ‖ salt[32] ‖ 0x00 ‖ canonical_terms_json)
```

`canonical_terms_json` is exactly eight keys in fixed order — `domain`, `intent_id`, `market_id`,
`outcome`, `side`, `expires_at`, `amount_commitment`, `mm_allowlist_hash` — no whitespace, all
values JSON strings, no Unicode escaping, no trailing newline. The salt is 32 CSPRNG bytes, used
raw, never reused or derived. **All eight components are individually binding** (`R4-02: all 8
preimage components are binding`), and the digest **recomputes from the retained `public_terms`
after the retention job purged the intent mirrors** — which is the property revision 3 did not
have.

**Where the salt lives, and why that is a security property (R3-02).** The salt is in
`intent_commitments`, a table with **no delete path**: no statement in the retention job, no grant to
`shroudx_retention`, and an append-only `reject_mutation()` trigger. Revision 2 put it in
`intent_secrets`, next to the ciphertext the retention job deletes 90 days after an intent goes
terminal — which would have destroyed the salt exactly when a historical receipt needs verifying,
silently and irreversibly. The salt is **never published on-chain** (the memo carries the commitment
digest only) and **never appears in a receipt** (`ADR-0006` §5.1.1).

**Who may read the salt (R4-06 — the claim this replaces).** Revision 3 said the salt "never leaves
the platform" **in the same tree** as `GET /api/v1/intents/:id/commitment`, which returns it to the
owning trader. The slogan is withdrawn (W-020) and replaced by a nine-row reader table (D-037):

| Reader                           | May read the salt? | Mechanism / limit                                                                 |
| -------------------------------- | ------------------ | --------------------------------------------------------------------------------- |
| On-chain observer                | **No**             | Only the digest is in the memo; the salt is never written to any transaction      |
| Public API (unauthenticated)     | **No**             | No route selects `commitment_salt`                                                |
| Market maker (any route)         | **No**             | No MM-facing response includes it; not in the RFQ, quote, or settlement payload   |
| Non-owning authenticated trader  | **No**             | `404`, not `403` — existence is not disclosed                                     |
| Owning trader                    | **Yes**            | `GET /api/v1/intents/:id/commitment`, authenticated                               |
| App service role                 | **Yes**            | Receipt verification only; every read emits `audit_events` `commitment_salt.read` |
| Operator / auditor (break-glass) | **Yes**            | Audited; §7 open question 8                                                       |
| Retention role                   | **No**             | No privilege on `intent_commitments`; asserted by `has_table_privilege`           |
| Receipt / receipt response       | **No**             | Asserted: `R4-02: no receipt row contains the commitment salt`                    |

**The salt is not key material, and its permanence is a residual risk.** Because it can never be
deleted or rotated, a database compromise **plus** a candidate-guess set is a permanent exposure —
accepted in exchange for historical receipt verifiability and recorded as trust assumption **T-17**
and deferral **P2-Q7**. **The reader table above is `T1`** — it describes which routes exist, and no
route exists yet to test. The audit-emission and non-disclosure properties are **specified as tests
18–19 and are not written**; only the database-level refusals are proven.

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
- ❌ **"The AMM is always available" / "the AMM is the guaranteed fallback"** — **false, withdrawn
  (R3-06)**. AMM eligibility has **twelve** prerequisites, canonical at `13_DATABASE_DESIGN.md`
  §2.7.2 (E1–E12), and **E7 — an exact quote primitive — is not satisfied today**. A resolved market,
  an aged-out snapshot, a missing `creator_usdc`/`dao_usdc` ATA, a missing **YES or NO** trader ATA,
  or insufficient trader SOL each make an AMM leg inexecutable independently. The product must never
  promise an AMM fallback for a market that is not executable (`ADR-0008` §2.1, `ADR-0004` §4). **The
  list's completeness is not claimed** — it is source-inspected (`T1`), not executed (R4-08 `Open`,
  OQ-10, OQ-11).
- ❌ **"Every trade is priced against the AMM"** — **false, withdrawn (R3-05)**. True only when a
  baseline exists; no baseline can be computed today. With no baseline there is **no route of any
  kind**, including MM-only, because C2 requires the MM to beat a baseline (`ADR-0008` §2.1.1).
- ❌ **"Size is hidden from market makers"** — **false as stated, withdrawn (R3-01)**. A
  **participating** MM receives the market, direction and **RFQ size**; it cannot price without the
  size. Only non-participating MMs are blind. A participating MM does **not** receive other MMs'
  quote terms, the trader's wallet, or the floor (`ADR-0006` §2.3.1, `08_PRIVACY_MODEL.md` §8.2).
- ❌ **"ShroudX protects your information from ShroudX"** — **false, and forbidden (R3-01)**. The
  operator can read plaintext amounts from RFQ open onward and can read the commitment salt under
  audit. Privacy is from other traders, non-participating MMs and on-chain observers — not from the
  service itself (`ADR-0006` §2.4, `09_TRUST_ASSUMPTIONS.md` §5).
- ❌ **"Your wallet address is never linked to your trade"** — **false, and forbidden (R3-01)**. The
  wallet becomes visible to the backend at intent creation and is public on-chain at broadcast. There
  are exactly three ways it becomes visible and no fourth; they are enumerated in
  `08_PRIVACY_MODEL.md` §8.1.
- ❌ **"Purging your wallet anonymises you"** — **false, and forbidden (R3-04)**. The retention job
  removes the intent→wallet **join** only. `wallet_links.address` keeps the address for the life of
  the account, `owner_user_id` keeps the intent owned, and `auth_nonces.wallet` holds it briefly. The
  account↔wallet link survives (`ADR-0006` §3.2.1).
- ❌ **"The commitment salt is destroyed with your data"** — **false, and forbidden (R3-02)**. It is
  retained permanently by design so historical receipts stay verifiable. It is never published
  on-chain and never returned to a market maker (`ADR-0006` §5.1.1).
- ❌ **"The AMM baseline is independently verifiable on-chain"** — **withdrawn**. A receipt records
  what the platform computed; `amm_baseline_evidence` is NULL in v1 (OQ-7).
- ❌ **"The commitment salt never leaves the platform"** — **false as stated, withdrawn (R4-06,
  W-020)**. The owning trader can retrieve it from `GET /api/v1/intents/:id/commitment`; the app
  service role can read it to verify a receipt. What is true is narrower and is a reader table, not
  a slogan: **never on-chain, never in a receipt, never MM-facing, never public** (D-037).
- ❌ **"Every field in a receipt is readable from the chain"** — **false, withdrawn (R4-07, W-021)**.
  `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` describe what the AMM _would_
  have paid; that counterfactual is in no transaction. Four provenance classes replace the claim
  (D-038), and `baselineIndependentlyVerifiable` stays **`false`**.
- ❌ **"Purging your wallet anonymises you" / "your data is erased"** — **false, withdrawn (R4-10,
  W-022)**. Purging `owner_wallet` removes the intent→wallet **join** only. `owner_user_id` keeps the
  intent owned, `wallet_links.address` holds the address for the life of the account,
  `auth_nonces.wallet` holds it briefly, and `domain_events`/`audit_events` retain it. Backups
  (≤ 35 d), WAL/PITR, replicas, restored backups and uncontrolled analytics snapshots (TD-18) can
  re-disclose the purged field. Five operations are distinguished; only **wallet-field purge** and
  **partial pseudonymisation** are asserted (D-039).
- ❌ **"The trader needs two ATAs (~0.00204 SOL each)"** — **false, withdrawn (R4-08, W-023)**.
  `pm_amm::swap` declares `user_collateral`, `user_yes` **and** `user_no`, each constrained
  `owner == signer.key()`. Three, not two; max 6,117,840 lamports; charged only for ATAs actually
  missing, because the idempotent create is a no-op when the account exists.
- ❌ **"Provably optimal routing"** — **withdrawn**. Optimal over an enumerated candidate set,
  conditional on a _tested_ concavity hypothesis (`ADR-0008` §5.2).
- ❌ "Funds are safe" — no such guarantee exists.

**This list is not decoration.** Each entry is a sentence a reasonable product page would be tempted
to write, and four of them (R3-01 ×2, R3-04, R3-05) were _actually written_ in earlier revisions. The
mutual cross-references — `ADR-0006` §2.3.1/§2.4, `08_PRIVACY_MODEL.md` §8.2, and this section —
exist so that removing one does not remove the prohibition.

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
- [ ] OQ-1 resolved — no AMM leg can be priced without it, and **no route of any kind can be produced** (R3-05)
- [ ] OQ-8 decided — encrypt or explicitly accept plaintext pre-settlement artifacts
- [ ] OQ-9 closed — demonstrate the salted commitment defeats enumeration
- [ ] Transition trigger verified under real concurrency (P2-Q3, blocked on TD-1)
- [ ] **R3-01** — participating-MM disclosure enforced by test 15, and the wallet-visibility moment by test 17 (both specified, neither written)
- [ ] **R3-02** — salt-read audit emission verified by test 19, and salt non-disclosure on-chain by test 18 (both specified, neither written)
- [ ] **R3-04** — `owner_wallet` purge verified by test 21 against the _application_, not only the DDL
- [ ] **R4-06** — the nine-row salt reader table is `T1`; it becomes a control only when a route exists to test. Needs an MM-facing-omits-the-salt test and an `audit_events` emission test
- [ ] **R4-07** — `baselineIndependentlyVerifiable` may be raised from `false` only when `amm_baseline_evidence` is bound to the receipt and a third party can recompute it (OQ-7). Until then the flag stays `false` in every response
- [ ] **R4-08** — the E1–E12 prerequisite list verified by a devnet matrix in which each prerequisite is individually violated (OQ-10, OQ-11, TD-19). **Completeness is not claimed today**
- [ ] **R4-09** — the fill contract is enforced by `CHECK` at the database layer; the API-side authorization test (a prorated fill of an `ALL_OR_NOTHING` quote is refused with `QUOTE_FILL_NOT_AUTHORIZED`) is specified and unwritten
- [ ] **R4-10** — the five-operation distinction is documentation; no test proves the retention job issues only a field purge, or that backups/WAL/replicas are out of scope (TD-18)
- [ ] **Production PostgreSQL verification** — no migration file exists (TD-20); the DDL has only ever run against PGlite (TD-1)

## 7. Open security questions

1. **MM co-signature over a partially-signed transaction.** The MM signs a message whose fee
   payer is the trader. The MM must therefore verify the _entire_ message, not just its own
   instruction — otherwise a malicious builder could include instructions draining the MM. This
   needs an explicit verification routine and a test before ADR-0004 is implemented.
2. **Trader wallet address disclosure at settlement.** The MM learns the counterparty when it
   co-signs. Unavoidable without an escrow program (ADR-0004 §5). Disclosed. **R3-01 sharpened
   this:** there are exactly three ways the wallet becomes visible (backend at intent creation,
   participating MM at co-sign, everyone at broadcast) and no fourth; `08_PRIVACY_MODEL.md` §8.1
   enumerates them so the product cannot describe a fourth, non-existent protection.
3. **Pre-settlement amounts are plaintext at rest** (TD-10, OQ-8). Five tables plus
   `error_detail`. This is the largest gap between the privacy claim and the storage.
4. **The intent commitment was an offline oracle** (ADR-0006 §7.2). Salted in the design; the
   demonstration test is OQ-9 and does not exist yet. **R3-02 added the inverse risk:** the salt is
   now permanent and unrotatable, so a database compromise plus a candidate-guess set is a permanent
   exposure (T-17, P2-Q7).
5. **Master key loss is unrecoverable by design.** Documented; needs an operator runbook.
6. **MM inventory is unverified until plan time** (TD-14, P2-Q6). Nothing prevents an MM from
   over-committing across concurrent RFQs; the affected trades void atomically but latency is lost.
7. **MM-only (C-B) has no program-enforced minimum output** (ADR-0004 §6.4). The trader's
   protection is the signed transfer amount, which depends on the wallet displaying it (OQ-2). If
   it does not, C-B must be disabled or given an on-chain bound (OQ-3).
8. **The salt's read audit is a log, not a control.** Every salt read is supposed to emit an
   `audit_events` row with action `commitment_salt.read`, but nothing yet prevents a read outside the
   audited path — the app role holds the privilege directly. Detection, not prevention
   (`ADR-0006` §5.1.1).
9. **A participating MM receives the RFQ size before it commits to quoting.** This is a structural
   disclosure, not a defect: it is the minimum information needed to price. But it means the RFQ
   size is known to every invited MM even if none quotes, which is a larger disclosure set than
   "the MMs that traded" (`ADR-0006` §2.3.1).
10. **The E1–E12 prerequisite list is source-inspected, not executed (R4-08, OQ-10, OQ-11).** Every
    row was derived from the canonical `swap` IDL and `buildSwap`, not from a settlement. A missed
    prerequisite is invisible until a trade fails for a reason no gate predicted — and because the
    failure happens _inside_ a composed transaction, the trader pays the fee for the failure. The
    ATA rent figure (2,039,280 lamports) is derived from the SPL account size, not observed via
    `getMinimumBalanceForRentExemption` on the target cluster. TD-19; `25_OPEN_QUESTIONS.md`.
11. **The commitment salt's read audit is `T1`, and the reader table is a document (R4-06).** Every
    salt read is _supposed_ to emit an `audit_events` row, and no MM-facing route is _supposed_ to
    select it — but no route exists, so there is nothing to test. The app role holds the privilege
    directly, so a read outside the audited path is possible and only detectable after the fact
    (§7 open question 8). This is the same shape as the withdrawn slogan, one level down: the
    mechanism is named, but it is not yet code.
12. **Backups, WAL/PITR, replicas and analytics snapshots are outside every erasure mechanism
    (R4-10, TD-18).** A wallet-field purge is not erasure, and a copy taken before the purge — or a
    restored backup, or a warehouse export — retains the address. The 35-day backup horizon is a
    policy, not an enforced limit. This is why no document claims anonymisation or complete erasure.
13. **The quote fill contract is enforced by `CHECK` but not by the API (R4-09).** The database
    refuses a prorated fill of an `ALL_OR_NOTHING` quote, an off-by-one rational output, and a size
    outside `[min_fill_in_raw, max_in_raw]`. Nothing yet proves the API returns
    `QUOTE_FILL_NOT_AUTHORIZED` rather than a `500` from the constraint violation, which is a worse
    user experience and leaks the constraint name.
