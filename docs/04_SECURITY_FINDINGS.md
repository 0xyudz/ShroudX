# SECURITY_FINDINGS.md — Phase 0

Status: **COMPLETE**
Classification: Critical / High / Medium / Low.
Items `F-01`…`F-15` are **findings from the audit** (external platform + environment).
Items `R-01`…`R-12` are **risks the product will introduce** and must be designed against.

---

## Part A — Findings in the existing system

### F-01 — CRITICAL — Settlement program is upgradeable by a third party, with divergent authorities

Evidence (direct RPC, 2026-12-05):

| Cluster      | ProgramData                                    | Upgrade authority                              |
| ------------ | ---------------------------------------------- | ---------------------------------------------- |
| devnet       | `4wBVEijk6s6F9NuYmTRxbMWPfAaFXRsNq54haAf88piF` | `ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y` |
| mainnet-beta | (same ID)                                      | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7` |

> **R5-DOC-01 correction (Revision 5).** The previous values were fixtures, not chain reads:
> `7xBof5AD…` is `const W1` in `scripts/validate-schema.mjs`, and `5EUssB3b…` was never observed on
> chain. Re-read directly from both clusters' `ProgramData` on 2026-12-06. See
> `00_REPOSITORY_AUDIT.md` §5 and `33_REVISION_5_REPORT.md`.

Impact: the same program ID does **not** imply identical bytecode across clusters. Pricing,
fee accounts, or account layouts can change under SHROUDX without a version bump.

Required treatment:

1. Config pins the expected **ProgramData hash** per cluster; boot fails if it differs.
2. A monitor alerts on any change to `ProgramData` or its authority.
3. Every receipt records the slot at which the program was last verified.
4. **Never** state or imply that settlement code is immutable.

### F-02 — HIGH — No published audit; no bug bounty

`SECURITY.md` states: _"No formal bug bounty program exists at this time."_ No audit report
is linked from the repository. SHROUDX must not describe the AMM as audited or safe.

### F-03 — HIGH — Resolution is manual and authority-only; there is no oracle

The market creator decides the outcome after expiry. A trader's payout therefore depends on
a single key holder. SHROUDX must display resolver identity, resolution status and the
authority's historical resolution behaviour, and must never present a resolved payout as
"verified" beyond "the chain says so".

### F-04 — HIGH — No on-chain swap events

The program emits one event (`LZeroSuggestion`). Trade history must be reconstructed by
parsing transactions. Consequence: SHROUDX cannot rely on program logs for accounting; the
signature recorded at settlement is the primary key, and the chain is the authority.

### F-05 — HIGH — Quoting stored reserves over-promises output

Stored reserves are as of `lastAccrualTs`; `L_eff` decays. Quoting stored reserves
over-promises by 15–80% on an idle market and fails with `SlippageExceeded (6007)`.
Note: the **official quickstart** (`examples/quickstart-devnet/index.cjs`) itself quotes
against unrescaled reserves — copying it verbatim would ship this bug.

**Revision 3 correction (R3-05).** The mitigation here previously read "SHROUDX uses only the
vendored `marketState()`/`quoteSwap()` helpers, with a golden test." **No such helper exists in
`@pm-amm/sdk` 0.2.0** (`05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3.1). F-05 is therefore
**open and unimplemented**, not mitigated: SHROUDX must rescale reserves to `now` itself, and the
exact-quote primitive that would do it is OQ-1. This finding is _more_ dangerous than recorded,
because the design's mandatory AMM baseline (ADR-0008 C1) depends on the very computation that
does not exist.

### F-06 — HIGH — Documentation is internally inconsistent (3 conflicting signatures)

Three official sources disagree on the same call. Example — `swap`:

| Source                    | Signature                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `llms.txt`                | `send.swap(market, direction, amountInMicro, minOutputMicro)`                      |
| `doc/api-reference.md` §5 | `send.swap({ market, direction, amountIn, minOutput? })`                           |
| shipped `dist/index.d.ts` | `swap(market: PublicKey, direction: SwapDirection, amountInMicro, minOutputMicro)` |

Also: `doc/api-reference.md` says **26** instructions; the shipped IDL has **34**;
`CreateMarketInput` is documented with `endTs` in one place and `durationSecs` in another
(types say `durationSecs`). **Resolution: the shipped IDL and `.d.ts` are the contract.
Docs are hints.** Recorded in `05_…` §1.

### F-07 — MEDIUM — `@solana/web3.js` `latest` is v3 and breaks the SDK

See `03_DEPENDENCY_AUDIT.md` §1.1. Mitigated by an exact pin and a CI assertion.

### F-08 — MEDIUM — SDK ESM build fails under raw Node

`@anchor-lang/core` is CJS; importing the SDK's ESM build under raw Node fails on the named
`BN` import. Backend must use the CJS build or a bundler. Verified by a boot-time smoke test.

### F-09 — MEDIUM — Mainnet has only 18 markets; devnet has 8,070 mostly-expired accounts

Listing must filter and page; "fetch all markets" is both wrong (expired test data) and
expensive (rate limits).

### F-10 — MEDIUM — Unit asymmetry in the SDK (`human` vs `raw` 6-dp)

`send.*` is human **except** `send.swap`/`send.redeemPair` (raw). Mixing them is a
1000×/1e6× fund-loss bug. Mitigated by branded `RawAmount`/`HumanAmount` types and a lint
rule forbidding bare `number` at the integration boundary.

### F-11 — MEDIUM — `ix.swap` requires both YES and NO ATAs in every direction

Omitting them yields `AccountNotInitialized (3012)`. Settlement transaction must prepend two
idempotent ATA instructions.

### F-12 — HIGH (environment) — Public RPC egress is flaky and rate-limited here

Observed `UND_ERR_CONNECT_TIMEOUT` / `EAI_AGAIN` intermittently, plus documented 429s.
A configurable authenticated RPC is mandatory; every RPC call needs bounded retry with
exponential backoff and a circuit breaker.

### F-13 — LOW — SDK is v0.2.0, 5 stars, single maintainer

Bus factor and churn risk. Mitigated by wrapping the SDK in exactly one adapter module.

### F-14 — MEDIUM — Reproducible-build provenance is unverifiable

The devnet program was last deployed at slot 511,269,300 and mainnet at 457,158,853, but the
repository publishes no verifiable-build instructions tying a commit to deployed bytecode.
SHROUDX records the ProgramData hash it observed; it cannot prove that hash corresponds to a
reviewed commit. Disclosed in `09_TRUST_ASSUMPTIONS.md`.

### F-15 — HIGH — `creator_usdc` ATA may not exist, failing every swap in that market

Discovered during ADR-0004 verification (2026-12-05), by reading the shipped Rust struct and
building a live swap instruction.

`pm_amm::swap` takes `creator_usdc: Option<Box<Account<TokenAccount>>>` — it is optional **in
the IDL**, but the shipped SDK builder (`buildSwap` in `@pm-amm/sdk` 0.2.0) always supplies
`Some`, deriving `creator_usdc = getAssociatedTokenAddress(collateralMint, market.authority)`:

```js
const creatorUsdc = authority.equals(p.signer)
  ? null
  : await getAssociatedTokenAddress(collateralMint, authority, true);
```

That ATA is only `null` when the **swapper is the creator**. For every other trader, the builder
passes an account that may never have been created on-chain. In that case the program fails
with `AccountNotInitialized (3012)` — and the failure happens _inside_ a composed settlement
transaction, so the MM leg and the trader's payment revert with it.

Verified against a live devnet market: the creator ATA exists for some markets and not others
(`packages/predict-adapter/evidence/evidence-two-signer.mts` probes up to 40 live markets and reports
`market creator ATA ok: true|false`).

Impact: a trader can build a syntactically valid settlement that is guaranteed to fail. Worse,
the failure is not attributable to the trader, so it would be misreported as an MM or router
fault.

Required treatment:

1. **Pre-flight check** before building any plan containing an AMM leg: assert
   `getAccountInfo(ATA(collateralMint, market.authority, true)) != null`.
2. If missing, either (a) prepend an idempotent ATA-creation instruction paying for the
   creator's account from the trader's wallet (cost: ~0.002 SOL rent, must be disclosed in the
   quote), or (b) refuse the market with a typed `MARKET_CREATOR_ATA_MISSING` error.
   **v1 chooses (b)** — silently spending a trader's SOL to create a third party's token account
   is a cost the trader did not authorise.
3. The typed error must be surfaced in the UI as a market-level condition, not a trade failure.
4. Covered by an integration test that asserts the typed error on a market with no creator ATA.

---

## Part B — Risks the product introduces (must be designed against)

| ID   | Risk                                                              | Severity | Primary control                                                                                                                                                       |
| ---- | ----------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | Backend compromise leaks trading intent plaintext                 | Critical | AEAD with per-intent keys; KMS-held master key; plaintext never persisted; decrypt only in the settlement request scope                                               |
| R-02 | Market maker sees intent before quoting and front-runs on the AMM | High     | Sealed-bid RFQ: MM receives only the fields required to quote; no trader identity; AMM front-running limited by min-output + short quote TTL; residual risk disclosed |
| R-03 | Replayed / duplicated settlement                                  | Critical | `executions` unique constraint on `quote_id` + intent state machine + on-chain signature uniqueness; idempotency keys on every mutating route                         |
| R-04 | Quote tampering after signature validation                        | High     | Canonical serialization + Ed25519 signature over the exact bytes; quote row immutable after `VALIDATED`; hash pinned into the settlement memo                         |
| R-05 | Malicious MM never settles after being selected                   | High     | Selection only from MMs with confirmed inventory; atomic two-signer transaction; failure recorded against reputation; operator suspension                             |
| R-06 | Trader repudiates a signed settlement                             | Medium   | Trader signature is over the full settlement message; receipt binds both signatures + tx signature                                                                    |
| R-07 | Sybil MMs manipulating quote ranking                              | Medium   | Ranking is deterministic on price; MM identity gated by operator approval + staked inventory; self-dealing detection                                                  |
| R-08 | Denial of service via RFQ flooding                                | Medium   | Per-wallet and per-MM rate limits, RFQ quotas, expiry, backpressure                                                                                                   |
| R-09 | Sensitive data in logs/URLs/analytics                             | High     | Structured logger with an allow-list of fields; PII/intent fields never logged; redaction test                                                                        |
| R-10 | Insider access to intent data                                     | High     | Server-side role checks, audit trail on every admin read of sensitive rows, least privilege                                                                           |
| R-11 | Wallet-signature replay across sessions                           | High     | Domain-separated signed messages including nonce, domain, expiry, chain id                                                                                            |
| R-12 | Frontend role checks trusted by server                            | Critical | Every authorization decision enforced server-side; UI checks are cosmetic only                                                                                        |

---

## Part C — Security work required before any mainnet use

- [ ] Threat model signed off (`06_THREAT_MODEL.md`)
- [ ] Replay / duplicate-settlement test suite green
- [ ] Crypto review of the AEAD + commitment format (`07_PRIVACY_MODEL.md`)
- [ ] Secrets management review (no secret in repo, logs, or client bundle)
- [ ] Dependency audit clean at `high`
- [ ] RPC trust review (response validation, not blind trust)
- [ ] Incident response plan (`20_OPERATIONS.md`)
- [ ] Explicit deployment approval; devnet-only until then
