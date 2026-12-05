# THREAT_MODEL.md — Phase 1

Status: **COMPLETE**
Method: asset inventory → adversary inventory → attack enumeration → control mapping.
Severity = impact × likelihood, assuming a competent, motivated adversary.

---

## 1. Assets

| ID    | Asset                                                        | Confidentiality              | Integrity    | Availability |
| ----- | ------------------------------------------------------------ | ---------------------------- | ------------ | ------------ |
| AS-1  | Trader trading intent (market, outcome, size, limit, expiry) | **Critical** (pre-execution) | High         | —            |
| AS-2  | Trader wallet ↔ intent linkage                               | **Critical**                 | High         | —            |
| AS-3  | Market-maker quote (price, size, before selection)           | **Critical**                 | Critical     | —            |
| AS-4  | MM signing keys / API keys                                   | Critical                     | Critical     | High         |
| AS-5  | User funds (in flight during settlement)                     | —                            | **Critical** | Critical     |
| AS-6  | Settlement transaction integrity (who/what/how much)         | —                            | **Critical** | High         |
| AS-7  | Receipts / audit trail                                       | Medium                       | **Critical** | High         |
| AS-8  | Platform master encryption key                               | Critical                     | Critical     | Critical     |
| AS-9  | Market state used for quoting                                | —                            | **Critical** | High         |
| AS-10 | Operator credentials                                         | Critical                     | Critical     | —            |

## 2. Adversaries

| ID   | Adversary                         | Capability                                                                            | Goal                                                  |
| ---- | --------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| AD-1 | Malicious market maker            | Registered, can submit arbitrary quotes, observes RFQ payloads, can refuse to co-sign | Front-run, poison ranking, harvest intel, free-option |
| AD-2 | Malicious trader                  | Can submit many intents, sign/abandon, replay                                         | Deny service, bait MMs, repudiate                     |
| AD-3 | Passive chain observer / searcher | Reads all transactions, mempool                                                       | Front-run settlement, deanonymise                     |
| AD-4 | Compromised app server            | Full read of DB + memory                                                              | Exfiltrate intents/keys                               |
| AD-5 | Malicious RPC provider            | Controls responses                                                                    | Feed false prices/markets, censor, delay              |
| AD-6 | Insider operator                  | Privileged UI/API access                                                              | Snoop intents, alter config, cover tracks             |
| AD-7 | Network attacker                  | TLS interception                                                                      | Steal keys/credentials                                |
| AD-8 | Sybil MM fleet                    | Many approved identities                                                              | Manipulate ranking/reputation                         |
| AD-9 | Malicious frontend user           | Full control of their browser                                                         | Bypass UI checks, forge requests                      |

## 3. Attack enumeration and controls

### 3.1 Intent confidentiality

| ID    | Attack                                                                   | Control                                                                                                                                                                                                                                                                                                  | Residual                                                                                 |
| ----- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| T-01  | MM learns trader wallet, links to position history, front-runs           | RFQ payload contains **no** wallet and no user id — only market, direction, RFQ size, quote window and a random RFQ id. **The address becomes visible only on-chain at broadcast**, which is unavoidable. A participating MM does learn the RFQ size (it cannot quote otherwise) — disclosed, not hidden | Timing correlation remains (see T-14); size is disclosed to participating MMs            |
| T-01b | **A participating MM uses the RFQ size to trade ahead of the trader**    | The MM knows market, direction and size at RFQ open. It cannot see the trader's **floor**, so it cannot know the worst price the trader will accept; and it must beat the AMM baseline to win. Front-running on size alone is a disclosed residual, not a defended threat                                | **Medium — disclosed.** No mechanism prevents an MM from trading on the size it was told |
| T-02  | DB compromise reveals intents                                            | Intent **terms** are AEAD ciphertext in `intent_secrets`. **Derived artifacts are plaintext from RFQ open onward** (`rfq_sessions`, `quotes`, `routing_decisions`, `executions`) — a DB reader learns size, floor and plan. Master key in env/KMS, not in DB                                             | **High for derived artifacts** — disclosed in `ADR-0006` §2.3; encryption is OQ-8        |
| T-03  | Intent leaks via logs / errors / analytics / URLs                        | Allow-list logger (unknown fields dropped, not passed through); no intent data in query strings; automated leak test greps logs for known plaintext                                                                                                                                                      | Low                                                                                      |
| T-04  | Compromised app server reads plaintext                                   | **Accepted and disclosed.** Server must decrypt to route and build the transaction. Not defended by v1; mitigated by minimising plaintext lifetime, audit logging of every decrypt, and no plaintext beyond the derived tables                                                                           | **High — disclosed in `09_TRUST_ASSUMPTIONS.md` §5**                                     |
| T-05  | Trader identity inferred from on-chain settlement                        | Unavoidable: Solana is public. Once settled, wallet/amount/direction are public.                                                                                                                                                                                                                         | **Fundamental — disclosed**                                                              |
| T-05b | **Trader assumes SHROUDX hides their trade from the operator**           | The product surface states the opposite: the operator holds the master key and can read every term. `08_PRIVACY_MODEL.md` §8.2 lists the forbidden claims, and `06_PRODUCT_REQUIREMENTS.md` §2.1 forbids them in the UI                                                                                  | Low if the disclosure is maintained; **critical if it is dropped**                       |
| T-05c | **Commitment salt published on-chain, restoring the enumeration oracle** | The memo carries the commitment digest only; the salt lives in `intent_commitments` and is never in a receipt, an MM response or a log. Verified by `privacy/commitment-salt-never-published.test.ts` (specified)                                                                                        | Low                                                                                      |

### 3.2 Quote integrity

| ID   | Attack                                                                       | Control                                                                                                                                                                                                                                                                                                                | Residual |
| ---- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| T-06 | MM tampers with a quote after submission                                     | Ed25519 signature over canonical bytes; validated quote row is immutable (DB trigger + domain guard); hash pinned into memo                                                                                                                                                                                            | Low      |
| T-07 | Quote replay across RFQs/intents                                             | Signed payload includes `rfqId`, `intentCommitment`, `nonce`, `cluster`, `expiresAt`; server rejects any mismatch                                                                                                                                                                                                      | Low      |
| T-08 | Duplicate quote submissions to crowd ranking                                 | Unique constraint `(rfq_id, mm_id)`; later submission replaces only while RFQ open, recorded as a new version                                                                                                                                                                                                          | Low      |
| T-09 | MM submits an unfulfillable "free option" quote (great price, never settles) | Inventory declared + verified; co-sign deadline; failure recorded; repeated failure → suspension; ranking penalises fill rate                                                                                                                                                                                          | Medium   |
| T-10 | MM quotes below the AMM baseline to poison ranking                           | Ranking only counts **valid** quotes that beat the baseline; a quote worse than baseline is discarded. **The AMM-only alternative is available only when the baseline is `AVAILABLE` and E1–E12 hold** — when it is not, no route is produced at all, so a bad quote cannot win by default (fail closed, not fallback) | Low      |
| T-11 | Sybil MMs collude to set the clearing price                                  | Ranking is price-based; collusion can only _improve_ the trader's fill or be ignored. Sybils cost inventory. Self-dealing detection on MM↔trader linkage                                                                                                                                                               | Medium   |
| T-12 | Quote selected after expiry                                                  | Server re-validates expiry at selection **and** at settlement build; the on-chain tx carries the quote hash so a stale quote cannot silently settle                                                                                                                                                                    | Low      |

### 3.3 Settlement integrity

| ID   | Attack                                                | Control                                                                                                                                                                                                | Residual                                                  |
| ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| T-13 | Double execution of one intent                        | State machine (`QUOTE_SELECTED → EXECUTING` is atomic via DB row lock); unique index on `executions.quote_id`; on-chain: same blockhash cannot produce two signatures                                  | Low                                                       |
| T-14 | Front-running the settlement transaction              | Settlement is atomic and signed; min-output enforced on-chain by `pm_amm::swap`; the MM leg is a fixed transfer. A front-run can only make the AMM leg fail (slippage), not steal. Quote TTL is short. | Medium — a searcher can cause failure (DoS) but not theft |
| T-15 | Trader repudiates after MM signs                      | MM signs first (no risk: tx invalid without trader sig); trader signature is over the full message; receipt binds both                                                                                 | Low                                                       |
| T-16 | Malicious tx substitution (server swaps destination)  | Trader's wallet displays the transaction; receipt verification independently re-checks recipient/amounts on-chain                                                                                      | Medium — user must review                                 |
| T-17 | MM never co-signs after selection                     | Bounded wait; on timeout the quote is void, intent returns to `QUOTE_SELECTED` with the next-best candidate, MM penalised                                                                              | Medium                                                    |
| T-18 | Confirmation timeout → false "failed" while tx landed | Never report failure before reconciliation: poll the signature to `lastValidBlockHeight`; outcome is `CONFIRMED` / `EXPIRED` / `UNKNOWN` (explicit)                                                    | Low                                                       |
| T-19 | Wrong AMM program / fake market passed to the builder | Program id, market PDA derivation, mints and decimals validated against config before building; `Market` account owner checked                                                                         | Low                                                       |

### 3.4 Authentication & authorization

| ID   | Attack                                          | Control                                                                                                                   | Residual |
| ---- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------- |
| T-20 | Wallet-signature replay across sessions/domains | Signed message includes `domain`, `cluster`, `nonce`, `issuedAt`, `expiresAt`; nonce single-use, server-stored, TTL 5 min | Low      |
| T-21 | Forged MM request                               | MM API key (hashed at rest) + per-request Ed25519 signature over body + timestamp window                                  | Low      |
| T-22 | Privilege escalation via UI                     | All role checks server-side; UI checks cosmetic; tests assert 403 on every admin route for a non-admin token              | Low      |
| T-23 | Session theft                                   | HttpOnly, Secure, SameSite=Lax cookie; short TTL; rotation on privilege change                                            | Medium   |

### 3.5 Availability

| ID   | Attack                      | Control                                                                                                                              |
| ---- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| T-24 | RFQ flooding by one wallet  | Per-wallet intent quota, per-IP rate limit, proof-of-work-free but wallet-age/balance gated in production config                     |
| T-25 | MM request flooding         | Per-MM rate budget; 429 with `Retry-After`                                                                                           |
| T-26 | RPC outage / rate limit     | Circuit breaker, bounded retry with jitter, cached market reads with explicit staleness, degraded banner; **never** silent mock data |
| T-27 | Expensive unbounded queries | Pagination mandatory; `getProgramAccounts` never called unbounded (8,070 devnet markets observed)                                    |

### 3.6 Data & operations

| ID   | Attack                                    | Control                                                                                                                               |
| ---- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| T-28 | Insider reads intents                     | Every admin read of a confidential row writes an audit event; least privilege; separate operator role                                 |
| T-29 | Key compromise (MM or platform)           | MM keys revocable per key id; platform key versioned + rotation runbook; old ciphertexts stay decryptable                             |
| T-30 | Secret in repo or client bundle           | Secret scanning in CI; `NEXT_PUBLIC_*` allow-list; build fails if a server secret name appears in the client bundle                   |
| T-31 | Dependency compromise                     | Lockfile, `--frozen-lockfile`, audit gate, no postinstall scripts                                                                     |
| T-32 | Malicious RPC returns forged market state | Cross-check: program id + account owner + PDA derivation + dataSize; optional dual-RPC agreement check for settlement-critical quotes |

## 4. Accepted risks (not defended in v1)

1. **T-04** — a fully compromised application server can read intent plaintext in memory.
2. **T-05** — post-settlement on-chain data is public; SHROUDX does not anonymise.
3. **T-14** — a searcher can force settlement failure via slippage (griefing), not theft.
4. **Platform (F-01/F-03)** — the pm-AMM program is upgradeable by a third party and market
   resolution is a single authority. SHROUDX discloses, monitors, and cannot fix this.
5. **TD-3** — MM inventory is not escrowed on-chain; an MM can walk away (penalised off-chain).

## 5. Threat-model maintenance

Reviewed on: any new external integration, any schema change touching AS-1..AS-6, any change
to the settlement transaction builder, and before any mainnet deployment.
