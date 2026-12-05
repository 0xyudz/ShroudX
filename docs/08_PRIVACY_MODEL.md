# PRIVACY_MODEL.md — Phase 1

Status: **COMPLETE**
This document defines exactly what SHROUDX hides, from whom, for how long, and what it
**cannot** hide. Every claim here is falsifiable and has a corresponding test in the
security test suite. If a claim is not in this document, the product must not make it.

---

## 1. Data classification

| Class            | Definition                                    | Storage                             | Logs               | Analytics      | To market makers              |
| ---------------- | --------------------------------------------- | ----------------------------------- | ------------------ | -------------- | ----------------------------- |
| **PUBLIC**       | Derivable from chain or intended for everyone | plaintext                           | allowed            | allowed        | yes                           |
| **INTERNAL**     | Operational, no personal meaning              | plaintext                           | allowed (ids only) | aggregate only | no                            |
| **CONFIDENTIAL** | Reveals trading intent or identity            | AEAD ciphertext + explicit accessor | **never**          | **never**      | only the minimized projection |
| **SECRET**       | Keys and credentials                          | never in app tables                 | **never**          | **never**      | no                            |

## 2. Field-by-field guarantee

Read this table together with `ADR-0006` §4, which states the limitation in full. In short: the
**amount and limit** are encrypted; the **market, outcome, side and expiry** are stored in
plaintext so the trade can be routed; after settlement everything is public.

| Field                        | Class                    | Who may read it                       | When                                       | Guarantee                                                                                   |
| ---------------------------- | ------------------------ | ------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Market id                    | PUBLIC                   | everyone                              | immediately                                | none (chain data)                                                                           |
| Outcome (YES/NO)             | **INTERNAL (plaintext)** | trader, server, **participating** MMs | RFQ broadcast reveals it to _eligible_ MMs | Hidden from non-participating MMs and the public pre-trade; **stored plaintext** (ADR-0006) |
| Side (buy/sell)              | **INTERNAL (plaintext)** | trader, server, participating MMs     | RFQ open                                   | Stored plaintext (ADR-0006)                                                                 |
| Input amount                 | **CONFIDENTIAL**         | trader, server, participating MMs     | at RFQ open                                | Encrypted at rest; never public before settlement                                           |
| Minimum output / limit price | **CONFIDENTIAL**         | trader, server only                   | never sent to MMs                          | MMs quote a price; they never see the trader's floor                                        |
| Slippage tolerance           | **CONFIDENTIAL**         | trader, server                        | never sent to MMs                          | —                                                                                           |
| Intent expiry                | **INTERNAL (plaintext)** | trader, server, MMs (as RFQ deadline) | at RFQ open                                | MMs see the _RFQ_ deadline, not the intent's private expiry                                 |
| Trader wallet address        | **CONFIDENTIAL**         | trader, server                        | **never to MMs before selection**          | MMs learn it at settlement, when they co-sign — unavoidable and disclosed                   |
| Trader identity / email      | **CONFIDENTIAL**         | trader, operator                      | —                                          | never                                                                                       |
| MM identity                  | PUBLIC (after selection) | everyone                              | at settlement                              | Public by design — receipts name the MM                                                     |
| Competing MM quotes          | **CONFIDENTIAL**         | that MM, server                       | until selection                            | No MM ever sees another MM's quote                                                          |
| MM quote price/size          | **CONFIDENTIAL**         | that MM, server                       | until selection                            | Winner's terms become public in the receipt                                                 |
| Settlement tx signature      | PUBLIC                   | everyone                              | at confirmation                            | —                                                                                           |
| Receipt                      | PUBLIC                   | everyone                              | after settlement                           | Contains no pre-trade confidential fields                                                   |

**Disclosure (ADR-0006 §4.1):** the backend decrypts every intent in order to build the
settlement transaction, so the operator can read all intent terms. SHROUDX is not a
trusted-hardware or threshold system; the application server is inside the trust boundary
(`09_TRUST_ASSUMPTIONS.md`). No claim of confidentiality against the operator is made.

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

| Purpose                       | Primitive                                    | Library          | Rationale                                                                                                                                 |
| ----------------------------- | -------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Confidential field encryption | **XChaCha20-Poly1305** (AEAD)                | `@noble/ciphers` | 192-bit random nonce → no nonce-reuse risk from a counter; authenticated; constant-time; runs in browser and Node from one implementation |
| Key derivation                | **HKDF-SHA-256**                             | `@noble/hashes`  | Standard KDF; separates per-intent keys from the master key                                                                               |
| Commitment                    | **SHA-256** over canonical JSON              | `@noble/hashes`  | Collision-resistant; cheap; no exotic assumptions                                                                                         |
| MM quote signatures           | **Ed25519**                                  | `@noble/curves`  | Native to Solana wallets, so the same verification path works for both trader and MM                                                      |
| Trader auth                   | **Ed25519 wallet signature** (`signMessage`) | wallet adapter   | No new key material for the user                                                                                                          |

No custom construction. No "encryption" that is really base64. No hand-rolled MAC.

### 4.2 Intent envelope

```
intent_key   = HKDF-SHA256(master_key, salt = intent_id, info = "shroudx/intent/v1")
nonce        = 24 random bytes
aad          = "shroudx:intent:v1:" || intent_id || ":" || key_version
ciphertext   = XChaCha20-Poly1305(intent_key, nonce, canonical_json(confidential_fields), aad)
stored       = { key_version, nonce, ciphertext, intent_id }
```

- AAD binds the ciphertext to its intent id → a ciphertext cannot be transplanted onto
  another intent row.
- `key_version` enables rotation without re-encrypting history.
- `intent_id` is a server-generated UUIDv7 (time-ordered, no personal data).

### 4.3 Commitment

```
intent_commitment = SHA256(canonical_json({ intent_id, market, outcome, side,
                                            amount_raw, min_out_raw, expiry, mm_allowlist }))
```

The commitment (not the terms) is what appears in the settlement memo and the receipt. It
proves _which_ intent a settlement corresponds to, without publishing the terms on-chain.
Note honestly: because the settled transaction is public, the commitment adds **binding and
auditability**, not secrecy, after settlement.

### 4.4 Quote signature payload

```
domain      = "shroudx.quote.v1"
rfq_id, quote_id, intent_commitment, market, direction, in_amount_raw, out_amount_raw,
min_out_raw, mm_id, expires_at, nonce, cluster
```

Signed with the MM's registered Ed25519 key. Server verifies before persisting.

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

| Surface              | Leak                                                 | Treatment                                                                                                           |
| -------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| HTTP request bodies  | Contains intent terms                                | TLS only; never logged; body scrubbing in error handlers                                                            |
| URLs / query strings | Would leak to proxies, referrers, history            | **Intent data never in a URL.** All intent endpoints are POST with a body                                           |
| Server logs          | Accidental `console.log(intent)`                     | Allow-list logger; lint rule banning `console.*` in server code; redaction test                                     |
| Error messages       | Echoing input back                                   | Typed error codes; never echo user input                                                                            |
| Database             | Plaintext at rest                                    | AEAD ciphertext for confidential columns                                                                            |
| Backups              | Same as DB                                           | Encrypted at rest; same key policy                                                                                  |
| Analytics            | Event payloads                                       | Aggregate only; intent ids hashed; no amounts                                                                       |
| On-chain memo        | Public forever                                       | Contains only the commitment hash + rfq id                                                                          |
| Timing               | RFQ broadcast timing correlates with intent creation | **Partially mitigated**: randomized broadcast jitter; residual risk disclosed                                       |
| MM inference         | MM could infer trader from settlement counterparty   | Unavoidable: the MM co-signs and therefore learns the trader's address **at settlement**, not before. Disclosed.    |
| RPC provider         | Sees all reads/writes                                | Cannot decrypt bodies if SHROUDX uses its own RPC; the provider sees the settlement tx like anyone else. Disclosed. |

## 8. Formal statement of the guarantee (the only claim the product may make)

> **SHROUDX keeps a trading intent's amount and limit price confidential at rest and withholds
> them, together with the trader's wallet address, from every market maker until the settlement
> transaction is confirmed. Those fields are encrypted with an authenticated cipher and are never
> written to logs, URLs or analytics. A participating market maker learns the market, the
> direction and the RFQ size — never the trader's floor, and never the trader's identity before it
> co-signs the settlement. The backend operator can read all intent terms, because it must
> decrypt them to build the transaction the trader signs. After settlement the trade is fully
> public on Solana, including wallet, market, direction, size, price and counterparties.
> SHROUDX provides no anonymity, no on-chain confidentiality, and no protection against a
> compromised application server.**

The precise per-field behaviour, the plaintext lifetime, key rotation, deletion/retention and the
nine disclosure items required by review are in `ADR-0006` §4.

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
   payload and cannot enumerate the intent (ADR-0006 §4.3).
10. `privacy/retention-purge.test.ts` — a terminal intent's ciphertext is hard-deleted after the
    retention window, and the amount is unrecoverable (ADR-0006 §4.9).
11. `privacy/plan-json-classification.test.ts` — asserts `executions.plan_json` is written only
    for plans that reached submission, and is documented as INTERNAL not CONFIDENTIAL
    (ADR-0006 §4.5, TD-10).

**None of these tests exist yet.** They are listed because the privacy claim is not permitted to
be made until they pass (`TESTING_STATUS.md` §5).
