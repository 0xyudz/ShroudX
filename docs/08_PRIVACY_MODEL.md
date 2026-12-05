# PRIVACY_MODEL.md — Phase 1 (REVISED 2)

Status: **REVISED — NOT APPROVED.** Reflects the architecture-review findings.
This document defines exactly what SHROUDX hides, from whom, for how long, and what it
**cannot** hide. Every claim here is falsifiable and has a corresponding test in the
security test suite. If a claim is not in this document, the product must not make it.

**Revision 2 corrections** (required by `ADR-0006` §9, which is the decision; this document is the
disclosure surface):

| #   | Correction                                                                                                                                                 | Where    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | `min_out_raw` removed from the MM quote payload — the MM never receives it, so it cannot sign it                                                           | §4.4     |
| 2   | Commitment must be **salted**; the unsalted hash was a key-independent offline oracle                                                                      | §4.3     |
| 3   | The guarantee statement is replaced with `ADR-0006` §2.1 verbatim — the old one claimed fields were "never written" anywhere, which the schema contradicts | §8       |
| 4   | The database leakage row claimed the whole database was AEAD-protected; only `intent_secrets` is                                                           | §7, §7.1 |

---

## 1. Data classification

| Class            | Definition                                    | Storage                                                                   | Logs               | Analytics      | To market makers              |
| ---------------- | --------------------------------------------- | ------------------------------------------------------------------------- | ------------------ | -------------- | ----------------------------- |
| **PUBLIC**       | Derivable from chain or intended for everyone | plaintext                                                                 | allowed            | allowed        | yes                           |
| **INTERNAL**     | Operational, no personal meaning              | plaintext                                                                 | allowed (ids only) | aggregate only | no                            |
| **CONFIDENTIAL** | Reveals trading intent or identity            | **AEAD ciphertext in `intent_secrets` only**; derived artifacts plaintext | **never**          | **never**      | only the minimized projection |
| **SECRET**       | Keys and credentials                          | never in app tables                                                       | **never**          | **never**      | no                            |

> The CONFIDENTIAL storage cell is the correction that matters. "AEAD ciphertext + explicit
> accessor" was true of one table and false of the rest: `rfq_sessions`, `quotes`,
> `routing_decisions` and `executions` persist derived amounts in plaintext from RFQ open onward
> (`ADR-0006` §3, §7.1 below). Encrypting them is OQ-8, not an assumption.

## 2. Field-by-field guarantee

Read this table together with `ADR-0006` §3, which is the authoritative per-field inventory. In
short: the **amount and limit** are encrypted **in the intent row**; from RFQ open onward they
exist in plaintext in derived tables; the **market, outcome, side and expiry** are stored in
plaintext so the trade can be routed; after settlement everything is public.

| Field                        | Class                    | Who may read it                       | When                                       | Guarantee                                                                                                                                              |
| ---------------------------- | ------------------------ | ------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Market id                    | PUBLIC                   | everyone                              | immediately                                | none (chain data)                                                                                                                                      |
| Outcome (YES/NO)             | **INTERNAL (plaintext)** | trader, server, **participating** MMs | RFQ broadcast reveals it to _eligible_ MMs | Hidden from non-participating MMs and the public pre-trade; **stored plaintext** (ADR-0006)                                                            |
| Side (buy/sell)              | **INTERNAL (plaintext)** | trader, server, participating MMs     | RFQ open                                   | Stored plaintext (ADR-0006)                                                                                                                            |
| Input amount                 | **CONFIDENTIAL**         | trader, server, participating MMs     | at RFQ open                                | **Encrypted in `intent_secrets`**; plaintext in `quotes`/`rfq_sessions`/`routing_decisions`/`executions` from RFQ open; never public before settlement |
| Minimum output / limit price | **CONFIDENTIAL**         | trader, server only                   | never sent to MMs                          | MMs quote a price; they never see the trader's floor                                                                                                   |
| Slippage tolerance           | **CONFIDENTIAL**         | trader, server                        | never sent to MMs                          | Encrypted inside the intent envelope only                                                                                                              |
| Intent expiry                | **INTERNAL (plaintext)** | trader, server, MMs (as RFQ deadline) | at RFQ open                                | MMs see the _RFQ_ deadline, not the intent's private expiry                                                                                            |
| Trader wallet address        | **CONFIDENTIAL**         | trader, server                        | **never to MMs before selection**          | MMs learn it at settlement, when they co-sign — unavoidable and disclosed                                                                              |
| Trader identity / email      | **CONFIDENTIAL**         | trader, operator                      | —                                          | never                                                                                                                                                  |
| MM identity                  | PUBLIC (after selection) | everyone                              | at settlement                              | Public by design — receipts name the MM                                                                                                                |
| Competing MM quotes          | **CONFIDENTIAL**         | that MM, server                       | until selection                            | No MM ever sees another MM's quote                                                                                                                     |
| MM quote price/size          | **CONFIDENTIAL**         | that MM, server                       | until selection                            | Winner's terms become public in the receipt                                                                                                            |
| Settlement tx signature      | PUBLIC                   | everyone                              | at confirmation                            | —                                                                                                                                                      |
| Receipt                      | PUBLIC                   | everyone                              | after settlement                           | Contains no pre-trade confidential fields                                                                                                              |

**Disclosure (`ADR-0006` §2.3):** the backend decrypts every intent in order to build the
settlement transaction, so the operator can read all intent terms. SHROUDX is not a
trusted-hardware or threshold system; the application server is inside the trust boundary
(`09_TRUST_ASSUMPTIONS.md`). No claim of confidentiality against the operator is made. A
**database reader** (backup theft, replica access, over-broad read grants) also learns size, floor
and settlement plan from the plaintext derived tables.

## 3. What is hidden, from whom, for how long

```
                    trader        server        eligible MMs     other MMs      public
intent exists       yes           yes           no               no             no
RFQ open            yes           yes           terms only       no             no
quote submitted     no*           yes           own quote only   no             no
quote selected      yes           yes           winning terms    no             no
executing           yes           yes           full tx          no             no
settled             yes           yes           full tx          tx visible     everything
```

`*` the trader sees the ranked result, not individual losing quotes' identities.

**The confidentiality window is therefore: intent creation → settlement.** After settlement,
Solana's public ledger reveals the wallet, market, direction, size and price. **SHROUDX does
not and cannot provide post-trade anonymity.** Any marketing that implies otherwise is a
lie and is forbidden by `PRODUCT_REQUIREMENTS.md` §2.1.

## 4. Cryptographic construction (v1)

### 4.1 Primitives — chosen, not invented

| Purpose                       | Primitive                                                 | Library          | Rationale                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Confidential field encryption | **XChaCha20-Poly1305** (AEAD)                             | `@noble/ciphers` | 192-bit random nonce → no nonce-reuse risk from a counter; authenticated; constant-time; runs in browser and Node from one implementation |
| Key derivation                | **HKDF-SHA-256**                                          | `@noble/hashes`  | Standard KDF; separates per-intent keys from the master key                                                                               |
| Commitment                    | **SHA-256** over canonical JSON **+ 32-byte random salt** | `@noble/hashes`  | Collision-resistant; cheap; the salt removes the key-independent enumeration oracle (§4.3)                                                |
| MM quote signatures           | **Ed25519**                                               | `@noble/curves`  | Native to Solana wallets, so the same verification path works for both trader and MM                                                      |
| Trader auth                   | **Ed25519 wallet signature** (`signMessage`)              | wallet adapter   | No new key material for the user                                                                                                          |

No custom construction. No "encryption" that is really base64. No hand-rolled MAC.

### 4.2 Intent envelope

```
intent_key   = HKDF-SHA256(master_key, salt = intent_id, info = "shroudx/intent/v1")
nonce        = 24 random bytes
aad          = "shroudx:intent:v1:" || intent_id || ":" || key_version
ciphertext   = XChaCha20-Poly1305(intent_key, nonce, canonical_json(confidential_fields), aad)
stored       = { key_version, nonce, ciphertext, intent_id }   -- in `intent_secrets`
```

- AAD binds the ciphertext to its intent id → a ciphertext cannot be transplanted onto
  another intent row.
- `key_version` enables rotation without re-encrypting history.
- `intent_id` is a server-generated UUIDv7 (time-ordered, no personal data).
- The envelope lives in a **separable `intent_secrets` table** so the ciphertext can be deleted
  after the retention window without destroying the commitment, the state machine, or the FK
  targets for RFQ/routing/execution/receipt history (`ADR-0006` §5.1).

### 4.3 Commitment

```
intent_commitment = SHA256(canonical_json({ commitment_salt, intent_id, market, outcome, side,
                                            amount_raw, min_out_raw, expiry, mm_allowlist }))
```

where `commitment_salt` is **32 random bytes** generated at intent creation and stored in
`intent_secrets.commitment_salt`. It is never published and never leaves the platform.

The commitment (not the terms) is what appears in the settlement memo and the receipt. It
proves _which_ intent a settlement corresponds to, without publishing the terms on-chain.
Note honestly: because the settled transaction is public, the commitment adds **binding and
auditability**, not secrecy, after settlement.

**Why the salt is mandatory.** Without it, the commitment is a **key-independent offline oracle**.
It is published on-chain and retained permanently, and it is computed over `amount_raw` and
`min_out_raw` — the two fields the AEAD envelope protects. Anyone holding the commitment and
knowing `intent_id`, market, side and expiry could brute-force plausible `(amount_raw,
min_out_raw)` pairs and confirm the exact values, defeating the encryption sitting next to it.
Revision 1 shipped this defect; `ADR-0006` §7.2 records it and OQ-9 tracks the demonstration test.

**What the salt does not buy.** It is not a hiding commitment scheme. An attacker holding **both**
the salt and the commitment can still enumerate — but the salt lives in `intent_secrets`, the same
trust boundary as the ciphertext, so this is not a regression (TD-15). No zero-knowledge claim is
made.

### 4.4 Quote signature payload

```
domain      = "shroudx.quote.v1"
rfq_id, quote_id, intent_commitment, market, direction, in_amount_raw, out_amount_raw,
fill_mode, max_in_raw, min_fill_in_raw, price_num, price_den, fee_bps,
min_out_floor_raw, mm_id, expires_at, nonce, cluster
```

Signed with the MM's registered Ed25519 key. Server verifies before persisting.

**`min_out_raw` is deliberately absent from this payload.** Revision 1 included it, which was
self-contradictory: §4.2 states the trader's floor is **never** sent to a market maker, and an MM
cannot sign a value it was never given. The MM signs its **own** terms — `min_out_floor_raw` is the
MM's floor, not the trader's — and the trader's floor is enforced by the router
(`BELOW_TRADER_MIN_OUT`), never disclosed. `ADR-0006` §7.1 records the defect.

The remaining fields are the signed quote contract from `ADR-0008` §4.2: `fill_mode` (`ALL_OR_NOTHING`
or `PARTIAL_LINEAR`), `max_in_raw`, `min_fill_in_raw`, the exact rational price
(`price_num`/`price_den`, `FLOOR` rounding), and `fee_bps`. A single `(in, out)` pair does **not**
authorise an arbitrary partial fill; without these terms the router could manufacture an execution
the counterparty never agreed to.

### 4.5 Trader intent signature payload

```
domain      = "shroudx.intent.v1"
intent_commitment, market, outcome, side, amount_raw, min_out_raw, expiry, nonce, cluster
```

Binds the trader's wallet to the intent without revealing it to MMs.

## 5. Key ownership and lifecycle

| Key                 | Owner        | Storage                                     | Rotation                                                                          |
| ------------------- | ------------ | ------------------------------------------- | --------------------------------------------------------------------------------- |
| Platform master key | Operator     | Env/KMS only, never in DB or repo           | Versioned (`key_version`); rotate quarterly; old versions retained for decryption |
| Per-intent key      | Derived      | Never stored (recomputed)                   | Follows master key                                                                |
| MM signing key      | Market maker | MM side; public key registered with SHROUDX | MM-rotatable; old public keys retained for historical verification                |
| MM API key          | SHROUDX      | SHA-256 hash only                           | Rotate/revoke from dashboard                                                      |
| Trader session      | SHROUDX      | Signed HttpOnly cookie                      | 30 min TTL                                                                        |
| Trader wallet key   | User         | User's wallet                               | Never leaves the wallet                                                           |

**SHROUDX never holds a user's private key or seed phrase.** There is no custody.

## 6. Mechanisms considered and rejected

| Mechanism                    | Verdict                        | Why                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit–reveal only           | **Rejected as sole mechanism** | Reveals the value to everyone at reveal time; provides no confidentiality during the RFQ window, which is exactly the window that matters. Used only as the _binding_ layer (§4.3), where its limitations are stated.                                                                                                                                                                             |
| Threshold encryption         | Rejected for v1                | Requires a threshold committee with liveness assumptions; adds a trust set larger than the current one and cannot be operated on the deadline                                                                                                                                                                                                                                                     |
| TEE (SGX/SEV)                | Rejected for v1                | Attestation infrastructure not available; would create a false sense of hardware security                                                                                                                                                                                                                                                                                                         |
| ZK proofs                    | **Rejected for v1 — honestly** | The thing ZK would buy is _"the router selected the best quote without seeing the terms."_ But the router must decrypt to build a transaction the trader signs. A ZK proof here would be theatre: the server still sees plaintext. ZK becomes meaningful only if intent terms could be matched without the server ever decrypting — a v2 architecture with encrypted mempool + on-chain matching. |
| Fully homomorphic encryption | Rejected                       | Performance and maturity unacceptable                                                                                                                                                                                                                                                                                                                                                             |
| MPC between trader and MM    | Rejected for v1                | Latency and complexity; no maturity in the ecosystem                                                                                                                                                                                                                                                                                                                                              |

## 7. Leakage surfaces and their treatment

| Surface              | Leak                                                 | Treatment                                                                                                              |
| -------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| HTTP request bodies  | Contains intent terms                                | TLS only; never logged; body scrubbing in error handlers                                                               |
| URLs / query strings | Would leak to proxies, referrers, history            | **Intent data never in a URL.** All intent endpoints are POST with a body                                              |
| Server logs          | Accidental `console.log(intent)`                     | Allow-list logger; lint rule banning `console.*` in server code; redaction test                                        |
| Error messages       | Echoing input back                                   | Typed error codes; never echo user input                                                                               |
| Database             | **Plaintext at rest from RFQ open onward**           | `intent_secrets` is AEAD-encrypted. **Derived artifacts are plaintext** — see the table below. Encrypting them is OQ-8 |
| Backups              | Same as DB                                           | Encrypted at rest; same key policy. **A hard delete persists in backups for ≤ 35 days** (`ADR-0006` §3.9)              |
| Analytics            | Event payloads                                       | Aggregate only; intent ids hashed; no amounts                                                                          |
| On-chain memo        | Public forever                                       | Contains the **salted** commitment hash + rfq id                                                                       |
| Timing               | RFQ broadcast timing correlates with intent creation | **Partially mitigated**: randomized broadcast jitter; residual risk disclosed                                          |
| MM inference         | MM could infer trader from settlement counterparty   | Unavoidable: the MM co-signs and therefore learns the trader's address **at settlement**, not before. Disclosed.       |
| RPC provider         | Sees all reads/writes                                | Cannot decrypt bodies if SHROUDX uses its own RPC; the provider sees the settlement tx like anyone else. Disclosed.    |

### 7.1 Where plaintext actually exists (the honest database row)

Revision 1 wrote "Database — Plaintext at rest — AEAD ciphertext for confidential columns", which
implied the whole database was protected. **It is not.** Only `intent_secrets` is encrypted:

| Persisted artifact                                        | Encrypted? | Contains intent terms?                                                |
| --------------------------------------------------------- | ---------- | --------------------------------------------------------------------- |
| `intent_secrets.ciphertext`                               | **Yes**    | amount, floor, slippage, allow-list                                   |
| `rfq_sessions.amm_quote_json`, `amm_baseline_out_raw`     | No         | **Yes** — reconstructs the size                                       |
| `quotes.in_amount_raw`, `out_amount_raw`, price terms     | No         | **Yes**                                                               |
| `routing_decisions.candidates_json`, `chosen_plan_json`   | No         | **Yes** — baseline + improvement + plan reconstructs amount and floor |
| `executions.plan_json`, `unsigned_tx_b64`, `error_detail` | No         | **Yes**                                                               |
| `intents.outcome`, `side`, `market_id`, `expires_at`      | No         | Partially (disclosed mirrors)                                         |
| `receipts.*`, `receipt_verifications.*`                   | No         | Public-on-chain by design                                             |

**The confidentiality window the AEAD envelope actually protects is intent submission → RFQ open.**
That is narrower than revision 1 implied, and it is the window in which the trader's size is not
yet known to any counterparty. The full per-field inventory — classification, readers, encryption
status, disclosure point, retention, deletion — is `ADR-0006` §3.

## 8. Formal statement of the guarantee (the only claim the product may make)

> **SHROUDX encrypts a trading intent's size and limit price in the intent row
> (`intent_secrets`), and withholds them and the trader's wallet address from market makers until
> the settlement transaction is confirmed. It does not keep them out of every other table: from
> RFQ open onward, derived amounts are persisted in plaintext in `rfq_sessions`, `quotes`,
> `routing_decisions` and `executions`, readable by anyone with database access. The backend
> operator can read every term, because it must decrypt the intent to build the transaction the
> trader signs. A participating market maker learns the market, the direction and the RFQ size —
> never the trader's floor, and never the trader's identity before it co-signs the settlement.
> After settlement the trade is fully public on Solana, including wallet, market, direction, size,
> price and counterparties. SHROUDX provides no anonymity, no on-chain confidentiality, and no
> protection against a compromised application server or a database reader.**

This is the same statement as `ADR-0006` §2.1, deliberately verbatim. If the two ever diverge, the
ADR wins and this document is wrong.

The precise per-field behaviour, key rotation, deletion/retention, and the retired claims are in
`ADR-0006` §2.2 and §3.

## 9. Tests that must pass for the claim to hold

1. `privacy/intent-not-in-logs.test.ts` — create an intent, assert no plaintext amount, outcome,
   or wallet appears in captured log output.
2. `privacy/intent-not-in-url.test.ts` — assert no confidential field is ever placed in a
   query string or path across the API surface.
3. `privacy/ciphertext-aad-binding.test.ts` — transplanting a ciphertext to another intent
   id fails authentication.
4. `privacy/rfq-payload-minimization.test.ts` — the RFQ payload contains no wallet, no user
   id, no min-output, no slippage.
5. `privacy/cross-mm-isolation.test.ts` — MM A cannot read MM B's quote (403).
6. `privacy/quote-immutability.test.ts` — mutating a validated quote breaks signature
   verification.
7. `privacy/nonce-replay.test.ts` — replayed signed messages are rejected.
8. `privacy/key-rotation.test.ts` — ciphertext written under `key_version=1` is still
   decryptable after rotation to `key_version=2`.
9. `privacy/non-participant-mm-sees-nothing.test.ts` — an MM excluded from an RFQ receives no
   payload and cannot enumerate the intent (`ADR-0006` §3.3).
10. `privacy/retention-purge.test.ts` — a terminal intent's `intent_secrets` row is hard-deleted
    after the retention window, and the amount is unrecoverable (`ADR-0006` §5).
11. `privacy/plan-json-classification.test.ts` — asserts `executions.plan_json` and
    `unsigned_tx_b64` are **CONFIDENTIAL pre-settlement**, are purged under the state-dependent
    rule, and that no pre-settlement API response returns them (`ADR-0006` §3.5.1).
12. `privacy/commitment-salt.test.ts` — **new, OQ-9.** Demonstrates that an **unsalted** commitment
    over a small amount space is enumerable in bounded time, and that the **salted** form is not
    for the same space. Without this test the salt is an assertion, not a mitigation.
13. `privacy/event-payload-allowlist.test.ts` — a `domain_events` or `audit_events` payload key not
    on the typed allow-list fails the test (`ADR-0006` §3.8). The column cannot enforce this.
14. `privacy/no-body-in-crash.test.ts` — a crash handler never serializes a request body
    (`ADR-0006` §8).

**None of these tests exist yet.** They are listed because the privacy claim is not permitted to
be made until they pass (`TESTING_STATUS.md` §5). Test 12 is the one that decides whether the
commitment fix is real or cosmetic.

## 10. Retention — "for how long" (authoritative schedule in `ADR-0006` §5.2)

§3 promises to say how long each thing is hidden. This is the summary; the executable statements
are in `13_DATABASE_DESIGN.md` §5 and the per-field inventory is `ADR-0006` §3.

| Data                                                          | Retention                 | Mechanism                                 |
| ------------------------------------------------------------- | ------------------------- | ----------------------------------------- |
| `intent_secrets` (ciphertext, nonce, commitment salt)         | terminal state + 90 d     | `DELETE` of the row                       |
| `intents` plaintext mirrors (`outcome`, `side`, `expires_at`) | terminal state + 90 d     | `UPDATE … SET NULL` + `mirrors_purged_at` |
| `intents.commitment`, `state`                                 | permanent                 | — (receipts and the memo refer to it)     |
| `rfq_sessions`, `rfq_participants`, `quotes`                  | 1 y                       | `DELETE`                                  |
| `routing_decisions.candidates_json`                           | 1 y                       | emptied, decision retained                |
| `executions.unsigned_tx_b64`                                  | 90 d after terminal state | `UPDATE … SET NULL` + `tx_purged_at`      |
| `executions.error_detail`                                     | 30 d                      | `UPDATE … SET NULL` + `error_purged_at`   |
| `executions.plan_json` (confirmed)                            | permanent                 | —                                         |
| `receipts`, `receipt_verifications`                           | permanent                 | — (public on-chain)                       |
| `domain_events`, `audit_events`                               | 1 y                       | archived                                  |
| Application logs (allow-listed fields, no bodies)             | 30 d                      | rolled off                                |
| Backups                                                       | ≤ 35 d rolling            | managed-Postgres schedule                 |

**Two honest limits on "deleted":**

1. A hard `DELETE` removes the row from the **live** database. It remains in encrypted backups
   until they age out (≤ 35 days). "Deleted" never means instantly erased everywhere.
2. The retention windows (90 d / 1 y) are **engineering judgement for a dispute window**. No
   legal, product or sponsor requirement has been cited for them (P2-Q1). Stating them without
   that caveat would be exactly the kind of unsourced claim this repository forbids.

The user-facing statement is: _"we delete your size and limit price from our database; the record
that a trade happened remains, because it is public on Solana."_
