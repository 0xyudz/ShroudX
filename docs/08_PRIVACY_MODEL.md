# PRIVACY_MODEL.md — Phase 1 (REVISED 3)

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

**Revision 3 corrections (R3 findings):**

| #         | Correction                                                                                                                                                                                                                                                                                | Where                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| **R3-01** | The guarantee said size was withheld "from market makers" — false for a **participating** MM, which must receive the RFQ size to quote. Participating vs non-participating is now explicit, and the exact moment the wallet address becomes visible is enumerated (three ways, no fourth) | §1, §2, §3, §8, §8.1, §8.2 |
| **R3-02** | The retention table listed the commitment salt as deleted at 90 days with `intent_secrets`. The salt is permanent, lives in `intent_commitments`, and has no delete path                                                                                                                  | §4.3, §10                  |
| **R3-04** | The retention table did not mention `owner_wallet` at all, though `ADR-0006` claimed it was purged                                                                                                                                                                                        | §10                        |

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

> **Revision 3 (R3-01): the "To market makers" column is a projection, not a blanket denial.**
> A **participating** MM receives the market, the direction and the **RFQ size** — it cannot price
> a size it is not told. It receives nothing else: not the trader's wallet address, not the floor,
> not another MM's quote, not the commitment salt. A **non-participating** MM receives nothing and
> can observe nothing. Revision 2's framing ("hidden from market makers") was false for exactly the
> MMs that matter, and §2 and §3 now say so explicitly.

## 2. Field-by-field guarantee

Read this table together with `ADR-0006` §3, which is the authoritative per-field inventory, and
`ADR-0006` §2.3.1, which is the normative participating-vs-non-participating disclosure table. In
short: the **amount and limit** are encrypted **in the intent row**; from RFQ open onward they
exist in plaintext in derived tables; the **market, outcome, side and expiry** are stored in
plaintext so the trade can be routed; after settlement everything is public.

| Field                        | Class                    | Who may read it                                     | When                                        | Guarantee                                                                                                                                                                                                                                |
| ---------------------------- | ------------------------ | --------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Market id                    | PUBLIC                   | everyone                                            | immediately                                 | none (chain data)                                                                                                                                                                                                                        |
| Outcome (YES/NO)             | **INTERNAL (plaintext)** | trader, server, **participating** MMs               | RFQ broadcast reveals it to _participants_  | Hidden from **non-participating** MMs and the public pre-trade; **stored plaintext** (ADR-0006)                                                                                                                                          |
| Side (buy/sell)              | **INTERNAL (plaintext)** | trader, server, participating MMs                   | RFQ open                                    | Stored plaintext (ADR-0006)                                                                                                                                                                                                              |
| **RFQ size** (input amount)  | **CONFIDENTIAL**         | trader, server, **participating MMs**               | **at RFQ open — this is a real disclosure** | **Encrypted in `intent_secrets` at rest**; plaintext in `quotes`/`rfq_sessions`/`routing_decisions`/`executions` from RFQ open; never public before settlement. **A participating MM learns the size because it cannot quote otherwise** |
| Minimum output / limit price | **CONFIDENTIAL**         | trader, server only                                 | never sent to MMs                           | MMs quote a price; they never see the trader's floor                                                                                                                                                                                     |
| Slippage tolerance           | **CONFIDENTIAL**         | trader, server                                      | never sent to MMs                           | Encrypted inside the intent envelope only                                                                                                                                                                                                |
| Intent expiry                | **INTERNAL (plaintext)** | trader, server, participating MMs (as RFQ deadline) | at RFQ open                                 | MMs see the _RFQ_ deadline, not the intent's private expiry                                                                                                                                                                              |
| Trader wallet address        | **CONFIDENTIAL**         | trader, server                                      | **never to any MM by the platform**         | Becomes visible **on-chain at broadcast** (the trader is the fee payer), and to the winning MM as the counterparty in the same transaction. Never before. **Three ways and no fourth** — see §8                                          |
| Trader identity / email      | **CONFIDENTIAL**         | trader, operator                                    | —                                           | never                                                                                                                                                                                                                                    |
| MM identity                  | PUBLIC (after selection) | everyone                                            | at settlement                               | Public by design — receipts name the MM                                                                                                                                                                                                  |
| Competing MM quotes          | **CONFIDENTIAL**         | that MM, server                                     | until selection                             | No MM ever sees another MM's quote                                                                                                                                                                                                       |
| MM quote price/size          | **CONFIDENTIAL**         | that MM, server                                     | until selection                             | Winner's terms become public in the receipt                                                                                                                                                                                              |
| Commitment salt              | **CONFIDENTIAL**         | app (audited), owning trader, operator/auditor      | never published, never deleted              | Stored in `intent_commitments`, **never on-chain, never in a receipt, never to an MM**; permanent (§4.3)                                                                                                                                 |
| Settlement tx signature      | PUBLIC                   | everyone                                            | at confirmation                             | —                                                                                                                                                                                                                                        |
| Receipt                      | PUBLIC                   | everyone                                            | after settlement                            | Contains no pre-trade confidential fields                                                                                                                                                                                                |

**Disclosure (`ADR-0006` §2.3):** the backend decrypts every intent in order to build the
settlement transaction, so the operator can read all intent terms. SHROUDX is not a
trusted-hardware or threshold system; the application server is inside the trust boundary
(`09_TRUST_ASSUMPTIONS.md`). No claim of confidentiality against the operator is made. A
**database reader** (backup theft, replica access, over-broad read grants) also learns size, floor
and settlement plan from the plaintext derived tables.

**The two disclosures that are easy to miss, stated plainly here rather than buried:**

1. **A participating MM learns the RFQ size.** This is unavoidable — pricing requires it — and it is
   the single largest privacy concession in the design. What the MM does _not_ get is the trader's
   identity, the trader's floor, or any other MM's price.
2. **The backend operator can read everything.** It holds the master key. SHROUDX does not protect a
   user's information from the operator, and no document, UI string or marketing claim may say it
   does.

## 3. What is hidden, from whom, for how long

```
                    trader        server        participating MM    other MMs      public
intent exists       yes           yes           no                  no             no
RFQ open            yes           yes           market+direction+   no             no
                                                SIZE+window
quote submitted     no*           yes           own quote only      no             no
quote selected      yes           yes           winning terms       no             no
executing           yes           yes           full tx             no             no
settled             yes           yes           full tx             tx visible     everything
```

`*` the trader sees the ranked result, not individual losing quotes' identities.

**`participating MM` means an MM in `rfq_participants` for that RFQ** — selected by the eligibility
rules and notified. Every other approved MM is _non-participating_ for that intent and learns
nothing: it is not notified, receives no payload, and has no endpoint that would reveal the intent.
The authoritative table is `ADR-0006` §2.3.1.

**The confidentiality window is therefore: intent creation → settlement.** After settlement,
Solana's public ledger reveals the wallet, market, direction, size and price. **SHROUDX does
not and cannot provide post-trade anonymity.** Any marketing that implies otherwise is a
lie and is forbidden by `PRODUCT_REQUIREMENTS.md` §2.1.

**And the window is narrower than "everything is hidden until settlement":** from RFQ open, a
participating MM already knows the market, the direction and the size. What remains hidden until
settlement is the trader's **identity/wallet**, the trader's **floor**, and **cross-MM** information.
That is the honest decomposition, and §8 states it as the guarantee.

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

### 4.3 Commitment — THE canonical definition

This subsection is the **single authoritative specification** of the intent commitment. Every other
document that mentions a commitment (`13_DATABASE_DESIGN.md` §2.5.3, `ADR-0006` §7.2,
`14_API_SPECIFICATION.md` §3.14, `18_RECEIPT_SPECIFICATION.md`) **references** this section and must
not restate the formula. Revision 3 had five different paraphrases of it across five documents and no
byte-level definition at all — R4-02.

#### 4.3.1 The two commitments

```
amount_commitment  = SHA-256( "shroudx.intent.amount.v1" ‖ 0x00
                              ‖ UTF8(intent_id) ‖ 0x00
                              ‖ UTF8(in_amount_raw) ‖ 0x00
                              ‖ UTF8(min_out_raw) )

mm_allowlist_hash  = SHA-256( "shroudx.intent.mm_allowlist.v1" ‖ 0x00
                              ‖ UTF8( join(sorted(mm_ids), ",") ) )

commitment         = SHA-256( "shroudx.intent.commitment.v1" ‖ 0x00
                              ‖ salt[32] ‖ 0x00
                              ‖ UTF8(canonical_terms_json) )
```

`‖` is byte concatenation; `0x00` is a **single zero byte** and is the domain/field separator.
`SHA-256` output is rendered as **64 lowercase hex characters**, never base64, never uppercase.

#### 4.3.2 Exact field list, ordering and encoding of `canonical_terms_json`

`canonical_terms_json` is a JSON object with **exactly these eight keys, in exactly this order**:

| #   | Key                 | JSON type | Encoding rule                                                                          |
| --- | ------------------- | --------- | -------------------------------------------------------------------------------------- |
| 1   | `domain`            | string    | literal `"shroudx.intent.commitment.v1"`                                               |
| 2   | `intent_id`         | string    | lowercase hyphenated UUIDv4, exactly as stored in `intent_commitments.intent_id`       |
| 3   | `market_id`         | string    | the `u64` market id in **decimal**, no padding, no leading `+`                         |
| 4   | `outcome`           | string    | `"yes"` or `"no"`, lowercase                                                           |
| 5   | `side`              | string    | `"buy"` or `"sell"`, lowercase                                                         |
| 6   | `expires_at`        | string    | RFC 3339 UTC with `Z`, second precision, no fractional seconds: `YYYY-MM-DDTHH:MM:SSZ` |
| 7   | `amount_commitment` | string    | 64 lowercase hex chars (§4.3.1)                                                        |
| 8   | `mm_allowlist_hash` | string    | 64 lowercase hex chars (§4.3.1)                                                        |

**Serialisation rules — every one of these is load-bearing:**

- **No whitespace.** No spaces after `:` or `,`, no newlines, no indentation.
- **Key order is the table order above**, not lexicographic and not insertion order of any language's
  map. `13_DATABASE_DESIGN.md` stores the terms as `jsonb`, which **does not preserve key order**;
  the canonical form is therefore always rebuilt from the eight named fields, never re-serialised
  from the stored object. The validator asserts this by recomputing from a deliberately re-ordered
  object.
- **All eight values are JSON strings.** Integers are rendered as decimal text inside quotes — no
  JSON numbers anywhere in the preimage. This removes every float, `bigint`-precision and
  integer-width ambiguity.
- **No Unicode escaping.** Values are pure ASCII by construction (hex, decimal digits, `-`, `:`, `T`,
  `Z`, lowercase words), so no `\u` escapes can appear and no NFC/NFD normalisation question arises.
- **No trailing newline.** The preimage ends with the closing `}` byte `0x7d`.
- **Absent values are unrepresentable, not encoded.** All eight keys are mandatory. There is no
  `null`, no omitted key and no empty-string convention.

#### 4.3.3 Salt

- **32 bytes from a CSPRNG** (`crypto.randomBytes(32)` / `@noble/hashes` `randomBytes`), generated
  once per intent at creation, in the same transaction as the intent row.
- Stored as `bytea` in `intent_commitments.commitment_salt` with
  `CHECK (octet_length(commitment_salt) = 32)`.
- **Raw bytes, not hex text, inside the preimage.** The separator makes the length unambiguous, and
  the fixed 32-byte length is checked by the schema.
- **Never reused, never derived.** A salt is not a counter, not a hash of the intent id, and not
  reused across intents. Two intents with identical terms must produce different commitments.
- **Never published on-chain and never placed in a receipt.** See §4.3.5.

#### 4.3.4 Why the amount fields are separately committed

`in_amount_raw` and `min_out_raw` are the two values the AEAD envelope protects, and they are the two
values the retention job must eventually destroy. Committing them **directly** into the published
commitment would make the published digest a key-independent offline oracle over exactly the
confidential fields — revision 1's defect (`ADR-0006` §7.2).

The two-level construction fixes that while keeping the amounts bound:

- the **outer** commitment is salted and covers only public terms plus two opaque digests;
- the **inner** `amount_commitment` is salted by the same salt and covers the amounts.

A verifier who holds the salt **and** the terms can recompute all three digests. A verifier who holds
only the published commitment can recompute nothing. An attacker holding the commitment but not the
salt can enumerate public terms, but the amounts are behind an independent 256-bit preimage.

**This is why the salt is genuinely required, and the reason it is retained forever.** It is not
decoration: without it the inner commitment is unverifiable, and with it the outer digest is not an
oracle. Both properties depend on the same 32 bytes.

#### 4.3.5 Golden test vector (normative)

Inputs:

```
intent_id          = 00000000-0000-0000-0000-0000000000b9
market_id          = 1
outcome            = yes
side               = buy
expires_at         = 2027-01-01T00:00:00Z
in_amount_raw      = 1000000
min_out_raw        = 950000
mm_allowlist       = [00000000-0000-0000-0000-0000000000a1]
commitment_salt    = 000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f
```

Derived values — **these exact strings must appear in every implementation's test suite**:

```
amount_commitment  = 7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7
mm_allowlist_hash  = f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e

canonical_terms_json =
{"domain":"shroudx.intent.commitment.v1","intent_id":"00000000-0000-0000-0000-0000000000b9","market_id":"1","outcome":"yes","side":"buy","expires_at":"2027-01-01T00:00:00Z","amount_commitment":"7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7","mm_allowlist_hash":"f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e"}

commitment         = fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0
preimage length    = 409 bytes
```

**Evidence status of this vector:** `T3`. The validator recomputes it from the eight fields and asserts
equality with `fc40892a…` (`scripts/validate-schema.mjs`, assertion "R4-02: golden vector reproduces"),
and negative control N-29 shows the assertion fails when the retained preimage stops being bound to the
retained digests. It is **not** `E2` — no on-chain transaction has carried it.

> **R6 canonicalization decision — `PROPOSED — PENDING REVIEW` (2026-12-07).** The values above
> supersede the previously published ones. The **formula wins**: every preimage boundary uses `0x00`,
> and the vector is now fully self-consistent — each inner digest is the output of the §4.3.1 formula
> as written, and the outer digest is computed over those derived inners.
>
> This is **not** an approved change. It alters `D-036`, the validator fixtures and the database seed
> rows, so it requires review before anything depends on it. The full reasoning — including why the
> published `0x7c` values are retained as a **labelled historical regression fixture** rather than
> deleted — is in `34_COMMITMENT_CANONICALIZATION_REPAIR.md` §3.
>
> The three superseded values, and the exact preimage that reproduces each:
>
> | Artifact                      | Reproducing preimage                          |
> | ----------------------------- | --------------------------------------------- |
> | `03029808…` amount commitment | inner amount, `0x7c` at every inner boundary  |
> | `c35cc6be…` allowlist hash    | inner allowlist, `0x7c` before the joined ids |
> | `d9218c85…` outer commitment  | **outer `0x00` over those two `0x7c` inners** |
>
> The third row is the R5-D-01 trap, now stated exactly. `d9218c85…` is a **mixed** artifact: a correct
> outer preimage over defective inner digests. It is _not_ uniformly "the `0x7c` variant", and the
> earlier erratum below described it imprecisely. It is what a caller obtains by fixing the outer rule
> and forgetting the inner ones, which is why the repaired gate must reject it.

> **R5-D-01 erratum (Revision 5, 2026-12-06) — retained for the record, superseded by the R6 note
> above.** The two inner digests originally published here were **not** the output of the §4.3.1
> formula as written; they reproduced only when the field separator was `0x7c` (`|`), while §4.3.1
> mandates `0x00`. The formula and the published constants were deliberately left unchanged in
> Revision 5: choosing which side to correct changes `D-036`, the validator fixtures and the database
> seed rows, and is a reviewed decision. See `31_COMMITMENT_AND_PRIVACY_VERIFICATION.md` §2 (the
> defect) and §3 (the gate blind spot that let it pass).

#### 4.3.6 What must survive retention, and what does not

| Preimage input                                         | Survives in                                                   | Destroyed by                                |
| ------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------- |
| `domain`, `market_id`, `outcome`, `side`, `expires_at` | `intent_commitments.public_terms` (jsonb)                     | nothing                                     |
| `intent_id`                                            | `intent_commitments.intent_id`                                | nothing                                     |
| `amount_commitment`                                    | `intent_commitments.amount_commitment`                        | nothing                                     |
| `mm_allowlist_hash`                                    | `intent_commitments.mm_allowlist_hash`                        | nothing                                     |
| `commitment_salt`                                      | `intent_commitments.commitment_salt`                          | nothing                                     |
| `in_amount_raw`, `min_out_raw`                         | **not in clear anywhere** — only bound by `amount_commitment` | `intent_secrets` deleted at terminal + 90 d |

**The disclosed limitation:** after 90 days, the raw amounts are unrecoverable from the platform. The
outer commitment remains verifiable; the inner `amount_commitment` remains verifiable **by whoever
holds the amounts** — the trader, from their own submission record, or anyone reading the settled
on-chain transfer. This is deliberate: retaining the amounts in clear would defeat the retention
policy, and encrypting them forever would make the deletion meaningless. It is stated here, in
`TESTING_STATUS.md`, and in `28_REVISION_4_REPORT.md` rather than glossed.

#### 4.3.7 Salt policy — who may read the salt, and who may not (R4-06)

Revision 3 asserted that the salt was "never published and never left the platform" while
`14_API_SPECIFICATION.md` §3.14 documented `GET /api/v1/intents/:id/commitment` returning it to the
owning trader. Both statements were in the tree. That is a contradiction, and R4-06 named it.

**Corrected statement — this exact wording is the one to use:**

> The salt is never published on-chain and never appears in a receipt, a receipt endpoint response,
> or any market-maker-facing response. It is returned **only** to the authenticated owning trader,
> and to the application service role for receipt verification (every such read is audited).

| Reader                                  | Gets the salt? | Mechanism                                                                               | Audited                      |
| --------------------------------------- | -------------- | --------------------------------------------------------------------------------------- | ---------------------------- |
| Owning trader                           | **yes**        | `GET /api/v1/intents/:id/commitment`, session must match `intents.owner_user_id`        | yes                          |
| App service role (receipt verification) | **yes**        | direct read of `intent_commitments`, only on the verification path                      | yes — `commitment_salt.read` |
| Operator / auditor                      | **yes**        | admin break-glass, dispute replay                                                       | yes                          |
| Non-owning trader                       | **no**         | ownership check; the endpoint returns `404`, not `403`, so intent ids are not probeable | n/a                          |
| Market maker                            | **no**         | no MM route reads `intent_commitments`; the RFQ payload never contains it               | n/a                          |
| Public API / anonymous                  | **no**         | no public route exists                                                                  | n/a                          |
| On-chain observer                       | **no**         | the memo carries the 64-hex commitment only                                             | n/a                          |
| Receipt reader                          | **no**         | the salt is not a receipt column and not in any receipt response                        | n/a                          |
| Retention role                          | **no**         | no grant of any kind on `intent_commitments` (§`13` §2.14.1)                            | n/a                          |

**Why return it to the trader at all.** Without it the trader cannot verify their own receipt without
trusting the platform — which would make "independently verifiable" false for the one party with a
legitimate interest. Handing it to the owner is what makes the commitment a _receipt_ rather than a
platform assertion. The exposure is bounded: the owner already knows their own terms, so the salt adds
no information they lack; it only lets them _prove_ what they submitted.

**Why this is still not a secrecy guarantee.** The trader's browser holds the salt, and a
compromised trader device leaks it. That is a trader-side risk, disclosed, not a platform claim.

#### 4.3.8 The properties the commitment does and does not provide

| Property                                                 | Provided? | Note                                                                                                   |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------ |
| Binding — a settlement can be tied to exactly one intent | **yes**   | SHA-256 collision resistance                                                                           |
| Hiding of the amount from a chain observer               | **yes**   | amounts are behind `amount_commitment`, salted                                                         |
| Hiding of the amount from an observer holding the salt   | **no**    | salt + candidate amounts enumerates; the salt is inside the trust boundary (TD-15)                     |
| Hiding of `outcome`/`side`/`market_id`/`expires_at`      | **no**    | these are **plaintext by design** (`ADR-0006` §2.3); the commitment covers them, it does not hide them |
| Post-settlement secrecy of anything                      | **no**    | the settled transaction is public; the commitment adds binding and auditability, not secrecy           |
| Zero-knowledge                                           | **no**    | no ZK construction is used (`ADR-0005`)                                                                |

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

| Surface              | Leak                                                 | Treatment                                                                                                                          |
| -------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| HTTP request bodies  | Contains intent terms                                | TLS only; never logged; body scrubbing in error handlers                                                                           |
| URLs / query strings | Would leak to proxies, referrers, history            | **Intent data never in a URL.** All intent endpoints are POST with a body                                                          |
| Server logs          | Accidental `console.log(intent)`                     | Allow-list logger; lint rule banning `console.*` in server code; redaction test                                                    |
| Error messages       | Echoing input back                                   | Typed error codes; never echo user input                                                                                           |
| Database             | **Plaintext at rest from RFQ open onward**           | `intent_secrets` is AEAD-encrypted. **Derived artifacts are plaintext** — see the table below. Encrypting them is OQ-8             |
| Backups              | Same as DB                                           | Encrypted at rest; same key policy. **A hard delete persists in backups for ≤ 35 days** (`ADR-0006` §3.9)                          |
| Analytics            | Event payloads                                       | Aggregate only; intent ids hashed; no amounts                                                                                      |
| On-chain memo        | Public forever                                       | Contains the **salted** commitment hash + rfq id                                                                                   |
| Timing               | RFQ broadcast timing correlates with intent creation | **Partially mitigated**: randomized broadcast jitter; residual risk disclosed                                                      |
| MM inference         | MM could infer trader from settlement counterparty   | Unavoidable: the MM co-signs and therefore learns the trader's address **at settlement**, not before. Disclosed.                   |
| RPC provider         | Sees all reads/writes                                | Cannot decrypt bodies if SHROUDX uses its own RPC; the provider sees the settlement tx like anyone else. Disclosed.                |
| MM inference         | MM could infer trader from settlement counterparty   | Unavoidable: the MM co-signs and therefore learns the trader's address **at settlement**, not before. Disclosed.                   |
| **Participating MM** | **Receives market, direction and RFQ size**          | **Unavoidable and disclosed** — a market maker cannot price a size it is not told. This is the largest concession in the design.   |
| **Backend operator** | **Can read every term**                              | Holds the master key; must decrypt to build the transaction. **Not a non-guarantee by accident — a stated one** (`ADR-0006` §2.4). |

### 7.1 Where plaintext actually exists (the honest database row)

Revision 1 wrote "Database — Plaintext at rest — AEAD ciphertext for confidential columns", which
implied the whole database was protected. **It is not.** Only `intent_secrets` is encrypted:

| Persisted artifact                                        | Encrypted? | Contains intent terms?                                                                            |
| --------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `intent_secrets.ciphertext`                               | **Yes**    | amount, floor, slippage, allow-list                                                               |
| `intent_commitments.commitment_salt`                      | No         | **No** — but it is the anti-enumeration secret for the commitment; never published, never deleted |
| `rfq_sessions.amm_quote_json`, `amm_baseline_out_raw`     | No         | **Yes** — reconstructs the size                                                                   |
| `quotes.in_amount_raw`, `out_amount_raw`, price terms     | No         | **Yes**                                                                                           |
| `routing_decisions.candidates_json`, `chosen_plan_json`   | No         | **Yes** — baseline + improvement + plan reconstructs amount and floor                             |
| `executions.plan_json`, `unsigned_tx_b64`, `error_detail` | No         | **Yes**                                                                                           |
| `intents.outcome`, `side`, `market_id`, `expires_at`      | No         | Partially (disclosed mirrors)                                                                     |
| `receipts.*`, `receipt_verifications.*`                   | No         | Public-on-chain by design                                                                         |

**The confidentiality window the AEAD envelope actually protects is intent submission → RFQ open.**
That is narrower than revision 1 implied, and it is the window in which the trader's size is not
yet known to any counterparty. The full per-field inventory — classification, readers, encryption
status, disclosure point, retention, deletion — is `ADR-0006` §3.

## 8. Formal statement of the guarantee (the only claim the product may make)

> **SHROUDX encrypts a trading intent's size and limit price in the intent row. It discloses the
> minimum terms needed to quote — market, direction and RFQ size — to _participating_ market makers
> only, and it discloses the trader's wallet address to nobody until the trader's own signed
> transaction reaches the chain. It does not keep intent terms out of every other table. The
> backend operator can read every term, because it must decrypt the intent to build the transaction
> the trader signs. Before settlement, some artifacts (`executions.plan_json`,
> `routing_decisions.*`, `rfq_sessions.amm_quote_json`) contain derived amounts in plaintext. After
> settlement, the trade is fully public on Solana.**

This is the same statement as `ADR-0006` §2.1, deliberately verbatim. If the two ever diverge, the
ADR wins and this document is wrong.

### 8.1 When the trader's wallet address becomes visible — three ways and no fourth

Revision 2 said the address was withheld "from market makers until settlement". The intent was
right; the wording was vague about _when_, which is the part a user actually needs. Precisely:

1. **On-chain, at broadcast.** The trader is the fee payer and owns the collateral ATAs, so the
   transaction message contains the address. Any MM watching the mempool or the chain learns it
   **when the trader submits** — not when the platform selects that MM's quote. This is a property
   of Solana, not of SHROUDX.
2. **If the MM is the counterparty of the winning plan**, its own SPL transfer appears in the same
   transaction, so it necessarily sees the counterparty address at the same moment — from the chain.
3. **If the trader chooses to reveal it** (e.g. contacting support). Not a platform disclosure.

**The platform never hands the address to an MM, and never lets an MM link an intent to a wallet
before submission.** It cannot prevent an MM from reading the chain after submission. The privacy
gain is a _pre-submission_ linkage protection, not anonymity.

### 8.2 What this document must never claim

| Forbidden claim                                                            | Why                                                                                 |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| "Size is hidden from market makers."                                       | A **participating** MM receives the RFQ size. Only non-participating MMs are blind. |
| "Your information is protected from us." / "Even we can't see your trade." | The operator holds the master key and decrypts to build the transaction.            |
| "Anonymous" / "untraceable" / "private on-chain"                           | The settled transaction is fully public.                                            |
| "Trustless" / "non-custodial settlement with no trusted party"             | The backend builds the transaction; that is a trusted party.                        |
| "End-to-end encrypted."                                                    | Encryption covers one column at rest, for one window.                               |
| "Fully confidential" / "zero-knowledge"                                    | Not implemented. No ZK, TEE, threshold or MPC construction exists (`ADR-0005`).     |

Any UI string, error message, tooltip or marketing line that states one of these is a defect, and
`06_PRODUCT_REQUIREMENTS.md` §2.1 carries the same prohibition for the product surface.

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

**Revision 3 additions** — the tests that decide whether the R3 corrections are real:

| #   | Test                                                                | Asserts                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15  | `privacy/rfq-payload-discloses-exactly-the-minimum.test.ts` (R3-01) | The participating-MM payload contains market, direction, RFQ size and quote window **and no other key** — no wallet, no `min_out_raw`, no user id, no salt. A key allow-list, not a denylist. |
| 16  | `privacy/non-participant-mm-sees-nothing.test.ts` (R3-01)           | An MM not in `rfq_participants` receives no payload and every MM-facing route returns 404/403 rather than an empty object                                                                     |
| 17  | `privacy/wallet-not-disclosed-before-broadcast.test.ts` (R3-01)     | No MM-facing response, log line or event payload contains `owner_wallet` before an execution reaches `SUBMITTED`                                                                              |
| 18  | `privacy/commitment-salt-never-published.test.ts` (R3-02)           | The memo payload and every receipt field are asserted **not** to contain the salt bytes; the salt is absent from all MM responses                                                             |
| 19  | `privacy/commitment-salt-reads-are-audited.test.ts` (R3-02)         | Every read of `intent_commitments.commitment_salt` emits an `audit_events` row with action `commitment_salt.read`                                                                             |
| 20  | `retention/salt-survives-ciphertext-purge.test.ts` (R3-02)          | Runs the shipped retention job; asserts ciphertext gone and salt byte-identical. **Partially covered by the schema validator today** (see below)                                              |
| 21  | `retention/owner-wallet-purge.test.ts` (R3-04)                      | Purge nulls `owner_wallet` and sets `wallet_purged_at`; `owner_user_id` and `commitment` survive; the two half-purge states are rejected                                                      |
| 22  | `db/execution-tx-state-matrix.test.ts` (R3-03)                      | All 24 `(state, tx_state)` pairs match §2.10.2. **Partially covered by the schema validator today**                                                                                           |

**None of tests 1–22 exist yet.** They are listed because the privacy claim is not permitted to be
made until they pass (`TESTING_STATUS.md` §5). Test 12 is the one that decides whether the
commitment fix is real or cosmetic.

**What _is_ covered today, at T3 (executed test + negative control), not T1.** Two of the Revision 3
properties are enforced at the schema level and are proven by `scripts/validate-schema.mjs` (79
assertions) plus `scripts/validate-schema.negtest.mjs` (16 controls):

- the **salt survives the real retention job** while the ciphertext is destroyed — assertion
  `R3-02/04: after the real job — ciphertext gone, salt intact (32 B), ...`, with negative control
  **N-11** injecting `DELETE FROM intent_commitments` into the job;
- the **`owner_wallet` purge and both half-purge states** — assertions
  `R3-04: owner_wallet nulled without wallet_purged_at`,
  `R3-04: wallet_purged_at set while owner_wallet is still present`, and
  `R3-04: purge removes only the wallet; owner_user_id and commitment survive`.

Those are **schema-level** guarantees. They do not replace tests 18–22, which exercise the
application layer (payload allow-lists, audit emission, the job's TypeScript implementation). The
distinction matters: the database proves the invariant cannot be violated _by a statement_, while
the application tests prove the code never tries to.

## 10. Retention — "for how long" (authoritative schedule in `ADR-0006` §5.2)

§3 promises to say how long each thing is hidden. This is the summary; the executable statements
are in `13_DATABASE_DESIGN.md` §5 and the per-field inventory is `ADR-0006` §3.

| Data                                                          | Retention                 | Mechanism                                                 |
| ------------------------------------------------------------- | ------------------------- | --------------------------------------------------------- |
| `intent_secrets` (ciphertext, nonce, key_version only)        | terminal state + 90 d     | `DELETE` of the row — **the salt is not here**            |
| **`intent_commitments` (salt + commitment)**                  | **permanent**             | **no delete path exists** (three mechanisms)              |
| `intents.owner_wallet`                                        | terminal state + 90 d     | `UPDATE … SET NULL` + `wallet_purged_at`                  |
| `intents` plaintext mirrors (`outcome`, `side`, `expires_at`) | terminal state + 90 d     | `UPDATE … SET NULL` + `mirrors_purged_at`                 |
| `intents.commitment`, `state`, `owner_user_id`                | permanent                 | — (receipts and the memo refer to it)                     |
| `rfq_sessions`, `rfq_participants`, `quotes`                  | 1 y                       | `DELETE`                                                  |
| `routing_decisions.candidates_json`                           | 1 y                       | emptied, decision retained                                |
| `executions.unsigned_tx_b64`                                  | 90 d after terminal state | `UPDATE … SET NULL`, `tx_state='PURGED'` + `tx_purged_at` |
| `executions.error_detail`                                     | 30 d                      | `UPDATE … SET NULL` + `error_purged_at`                   |
| `executions.plan_json` (confirmed)                            | permanent                 | —                                                         |
| `executions.plan_json` (not confirmed)                        | 90 d after terminal state | `UPDATE … SET NULL` + `plan_purged_at`                    |
| `receipts`, `receipt_verifications`                           | permanent                 | — (public on-chain)                                       |
| `domain_events`, `audit_events`                               | 1 y                       | archived                                                  |
| Application logs (allow-listed fields, no bodies)             | 30 d                      | rolled off                                                |
| Backups                                                       | ≤ 35 d rolling            | managed-Postgres schedule                                 |

**Revision 2's first row read "ciphertext, nonce, commitment salt, 90 d".** That single row was the
R3-02 defect in this document: it promised to delete the salt that receipt verification depends on.
The salt has its own row now, and its retention is "permanent, no delete path".

**What the `owner_wallet` purge does and does not achieve.** It removes the **intent → wallet join**.
It does **not** remove the address from the database: `wallet_links.address` retains it for the life
of the account, `auth_nonces.wallet` retains it for ≤ 5 minutes, and `intents.owner_user_id` is
retained. The account↔wallet link survives; only the per-intent link is dropped. **This is not
anonymisation and no document may call it that.**

**Two honest limits on "deleted":**

1. A hard `DELETE` removes the row from the **live** database. It remains in encrypted backups
   until they age out (≤ 35 days). "Deleted" never means instantly erased everywhere.
2. The retention windows (90 d / 1 y) are **engineering judgement for a dispute window**. No
   legal, product or sponsor requirement has been cited for them (P2-Q1). Stating them without
   that caveat would be exactly the kind of unsourced claim this repository forbids.

The user-facing statement is: _"we delete your size and limit price from our database; the record
that a trade happened remains, because it is public on Solana."_
