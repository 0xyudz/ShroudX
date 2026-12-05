# ADR-0006 (REVISED) — Partial plaintext on intents: `outcome`/`side` are stored, amounts are not

**Status:** Accepted as an initial architectural constraint (documented limitation).
**Date:** 2026-12-05
**Companion:** `08_PRIVACY_MODEL.md` — this ADR is the decision; that document is the
disclosure surface.

---

## 1. Context

`08_PRIVACY_MODEL.md` §2 classifies the outcome (YES/NO) as CONFIDENTIAL. The database schema
(`13_DATABASE_DESIGN.md` §2.3) nevertheless stores `outcome` and `side` in plaintext.

That is an inconsistency unless it is deliberate and explained. It is deliberate — and the
review requirement is that the limitation be stated precisely, not softened.

## 2. Why

1. **Market-maker selection** requires knowing the outcome to decide which MMs support it.
   Encrypting it would force decrypting every open intent on every RFQ fan-out.
2. **User-facing listing** ("your open intents") must be cheap and paginated.
3. **The exploitable field is size, not direction.** A market maker who learns "someone wants
   YES" learns almost nothing; a market maker who learns "someone wants 500,000 USDC of YES
   with a 4.9 USDC floor" learns everything. Amount and limit stay encrypted.

## 3. Decision

Store `outcome`, `side`, `market_id`, `expires_at` in plaintext. Encrypt `amount_raw`,
`min_out_raw`, `slippage_bps`, and the MM allow-list inside the AEAD envelope
(`08_PRIVACY_MODEL.md` §4.2).

## 4. Required disclosures (the nine items under review)

Each item below is a claim about what an observer can and cannot learn. None of them is an
anonymity claim.

### 4.1 What the backend can see

The backend sees **everything in plaintext at the moment it builds a settlement**, because it
must decrypt the intent to construct a transaction the trader signs. Specifically:

| Data                                         | Visible to backend                                  | Lifetime                                                                     |
| -------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------- |
| Wallet address, session identity             | **yes**, always                                     | for the life of the account                                                  |
| `market_id`, `outcome`, `side`, `expires_at` | **yes**, stored plaintext                           | retained per §4.9                                                            |
| `amount_raw`, `min_out_raw`, `slippage_bps`  | **yes, decrypted in memory** during RFQ + execution | **never persisted in plaintext**; process memory only, for the request scope |
| MM allow-list                                | yes, decrypted                                      | request scope                                                                |
| All MM quotes and the routing decision       | yes                                                 | retained as audit data                                                       |

**This is the central limitation.** SHROUDX is not a trusted-hardware or threshold system: the
application server is inside the trust boundary (`09_TRUST_ASSUMPTIONS.md`). A compromised
backend, or a malicious operator, can read any intent. No marketing may claim otherwise. The
mitigations (§4.6–§4.8) reduce _accidental_ and _at-rest_ exposure; they do not remove this.

### 4.2 What participating market makers can see

A participating MM is any MM the RFQ was broadcast to. It receives the **minimized RFQ view**:

| Field                          | Sent to participating MM                                                       |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `market_id`                    | yes (it must price a specific market)                                          |
| `outcome`, `side`              | yes — required to quote a direction                                            |
| Input amount                   | **yes**, as the RFQ size, because it must price that size                      |
| `min_out_raw` (trader's floor) | **no** — never                                                                 |
| `slippage_bps`                 | **no** — never                                                                 |
| Trader wallet address          | **no** — not before selection; the MM learns it at settlement when it co-signs |
| Trader identity / email        | **no**                                                                         |
| Other MMs' quotes              | **no**                                                                         |
| Intent commitment              | yes (binds its quote to the intent)                                            |

So a participating MM learns: _market, direction, size_. It does **not** learn the trader's
floor, and it does not learn who the trader is until it co-signs a settlement transaction — at
which point the counterparty is unavoidably visible.

### 4.3 What non-participating market makers can see

**Nothing.** An MM that was not selected for the RFQ receives no payload at all. It cannot
enumerate open intents, cannot query them, and cannot infer them from the API (all intent
endpoints are scoped to the owning trader or to MMs explicitly included in that RFQ). The
`cross-mm-isolation` test asserts a 403 on direct quote/RFQ access by a non-participant.

Residual inference risk: an MM that participates in _many_ markets can observe that an RFQ
appeared in a given market at a given time. It learns _that flow exists_, not who or how much
beyond the RFQ size. Timing correlation is discussed in §4.6.

### 4.4 What is publicly visible on-chain

After settlement, Solana's ledger is public and permanent. Anyone can read:

- the trader's wallet address (fee payer and signer);
- the market account, the YES/NO mints and the vault;
- the `pm_amm::swap` amounts, **in raw base units**, and the direction;
- every SPL transfer amount, including the MM leg and the trader→MM payment;
- the MM's wallet address (it signs);
- the memo, which contains the **intent commitment and RFQ id** — not the terms.

Therefore, **after settlement the trade is fully public**: market, direction, size, price,
counterparties and timing. SHROUDX provides **no post-trade anonymity and no on-chain
confidentiality**. The commitment adds binding and auditability, not secrecy.

Before settlement, the on-chain footprint is limited to ordinary wallet activity (ATA creation
if the trader has not traded that market before), which is indistinguishable from routine use.

### 4.5 Plaintext lifetime

| Stage               | Form                                                                | Where                             |
| ------------------- | ------------------------------------------------------------------- | --------------------------------- |
| Intent submitted    | ciphertext at rest                                                  | DB (`trading_intents.ciphertext`) |
| RFQ open / quoting  | decrypted in memory per request                                     | API process                       |
| Settlement build    | decrypted in memory                                                 | API process                       |
| Execution submitted | **plan stored as JSON** (`executions.plan_json`) — contains amounts | DB                                |
| Confirmed           | receipt amounts (public anyway)                                     | DB + chain                        |

Two honest caveats:

1. **`executions.plan_json` contains amounts in plaintext.** This is unavoidable: the plan must
   be reproducible and auditable after the fact, and its contents are public on-chain once
   settled. It is therefore classified INTERNAL rather than CONFIDENTIAL, and it is written only
   _after_ a plan is chosen — i.e. after the confidentiality window that matters has closed.
2. **Plaintext exists in process memory** for the duration of a request. No swap, no core dump
   to disk; crash handlers must not serialize request bodies (§4.7).

### 4.6 Key management and rotation

| Key                                                         | Custody                                                                                    | Rotation                                                                                                            | Failure mode                                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Platform master key (`SHROUDX_MASTER_KEY_BASE64`, 32 bytes) | Operator env / KMS. **Never** in DB, repo, logs, or client bundle                          | Versioned via `key_version`; rotate quarterly; **old versions retained** so historical ciphertext stays decryptable | Loss = intents unrecoverable (documented, `13_DATABASE_DESIGN.md` §5). Settlement and receipts unaffected — they hold no secrets |
| Per-intent key                                              | **Never stored.** Derived: `HKDF-SHA256(master, salt=intent_id, info="shroudx/intent/v1")` | Follows master key                                                                                                  | AAD binds ciphertext to `intent_id` + `key_version`, so a ciphertext cannot be transplanted to another row                       |
| MM signing key (Ed25519)                                    | MM side                                                                                    | MM-rotatable; old public keys retained to verify historical quotes                                                  | Compromise = forged quotes only; cannot move funds                                                                               |
| MM API key                                                  | SHA-256 hash only                                                                          | Revocable                                                                                                           | Compromise = API access, not fund movement                                                                                       |
| Session secret (`SHROUDX_SESSION_SECRET_BASE64`)            | Operator env                                                                               | Rotatable; must differ from master key (enforced at boot)                                                           | Compromise = session forgery                                                                                                     |
| Trader wallet key                                           | **User's wallet**                                                                          | n/a                                                                                                                 | SHROUDX never holds it. There is no custody                                                                                      |

Rotation procedure: add the new key under a new `key_version`, keep the old version available
for decryption, re-encrypt lazily on next write, and retire the old version only after the
retention window in §4.9 has elapsed. `key-rotation.test.ts` asserts v1 ciphertext remains
decryptable after rotating to v2.

### 4.7 Logging and analytics leakage prevention

| Control                                            | Mechanism                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| No `console.*` in server code                      | ESLint `no-console: error` (enforced; verified in CI)                                                              |
| Structured, allow-listed logging                   | The logger accepts only declared fields; unknown fields are dropped, not passed through                            |
| `redactConfig()` is the only loggable config shape | Secrets become `[redacted]`; RPC URLs are stripped of credentials and query params (tested)                        |
| Request bodies never logged                        | Error handlers serialize typed error codes, never the input                                                        |
| No intent data in URLs                             | All intent endpoints are `POST` with a body, so amounts cannot leak via proxies, referrers, or browser history     |
| Analytics are aggregate                            | Event payloads carry hashed ids, no amounts, no outcome+size pairs                                                 |
| CI secret scan                                     | `scripts/scan-secrets.mjs` fails the build on key material or literal credentials; verified with negative controls |
| Tests                                              | `privacy/intent-not-in-logs.test.ts`, `privacy/intent-not-in-url.test.ts`                                          |

### 4.8 Database and backup protection

| Surface                          | Protection                                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Confidential columns             | XChaCha20-Poly1305 ciphertext + 24-byte nonce + `key_version`. Amounts are **not** queryable, which is the point                                                    |
| Plaintext mirror columns         | `outcome`, `side`, `market_id`, `expires_at` — disclosed in §4.1; not encrypted                                                                                     |
| Transport                        | TLS to Postgres required in production                                                                                                                              |
| At-rest (production)             | Managed Postgres volume encryption (operator responsibility, documented in `20_OPERATIONS.md`)                                                                      |
| Backups                          | Encrypted at rest with the same key policy; **a backup is as sensitive as the database**. Restores must not be attached to lower-trust environments without the key |
| Access control                   | Least privilege; application role has no `UPDATE`/`DELETE` on append-only tables (`domain_events`, `audit_events`, `receipts`)                                      |
| Operator reads of sensitive rows | Audited in `audit_events` (R-10)                                                                                                                                    |
| Local dev                        | PGlite on disk (ADR-0003); the same "encrypted columns only" rule applies — dev databases contain no plaintext amounts either                                       |

**Honest limitation:** encryption at rest protects against disk/backup theft, not against a
compromised application server, which holds the key and the plaintext (§4.1).

### 4.9 Data deletion and retention

| Data                                               | Retention                                                                                                                                                                                | Deletion                                                                                                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `trading_intents` (ciphertext + plaintext mirrors) | Until intent is terminal (`SETTLED`/`CANCELLED`/`EXPIRED`/`FAILED`/`REJECTED`) **+ 90 days**, then the ciphertext and mirrors are purged; the commitment and event rows remain for audit | Trader-initiated deletion on non-terminal intents is allowed and immediately purges the ciphertext. Terminal intents are purged on the schedule |
| `executions.plan_json`                             | Retained: it is the audit trail for a real on-chain transaction                                                                                                                          | Not deletable — deleting it would destroy the ability to explain a settlement. Contains only data that is public on-chain                       |
| `receipts`                                         | **Permanent, append-only.** All fields are public chain data                                                                                                                             | Never deleted                                                                                                                                   |
| `domain_events` / `audit_events`                   | 1 year (audit), then archived                                                                                                                                                            | Append-only; no in-place deletion                                                                                                               |
| `auth_nonces`                                      | Purged shortly after `expires_at`                                                                                                                                                        | Scheduled purge                                                                                                                                 |
| Session data                                       | `SHROUDX_SESSION_TTL_SECONDS` (default 30 min)                                                                                                                                           | Expiry                                                                                                                                          |
| Wallet links                                       | Until the user deletes the account                                                                                                                                                       | Cascade on user deletion                                                                                                                        |

Deletion is a **hard delete of ciphertext**, not a soft flag: after the retention window, the
amounts are unrecoverable even by SHROUDX, because the row no longer exists. Backups age out on
the managed-Postgres backup schedule (documented in `20_OPERATIONS.md`), so a deleted intent may
persist in a backup until that backup expires — stated plainly rather than claimed as instant
erasure.

## 5. Consequences

- **Disclosed:** `08_PRIVACY_MODEL.md` must be read as _"the terms that matter are encrypted at
  rest and withheld from market makers; the direction, market and timing are not"_. The product
  must not claim the direction is hidden from the database.
- Database-level attackers (T-02) learn: which market, which side, when. **Not how much.**
- A participating MM learns market, direction and size — never the trader's floor or identity
  before settlement.
- After settlement everything is public; the commitment binds, it does not hide.
- If a future requirement demands direction confidentiality, the fix is a dedicated
  `intent_secrets` table with a separate key scope plus a server-side matchmaking cache —
  recorded as a **v2 item**, not silently deferred.
- User-facing copy must say: _"we encrypt your size and your limit price; the market and side
  are stored so we can route your trade. Once settled, the trade is public on Solana."_
