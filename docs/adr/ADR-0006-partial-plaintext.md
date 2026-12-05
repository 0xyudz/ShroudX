# ADR-0006 (REVISED 2) — Sensitive-data inventory and lifecycle

**Status:** **NOT APPROVED — pending review.** Supersedes ADR-0006 (revision 1).
**Date:** 2026-12-05
**Scope:** every persisted table and artifact that can contain intent terms — not only
`trading_intents`.

**Corrections in this revision (each responds to a review finding):**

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

> **SHROUDX encrypts a trading intent's size and limit price in the intent row, and withholds them
> and the trader's wallet address from market makers until settlement. It does not keep them out
> of every other table. The backend operator can read every term, because it must decrypt the
> intent to build the transaction the trader signs. Before settlement, some artifacts
> (`executions.plan_json`, `routing_decisions.*`, `rfq_sessions.amm_quote_json`) contain derived
> amounts in plaintext. After settlement, the trade is fully public on Solana.**

That is the whole claim. Anything stronger is unsupported.

### 2.2 The four statements that must never appear again

| Retired claim                                                                                                                                        | Why it is false                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Amounts are never persisted in plaintext."                                                                                                          | `executions.plan_json` contains `in_amount_raw`/`out_amount_raw`/`amm_min_out`; `routing_decisions` contains the baseline and every candidate's amounts.                                              |
| "`unsigned_tx_b64` is INTERNAL — it contains only public transaction data."                                                                          | It is a **complete, unsigned settlement message** including every transfer amount, derived **before** the trader or MM has signed. It is a pre-settlement artifact and is not public until broadcast. |
| "`candidates_json` never contains confidential fields."                                                                                              | Rejected candidates carry their quoted `in_amount_raw`/`out_amount_raw`; the set of candidates plus the winner discloses the trader's floor by arithmetic.                                            |
| "The only place plaintext intent exists is inside a request scope; it is never cached, never logged, never persisted." (`11_SYSTEM_ARCHITECTURE.md`) | Contradicted by the tables above. Corrected in `11_SYSTEM_ARCHITECTURE.md` §8.                                                                                                                        |

### 2.3 The honest adversary statement

- A **database reader** (backup theft, replica access, SQL injection with read grants) learns
  market, side, timing, size, limit price and the full settlement plan. Encryption at rest
  protects only the `intent_secrets` envelope (§5), not the derived artifacts.
- A **compromised application server** learns everything, always. It holds the master key.
- A **participating MM** learns market, direction and RFQ size. It learns the trader's address and
  the executed amounts at settlement, unavoidably.
- A **passive chain observer** learns everything after settlement; nothing before it except
  ordinary wallet activity.

No anonymity claim is made anywhere. SHROUDX is not an anonymity system.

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

### 3.2 `trading_intents` → replaced by `intents` + `intent_secrets`

Revision 1 had one table holding both the routing mirrors and the AEAD envelope. That makes the
retention policy in §5 **inexecutable**: deleting the ciphertext means either deleting the row
(destroying the commitment and the FK target for receipts/executions) or nulling a `NOT NULL`
column. The structural fix is a separable secrets table (§5.1).

| Field                            | Class                                  | Readable by                         | Encrypted at rest                                 | Becomes public                                                | Retention              | Deletion                                  |
| -------------------------------- | -------------------------------------- | ----------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- | ---------------------- | ----------------------------------------- |
| `intents.commitment`             | PUBLIC                                 | app, MM (via RFQ), chain (memo)     | n/a (hash)                                        | **at settlement**, in the memo                                | permanent              | never                                     |
| `intents.owner_user_id`          | CONFIDENTIAL                           | app, operator                       | no                                                | never (linkage is inferable from chain, not from this column) | account life           | `ON DELETE RESTRICT` while receipts exist |
| `intents.owner_wallet`           | CONFIDENTIAL                           | app, operator                       | no                                                | at settlement                                                 | intent life + 90 d     | purged with the intent mirror             |
| `intents.market_id`              | PUBLIC                                 | app, MM, anyone                     | n/a                                               | at settlement                                                 | permanent (receipt FK) | never                                     |
| `intents.outcome`                | **CONFIDENTIAL (disclosed plaintext)** | app, operator, **participating MM** | no                                                | at settlement                                                 | intent life + 90 d     | purged on schedule                        |
| `intents.side`                   | **CONFIDENTIAL (disclosed plaintext)** | as above                            | no                                                | at settlement                                                 | intent life + 90 d     | purged on schedule                        |
| `intents.expires_at`             | CONFIDENTIAL (weak)                    | app, operator, MM (as RFQ window)   | no                                                | never directly                                                | intent life + 90 d     | purged                                    |
| `intents.state`                  | INTERNAL                               | app, operator                       | no                                                | never                                                         | permanent (audit)      | never                                     |
| `intents.created_at`             | INTERNAL                               | app, operator                       | no                                                | approximately, at settlement                                  | permanent              | never                                     |
| `intent_secrets.ciphertext`      | **CONFIDENTIAL**                       | app (in-process, per request)       | **XChaCha20-Poly1305**                            | at settlement (the amounts are on-chain)                      | intent life + 90 d     | **hard `DELETE` of the row**              |
| `intent_secrets.nonce`           | —                                      | app                                 | n/a                                               | never                                                         | as above               | with the row                              |
| `intent_secrets.key_version`     | INTERNAL                               | app, operator                       | no                                                | never                                                         | as above               | with the row                              |
| `intent_secrets.commitment_salt` | **CONFIDENTIAL**                       | app                                 | no (it is a random salt, not a secret on its own) | never                                                         | **permanent**          | never (§7.2)                              |

`intent_secrets` contains `amount_raw`, `min_out_raw`, `slippage_bps`, the MM allow-list and the
commitment salt. **These are the only fields in the schema that are encrypted.**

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
| `executions.plan_json`                                    | **CONFIDENTIAL (pre-settlement)** → PUBLIC-ON-CHAIN after confirm | app, operator               | **no**            | at confirmation                                       | permanent (audit)                          | never; classified by state (§3.5.1) |
| `executions.unsigned_tx_b64`                              | **CONFIDENTIAL (pre-settlement)** → PUBLIC-ON-CHAIN after confirm | app, operator               | **no**            | at confirmation (the same message is the on-chain tx) | **90 d after terminal state**, then purged | **hard delete** of the column value |
| `executions.mm_signature`                                 | PUBLIC                                                            | app, operator, chain        | n/a               | at confirmation                                       | permanent                                  | never                               |
| `executions.tx_signature`                                 | PUBLIC                                                            | anyone                      | n/a               | at broadcast                                          | permanent                                  | never                               |
| `executions.error_code`                                   | INTERNAL                                                          | app, operator, trader (own) | no                | never                                                 | 1 y                                        | purged                              |
| `executions.error_detail`                                 | **CONFIDENTIAL** — may contain amounts                            | app, operator               | **no**            | never                                                 | **30 d**, then purged                      | **hard delete**                     |
| `executions.state`, `last_valid_block_height`, timestamps | INTERNAL                                                          | app, operator               | no                | never                                                 | permanent                                  | never                               |

#### 3.5.1 The retention rule that makes the classification executable

`plan_json` and `unsigned_tx_b64` are not "public" — they are **conditional**: public only if the
execution reached `CONFIRMED`. The rule is therefore state-dependent, and must be enforced by a
job, not by a comment:

```
IF state = 'CONFIRMED'      -> plan_json retained permanently (it explains a real on-chain tx);
                               unsigned_tx_b64 purged 90 d after confirmed_at
IF state IN ('FAILED','EXPIRED')
                            -> both purged 90 d after the terminal timestamp
IF state = 'UNKNOWN'        -> NOTHING is purged; the outcome is unresolved and the artifact
                               is evidence. Purge only after reconciliation resolves it.
IF state = 'REJECTED' (pre-build)
                            -> both purged at 30 d
```

**A never-submitted plan must never be retained under the justification "it is public anyway".**
That justification is false and it was the root of the previous misclassification.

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

| Field                                                                                                                                  | Class               | Readable by | Encrypted at rest | Becomes public                 | Retention | Deletion |
| -------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------- | ----------------- | ------------------------------ | --------- | -------- |
| all amount fields (`amm_in_raw`, `amm_out_raw`, `amm_baseline_out_raw`, `mm_in_raw`, `mm_out_raw`, `fee_raw`, `price_improvement_raw`) | **PUBLIC-ON-CHAIN** | anyone      | n/a               | already public at confirmation | permanent | never    |
| `intent_commitment`                                                                                                                    | PUBLIC              | anyone      | n/a               | on-chain in the memo           | permanent | never    |
| `mm_pubkey`, `tx_signature`, `executed_at`                                                                                             | PUBLIC              | anyone      | n/a               | on-chain                       | permanent | never    |
| `receipt_verifications.*`                                                                                                              | PUBLIC              | anyone      | n/a               | derived from chain             | permanent | never    |

Receipts contain **no pre-settlement secret** — by construction they are written only after
confirmation, and every field in them is readable from the chain. That is why they are exempt from
the encryption rule and why they are permanent.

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

## 5. Retention made executable: the `intent_secrets` split

### 5.1 Why the split is required

The stated policy is: _purge the ciphertext after 90 days, keep the commitment and audit history._
Against a single `trading_intents` table this is impossible:

- `ciphertext` is `NOT NULL`, so it cannot be nulled without a schema change;
- `DELETE`ing the row destroys `commitment`, which `receipts.intent_commitment` and the on-chain
  memo refer to;
- `intents.id` is an FK target for `rfq_sessions`, `routing_decisions`, `executions` — all of
  which must survive for audit.

The fix is a **separable table whose row can be deleted without breaking any reference**:

```sql
CREATE TABLE intent_secrets (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE CASCADE,
  ciphertext      bytea  NOT NULL,
  nonce           bytea  NOT NULL,
  key_version     smallint NOT NULL,
  commitment_salt bytea  NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
```

Deleting the `intent_secrets` row purges every secret term and leaves the commitment, the state
machine, the receipts and the audit trail intact. The retention job is then a single statement:

```sql
DELETE FROM intent_secrets WHERE intent_id IN (
  SELECT id FROM intents
  WHERE state IN ('SETTLED','CANCELLED','EXPIRED','FAILED','REJECTED')
    AND terminal_at < now() - interval '90 days'
);
```

**That is what "executable" means.** Revision 1's policy was a table of intentions with no
statement that could implement it.

### 5.2 Retention schedule (all tables)

| Data                                                            | Retention           | Mechanism                                                                       | Verified by                              |
| --------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------- | ---------------------------------------- |
| `intent_secrets`                                                | terminal + 90 d     | `DELETE` (statement above)                                                      | `retention/intent-secrets-purge.test.ts` |
| `intents` plaintext mirrors (`outcome`, `side`, `owner_wallet`) | terminal + 90 d     | `UPDATE ... SET outcome=NULL` — **requires nullable columns**                   | `retention/mirror-purge.test.ts`         |
| `intents.commitment`, `state`, `created_at`                     | permanent           | —                                                                               | —                                        |
| `rfq_sessions`, `rfq_participants`, `quotes`                    | 1 y                 | `DELETE`                                                                        | `retention/rfq-purge.test.ts`            |
| `routing_decisions.candidates_json`                             | 1 y                 | `UPDATE SET candidates_json = '[]'` (keep the decision, drop the losing quotes) | `retention/candidates-purge.test.ts`     |
| `routing_decisions` (rest)                                      | permanent           | —                                                                               | —                                        |
| `executions.unsigned_tx_b64`                                    | 90 d after terminal | `UPDATE SET unsigned_tx_b64 = NULL` (nullable)                                  | `retention/tx-purge.test.ts`             |
| `executions.error_detail`                                       | 30 d                | `UPDATE SET error_detail = NULL`                                                | `retention/error-purge.test.ts`          |
| `executions.plan_json` (confirmed)                              | permanent           | —                                                                               | —                                        |
| `receipts`, `receipt_verifications`                             | permanent           | —                                                                               | —                                        |
| `domain_events`, `audit_events`                                 | 1 y                 | archive to cold storage                                                         | `retention/event-archive.test.ts`        |
| Backups                                                         | ≤ 35 d              | managed-Postgres schedule                                                       | operator runbook                         |

**Mirror purge requires the mirror columns to be nullable.** `outcome`/`side` are currently
`NOT NULL`. Making them nullable is a schema change that this ADR mandates, and the
`CHECK (state NOT IN ('SETTLED',...) OR outcome IS NOT NULL)` style constraint would defeat the
purge — so the invariant is enforced by the state machine, not by a column constraint. This is a
deliberate trade: **we accept that a purged row is less self-describing, in exchange for the purge
actually being possible.**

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

`08_PRIVACY_MODEL.md` §4.3 defines:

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
(`intent_secrets.commitment_salt`, generated at intent creation, never published). With the salt,
the commitment is still a binding commitment (the platform cannot change the terms after the fact)
but it is no longer an enumerable oracle without the salt. The salt is retained permanently —
deleting it would destroy the ability to verify historical receipts — and it is not a secret in the
key-management sense, only an anti-enumeration value.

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

| Document                        | Required correction                                                          | Owner                   |
| ------------------------------- | ---------------------------------------------------------------------------- | ----------------------- |
| `08_PRIVACY_MODEL.md` §4.2/§4.4 | remove `min_out_raw` from the quote payload; add the commitment salt to §4.3 | doc fix                 |
| `08_PRIVACY_MODEL.md` §8        | replace the guarantee with §2.1 of this ADR                                  | doc fix                 |
| `11_SYSTEM_ARCHITECTURE.md` §8  | remove "never persisted" (done in this revision package)                     | doc fix                 |
| `13_DATABASE_DESIGN.md`         | adopt `intents` + `intent_secrets`; nullable mirror/purge columns            | revised in this package |
| `14_API_DESIGN.md`              | confirm no endpoint returns `plan_json`/`unsigned_tx_b64` pre-settlement     | to verify at P2         |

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

---

## 11. Approval requested

1. **§2.1** — that this is the only privacy guarantee the product may state.
2. **§2.2** — that the four retired claims must not reappear.
3. **§3** — the per-field inventory, including that `plan_json`, `unsigned_tx_b64`,
   `candidates_json`, `amm_quote_json` and `quotes.*_raw` are **plaintext at rest**.
4. **§3.5.1** — state-dependent retention for pre-settlement artifacts, and that a never-submitted
   plan is not "public".
5. **§5.1** — the `intent_secrets` split as the mechanism that makes retention executable, and the
   nullable-mirror trade-off.
6. **§7.1 / §7.2** — the two defects and their fixes (quote payload, commitment salt).
7. **OQ-8** — whether pre-settlement artifacts must be encrypted, and **OQ-9** — commitment salt.
