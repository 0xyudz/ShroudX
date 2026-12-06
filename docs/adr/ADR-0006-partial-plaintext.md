# ADR-0006 (REVISED 5) — Sensitive-data inventory and lifecycle

**Status:** **ADOPTED (pending review) — NOT APPROVED.** Supersedes ADR-0006 (revisions 1–4).
**Date:** 2026-12-05 (Revision 5 note added 2026-12-06)
**Scope:** every persisted table and artifact that can contain intent terms — not only
`trading_intents`.

**Corrections in revision 2 (each responds to an architecture-review finding):**

| #   | Finding                                                                                                   | Where |
| --- | --------------------------------------------------------------------------------------------------------- | ----- |
| 1   | Revision 1 disclosed only `trading_intents`; every other table was left unclassified                      | §3    |
| 2   | `executions.unsigned_tx_b64` was called INTERNAL "because it contains public tx data" — **false**         | §3.5  |
| 3   | `routing_decisions.candidates_json` was called "NEVER contains confidential fields" — **false**           | §3.4  |
| 4   | `rfq_sessions.amm_quote_json` was never classified                                                        | §3.3  |
| 5   | Retention on `trading_intents` was not executable (see ADR-0006 §5 / `intent_secrets`)                    | §5    |
| 6   | The quote-signature payload includes `min_out_raw`, which §4.2 says the MM never receives — contradiction | §7.1  |
| 7   | The commitment is an unsalted hash over the secret amounts — a key-independent oracle                     | §7.2  |
| 8   | "Never persisted in plaintext" was contradicted by other documents                                        | §2.1  |

**Corrections in revision 4 (R4 findings from the ten-finding review):**

| #         | Finding                                                                                                                                                                                                                                                                                                                           | Where                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R4-02** | §7.2 described the commitment as "a salted hash" without ever specifying the fields, ordering, encoding, domain separation or salt handling — so two implementations could not agree. §7.2 now points at the one canonical construction in `08_PRIVACY_MODEL.md` §4.3.1, and §3.2.1's salt policy was rewritten around it         | §7.2, §3.2.1, §5.1.1 |
| **R4-06** | "The salt never leaves the platform" was false: `GET /api/intents/:id/commitment` returns it to the owning trader. The claim is **withdrawn**; §5.1.1 is now a nine-row reader table, and a non-owning trader gets `404`, not `403`                                                                                               | §5.1.1               |
| **R4-07** | §3.7 called every receipt field "on-chain observable". Three are not: `amm_baseline_out_raw`, `price_improvement_raw`/`improvement_bps` and the `receipt_verifications` rows are SHROUDX-COMPUTED. New §3.7.1/§3.7.2 give the four provenance classes and a field-by-field table; `baselineIndependentlyVerifiable` stays `false` | §3.7.1, §3.7.2       |
| **R4-10** | "Purged" was used to mean four different operations. §3.2.1 now distinguishes wallet-field purge (yes), pseudonymisation (partially), anonymisation (**no**) and complete erasure (**no**), and lists the linkage that survives                                                                                                   | §3.2.1               |

**Revision 5 note (R5-D-01/02/03, D-043) — no status change.** This ADR points at
`08_PRIVACY_MODEL.md` §4.3.1 as the one canonical commitment. Revision 5 found that §4.3.5's published
golden vector is **not** reproducible from §4.3.1 (`0x7c` vs `0x00` separator), and that the R4-02 gate
recomputes only the outer digest over hardcoded inner constants. **The commitment layer is on hold
pending OQ-12**, and no commitment implementation may proceed. The §4.3.7 salt-reader matrix remains
`T1` (documentation-only) because `packages/predict-adapter/src/index.ts` is `export {}`. This ADR is
**not approved**, and nothing here supports a claim of anonymity or complete erasure. See
`31_COMMITMENT_AND_PRIVACY_VERIFICATION.md`.

**Revision 6 note (2026-12-07) — implementation authorised; values still proposed.** The "on hold"
clause was superseded: Revision 6 implemented the commitment (`packages/crypto`, 48 tests, 11/11
mutants) and repaired the gate (124/124, 6/6 inner-preimage mutants, with the R5 blindness reproduced as
a positive control). The hold on _treating the digest as settled_ remains. Specifically:

- **D-044** — "the formula is authoritative, every preimage boundary uses `0x00`" — is
  **`PROPOSED — PENDING REVIEW`**, not adopted. It changes a normative contract (the §4.3.5 vector, the
  validator constants and the seed rows), so **OQ-12 stays open**.
- The §4.3.7 reader matrix is **unchanged**: 3 yes / 6 no. What is new is a real-PostgreSQL verification
  that the retention role holds **zero** privileges on `intent_commitments`, that the append-only
  trigger refuses `DELETE`/`UPDATE`, and that the 32-byte salt `CHECK` is enforced (`docs/38`). That is
  a **storage** control; there is still no route, query layer or policy code, so the matrix itself
  remains `T1`.
- **The salt is permanent and is never deleted.** No path deletes it, by design. Any statement that
  salts are deleted after retention is false.
- **This ADR is still not approved**, and nothing here supports a claim of anonymity, unlinkability or
  complete erasure. The AEAD envelope and Ed25519 signatures this ADR describes are **unimplemented**
  (TD-24), so the package is a commitment primitive, not a privacy layer.

**Corrections in revision 3 (R3 findings from the cross-document review):**

| #         | Finding                                                                                                                                                                                           | Where            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| **R3-01** | §2.1 claimed size is withheld from market makers "until settlement", while §2.3 said a participating MM learns RFQ size. Both could not be true; the claim was unconditional over "market makers" | §2.1, §2.3, §2.4 |
| **R3-02** | `intent_secrets` held the deletable ciphertext **and** the permanently-retained `commitment_salt` in one row; the retention `DELETE` destroyed the salt                                           | §3.2, §5.1, §7.2 |
| **R3-03** | §3.5.1 defined a retention case for `state = 'REJECTED'`, which is **not a member of the execution state enum** — an unimplementable rule                                                         | §3.5.1           |
| **R3-04** | §3.2 said `intents.owner_wallet` was "purged with the intent mirror", but the column was `NOT NULL` and no statement purged it                                                                    | §3.2             |

---

## 1. Why this ADR exists

Revision 1 answered a narrow question ("why are `outcome`/`side` plaintext?") and then made a
broad claim ("amounts are never persisted in plaintext"). The broad claim is **false** against the
Phase 2 schema, and a privacy document that is false is worse than one that is silent, because it
is load-bearing for user-facing copy.

This revision replaces the narrow disclosure with a **complete inventory**. Every column and
artifact that can carry intent terms is listed, classified, and given a reader set, an encryption
status, a public-disclosure point, a retention period and a deletion behaviour.

---

## 2. The trust model, stated once, without softening

### 2.1 What SHROUDX actually guarantees

> **SHROUDX encrypts a trading intent's size and limit price in the intent row. It discloses the
> minimum terms needed to quote — market, direction and RFQ size — to _participating_ market makers
> only, and it discloses the trader's wallet address to nobody until the trader's own signed
> transaction reaches the chain. It does not keep intent terms out of every other table. The
> backend operator can read every term, because it must decrypt the intent to build the transaction
> the trader signs. Before settlement, some artifacts (`executions.plan_json`,
> `routing_decisions.*`, `rfq_sessions.amm_quote_json`) contain derived amounts in plaintext. After
> settlement, the trade is fully public on Solana.**

That is the whole claim. Anything stronger is unsupported.

**What changed in revision 3 and why.** Revision 2 said size was withheld from market makers "until
settlement". That was false for any MM that actually quotes: **an MM cannot price a size it is not
told.** §2.3 simultaneously said a participating MM learns RFQ size. The two statements could not
both hold, and the unconditional wording ("withheld from market makers") was the wrong one — it
would have become user-facing copy. The corrected claim is scoped to **non-participating** market
makers and to the wallet address, and it is precise about what a participant receives.

### 2.2 The four statements that must never appear again

| Retired claim                                                                                                                                        | Why it is false                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Amounts are never persisted in plaintext."                                                                                                          | `executions.plan_json` contains `in_amount_raw`/`out_amount_raw`/`amm_min_out`; `routing_decisions` contains the baseline and every candidate's amounts.                                              |
| "`unsigned_tx_b64` is INTERNAL — it contains only public transaction data."                                                                          | It is a **complete, unsigned settlement message** including every transfer amount, derived **before** the trader or MM has signed. It is a pre-settlement artifact and is not public until broadcast. |
| "`candidates_json` never contains confidential fields."                                                                                              | Rejected candidates carry their quoted `in_amount_raw`/`out_amount_raw`; the set of candidates plus the winner discloses the trader's floor by arithmetic.                                            |
| "The only place plaintext intent exists is inside a request scope; it is never cached, never logged, never persisted." (`11_SYSTEM_ARCHITECTURE.md`) | Contradicted by the tables above. Corrected in `11_SYSTEM_ARCHITECTURE.md` §8.                                                                                                                        |

**Retired in revision 3 (R3-01):**

| Retired claim                                                                                | Why it is false                                                                                                                                 |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| "Size and limit price are withheld from market makers until settlement."                     | A **participating** MM receives the RFQ size, because it cannot quote otherwise. Only **non-participating** MMs and the public are blind to it. |
| "The trader's wallet address is withheld from market makers until settlement." (unqualified) | Correct in effect but imprecise about _when_: see §2.3.1, which names the exact moment the address becomes visible and to whom.                 |
| Any claim that SHROUDX protects a user's information **from the backend operator**.          | The operator holds the master key and must decrypt to build the transaction. It is a stated non-guarantee, not a footnote (§2.4).               |

### 2.3 The honest adversary statement

- A **database reader** (backup theft, replica access, SQL injection with read grants) learns
  market, side, timing, size, limit price and the full settlement plan. Encryption at rest
  protects only the `intent_secrets` envelope (§5), not the derived artifacts.
- A **compromised application server** learns everything, always. It holds the master key.
- A **non-participating market maker** learns nothing about the intent: it is not notified, receives
  no RFQ payload, and cannot observe the intent through any MM-facing endpoint.
- A **participating market maker** learns the market, the direction, the RFQ size, the expiry of the
  quote window, and its own quote's terms. It does **not** learn the trader's wallet address before
  the settlement transaction is on-chain, the trader's `min_out_raw`, or any other MM's quote (§2.3.1).
- A **passive chain observer** learns everything after settlement; nothing before it except
  ordinary wallet activity.

No anonymity claim is made anywhere. SHROUDX is not an anonymity system.

### 2.3.1 Exactly what a market maker learns, and exactly when

This subsection is normative: `08_PRIVACY_MODEL.md` §2, `11_SYSTEM_ARCHITECTURE.md` §5 and any
product-facing copy must agree with this table, not paraphrase it.

**Participating vs non-participating.** A market maker is _participating_ for an intent when it is
in `rfq_participants` for that intent's RFQ — i.e. it was selected by the MM-eligibility rules and
notified. Every other approved MM is _non-participating_ for that intent.

| Item                                            | Non-participating MM | Participating MM                                       | Public / chain observer | When exactly           |
| ----------------------------------------------- | -------------------- | ------------------------------------------------------ | ----------------------- | ---------------------- |
| Market (`market_id`)                            | **no**               | **yes** — required to price                            | at settlement           | RFQ open               |
| Direction (`outcome`, `side`)                   | **no**               | **yes** — required to price                            | at settlement           | RFQ open               |
| **RFQ size** (the `in_amount_raw` being quoted) | **no**               | **yes** — **an MM cannot quote a size it is not told** | at settlement           | RFQ open               |
| Trader's `min_out_raw` (limit price)            | **no**               | **no** — never disclosed                               | never                   | —                      |
| Trader's wallet address                         | **no**               | **no**, until the transaction is broadcast             | at settlement           | see below              |
| Other MMs' quote terms                          | **no**               | **no** — sealed quotes, one MM per request             | at settlement           | —                      |
| Other MMs' identities for this RFQ              | **no**               | **no** — no endpoint enumerates participants           | never                   | —                      |
| The `commitment_salt`                           | **no**               | **no**                                                 | never                   | —                      |
| `intents.expires_at` (as RFQ window)            | **no**               | **yes** — the quote window it must sign against        | never directly          | RFQ open               |
| The final routing decision / losing quotes      | **no**               | **no**                                                 | **no**                  | never published (§3.6) |

**When the trader's wallet address becomes visible.** The address is not sent to an MM at RFQ time,
at quote time, or at plan time. It becomes visible in exactly three ways, and there is no fourth:

1. **On-chain, at broadcast.** The trader is the fee payer and the owner of the collateral ATAs, so
   the transaction message contains the address. Any MM watching the mempool or the chain learns it
   **when the trader submits**, not when the platform selects the MM's quote. This is unavoidable and
   is a property of Solana, not of SHROUDX.
2. **If the MM is the counterparty of the winning plan**, the MM's own SPL transfer appears in that
   same transaction — so it necessarily sees the counterparty address at the same moment, from the
   chain.
3. **If the trader chooses to reveal it** (e.g. contacting support). Not a platform disclosure.

**What this means honestly:** the platform does not hand the address to MMs, and it does not let an
MM link an intent to a wallet _before_ submission. It cannot prevent an MM from reading the chain
after submission. The privacy gain is real but bounded: it is a _pre-submission_ linkage protection,
not anonymity. `08_PRIVACY_MODEL.md` §8 states the same boundary in user-facing words.

**A participating MM also learns the RFQ size, and that is a genuine disclosure.** It is the single
largest privacy concession in the design: an MM that is told "buy YES on market M, size 50,000 USDC"
knows the size before settlement. What it does _not_ get is the trader's identity, the floor, or
other MMs' prices. This is disclosed in `06_PRODUCT_REQUIREMENTS.md` §2.1 and
`09_TRUST_ASSUMPTIONS.md` §5 rather than described as "size is hidden from market makers".

### 2.4 What SHROUDX explicitly does not protect against

| Non-guarantee                                                            | Why                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Protection of intent terms **from the backend operator**                 | The operator holds the master key and must decrypt to build the transaction the trader signs. This is architectural, not a bug. |
| Protection from a **database reader** of derived artifacts               | `plan_json`, `candidates_json`, `quotes.*_raw` and `amm_quote_json` are plaintext before settlement (OQ-8).                     |
| Hiding the wallet address from a **chain observer after submission**     | The trader is the fee payer; the address is in the message.                                                                     |
| Hiding the **size** from a **participating MM**                          | An MM cannot quote a size it is not told (§2.3.1).                                                                              |
| Hiding the fact that _a_ trade happened, or its market, after settlement | Fully public on Solana.                                                                                                         |
| Any anonymity, unlinkability or "trustlessness" claim                    | Not provided. See `09_TRUST_ASSUMPTIONS.md`.                                                                                    |

**No document, endpoint, log line or UI string may claim otherwise.** `08_PRIVACY_MODEL.md` is the
disclosure surface; this table is its source of truth.

---

## 3. Complete sensitive-data inventory

**Classification scale**

| Class               | Meaning                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **SECRET**          | Key material or credential. Compromise = fund or identity loss. Never readable by application roles.              |
| **CONFIDENTIAL**    | Intent terms before settlement. Reading it before settlement is a privacy breach.                                 |
| **INTERNAL**        | Derived/pre-settlement operational data. Not public until broadcast, but not encrypted and readable by operators. |
| **PUBLIC-ON-CHAIN** | Becomes public at confirmation. Confidentiality ends there.                                                       |
| **PUBLIC**          | Non-sensitive by nature.                                                                                          |

### 3.1 `users`, `wallet_links`, `auth_nonces`

| Field                  | Class                                      | Readable by                                    | Encrypted at rest | Becomes public                            | Retention                 | Deletion                  |
| ---------------------- | ------------------------------------------ | ---------------------------------------------- | ----------------- | ----------------------------------------- | ------------------------- | ------------------------- |
| `users.role`           | PUBLIC                                     | app, operator                                  | n/a               | never                                     | account life              | cascade on account delete |
| `wallet_links.address` | **CONFIDENTIAL** (pseudonymous identifier) | app, operator; **never** MMs before settlement | volume-level only | at first settlement (trader is fee payer) | account life              | cascade on account delete |
| `wallet_links.cluster` | PUBLIC                                     | app                                            | n/a               | n/a                                       | account life              | cascade                   |
| `auth_nonces.nonce`    | INTERNAL                                   | app                                            | no                | never                                     | ≤ 5 min past `expires_at` | scheduled purge           |
| `auth_nonces.wallet`   | CONFIDENTIAL                               | app                                            | no                | never                                     | as above                  | scheduled purge           |
| `auth_nonces.used_at`  | INTERNAL                                   | app                                            | no                | never                                     | as above                  | scheduled purge           |

The wallet address is the join key between a pseudonymous account and a public chain identity.
It is **not** encrypted (it must be indexed for lookups), and that is disclosed rather than
implied away.

### 3.2 `trading_intents` → replaced by `intents` + `intent_secrets` + `intent_commitments`

Revision 1 had one table holding both the routing mirrors and the AEAD envelope. That makes the
retention policy in §5 **inexecutable**: deleting the ciphertext means either deleting the row
(destroying the commitment and the FK target for receipts/executions) or nulling a `NOT NULL`
column.

**Revision 3 splits it in two, because the two fields have opposite retention rules.** Revision 2
moved the ciphertext into `intent_secrets` but left `commitment_salt` there — and the salt must
survive forever while the ciphertext must be deleted after 90 days. One row cannot have two
retention rules, and the retention job's `DELETE` would have destroyed the salt (§5.1). The salt now
lives in `intent_commitments`, a table with **no delete path at all**.

| Field                                | Class                                  | Readable by                                                                                   | Encrypted at rest                                 | Becomes public                                                | Retention              | Deletion                                                        |
| ------------------------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------- |
| `intents.commitment`                 | PUBLIC                                 | app, MM (via RFQ), chain (memo)                                                               | n/a (hash)                                        | **at settlement**, in the memo                                | permanent              | never                                                           |
| `intents.owner_user_id`              | CONFIDENTIAL                           | app, operator                                                                                 | no                                                | never (linkage is inferable from chain, not from this column) | account life           | `ON DELETE RESTRICT` while receipts exist                       |
| `intents.owner_wallet`               | CONFIDENTIAL                           | app, operator                                                                                 | no                                                | at settlement                                                 | intent life + 90 d     | **purged: `owner_wallet = NULL` + `wallet_purged_at`** (§3.2.1) |
| `intents.market_id`                  | PUBLIC                                 | app, MM, anyone                                                                               | n/a                                               | at settlement                                                 | permanent (receipt FK) | never                                                           |
| `intents.outcome`                    | **CONFIDENTIAL (disclosed plaintext)** | app, operator, **participating MM**                                                           | no                                                | at settlement                                                 | intent life + 90 d     | purged on schedule                                              |
| `intents.side`                       | **CONFIDENTIAL (disclosed plaintext)** | as above                                                                                      | no                                                | at settlement                                                 | intent life + 90 d     | purged on schedule                                              |
| `intents.expires_at`                 | CONFIDENTIAL (weak)                    | app, operator, participating MM (as RFQ window)                                               | no                                                | never directly                                                | intent life + 90 d     | purged                                                          |
| `intents.state`                      | INTERNAL                               | app, operator                                                                                 | no                                                | never                                                         | permanent (audit)      | never                                                           |
| `intents.created_at`                 | INTERNAL                               | app, operator                                                                                 | no                                                | approximately, at settlement                                  | permanent              | never                                                           |
| `intent_secrets.ciphertext`          | **CONFIDENTIAL**                       | app (in-process, per request)                                                                 | **XChaCha20-Poly1305**                            | at settlement (the amounts are on-chain)                      | intent life + 90 d     | **hard `DELETE` of the row**                                    |
| `intent_secrets.nonce`               | —                                      | app                                                                                           | n/a                                               | never                                                         | as above               | with the row                                                    |
| `intent_secrets.key_version`         | INTERNAL                               | app, operator                                                                                 | no                                                | never                                                         | as above               | with the row                                                    |
| `intent_commitments.commitment_salt` | **CONFIDENTIAL**                       | app (audited read), owning trader, operator/auditor — **never MMs, never the retention role** | no (random 32 bytes; anti-enumeration, not a key) | **never** — not in the memo, not in the receipt               | **permanent**          | **never — no delete path exists** (§5.1)                        |
| `intent_commitments.commitment`      | PUBLIC                                 | app, trader, operator, chain (memo)                                                           | n/a (hash)                                        | at settlement, in the memo                                    | **permanent**          | never                                                           |
| `intent_commitments.salt_created_at` | INTERNAL                               | app, operator                                                                                 | no                                                | never                                                         | permanent              | never                                                           |

`intent_secrets` contains `amount_raw`, `min_out_raw`, `slippage_bps` and the MM allow-list inside
the AEAD envelope — and **nothing else**. **These are the only fields in the schema that are
encrypted.**

#### 3.2.1 `owner_wallet` is purged — the R3-04 correction

Revision 2 stated that `intents.owner_wallet` was "purged with the intent mirror". **It was not.**
The column was `NOT NULL` and the retention job had no statement touching it, so the documented rule
was unimplementable — a retention claim with no SQL behind it.

Two options existed and one was chosen:

| Option                                         | Consequence                                                                                                                   | Verdict    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Retain it permanently, correct the documents   | The address is already public on-chain at settlement, so keeping it costs no confidentiality that settlement does not destroy | Not chosen |
| **Make it nullable, purge it, mark the purge** | Removes the pre-settlement account→intent linkage after 90 days, and makes the rule executable                                | **Chosen** |

**Decision: purge it**, via `owner_wallet = NULL` plus `wallet_purged_at`, guarded by two paired
`CHECK`s so a half-purge is unrepresentable (`13_DATABASE_DESIGN.md` §2.4.1).

**What the purge does and does not achieve — stated plainly, because it is easy to overclaim:**

- It removes the **intent → wallet join** for intents terminal more than 90 days ago.
- It does **not** remove the address from the database. `wallet_links.address` retains it for the
  life of the account, `auth_nonces.wallet` retains it for ≤ 5 minutes, and `intents.owner_user_id`
  is **retained**. The account↔wallet link therefore survives; only the per-intent link is dropped.
- Historical receipt verification is **unaffected**: verification uses the commitment, the salt and
  the chain, never `owner_wallet`.

**R4-10 — the four operations, distinguished, because revision 3 used one word for all of them.**
The purge above is **field-level redaction of one column**, and nothing more. Calling it
"anonymisation" (or implying the trader becomes unlinkable) would be false, and R4-10 found the
vocabulary being used loosely. The distinctions:

| Operation                                    | What it means here                                                                                        | Does SHROUDX do it?                                                                                                                                                         |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Wallet-field purge**                       | `intents.owner_wallet → NULL` + `wallet_purged_at`, 90 d after terminal. One column, one row class.       | **yes** — `13_DATABASE_DESIGN.md` §2.14.1 R2                                                                                                                                |
| **Pseudonymisation**                         | Replace the identifier with a stable surrogate so records stay correlatable but not directly identifying. | **partially, by accident**: `owner_user_id` (a UUID) remains on the intent, so the intent is still attributable to an account — just not directly to an address in that row |
| **Anonymisation**                            | No party, including the platform, can re-identify. Irreversible and unlinkable.                           | **no** — the platform retains `owner_user_id`, and `wallet_links` retains the address                                                                                       |
| **Complete erasure (right to be forgotten)** | The data is gone from primary storage, backups, WAL, replicas and any restoration.                        | **no** — see the limitation table below                                                                                                                                     |

**What linkage actually survives a purge, traced field by field.** This is the table R4-10 asked for;
it is the whole answer, and it is why the purge is not called anonymisation:

| Surviving record                              | Links to                     | Retention                                   | Recoverable by                         |
| --------------------------------------------- | ---------------------------- | ------------------------------------------- | -------------------------------------- |
| `intents.owner_user_id`                       | the account                  | permanent (never purged)                    | app, operator                          |
| `wallet_links.address` (for that user)        | the account → address        | life of the account                         | app, operator                          |
| `intents.commitment` / `intent_commitments`   | the intent, permanently      | permanent                                   | app, operator, owning trader, on-chain |
| `receipts.*`                                  | the intent → the on-chain tx | permanent                                   | anyone (public by design)              |
| `domain_events` (settlement events)           | intent → timestamp           | 1 y in the table, then archived permanently | app, operator                          |
| `audit_events` (incl. `commitment_salt.read`) | actor → intent               | 1 y in the table, then archived permanently | app, operator                          |
| `auth_nonces.wallet`                          | address                      | ≤ 5 minutes                                 | app                                    |
| `executions.tx_signature`                     | the on-chain transaction     | permanent                                   | anyone                                 |

**Therefore: a party holding the database can re-link a purged intent to an account and, via
`wallet_links`, to a wallet address, and from there to the public on-chain transaction.** The purge
removes one convenient join; it does not break the chain. Any document claiming otherwise is wrong.

**Backups, WAL, replicas and restoration — the honest limits.** A row-level `UPDATE` does not reach
copies already made:

| Surface                       | Effect of the purge                                   | Bound                                                             |
| ----------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------- |
| Managed-Postgres backups      | The pre-purge value persists until the backup expires | ≤ 35 days (`13_DATABASE_DESIGN.md` §5)                            |
| WAL / point-in-time recovery  | The old tuple remains replayable for the PITR window  | provider PITR window (≤ 35 days, same bound)                      |
| Read replicas                 | The purge replicates, with replication lag            | seconds; **not instantaneous**                                    |
| A restored backup             | Restores the pre-purge value and re-creates the join  | until the backup ages out; a restore is a **re-disclosure event** |
| Snapshots taken for analytics | Not covered by this schema at all                     | **uncontrolled** — recorded as TD-18                              |

**Consequence for user-facing copy.** The product may say: _"We remove the wallet address from the
intent record 90 days after it settles."_ It may **not** say: _"We delete your data"_, _"your trades
are unlinkable"_, _"we erase your identity"_, or _"erasure is complete"_. The banned-claim gate
enforces this (`scripts/banned-claims-baseline.json`).

No document may describe this purge as anonymisation, and none does.

### 3.3 `rfq_sessions`, `rfq_participants`

| Field                                           | Class            | Readable by                                      | Encrypted at rest | Becomes public                                            | Retention                     | Deletion            |
| ----------------------------------------------- | ---------------- | ------------------------------------------------ | ----------------- | --------------------------------------------------------- | ----------------------------- | ------------------- |
| `rfq_sessions.amm_baseline_out_raw`             | **CONFIDENTIAL** | app, operator                                    | **no**            | at settlement (it is the reference price the trader beat) | 1 y with the routing decision | purged with the RFQ |
| `rfq_sessions.amm_quote_json`                   | **CONFIDENTIAL** | app, operator                                    | **no**            | at settlement                                             | 1 y                           | purged with the RFQ |
| `rfq_sessions.opened_at` / `closes_at`          | INTERNAL         | app, operator, participating MM (its own window) | no                | approximately                                             | 1 y                           | purged              |
| `rfq_sessions.state`                            | INTERNAL         | app, operator                                    | no                | never                                                     | 1 y                           | purged              |
| `rfq_participants.mm_id`                        | INTERNAL         | app, operator, that MM                           | no                | never                                                     | 1 y                           | purged              |
| `rfq_participants.notified_at` / `responded_at` | INTERNAL         | app, operator                                    | no                | never                                                     | 1 y                           | purged              |

**`amm_quote_json` is the most under-classified field in the previous schema.** It contains the
full AMM quote for the **full intent size** — i.e. a near-exact reconstruction of `amount_raw` in
a market with a known reserve state. Revision 1 did not classify it at all. It is CONFIDENTIAL,
it is **not** encrypted, and it is retained for 1 year.

**Why not encrypt it?** Because it must be re-read by the routing and dispute-replay paths, and
because the baseline is _supposed_ to be publishable after settlement. Encrypting it would add key
management to a field whose confidentiality window is bounded by the settlement. **The trade-off
is disclosed here instead of being hidden behind an "encrypted at rest" claim.** If the reviewer
requires pre-settlement encryption, the change is mechanical (wrap in the same AEAD envelope) and
is tracked as **OQ-8**.

### 3.4 `quotes`

| Field                                   | Class            | Readable by                                                           | Encrypted at rest | Becomes public                                           | Retention | Deletion |
| --------------------------------------- | ---------------- | --------------------------------------------------------------------- | ----------------- | -------------------------------------------------------- | --------- | -------- |
| `quotes.in_amount_raw`                  | **CONFIDENTIAL** | app, operator, **owning MM**                                          | **no**            | at settlement (the MM leg's transfer amount is on-chain) | 1 y       | purged   |
| `quotes.out_amount_raw`                 | **CONFIDENTIAL** | app, operator, owning MM                                              | **no**            | at settlement                                            | 1 y       | purged   |
| `quotes.price_num` / `price_den`        | CONFIDENTIAL     | app, operator, owning MM                                              | no                | derived from chain                                       | 1 y       | purged   |
| `quotes.min_fill_in_raw` / `max_in_raw` | CONFIDENTIAL     | app, operator, owning MM                                              | no                | never (commercial terms)                                 | 1 y       | purged   |
| `quotes.min_out_floor_raw`              | CONFIDENTIAL     | app, operator, owning MM                                              | no                | never                                                    | 1 y       | purged   |
| `quotes.signature`                      | PUBLIC           | app, operator, anyone (it is a signature over public-by-intent terms) | n/a               | never published, but not sensitive                       | 1 y       | purged   |
| `quotes.nonce`                          | INTERNAL         | app, operator                                                         | no                | never                                                    | 1 y       | purged   |
| `quotes.rejection_code`                 | INTERNAL         | app, operator, owning MM                                              | no                | never                                                    | 1 y       | purged   |
| `quotes.state`, timestamps              | INTERNAL         | app, operator                                                         | no                | never                                                    | 1 y       | purged   |

A quote's `in_amount_raw` **is** the RFQ size, which the participating MM already knows. The
confidentiality that matters is **cross-MM**: MM A must not learn MM B's quote. That is enforced by
row-level API scoping, not by encryption — and it is a weaker guarantee, stated plainly.

### 3.5 `executions` — the corrected classification

Revision 1 called `unsigned_tx_b64` INTERNAL "because it contains only public transaction data".
**That reasoning is wrong.** A transaction is public _after it is broadcast_. Before broadcast, an
unsigned message is a pre-settlement artifact that encodes every amount, every account and the
exact plan. Calling it public because it _will_ become public is the specific error the review
flagged.

| Field                                                     | Class                                                             | Readable by                 | Encrypted at rest | Becomes public                                        | Retention                                  | Deletion                            |
| --------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------- | ----------------- | ----------------------------------------------------- | ------------------------------------------ | ----------------------------------- |
| `executions.plan_json`                                    | **CONFIDENTIAL (pre-settlement)** → PUBLIC-ON-CHAIN after confirm | app, operator               | **no**            | at confirmation                                       | permanent if `CONFIRMED`; else 90 d        | column nulled + `plan_purged_at`    |
| `executions.unsigned_tx_b64`                              | **CONFIDENTIAL (pre-settlement)** → PUBLIC-ON-CHAIN after confirm | app, operator               | **no**            | at confirmation (the same message is the on-chain tx) | **90 d after terminal state**, then purged | **hard delete** of the column value |
| `executions.tx_state`                                     | INTERNAL                                                          | app, operator               | no                | never                                                 | permanent                                  | never                               |
| `executions.tx_purged_at` / `plan_purged_at`              | INTERNAL — the purge audit trail                                  | app, operator               | no                | never                                                 | permanent                                  | never                               |
| `executions.mm_signature`                                 | PUBLIC                                                            | app, operator, chain        | n/a               | at confirmation                                       | permanent                                  | never                               |
| `executions.tx_signature`                                 | PUBLIC                                                            | anyone                      | n/a               | at broadcast                                          | permanent                                  | never                               |
| `executions.error_code`                                   | INTERNAL                                                          | app, operator, trader (own) | no                | never                                                 | 1 y                                        | purged                              |
| `executions.error_detail`                                 | **CONFIDENTIAL** — may contain amounts                            | app, operator               | **no**            | never                                                 | **30 d**, then purged                      | **hard delete**                     |
| `executions.state`, `last_valid_block_height`, timestamps | INTERNAL                                                          | app, operator               | no                | never                                                 | permanent                                  | never                               |

#### 3.5.1 The retention rule that makes the classification executable

`plan_json` and `unsigned_tx_b64` are not "public" — they are **conditional**: public only if the
execution reached `CONFIRMED`. The rule is therefore state-dependent, and must be enforced by a
job, not by a comment.

**R3-03 correction.** Revision 2 wrote this rule in terms of `state = 'REJECTED'`. **There is no
`REJECTED` execution state.** The execution enum is
`BUILDING | AWAITING_MM_SIG | AWAITING_TRADER_SIG | SUBMITTED | UNKNOWN | CONFIRMED | EXPIRED |
FAILED` (`13_DATABASE_DESIGN.md` §2.10). The rule named a state that cannot exist, so it could
never have been implemented — the exact failure mode this ADR exists to prevent.

The intended case — _"the build failed before any transaction was produced, so there is nothing to
purge"_ — is **already representable** without a new state: it is `state = 'FAILED'` together with
`tx_state = 'NOT_BUILT'`. The `tx_state` tri-state (`NOT_BUILT` / `BUILT` / `PURGED`) is the
revision-3 addition that distinguishes _"no transaction was ever built"_ from _"a transaction was
built and has been purged"_. **No execution state was added**, because a state is a lifecycle
position and this is a property of one artifact.

The rule, restated against the real enum and the real columns:

```
IF state = 'CONFIRMED'
    -> plan_json retained permanently (it explains a real on-chain tx)
    -> unsigned_tx_b64 purged 90 d after terminal_at  (tx_state 'BUILT' -> 'PURGED')
IF state IN ('FAILED','EXPIRED')
    -> both purged 90 d after terminal_at
IF state = 'UNKNOWN'
    -> NOTHING is purged; the outcome is unresolved and the artifact is evidence.
       Purge only after reconciliation resolves it. Enforced by
       CHECK (tx_state <> 'PURGED' OR terminal_at IS NOT NULL) — UNKNOWN is non-terminal.
IF state = 'FAILED' AND tx_state = 'NOT_BUILT'   <-- the case revision 2 called 'REJECTED'
    -> nothing was built, so there is nothing to purge. plan_json (if any) purges on the
       ordinary 90-day schedule; unsigned_tx_b64 is already NULL.
```

**A never-submitted plan must never be retained under the justification "it is public anyway".**
That justification is false and it was the root of the previous misclassification.

**Why not add a `REJECTED` state to make revision 2's wording true?** Because a state must have a
lifecycle: entry conditions, exit transitions, and a place in the transition table. Adding one to
satisfy a sentence would create a state whose transitions are unjustified — the review explicitly
forbade introducing an execution state without that justification. The artifact property
(`tx_state`) is the honest representation, and it is testable: the validator attempts all 24
`(state, tx_state)` pairs and compares them against §2.10.2.

#### 3.5.2 Why not encrypt `plan_json` / `unsigned_tx_b64`?

Encrypting them is _possible_ but it does not remove the exposure that matters: the application
server decrypts on read, and the row exists precisely to be read by the execution and dispute
paths. The honest position is that these are plaintext at rest, readable by anyone with database
access, and retained for a bounded window. **Disclosed, not disguised.**

If the reviewer requires encryption here, it is the same mechanical change as OQ-8 and does not
alter the trust model.

### 3.6 `routing_decisions` — the corrected classification

Revision 1's comment claimed `candidates_json` "NEVER contains confidential fields". **It does.**
Each candidate carries `in_amount_raw`/`out_amount_raw`, and the winner's `objective_value_raw`
plus the mandatory `amm_baseline_out_raw` are all derived from the trader's size.

| Field                                                       | Class                                              | Readable by   | Encrypted at rest | Becomes public                                     | Retention                  | Deletion |
| ----------------------------------------------------------- | -------------------------------------------------- | ------------- | ----------------- | -------------------------------------------------- | -------------------------- | -------- |
| `candidates_json`                                           | **CONFIDENTIAL**                                   | app, operator | **no**            | never (losing quotes are never published)          | 1 y                        | purged   |
| `chosen_plan_json`                                          | **CONFIDENTIAL** → PUBLIC-ON-CHAIN at confirmation | app, operator | no                | at confirmation                                    | permanent (dispute replay) | never    |
| `amm_baseline_out_raw`                                      | **CONFIDENTIAL** → publishable after settlement    | app, operator | no                | at confirmation (see ADR-0008 §9.2 for the limits) | permanent                  | never    |
| `objective_value_raw`, `improvement_raw`, `improvement_bps` | CONFIDENTIAL                                       | app, operator | no                | derived, at confirmation                           | permanent                  | never    |
| `config_snapshot`                                           | INTERNAL                                           | app, operator | no                | never                                              | permanent                  | never    |
| `policy_flags`, `concavity_verified`                        | INTERNAL                                           | app, operator | no                | never                                              | permanent                  | never    |

**Inference risk, stated honestly:** `amm_baseline_out_raw` + `improvement_raw` + the chosen plan
reconstructs the trader's `amount_raw` and `min_out_raw` with high precision. Therefore
`routing_decisions` is a **full plaintext reconstruction of the intent**, unencrypted, retained for
a year. This is the single largest gap between the product's privacy claim and its storage, and it
is disclosed here rather than papered over.

### 3.7 `receipts`, `receipt_verifications`

Revision 3 classified **every** receipt amount field as `PUBLIC-ON-CHAIN` and stated that "every field
in them is readable from the chain". **That was wrong for three fields**, and R4-07 named them. The
classification is replaced by per-field provenance.

#### 3.7.1 Provenance classes — the only four that exist

| Class                              | Meaning                                                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CHAIN-OBSERVABLE**               | A verifier reads it directly from the confirmed transaction or its pre/post token balances. No trust in ShroudX required.                                 |
| **DERIVED-FROM-CHAIN**             | Computable by the verifier from CHAIN-OBSERVABLE values with a published formula. Still independently reproducible, but only if the formula is published. |
| **SHROUDX-COMPUTED**               | Produced by ShroudX's own arithmetic (router, fee split, baseline). A verifier can re-derive it only by trusting or reimplementing ShroudX's code.        |
| **NOT-INDEPENDENTLY-REPRODUCIBLE** | Not recoverable by a third party from public data at all — it is an assertion by ShroudX.                                                                 |

#### 3.7.2 Field-by-field provenance

| Field                       | Class                  | Where it comes from                                                                          | What a verifier can actually check                                                                   |
| --------------------------- | ---------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `tx_signature`              | **CHAIN-OBSERVABLE**   | the transaction itself                                                                       | everything: existence, slot, success, block time                                                     |
| `executed_at`               | **CHAIN-OBSERVABLE**   | `blockTime` of the confirmed tx                                                              | equality with the chain                                                                              |
| `intent_commitment`         | **CHAIN-OBSERVABLE**   | the settlement memo (v4 `Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH`)                       | the memo bytes contain exactly this digest                                                           |
| `market_id`                 | **CHAIN-OBSERVABLE**   | the market PDA the tx touched                                                                | the account list                                                                                     |
| `mm_pubkey`                 | **CHAIN-OBSERVABLE**   | the MM's SPL transfer signature in the same tx                                               | the signer list                                                                                      |
| **`amm_in_raw`**            | **CHAIN-OBSERVABLE**   | the trader's USDC transfer into the pm-AMM vault, read from pre/post balances                | exact equality with the balance delta                                                                |
| **`amm_out_raw`**           | **CHAIN-OBSERVABLE**   | the outcome-token transfer out of the pm-AMM vault, from pre/post balances                   | exact equality with the balance delta                                                                |
| **`mm_in_raw`**             | **CHAIN-OBSERVABLE**   | the trader's transfer to the MM                                                              | exact equality with the balance delta                                                                |
| **`mm_out_raw`**            | **CHAIN-OBSERVABLE**   | the MM's transfer to the trader                                                              | exact equality with the balance delta                                                                |
| **`fee_raw`**               | **DERIVED-FROM-CHAIN** | `floor(amm_in_raw × 200 / 10000)` (USDC-in) or `floor(amm_out_raw × 200 / 10000)` (USDC-out) | recompute from `amm_*_raw`; equals the program's own `SWAP_FEE_BPS = 200`                            |
| **`amm_baseline_out_raw`**  | **SHROUDX-COMPUTED**   | the pm-AMM output the router computed **for the trader's size before any MM leg**            | **only** by reimplementing pm-AMM integer math over the pre-tx reserve state — not present in the tx |
| **`price_improvement_raw`** | **SHROUDX-COMPUTED**   | `objective_value_raw − amm_baseline_out_raw` (§`13` §2.9 `CHECK`)                            | only if `amm_baseline_out_raw` is reproducible; otherwise it inherits that unverifiability           |
| **`improvement_bps`**       | **SHROUDX-COMPUTED**   | `round(price_improvement_raw × 10000 / amm_baseline_out_raw)`                                | same dependency; also depends on ShroudX's rounding choice                                           |
| `receipt_verifications.*`   | **SHROUDX-COMPUTED**   | output of ShroudX's verifier                                                                 | that a verification ran; **not** that it was correct                                                 |

**The two consequences that must not be softened:**

1. **`amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` are NOT chain-observable.**
   They describe a _counterfactual_ — what the AMM would have paid for the whole size had no MM
   quoted. A confirmed transaction contains no counterfactual. Calling them "readable from the
   chain" (revision 3) is false. They are ShroudX's claim about its own routing decision.
2. **`baselineIndependentlyVerifiable` is `false` in every receipt, and stays `false`** until a
   baseline-evidence artifact is bound to the receipt and a third party can recompute it
   (`ADR-0008` OQ-7, `25_OPEN_QUESTIONS.md`). No such artifact exists in this tree.

**What this does not undermine.** `amm_in_raw`/`amm_out_raw`/`mm_in_raw`/`mm_out_raw`/`fee_raw` — the
actual value the trader received — _are_ independently checkable, and so is the commitment. The
receipt is therefore a **partially** independently verifiable artifact, and the honest label is
"the executed amounts are on-chain; the improvement claim is not". Saying that plainly is the fix.

**Receipts still contain no pre-settlement secret.** That part of revision 3 stands: a receipt is
written only after confirmation and contains no amount, floor or salt from before the trade. The
error was over-claiming _verifiability_, not under-claiming _secrecy_.

### 3.8 Events, audit, notifications, config

| Field                          | Class                               | Readable by                            | Encrypted at rest | Becomes public | Retention            | Deletion                        |
| ------------------------------ | ----------------------------------- | -------------------------------------- | ----------------- | -------------- | -------------------- | ------------------------------- |
| `domain_events.payload`        | **INTERNAL — must be allow-listed** | app, operator                          | no                | never          | 1 y, then archived   | append-only, no in-place delete |
| `audit_events.metadata`        | **INTERNAL — must be allow-listed** | operator only                          | no                | never          | 1 y                  | append-only                     |
| `audit_events.ip_hash`         | CONFIDENTIAL (pseudonymous)         | operator                               | n/a (salted hash) | never          | 1 y                  | append-only                     |
| `notifications.payload`        | INTERNAL                            | app, owning user                       | no                | never          | 90 d                 | cascade on user delete          |
| `protocol_config.value`        | PUBLIC                              | app, operator                          | n/a               | never          | permanent            | versioned                       |
| `mm_api_keys.key_hash`         | **SECRET (hash only)**              | never read by app logic (compare-only) | n/a               | never          | until revoked + 30 d | hard delete                     |
| `market_makers.signing_pubkey` | PUBLIC                              | anyone                                 | n/a               | never          | permanent            | never                           |

**The event-payload rule is a constraint on the writer, not a property of the column.** A
`domain_events` payload containing `amount_raw` would be a leak. The enforcement is a typed
allow-list in the emitter plus a test that fails if a payload key is not on the list
(`privacy/event-payload-allowlist.test.ts`). The column itself cannot enforce it.

### 3.9 Artifacts outside the database

| Artifact                             | Class                                         | Readable by             | Encrypted at rest     | Becomes public | Retention       | Deletion                                                    |
| ------------------------------------ | --------------------------------------------- | ----------------------- | --------------------- | -------------- | --------------- | ----------------------------------------------------------- |
| Application logs                     | INTERNAL, allow-listed fields only            | operator                | volume-level          | never          | 30 d            | rolled off                                                  |
| Error traces / crash dumps           | **CONFIDENTIAL** (may contain request bodies) | operator                | volume-level          | never          | 7 d             | rolled off; crash handler must not serialize request bodies |
| Backups                              | **as sensitive as the database**              | operator + backup role  | **must be encrypted** | never          | 35 d rolling    | aged out by the managed-Postgres schedule                   |
| RPC request bodies                   | CONFIDENTIAL (visible to the RPC provider)    | RPC provider            | TLS in transit        | never          | provider policy | provider policy                                             |
| CI artifacts (test output, coverage) | INTERNAL                                      | anyone with repo access | n/a                   | never          | 90 d            | CI retention                                                |
| `.scratch/` local probes             | INTERNAL                                      | developer               | no                    | never          | not committed   | deleted before commit (git-ignored)                         |

**Backups are the retention hole.** A hard delete of `intent_secrets` does not delete the backup
that contains it. The stated policy is therefore: _"deleted from the live database immediately;
present in encrypted backups until the backup ages out (≤ 35 days)."_ That is the honest statement
and it replaces any claim of instant erasure.

---

## 4. Where plaintext exists, end to end

| Stage             | Plaintext exists in                                  | Encrypted?          | Persisted?                |
| ----------------- | ---------------------------------------------------- | ------------------- | ------------------------- |
| Intent submission | HTTP body → API process memory                       | TLS in transit      | No                        |
| Intent at rest    | `intent_secrets.ciphertext`                          | **Yes**             | Yes                       |
| RFQ open          | API memory; `rfq_sessions.amm_quote_json` (derived)  | **No** for the JSON | **Yes**                   |
| Quoting           | API memory; `quotes.in_amount_raw`/`out_amount_raw`  | No                  | **Yes**                   |
| Route selection   | `routing_decisions.candidates_json` + baseline       | No                  | **Yes**                   |
| Tx build          | `executions.plan_json`, `executions.unsigned_tx_b64` | No                  | **Yes**                   |
| Submission        | process memory → RPC                                 | TLS in transit      | n/a                       |
| Confirmed         | chain (public), `receipts`                           | n/a                 | Yes, public               |
| Post-retention    | nothing in the live DB                               | —                   | Deleted (backups age out) |

**This table is the honest answer to "is plaintext ever persisted?" — yes, from RFQ open onward.**
The confidentiality window that the AEAD envelope protects is _intent submission → RFQ open_. That
is a narrower window than revision 1 implied, and it is the window in which the trader's size is
not yet known to any counterparty.

---

## 5. Retention made executable: the `intent_secrets` / `intent_commitments` split

### 5.1 Why two tables, not one — the R3-02 correction

The stated policy is: _purge the ciphertext after 90 days, keep the commitment and audit history._
Against a single `trading_intents` table this is impossible:

- `ciphertext` is `NOT NULL`, so it cannot be nulled without a schema change;
- `DELETE`ing the row destroys `commitment`, which `receipts.intent_commitment` and the on-chain
  memo refer to;
- `intents.id` is an FK target for `rfq_sessions`, `routing_decisions`, `executions` — all of
  which must survive for audit.

Revision 2's fix was a separable `intent_secrets` table. **It was still wrong**, and the review
caught it: that table held the deletable ciphertext _and_ the permanently-retained
`commitment_salt` in the same row. The retention `DELETE` — the one statement the whole design
exists to make possible — would have destroyed the salt, and with it the ability to re-verify any
historical receipt.

**One row cannot have two retention rules.** The salt therefore moves to its own table,
`intent_commitments`, which has **no delete path of any kind**:

```sql
-- Deletable: bounded retention, one row per intent, no permanent field inside.
CREATE TABLE intent_secrets (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE CASCADE,
  ciphertext      bytea    NOT NULL,
  nonce           bytea    NOT NULL,
  key_version     smallint NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Permanent: the commitment and its salt. The retention job has no statement for
-- this table, no grant on it, and an append-only trigger over it.
CREATE TABLE intent_commitments (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE RESTRICT,
  commitment_salt bytea    NOT NULL CHECK (octet_length(commitment_salt) = 32),
  commitment      text     NOT NULL CHECK (char_length(commitment) = 64),
  salt_created_at timestamptz NOT NULL DEFAULT now()
);
```

Deleting the `intent_secrets` row purges every secret term and leaves the commitment, the salt, the
state machine, the receipts and the audit trail intact. The retention job's ciphertext statement is
then a single `DELETE`:

```sql
DELETE FROM intent_secrets WHERE intent_id IN (
  SELECT id FROM intents
  WHERE terminal_at IS NOT NULL
    AND terminal_at < now() - interval '90 days'
);
```

**That is what "executable" means.** Revision 1's policy was a table of intentions with no
statement that could implement it. Revision 2's had a statement that destroyed the evidence.

#### 5.1.1 The salt's authorization surface

The salt is the one value that must never leak _and_ never disappear. It is anti-enumeration
material: it is not a key, but with it an attacker who can guess candidate terms can confirm a
guess offline. Both properties — permanent retention and restricted readability — are enforced:

| Who                          | Read?              | How, and under what authorization                                                                           |
| ---------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| App service role             | **yes**            | Only inside receipt verification; every read emits an `audit_events` row with action `commitment_salt.read` |
| Owning trader                | **yes** (own only) | `GET /api/intents/:id/commitment`, authenticated as `intents.owner_user_id`                                 |
| Operator / auditor role      | **yes**            | Break-glass, audited, same event as above                                                                   |
| Market makers (any endpoint) | **no**             | No MM-facing route reads the table; the RFQ payload never contains it                                       |
| Public API / unauthenticated | **no**             | No route exists                                                                                             |
| **Retention role**           | **no**             | No grant of any kind on `intent_commitments` (§2.14.1), asserted by `has_table_privilege`                   |

**The salt is never published on-chain.** The commitment is written into the transaction memo; the
salt is not. A published salt would make the commitment useless as anti-enumeration material —
anyone could brute-force candidate terms against it.

**R4-06 correction — "never leaves the platform" was false and is withdrawn.** Revision 3 asserted
the salt was "never published and never left the platform" while `14_API_SPECIFICATION.md` §3.14
documented `GET /api/v1/intents/:id/commitment` returning it to the owning trader. The two statements
cannot both be true. The corrected, authoritative wording lives in `08_PRIVACY_MODEL.md` §4.3.7 and
says:

> The salt is never published on-chain and never appears in a receipt, a receipt endpoint response,
> or any market-maker-facing response. It is returned **only** to the authenticated owning trader,
> and to the application service role for receipt verification (every such read is audited).

Returning it to the owner is deliberate: without it the trader cannot verify their own receipt without
trusting the platform, which would make "independently verifiable" false for the one party with a
legitimate interest. The exposure is bounded — the owner already knows their own terms — but it is a
real exposure and is disclosed rather than denied.

**Historical receipt verification works after the ciphertext is gone**, because the ciphertext was
never an input to it. **R4-02 correction:** revision 3 said verification recomputes
`SHA256(canonical_json({commitment_salt, market_id, outcome, side, in_amount_raw, min_out_raw, expires_at}))`
— a formula that (a) differed from `08_PRIVACY_MODEL.md` §4.3, (b) omitted `intent_id`, and
(c) required `in_amount_raw`/`min_out_raw`, which the retention job destroys. It could not have
worked. Verification now recomputes the canonical form defined **once** in
`08_PRIVACY_MODEL.md` §4.3.1 from `intent_commitments.commitment_salt` plus
`intent_commitments.public_terms`, both of which are never purged. The raw amounts are bound by
`amount_commitment` and are recoverable only from the trader or the settled on-chain transfer — a
disclosed limitation, not a hidden one.

**Three independent enforcement mechanisms**, because permanent data is the one category where a
single mistake is unrecoverable:

1. **No statement** — the retention job (§2.14.1) contains no reference to `intent_commitments`.
2. **No grant** — `shroudx_retention` has no privilege on the table; even an injected `DELETE`
   would fail at authorization.
3. **Append-only trigger** — `reject_mutation()` refuses `UPDATE` and `DELETE` at the row level.

Each is separately tested, and negative control N-11 injects the `DELETE` the review asked about.
**Excluding the row from deletion was explicitly rejected as the mechanism:** a rule that says
"delete everything except this one row" is a rule that a future edit silently breaks. A table with
no delete path cannot be broken by editing a `WHERE` clause.

**Schema assertion proving the two are separable.** The validator runs the _actual_ retention job
from `13_DATABASE_DESIGN.md` §2.14.1 against an aged terminal intent and asserts the end state in
one query: ciphertext row count `0`, salt `octet_length = 32`, salt bytes unchanged. Negative
control N-11 adds `DELETE FROM intent_commitments` to that job and the run fails.

### 5.2 Retention schedule (all tables)

| Data                                                         | Retention             | Mechanism                                                                                 | Verified by                                                                    |
| ------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `intent_secrets`                                             | terminal + 90 d       | `DELETE` (§2.14.1 R1)                                                                     | validator: real retention job + N-11                                           |
| `intents.owner_wallet`                                       | terminal + 90 d       | `UPDATE SET owner_wallet = NULL, wallet_purged_at = now()` — **requires nullable column** | validator: `R3-04: owner_wallet purge with its marker`                         |
| `intents.outcome`, `intents.side`, `intents.expires_at`      | terminal + 90 d       | `UPDATE ... SET ... = NULL, mirrors_purged_at = now()` — **requires nullable columns**    | validator: `intent mirrors can be purged once explicitly flagged`              |
| `intents.commitment`, `state`, `created_at`, `owner_user_id` | permanent             | —                                                                                         | —                                                                              |
| **`intent_commitments` (salt + commitment)**                 | **permanent**         | **no delete path exists** (three mechanisms, §5.1.1)                                      | validator + negative control N-11                                              |
| `rfq_sessions`, `rfq_participants`, `quotes`                 | 1 y                   | `DELETE` (§2.14.1 R8)                                                                     | `retention/rfq-purge.test.ts`                                                  |
| `routing_decisions.candidates_json`                          | 1 y                   | `UPDATE SET candidates_json = '[]'` (keep the decision, drop the losing quotes)           | validator: `R7` in the job                                                     |
| `routing_decisions` (rest)                                   | permanent             | —                                                                                         | —                                                                              |
| `executions.unsigned_tx_b64`                                 | 90 d after terminal   | `UPDATE SET unsigned_tx_b64 = NULL, tx_state = 'PURGED', tx_purged_at = now()`            | validator: `R3-03: transaction purged with tx_state and marker moved together` |
| `executions.plan_json`                                       | 90 d unless confirmed | `UPDATE SET plan_json = NULL, plan_purged_at = now()`                                     | validator: `confirmed plan kept` in the end-state assertion                    |
| `executions.error_detail`                                    | 30 d                  | `UPDATE SET error_detail = NULL, error_purged_at = now()`                                 | validator: `R6` in the job                                                     |
| `receipts`, `receipt_verifications`                          | permanent             | — (append-only trigger)                                                                   | validator: `receipts UPDATE/DELETE rejected`                                   |
| `domain_events`, `audit_events`                              | 1 y                   | archive to cold storage                                                                   | `retention/event-archive.test.ts`                                              |
| Backups                                                      | ≤ 35 d                | managed-Postgres schedule                                                                 | operator runbook                                                               |

**Every row above that claims "purged" is backed by an executable statement in §2.14.1 and by a
validator assertion that ran it.** The earlier version of this table cited test filenames that do
not exist yet (P2 is not implemented); the entries that remain as future tests are marked with a
`.test.ts` name and no assertion, which is the honest distinction between _designed_ and _tested_.

**Mirror purge requires the mirror columns to be nullable.** `outcome`/`side` are nullable in the
revision-3 schema and paired with `mirrors_purged_at` by two `CHECK`s, so a half-purge is
unrepresentable. A `CHECK (state NOT IN ('SETTLED',...) OR outcome IS NOT NULL)` style constraint
would have defeated the purge; the pairing constraint is what replaced it. This is a deliberate
trade: **we accept that a purged row is less self-describing, in exchange for the purge actually
being possible and its occurrence being recorded.**

### 5.3 Deletion on user request

| Case                           | Behaviour                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Non-terminal intent            | Ciphertext purged immediately; intent → `CANCELLED`; commitment retained                                                                                            |
| Terminal intent, within 90 d   | Purged immediately on request (same statement, scoped to the intent)                                                                                                |
| Intent referenced by a receipt | `intent_secrets` purged; `intents` row and `receipts` retained — the receipt explains a public on-chain event and cannot be deleted without destroying auditability |
| Account deletion               | `wallet_links`, `notifications`, `auth_nonces` cascade; `intents` retained per above (FK `RESTRICT` from receipts)                                                  |

The user-facing statement is: _"we delete your size and limit price from our database; the record
that a trade happened remains, because it is public on Solana."_

---

## 6. Encryption at rest — exactly what is and is not covered

| Covered by AEAD                                                     | Not covered (plaintext at rest)                                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `intent_secrets.ciphertext` (amount, min-out, slippage, allow-list) | `intents.outcome`, `intents.side`, `intents.market_id`, `intents.expires_at` |
| —                                                                   | `rfq_sessions.amm_quote_json`, `amm_baseline_out_raw`                        |
| —                                                                   | `quotes.in_amount_raw`, `out_amount_raw`, price terms                        |
| —                                                                   | `routing_decisions.candidates_json`, `chosen_plan_json`, baseline            |
| —                                                                   | `executions.plan_json`, `unsigned_tx_b64`, `error_detail`                    |
| —                                                                   | all `receipts` fields (public on-chain)                                      |

**"Encrypted at rest" applies to one column.** Any document that implies broader coverage is
wrong and must be corrected. Production volume encryption (managed Postgres) is an operator
control that protects against disk theft; it is **not** a substitute for column encryption and must
not be cited as one.

### 6.1 Key management (unchanged in substance)

| Key                                               | Custody                                                                  | Rotation                                                      | Failure                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- | --------------------------------------------------- |
| Platform master key (`SHROUDX_MASTER_KEY_BASE64`) | operator env/KMS; never in DB, repo, logs                                | versioned via `key_version`, quarterly; old versions retained | loss = intents unrecoverable; receipts unaffected   |
| Per-intent key                                    | derived: `HKDF-SHA256(master, salt=intent_id, info="shroudx/intent/v1")` | follows master                                                | AAD binds ciphertext to `intent_id` + `key_version` |
| MM signing key                                    | MM side                                                                  | MM-rotatable; old pubkeys retained                            | forged quotes only; cannot move funds               |
| MM API key                                        | SHA-256 hash only                                                        | revocable                                                     | API access, not funds                               |
| Session secret                                    | operator env; must differ from master (boot-enforced)                    | rotatable                                                     | session forgery                                     |

---

## 7. Two contradictions found while writing this inventory

### 7.1 The quote signature covers a field the MM never receives

`08_PRIVACY_MODEL.md` §4.2 states the trader's `min_out_raw` is **never** sent to a market maker.
§4.4 then defines the MM's signed quote payload as including `min_out_raw`:

```
domain, rfq_id, quote_id, intent_commitment, market, direction,
in_amount_raw, out_amount_raw, min_out_raw, mm_id, expires_at, nonce, cluster
```

**An MM cannot sign a value it was never given.** Either the field is disclosed (breaking §4.2) or
it is removed from the signature (which is correct — the MM's floor is its own
`min_out_floor_raw`, ADR-0008 §4.2, and the trader's floor is not the MM's business).

**Resolution in this revision:** remove `min_out_raw` from the quote payload. The MM signs its own
terms; the trader's floor is enforced by the router (`BELOW_TRADER_MIN_OUT`) and never disclosed.
`08_PRIVACY_MODEL.md` §4.4 must be corrected to match — tracked as a required doc fix (§9).

### 7.2 The commitment is an unsalted hash over the secret amounts

`08_PRIVACY_MODEL.md` §4.3 defined:

```
intent_commitment = SHA256(canonical_json({ intent_id, market, outcome, side,
                                            amount_raw, min_out_raw, expiry, mm_allowlist }))
```

The commitment is **retained permanently** and published on-chain. It is computed over
`amount_raw` and `min_out_raw` — the two fields this ADR encrypts. That creates a **key-independent
offline oracle**: anyone holding the commitment (it is in the memo, and in `receipts`) and knowing
`intent_id`, market, side and expiry can brute-force plausible `(amount_raw, min_out_raw)` pairs
against it and confirm the exact values. For typical trade sizes that search is small.

**This partially defeats the encryption it sits next to.** The ciphertext protects the row; the
commitment leaks the same values to anyone who can enumerate candidates.

**Resolution:** the commitment must include a **random 32-byte salt**
(`intent_commitments.commitment_salt`, generated at intent creation, never published). With the salt,
the commitment is still a binding commitment (the platform cannot change the terms after the fact)
but it is no longer an enumerable oracle without the salt. The salt is retained permanently —
deleting it would destroy the ability to verify historical receipts — and it is not a secret in the
key-management sense, only an anti-enumeration value.

**R4-02 — the resolution above was incomplete, and the formula was never written down.** A salt
alone does not fix the oracle if the commitment still hashes the amounts _directly_: an attacker with
the salt (or a database compromise, TD-15) recovers them. Revision 4 replaces the single hash with a
two-level construction:

- `amount_commitment` — salted commitment over `in_amount_raw` and `min_out_raw` only;
- `commitment` — salted commitment over the public terms plus the two opaque digests
  (`amount_commitment`, `mm_allowlist_hash`).

The byte-exact specification — field list, key order, encoding, separators, hash, salt size and the
golden test vector — is **`08_PRIVACY_MODEL.md` §4.3.1–§4.3.5**. This ADR deliberately does not
restate it: five documents paraphrasing one formula is what produced R4-02.

**Where the salt lives, corrected in revision 3 (R3-02).** Revision 2 stored it in
`intent_secrets`, alongside the ciphertext that the retention job deletes. That would have destroyed
the salt 90 days after the intent went terminal, which is precisely when historical receipt
verification needs it. The salt now lives in `intent_commitments` — a table with no delete path
(§5.1.1) — and `intent_secrets` holds only the ciphertext, nonce and key version. The two tables
have opposite retention rules and are therefore separate tables.

**The salt is never published on-chain.** The memo carries the commitment digest only. A published
salt would make the commitment enumerable again, defeating the entire fix. It is also never included
in a receipt, an API response to a market maker, or a log line; its read paths and authorizations are
enumerated in §5.1.1.

This is a **real privacy defect in revision 1** and it is escalated as **OQ-9** with the evidence
needed to close it (a test demonstrating that a commitment without the salt is enumerable, and that
the salted form is not).

---

## 8. Logging and leakage controls (retained)

| Control                                     | Mechanism                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| No `console.*` in server code               | ESLint `no-console: error`, enforced in CI                                        |
| Allow-listed structured logging             | typed `LogFields`; unknown fields dropped, not passed through                     |
| `redactConfig()` only loggable config shape | secrets → `[redacted]`; RPC URLs stripped of credentials                          |
| Request bodies never logged                 | error handlers serialize typed codes, never input                                 |
| Intent data never in URLs                   | all intent endpoints `POST` with a body                                           |
| Event/audit payload allow-list              | typed emitter + `privacy/event-payload-allowlist.test.ts`                         |
| CI secret scan                              | `scripts/scan-secrets.mjs` with negative controls                                 |
| Crash handlers                              | must not serialize request bodies; verified by `privacy/no-body-in-crash.test.ts` |

**Retired:** any statement that "the only place plaintext exists is a request scope". See §2.2.

---

## 9. Documents that must be corrected to match this ADR

| Document                                            | Required correction                                                                                                                                                                                                                    | Owner                   |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `08_PRIVACY_MODEL.md` §2, §4.2, §4.3, §4.4, §8, §10 | participating vs non-participating MM split (R3-01); remove `min_out_raw` from the quote payload; salt lives in `intent_commitments` and is never published; replace the guarantee with §2.1 of this ADR; `owner_wallet` purge (R3-04) | doc fix                 |
| `11_SYSTEM_ARCHITECTURE.md` §5, §7.1, §8, §9        | participating-MM disclosure (R3-01); remove "never persisted"; retention table must match §5.2                                                                                                                                         | doc fix                 |
| `06_PRODUCT_REQUIREMENTS.md` §2.1                   | the size disclosure to participating MMs is a product statement, not a footnote (R3-01)                                                                                                                                                | doc fix                 |
| `07_THREAT_MODEL.md` T-10                           | privacy threat must distinguish participating from non-participating MMs (R3-01)                                                                                                                                                       | doc fix                 |
| `09_TRUST_ASSUMPTIONS.md` §5                        | the operator is inside the trust boundary; no claim of protection from it (R3-01)                                                                                                                                                      | doc fix                 |
| `13_DATABASE_DESIGN.md`                             | adopted: `intents` + `intent_secrets` + `intent_commitments`, nullable mirror/purge columns, `tx_state` tri-state                                                                                                                      | revised in this package |
| `14_API_DESIGN.md`                                  | confirm no endpoint returns `plan_json`/`unsigned_tx_b64` pre-settlement; confirm no MM route returns the salt                                                                                                                         | to verify at P2         |
| `22_P2_REVIEW_PACKAGE.md`                           | the R3 corrections table and the current evidence counts                                                                                                                                                                               | revised in this package |

---

## 10. Consequences

**Positive**

- Every sensitive field now has a stated class, reader set, encryption status, disclosure point,
  retention period and deletion behaviour — the review's requirement is met per field, not per
  table.
- Retention is executable (§5.1), not aspirational.
- The two misclassifications (`unsigned_tx_b64`, `candidates_json`) are corrected in the direction
  of _more_ disclosure, not less.
- Two latent privacy defects (unsigned commitment oracle, `min_out_raw` in the MM payload) are
  found and escalated rather than shipped.

**Negative / accepted**

- The plaintext footprint is **much larger** than revision 1 claimed. Pre-settlement amounts are
  persisted in five places. This is disclosed, and encryption of those places is OQ-8, not a
  silent assumption.
- Backups retain deleted secrets for up to 35 days.
- Cross-MM quote confidentiality is an authorization property, not a cryptographic one.
- Making the intent mirrors nullable weakens per-row self-description after purge.
- **A participating MM learns the RFQ size** (R3-01). This is the largest privacy concession in the
  design and it is unavoidable: a market maker cannot price a size it is not told. Revision 2
  described size as "withheld from market makers", which was false for exactly the MMs that matter.
- **The backend operator is inside the trust boundary.** No claim is made that SHROUDX protects a
  user's terms from the operator, because the operator must decrypt them to build the transaction.
- **The salt's permanent retention is a durable obligation.** It can never be deleted, so a
  compromise of the database plus a candidate-term guess set is a permanent risk. That is accepted
  in exchange for historical receipt verifiability; the salt is not published and its reads are
  audited (§5.1.1).

---

## 11. Approval requested

1. **§2.1** — that this is the only privacy guarantee the product may state.
2. **§2.2** — that the retired claims must not reappear, including the revision-3 additions.
3. **§2.3.1** — the normative participating-vs-non-participating disclosure table, and the
   statement that the wallet address becomes visible at broadcast and in no other platform way.
4. **§3** — the per-field inventory, including that `plan_json`, `unsigned_tx_b64`,
   `candidates_json`, `amm_quote_json` and `quotes.*_raw` are **plaintext at rest**.
5. **§3.2.1** — that `owner_wallet` is purged with an explicit marker, and that this is
   field-level redaction rather than anonymisation.
6. **§3.5.1** — state-dependent retention for pre-settlement artifacts expressed against the real
   execution enum (`FAILED` + `NOT_BUILT`, **not** a nonexistent `REJECTED` state), and that a
   never-submitted plan is not "public".
7. **§5.1** — the `intent_secrets` / `intent_commitments` split as the mechanism that makes
   retention executable without destroying the salt, and the nullable-mirror trade-off.
8. **§5.1.1** — the salt's authorization surface and the three enforcement mechanisms.
9. **§7.1 / §7.2** — the two defects and their fixes (quote payload, commitment salt).
10. **OQ-8** — whether pre-settlement artifacts must be encrypted, and **OQ-9** — commitment salt.
