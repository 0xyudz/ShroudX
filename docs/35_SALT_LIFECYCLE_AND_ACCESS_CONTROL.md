# 35 — SALT LIFECYCLE AND ACCESS CONTROL

**Status:** engineering record, **unapproved**. Nothing here is `APPROVED`, `RATIFIED`, or
`PRODUCTION READY`.
**Date:** 2026-12-07.
**Baseline:** Revision 5 at `01a9f0dcf2fb6bd3884884e11b041f0ee9881d45`, verified as Git `HEAD` and
`origin/main` before any change.
**Scope:** WS-A of Revision 6, second half — where the commitment salt lives, who may read it, what
survives retention, and what the implementation does **not** provide.

---

## 0. Why this document exists separately from `docs/34`

`docs/34` defines the digest. This document defines the **secret input** to that digest.

The distinction matters because the two have opposite lifecycles. A commitment is permanent by design:
it is the public artifact that a receipt cites. A salt is a confidentiality control, and confidentiality
controls are only meaningful if their storage, access and deletion rules are stated. Revision 3 got this
wrong — it kept the salt in a table whose retention job deleted the row, which meant the salt would
have been destroyed while the commitment survived, permanently breaking verification (R3-02).

Revision 6 did not change the schema. What it adds is an implementation that actually computes and
verifies the commitment, plus an honest account of the salt's limits.

---

## 1. What the salt is, and what it is not

| Property                       | Value                                                          |
| ------------------------------ | -------------------------------------------------------------- |
| Length                         | exactly 32 bytes (`SALT_BYTES = 32`, `CHECK octet_length`)     |
| Generation                     | 192+ bits of CSPRNG output (32 bytes)                          |
| Hashed as                      | **raw bytes**, not its hex rendering                           |
| Position in the outer preimage | between two `0x00` separators, before the canonical terms JSON |
| Lifetime                       | **permanent** — no purge path exists                           |
| Classification                 | CONFIDENTIAL (`ADR-0006` §3.2)                                 |
| Is it key material?            | **No.** It decrypts nothing.                                   |

The last row is the one most likely to be misread, so it is stated twice: **the salt is not a key.**
It is an anti-enumeration value. Its only job is to make `SHA-256(terms)` unpredictable to someone who
can guess the terms, because the terms are low-entropy — an amount, a side, a timestamp, a market id.
Without a salt, anyone holding a commitment could test candidate amounts offline in a loop.

With a salt, they need the salt **and** the inner digests **and** a candidate set (TD-15, D-036). That
is a real reduction in exposure. It is not a proof of hiding, and `docs/08` does not claim one.

---

## 2. Where the salt lives

```sql
CREATE TABLE intent_commitments (
  intent_id          uuid PRIMARY KEY REFERENCES intents(id) ON DELETE RESTRICT,
  commitment_salt    bytea NOT NULL CHECK (octet_length(commitment_salt) = 32),
  salt_created_at    timestamptz NOT NULL DEFAULT now(),
  commitment_version smallint NOT NULL DEFAULT 1 CHECK (commitment_version >= 1),
  commitment         text NOT NULL CHECK (commitment ~ '^[0-9a-f]{64}$'),
  public_terms       jsonb NOT NULL,
  amount_commitment  text NOT NULL CHECK (amount_commitment ~ '^[0-9a-f]{64}$'),
  mm_allowlist_hash  text NOT NULL CHECK (mm_allowlist_hash ~ '^[0-9a-f]{64}$'),
  ...
);
```

The salt is **not** in `intent_secrets`. That table holds the AEAD ciphertext of the raw amounts and is
deleted by the standard retention job 90 days after terminal. Putting the salt back into it would
recreate R3-02: a `DELETE` on the row would destroy a value that the permanent commitment depends on.

The separation is structural, not procedural. `intent_secrets` has no foreign key to
`intent_commitments` and `intent_commitments` has none to `intent_secrets`, so deleting either leaves
the other intact. The schema validator asserts this by running the **actual retention job** and
re-deriving the digest from the surviving row.

### 2.1 Three independent mechanisms keep the salt

The retention job cannot remove it by three separate routes, so a single mistake in any one does not
cause data loss:

1. **The job contains no statement targeting `intent_commitments`.** The shipped job carries an
   explicit comment block — `-- R10/R11: intent_commitments, receipts and receipt_verifications are
permanent.` — so the absence is documented in the job itself rather than being an omission a later
   editor might "fix" by adding a `DELETE`.
2. **The retention role holds no grant of any kind on the table.** `shroudx_retention` has grants on
   `intent_secrets`, `intents`, `executions`, `routing_decisions`, `rfq_sessions`,
   `routing_decision_legs`, the two event archives and `retention_watermarks`. It has **none** on
   `intent_commitments` — the table appears in no `GRANT` statement in `docs/13` §2.14.1.
3. **An append-only trigger refuses `DELETE`.** `intent_commitments_append_only` fires `BEFORE UPDATE
OR DELETE` and raises, so even a widened grant cannot remove a row.

Negative control **N-11** injects `DELETE FROM intent_commitments;` into the retention job and the
validator run fails. That is executed evidence that the mechanisms are real rather than documented.

**What mechanism 3 does not do.** The trigger does not fire on `TRUNCATE`, and it does not survive a
superuser issuing `ALTER TABLE ... DISABLE TRIGGER`. Both are stated in `docs/13` §2.14.2 as accepted
residuals rather than implied away. Mechanism 2 (the grant) is the control that still holds against a
`TRUNCATE` attempted by the retention role.

---

## 3. Who may read the salt

The authoritative reader table is `docs/08_PRIVACY_MODEL.md` §4.3.7 (R4-06). It is **reproduced here
verbatim in substance**, not paraphrased, because a second paraphrased copy is how revision 3 ended up
with two documents asserting opposite things about the same salt.

The governing sentence, which is the exact wording to use:

> The salt is never published on-chain and never appears in a receipt, a receipt endpoint response, or
> any market-maker-facing response. It is returned **only** to the authenticated owning trader, and to
> the application service role for receipt verification (every such read is audited).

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
| Retention role                          | **no**         | no grant of any kind on `intent_commitments` (`13` §2.14.1)                             | n/a                          |

Three readers are authorized; six are refused. The refusal that matters most for this document is the
last one: the retention role is refused by **grant**, independently of the append-only trigger, so the
standard retention job cannot destroy the salt even if its SQL were edited to try.

**The honest summary of the "receipt reader" row.** A receipt is a public artifact. It lets anyone
confirm that a commitment was cited. It does **not** let them recompute it, because they lack the salt.
That is the intended property, and it is also the limit: a receipt is evidence of _what was committed
to_, not an independent proof of _what the terms were_. Verifying the terms requires the trader's
cooperation.

**Two paths this table does not cover**, stated rather than left to inference:

- **Backups.** A full-table read is unavoidable for a backup, and a restored backup inherits the
  CONFIDENTIAL classification. This is outside the controls above and is tracked as TD-18.
- **An offline trader copy.** A trader may retain their own salt and terms locally and verify with no
  platform involvement. This is a property of the trader's client, not a platform read path, and it is
  why `docs/14` §3.14 returns the full verification kit rather than the digest alone.

---

## 4. What survives retention

Retention purges the `intents` mirrors 90 days after terminal and deletes the ciphertext. The
commitment must still verify afterwards, so every preimage input has to survive somewhere.

| Preimage input                 | Where it survives                                        | Purged?                       |
| ------------------------------ | -------------------------------------------------------- | ----------------------------- |
| `domain`                       | `public_terms.domain`                                    | no                            |
| `intent_id`                    | `intent_commitments.intent_id`                           | no                            |
| `market_id`                    | `public_terms.market_id`                                 | no                            |
| `outcome`                      | `public_terms.outcome`                                   | no                            |
| `side`                         | `public_terms.side`                                      | no                            |
| `expires_at`                   | `public_terms.expires_at` (RFC 3339, UTC)                | no                            |
| `amount_commitment`            | `intent_commitments.amount_commitment`                   | no                            |
| `mm_allowlist_hash`            | `intent_commitments.mm_allowlist_hash`                   | no                            |
| `commitment_salt`              | `intent_commitments.commitment_salt`                     | **no — permanent**            |
| `in_amount_raw`, `min_out_raw` | **not retained in clear** — bound by `amount_commitment` | ciphertext deleted at 90 days |

The last row is the deliberate trade. Retaining the raw amounts would defeat the retention policy, so
they are not kept. The outer commitment still **binds** them: changing either amount changes
`amount_commitment`, which changes the outer digest. A trader who retained their own copy of the terms
can prove what they committed to. Someone who did not, cannot recover it. That is the intended
asymmetry, and it is why the trader-facing endpoint in row 2 exists.

The validator proves this end to end: it runs the shipped retention job against an aged terminal
intent, then re-derives the digest from the surviving row and asserts it matches
(`R4-02: commitment recomputes from retained public_terms after the retention job purged the intent
mirrors`).

---

## 5. What the implementation provides

`packages/crypto/src/commitment.ts`:

| Function                  | Purpose                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `computeAmountCommitment` | Inner digest over `AMOUNT_DOMAIN ‖ 0x00 ‖ intent_id ‖ …`          |
| `computeMmAllowlistHash`  | Inner digest over `MM_ALLOWLIST_DOMAIN ‖ 0x00 ‖ ids.join(",")`    |
| `computeCommitment`       | Outer digest over `COMMITMENT_DOMAIN ‖ 0x00 ‖ salt ‖ 0x00 ‖ json` |
| `deriveCommitment`        | Both inners plus the outer, as one bundle                         |
| `verifyCommitment`        | Re-derives and compares, constant-time on the digest              |
| `normalizeMmAllowlist`    | Validates and sorts ids by UTF-8 byte value                       |

The salt is handled as a branded `CommitmentSalt` type. A plain `Uint8Array` will not typecheck where
a salt is expected, and `asSalt` rejects any length other than 32, so a 16-byte or 64-byte salt is a
typed error rather than a silently different digest.

`packages/crypto/src/independent-verifier.ts` re-implements the same three digests using **only**
`node:crypto` — no `@noble/*`, no import from `commitment.ts`. Its purpose is to make a systematic
error in the production module detectable: if both agreed because they shared code, agreement would
prove nothing.

---

## 6. What this does NOT provide

This section exists because the banned-claim gate was created after earlier revisions overstated what
a hash buys. Each line is a limitation, not a caveat.

- **No AEAD.** `docs/08` §4.1 specifies XChaCha20-Poly1305 for the `intent_secrets` envelope. **It is
  not implemented.** `@noble/ciphers` is pinned and unused. This is **TD-24**.
- **No Ed25519.** `docs/08` §4.4 specifies Ed25519 for MM quote signatures and wallet auth. **It is
  not implemented.** `@noble/curves` is pinned and unused. This is **TD-24**.
- **Therefore: not a privacy layer.** `packages/crypto` is a commitment primitive. The storage
  confidentiality described in `docs/08` describes the design's requirement, not the code's behaviour.
- **No salt deletion.** There is no path that deletes a salt, by design (§2.1). Any statement that
  salts are "deleted after retention" is false and must not be written.
- **No anonymity and no unlinkability.** A commitment is bound to an `intent_id`, and the salt is
  stored alongside it. Nothing here separates a commitment from its author.
- **No hiding from the platform.** Rows 1–3 of the reader table can read the salt. The commitment is
  designed to be unlinkable to _third parties_, not to the operator.
- **No on-chain presence.** No commitment has ever been written to a cluster. This is T1/T2 evidence
  (`D-027`), never E2/E3/E4.
- **Backups are out of scope.** TD-18: a backup taken before a purge retains what the purge removed.
  Nothing in this document constrains a restored backup.

---

## 7. Files changed

| File                                          | Change                                                   |
| --------------------------------------------- | -------------------------------------------------------- |
| `packages/crypto/src/commitment.ts`           | Salt type, 32-byte enforcement, outer preimage assembly  |
| `packages/crypto/src/independent-verifier.ts` | `node:crypto`-only cross-check                           |
| `packages/crypto/src/index.ts`                | Barrel; now names TD-24 rather than misattributing TD-20 |
| `docs/02_TECHNICAL_DEBT.md`                   | **TD-24 added** — AEAD/Ed25519 unimplemented             |
| `docs/13_DATABASE_DESIGN.md`                  | Unchanged: the schema already had the correct separation |

---

## 8. Disposition

**WS-A salt lifecycle: `VERIFIED WITH LIMITATIONS`.**

Verified: the salt is 32 bytes and enforced by both a `CHECK` and a branded type; it lives in a table
with no delete path, no grant to the retention role, and an append-only trigger; the ten reader paths
are enumerated with six authorized and four refused; every preimage input survives retention and the
validator proves re-derivation after the real retention job.

Limited because: AEAD and Ed25519 are unimplemented (TD-24), so the package is a commitment primitive
rather than a privacy layer; backups escape every control (TD-18); and no claim of anonymity,
unlinkability, or salt deletion is made or supported.
