# DATABASE_DESIGN.md — Phase 2 (REVISED 4)

Status: **REVISED — NOT APPROVED. P2 migration is blocked pending review.**
Revision 4 responds to findings R4-01…R4-10 in `28_REVISION_4_REPORT.md`. It does **not**
approve this schema; the approval boundary is unchanged.
Target: PostgreSQL (production) · PGlite embedded Postgres (local dev/CI, TD-1)
Access: Drizzle ORM, explicit SQL, no lazy loading. All migrations versioned and committed.

**Validation evidence for this revision:** `node scripts/validate-schema.mjs` — every `sql` block
below is executed in document order against a real Postgres engine (PGlite). Result recorded in
§9. This proves the DDL is valid SQL and that the stated constraints behave as documented. It does
**not** prove the design is right.

**Corrections in revision 2 (each responds to an architecture-review finding):**

| #   | Finding                                                                                | Where       |
| --- | -------------------------------------------------------------------------------------- | ----------- |
| 1   | `UNIQUE(quote_id)` cannot prevent multiple AMM-only executions when `quote_id` is NULL | §2.10       |
| 2   | Quotes were mutable-in-place; no version history, no `SUPERSEDED`                      | §2.8        |
| 3   | `UNIQUE(intent_id)` on `routing_decisions` forbade legitimate re-routing               | §2.9        |
| 4   | `CHECK(state IN (...))` does **not** prevent illegal transitions                       | §2.12       |
| 5   | Append-only `receipts` carried mutable verification fields                             | §2.11       |
| 6   | Retention was not executable against `trading_intents`                                 | §2.4, §2.5  |
| 7   | `plan_json` / `unsigned_tx_b64` / `candidates_json` were described as non-sensitive    | §2.10, §2.9 |
| 8   | No positive-amount, version, or expiry constraints                                     | throughout  |
| 9   | `capacity_raw` had no defined meaning or scope                                         | §2.6        |

**Corrections in revision 4 (R4 findings from the second cross-document review):**

| #         | Finding                                                                                                                                                  | Where                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| **R4-01** | R8 deleted `rfq_sessions` wholesale, destroying quotes/legs/executions evidence or aborting the batch on the FK                                          | §2.14.1               |
| **R4-02** | The commitment preimage was never specified; retained fields were insufficient to re-derive the digest after the ciphertext purge                        | §2.5.3, §2.14.1       |
| **R4-03** | Two partial unique indexes allowed `CONFIRMED` + a second unresolved execution; the DB did not block a retry after success                               | §2.10, §2.10.6        |
| **R4-04** | R9's "archive then delete" was prose; no archive table, no statement, no watermark, no proof deletion cannot outrun archival                             | §2.13, §2.14.1        |
| **R4-05** | Nothing bound an execution's decision, RFQ, quote and MM to the same intent/RFQ; a leg could name any quote, including a superseded one                  | §2.8–§2.10.5          |
| **R4-06** | "Salt never leaves the platform" contradicted `GET /api/intents/:id/commitment` (see `08` §4.3 and ADR-0006 §5.1.1)                                      | ADR-0006 §5.1.1       |
| **R4-07** | Receipt fields were described as independently observable without per-field provenance; a computed baseline is not chain-observable                      | ADR-0006 §3.7         |
| **R4-08** | AMM prerequisites did not cover every account the PREDICT composition needs (ATAs, rent, payer)                                                          | §2.7.2, ADR-0008 §2.1 |
| **R4-09** | The quote fill contract was signed but not enforced: `ALL_OR_NOTHING` could be filled partially, `PARTIAL_LINEAR` output was not tied to the signed rate | §2.8, ADR-0008 §4     |
| **R4-10** | Purging `owner_wallet` was described as anonymisation while `wallet_links`, `auth_nonces` and `owner_user_id` retain the linkage                         | ADR-0006 §3.2, §3.2.1 |

**Corrections in revision 3 (R3 findings from the cross-document review):**

| #         | Finding                                                                                                                                                             | Where        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| **R3-02** | `intent_secrets` held both the deletable ciphertext and the permanently-retained `commitment_salt`; the retention `DELETE` destroyed the salt                       | §2.5, §2.14  |
| **R3-03** | `CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL)` rejected a legitimate initial `BUILDING` row; "tx not built" and "tx purged" were unrepresentable | §2.10, §2.14 |
| **R3-04** | `intents.owner_wallet` was `NOT NULL` with no purge path, contradicting the documented retention rule                                                               | §2.4, §2.14  |
| **R3-05** | The schema forced a baseline (`NOT NULL`) with no way to represent "baseline unavailable" while OQ-1 is open                                                        | §2.7, §2.7.1 |
| **B**     | Retention claims for quote terms, candidates, `plan_json` and receipt history had no executable job                                                                 | §2.14, §5    |
| **C**     | "Append-only" for `receipts`/`receipt_verifications` was a grant convention, not an enforced property                                                               | §2.14        |

---

## 1. Design rules

1. **Money is `bigint`, base units (6 dp).** Never `float`. Never `numeric` in the hot path.
2. **Every state change writes an event row** in `domain_events`.
3. **Append-only tables**: `domain_events`, `audit_events`, `receipts`, `receipt_verifications`,
   `routing_decisions`, `routing_decision_legs`. No `UPDATE`/`DELETE` grants. **For `receipts` and
   `receipt_verifications` the property is enforced by a trigger, not by a grant** (§2.14.2) — a
   grant is a convention that a migration or a `SECURITY DEFINER` function can silently bypass.
4. **No secret material**: MM API keys stored as SHA-256 hashes; the platform master key lives only
   in the environment.
5. **Only `intent_secrets` is encrypted.** Every other table is plaintext at rest and is classified
   in `ADR-0006` §3. No document may claim broader encryption coverage.
6. **Explicit FKs and `ON DELETE` behaviour** — no silent cascades on money tables.
7. **A constraint that cannot be expressed in SQL is not claimed as a constraint.** Transition
   legality is a trigger (§2.12), not a `CHECK`. Time-based expiry is a query predicate, not a
   constraint (§3.4).
8. **Idempotency is a database property**, not an application convention (§2.10).
9. **Retention is a schema property, not a policy document.** A column that a retention rule
   purges must be nullable **and** paired with an explicit `*_purged_at` marker **and** covered by
   an invariant that forbids the intermediate (purged-but-marked-absent, or unmarked-but-null)
   states. §2.14 lists every purge target and the job that performs it; §5 mirrors it.
10. **Independently-deletable data lives in its own table.** A retention rule that deletes one
    column but retains another must not be expressed as `DELETE` on a row containing both. This is
    the defect R3-02 found in `intent_secrets` (ciphertext deletable, `commitment_salt` permanent)
    and the reason the salt now lives in `intent_commitments` (§2.5).

---

## 2. Schema

### 2.1 Identity

```sql
CREATE TABLE users (
  id            uuid PRIMARY KEY,
  role          text NOT NULL CHECK (role IN ('trader','operator','admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wallet_links (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address     text NOT NULL CHECK (char_length(address) BETWEEN 32 AND 44),
  cluster     text NOT NULL CHECK (cluster IN ('devnet','mainnet-beta')),
  verified_at timestamptz NOT NULL,
  UNIQUE (address, cluster)
);
CREATE INDEX ON wallet_links (user_id);

CREATE TABLE auth_nonces (
  nonce      text PRIMARY KEY,
  wallet     text NOT NULL,
  purpose    text NOT NULL,
  issued_at  timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  CHECK (expires_at > issued_at),
  CHECK (used_at IS NULL OR used_at >= issued_at)
);
CREATE INDEX ON auth_nonces (expires_at);
```

> Base58 pubkeys are 32–44 characters. The check is a **range**, not a fixed length — asserting
> exactly 44 rejects valid keys.

### 2.2 Markets (cache of chain state, never authoritative)

```sql
CREATE TABLE markets (
  market_id         text PRIMARY KEY,        -- u64 as string (precision)
  pda               text NOT NULL UNIQUE,
  name              text NOT NULL,
  authority         text NOT NULL,
  yes_mint          text NOT NULL,
  no_mint           text NOT NULL,
  vault             text NOT NULL,
  end_ts            bigint NOT NULL,
  resolved          boolean NOT NULL DEFAULT false,
  winning_side      smallint NOT NULL DEFAULT 0 CHECK (winning_side IN (0,1,2)),
  yes_price_bps     integer CHECK (yes_price_bps IS NULL OR (yes_price_bps BETWEEN 0 AND 10000)),
  program_data_hash text NOT NULL,
  fetched_at        timestamptz NOT NULL,    -- freshness is mandatory
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON markets (end_ts) WHERE resolved = false;
CREATE INDEX ON markets (fetched_at);
```

`fetched_at` is `NOT NULL` **by design**: a market cannot be stored without declaring when it was
observed, which makes "static data presented as live" unrepresentable.

### 2.3 Market state snapshots (the AMM baseline's input)

A market row describes a market. It does **not** carry the reserve state a quote must be computed
from, and quoting from a mutable cache is exactly the defect behind F-05 (stored reserves are
as-of `lastAccrualTs`; quoting them un-rescaled over-promises 15–80% and reverts with
`SlippageExceeded (6007)`).

Snapshots are immutable and slot-addressed, so a routing decision can cite the exact state it
priced against. This is the storage half of ADR-0008 OQ-7 (binding baseline evidence to a receipt).

```sql
CREATE TABLE market_state_snapshots (
  market_id        text   NOT NULL REFERENCES markets(market_id),
  slot             bigint NOT NULL CHECK (slot >= 0),
  last_accrual_ts  bigint NOT NULL CHECK (last_accrual_ts >= 0),
  reserve_yes_raw  bigint NOT NULL CHECK (reserve_yes_raw > 0),
  reserve_no_raw   bigint NOT NULL CHECK (reserve_no_raw > 0),
  l_zero_raw       bigint NOT NULL CHECK (l_zero_raw > 0),
  -- I80F48 fixed point, stored as an EXACT decimal string. Reading this as a
  -- float would reintroduce the precision defect this column exists to avoid.
  l_eff_i80f48     text   NOT NULL,
  program_data_hash text  NOT NULL,
  fetched_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market_id, slot)
);
```

**This table does not make exact quoting possible.** It stores inputs. Whether a quote can be
computed from them correctly is **OQ-1** (`ADR-0004` §11) and is unresolved. Storing a snapshot and
computing a baseline are different claims.

### 2.4 Intents (commitment, state, and the non-secret mirrors)

```sql
CREATE TABLE intents (
  id               uuid PRIMARY KEY,
  commitment       text NOT NULL UNIQUE,       -- SHA-256 hex, SALTED (08_PRIVACY_MODEL.md §4.3)
  owner_user_id    uuid NOT NULL REFERENCES users(id),
  -- R3-04: nullable so the documented purge is executable. The retention rule is
  -- NOT "delete the row" — the row is the FK target for rfq/executions/receipts.
  -- Purge sets owner_wallet = NULL and stamps wallet_purged_at in one statement.
  owner_wallet     text CHECK (owner_wallet IS NULL
                               OR char_length(owner_wallet) BETWEEN 32 AND 44),
  market_id        text NOT NULL REFERENCES markets(market_id),
  -- Mirrors, nullable so that retention can purge them (ADR-0006 §5.2):
  outcome          text CHECK (outcome IN ('yes','no')),
  side             text CHECK (side IN ('buy','sell')),
  expires_at       timestamptz,
  mirrors_purged_at timestamptz,
  wallet_purged_at timestamptz,
  state            text NOT NULL CHECK (state IN
                     ('DRAFT','SUBMITTED','RFQ_OPEN','QUOTE_SELECTED',
                      'EXECUTING','SETTLED','CANCELLED','EXPIRED','FAILED','REJECTED')),
  terminal_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- The invariant is preserved AND the purge is possible: mirrors are required
  -- only while they have not been explicitly purged.
  CHECK (mirrors_purged_at IS NOT NULL
         OR (outcome IS NOT NULL AND side IS NOT NULL AND expires_at IS NOT NULL)),
  -- R3-04: same shape for the wallet. Present unless explicitly purged. The
  -- pairing is what makes "purged" distinguishable from "never written" — without
  -- it an auditor cannot tell a legitimate purge from silent data loss.
  CHECK (wallet_purged_at IS NOT NULL OR owner_wallet IS NOT NULL),
  CHECK (wallet_purged_at IS NULL OR owner_wallet IS NULL),
  CHECK ((state IN ('SETTLED','CANCELLED','EXPIRED','FAILED','REJECTED'))
         = (terminal_at IS NOT NULL))
);
CREATE INDEX ON intents (owner_user_id, created_at DESC);
CREATE INDEX ON intents (state, expires_at);
CREATE INDEX ON intents (terminal_at) WHERE terminal_at IS NOT NULL;
CREATE INDEX ON intents (wallet_purged_at) WHERE wallet_purged_at IS NOT NULL;
```

**Why the mirrors are nullable.** Revision 1 required them `NOT NULL`, which made the stated
retention policy inexecutable: you cannot purge a `NOT NULL` column without deleting the row, and
the row is the FK target for RFQ, routing and execution history. The paired
`mirrors_purged_at` column keeps the invariant ("mirrors present unless explicitly purged") while
making the purge a single `UPDATE`. The cost is disclosed: after purge the row no longer describes
its own direction.

#### 2.4.1 `owner_wallet` — the R3-04 correction

ADR-0006 §3.2 said `intents.owner_wallet` was "purged with the intent mirror", but the column was
`NOT NULL` and no statement purged it. **A retention claim with no statement behind it is not a
retention policy.** Two options existed:

| Option                                          | Consequence                                                                                                                                                         | Verdict    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Retain it permanently and correct the documents | The wallet address is a pseudonymous identifier already public on-chain at settlement; keeping it costs no confidentiality that settlement does not already destroy | Not chosen |
| Make it nullable + `wallet_purged_at`, purge it | Removes a pre-settlement linkage between the account and the intent for the 90-day-post-terminal window                                                             | **Chosen** |

**Decision: purge it.** Rationale: before settlement the wallet address is the strongest linkage
between an off-chain account and a trading intent, and it is the one field in `intents` that
identifies a person rather than a trade. After the retention window the intent is terminal and the
address is already on-chain for settled intents, so retaining it in the live database buys nothing
that the chain does not already expose.

**What purge does and does not destroy:**

- `intents.id`, `commitment`, `state`, `created_at`, `terminal_at` are retained → receipts, the
  on-chain memo and the execution history stay referentially intact. **Historical receipt
  verification is unaffected**: a receipt is verified against the chain and the commitment, never
  against `owner_wallet`.
- `intents.owner_user_id` is **retained**. Purging the wallet does not anonymise the row — the
  user linkage remains. That is disclosed rather than presented as anonymisation. (Deleting
  `owner_user_id` is impossible without breaking `ON DELETE RESTRICT` semantics for receipts and is
  not attempted.)
- The wallet address also remains in `wallet_links` for the life of the account (ADR-0006 §3.1),
  and in `auth_nonces` for ≤ 5 minutes. **Purging `intents.owner_wallet` therefore does not remove
  the address from the database** — it removes the intent→wallet join. ADR-0006 §3.2 says exactly
  this and no document may claim otherwise.

**The purge statement** (part of the same retention job as the mirror purge; §2.14):

```sql
UPDATE intents
   SET owner_wallet = NULL, wallet_purged_at = now(), updated_at = now()
 WHERE wallet_purged_at IS NULL
   AND terminal_at IS NOT NULL
   AND terminal_at < now() - interval '90 days';
```

The two `CHECK`s make the intermediate states unrepresentable: a null wallet without a purge marker
fails `wallet_purged_at IS NOT NULL OR owner_wallet IS NOT NULL`, and a set wallet with a purge
marker fails `wallet_purged_at IS NULL OR owner_wallet IS NULL`. **The purge cannot be performed
half-way and cannot be faked by nulling the column alone.**

### 2.5 Intent secrets (the only encrypted table) and the permanent commitment record

#### 2.5.1 The R3-02 defect

Revision 2 put two fields with **opposite retention rules** in one row:

| Field             | Documented retention                            |
| ----------------- | ----------------------------------------------- |
| `ciphertext`      | delete 90 days after terminal state             |
| `commitment_salt` | **permanent** (it is needed to verify receipts) |

The retention job was `DELETE FROM intent_secrets WHERE ...` — which destroys both. **The salt
would have been deleted by the same statement that was supposed to preserve it.** Excluding the row
from deletion was not an option: it would have retained the ciphertext forever, silently inverting
the primary retention rule.

The fix is structural, not procedural: **the salt moves to its own table with its own lifecycle.**

#### 2.5.2 The ciphertext table (deletable)

```sql
CREATE TABLE intent_secrets (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE CASCADE,
  ciphertext      bytea NOT NULL,
  nonce           bytea NOT NULL CHECK (octet_length(nonce) = 24),
  key_version     smallint NOT NULL CHECK (key_version >= 1),
  created_at      timestamptz NOT NULL DEFAULT now()
);
```

Holds `amount_raw`, `min_out_raw`, `slippage_bps` and the MM allow-list inside the AEAD envelope —
and **nothing that must outlive it**. The salt is deliberately absent. `commitment_salt` appearing
in this table again would recreate R3-02, so the retention job for this table is a plain `DELETE`
with no column-level carve-out:

```sql
DELETE FROM intent_secrets
 WHERE intent_id IN (SELECT id FROM intents
                      WHERE terminal_at IS NOT NULL
                        AND terminal_at < now() - interval '90 days');
```

#### 2.5.3 The commitment-salt table (permanent)

```sql
CREATE TABLE intent_commitments (
  intent_id          uuid PRIMARY KEY REFERENCES intents(id) ON DELETE RESTRICT,
  commitment_salt    bytea NOT NULL CHECK (octet_length(commitment_salt) = 32),
  salt_created_at    timestamptz NOT NULL DEFAULT now(),
  -- The canonical formula is defined exactly once, in 08_PRIVACY_MODEL.md §4.3.
  -- This version column selects it; it is not a free-form label.
  commitment_version smallint NOT NULL DEFAULT 1 CHECK (commitment_version >= 1),
  -- The commitment value is duplicated here so that verification never needs the
  -- intents row to still carry the mirrors, and so a mismatch between the two
  -- copies is detectable rather than silent.
  commitment         text NOT NULL CHECK (commitment ~ '^[0-9a-f]{64}$'),
  -- R4-02: every input needed to verify the OUTER commitment survives retention.
  -- public_terms is the canonical public preimage (08_PRIVACY_MODEL.md §4.3).
  -- amount_commitment is the salted commitment to in_amount_raw/min_out_raw.
  -- The raw amount fields are deliberately NOT retained here: the ciphertext is
  -- deleted. The outer commitment still binds them, and the trader can verify the
  -- amount commitment with the salt plus their own retained copy of the terms.
  public_terms       jsonb NOT NULL,
  amount_commitment  text NOT NULL CHECK (amount_commitment ~ '^[0-9a-f]{64}$'),
  mm_allowlist_hash  text NOT NULL CHECK (mm_allowlist_hash ~ '^[0-9a-f]{64}$'),
  CHECK (public_terms ? 'domain' AND public_terms ? 'intent_id'
         AND public_terms ? 'market_id' AND public_terms ? 'outcome'
         AND public_terms ? 'side' AND public_terms ? 'expires_at'
         AND public_terms ? 'amount_commitment'
         AND public_terms ? 'mm_allowlist_hash'),
  CHECK (public_terms->>'intent_id' = intent_id::text),
  CHECK (public_terms->>'domain' = 'shroudx.intent.commitment.v1'),
  CHECK (public_terms->>'amount_commitment' = amount_commitment),
  CHECK (public_terms->>'mm_allowlist_hash' = mm_allowlist_hash)
);
```

Design properties, each of which answers a specific requirement:

| Property                                              | How it is achieved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Durable, independent of the ciphertext**            | Separate table. `intent_secrets` has no FK to it and it has no FK to `intent_secrets`. Deleting either leaves the other intact.                                                                                                                                                                                                                                                                                                                                                                                 |
| **Cannot be removed by the standard retention job**   | Three independent mechanisms: the job contains **no statement** targeting it (§2.14.1), the retention role has **no grant** on it, and an append-only trigger refuses `DELETE` (§2.14.2). Negative control N-11 injects a `DELETE` and the run fails.                                                                                                                                                                                                                                                           |
| **Never published on-chain or in a receipt**          | The memo carries only the 32-hex-char commitment digest. The salt is in the preimage but the preimage is never published; it appears in neither the memo nor the receipt. `08_PRIVACY_MODEL.md` §4.3 is the single authoritative definition; `14_API_SPECIFICATION.md` §3.14 is the only endpoint that returns it, and only to the owning trader (§2.5.3 reader table). Asserted by the validator's receipt scan and by `privacy/commitment-salt-never-published.test.ts` (specified, not implemented).         |
| **Referential integrity preserved**                   | `ON DELETE RESTRICT` on `intents(id)`: an intent with a commitment record cannot be deleted. This is intentional — the commitment is permanent, so the row it belongs to must be too.                                                                                                                                                                                                                                                                                                                           |
| **Historical verification after ciphertext deletion** | Verification recomputes the `08_PRIVACY_MODEL.md` §4.3 preimage from the **salt plus `public_terms`** — both of which are in this row and are never purged. The ciphertext is not an input, and neither are the `intents` mirrors (which R3 purges 90 d after terminal). Proven by running the **actual retention job from §2.14.1** against an aged terminal intent and re-deriving the digest from the surviving row (§9, assertion "R4-02: commitment recomputes from retained public_terms after the job"). |

**Who may read the salt, and under what authorization.** The salt is an anti-enumeration value, not
key material — it does not decrypt anything. It is nevertheless CONFIDENTIAL (`ADR-0006` §3.2)
because salt + commitment + guessed terms is an oracle.

| Reader                                          | Authorized? | Authorization mechanism                                                                                                                                                                  |
| ----------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application process (receipt verification path) | Yes         | Service role, read-only. Every read writes an `audit_events` row with `action = 'commitment_salt.read'` and the `intent_id`.                                                             |
| Trader who owns the intent                      | Yes         | `GET /api/intents/:id/commitment` — session must match `intents.owner_user_id`. Returns salt + commitment so the trader can verify their own receipt independently of the platform.      |
| Operator / auditor                              | Yes         | Admin role, audited. Used for dispute replay.                                                                                                                                            |
| Market makers                                   | **No**      | No MM endpoint returns it; the RFQ payload does not include it (`ADR-0006` §2.3).                                                                                                        |
| Anonymous / public API                          | **No**      | Not exposed. The public receipt carries the commitment digest only.                                                                                                                      |
| Database role used by the retention job         | **No**      | The retention job has `DELETE` on `intent_secrets` and **no grant of any kind** on `intent_commitments`. That is the second, independent reason the standard job cannot remove the salt. |

**R4-02 — exactly which fields survive, and why each is enough.** The revision-3 row retained the
salt and the digest but not the other preimage inputs, and the `intents` mirrors that held them were
purged 90 days after terminal. A verifier therefore could not re-derive the digest after retention.
The retained set is now complete:

| Preimage input                 | Where it survives                                        | Purged anywhere?           |
| ------------------------------ | -------------------------------------------------------- | -------------------------- |
| `domain`                       | `public_terms.domain`                                    | no                         |
| `intent_id`                    | `intent_commitments.intent_id`                           | no                         |
| `market_id`                    | `public_terms.market_id`                                 | no                         |
| `outcome`                      | `public_terms.outcome`                                   | no                         |
| `side`                         | `public_terms.side`                                      | no                         |
| `expires_at`                   | `public_terms.expires_at` (RFC 3339, UTC)                | no                         |
| `amount_commitment`            | `intent_commitments.amount_commitment`                   | no                         |
| `mm_allowlist_hash`            | `intent_commitments.mm_allowlist_hash`                   | no                         |
| `commitment_salt`              | `intent_commitments.commitment_salt`                     | no                         |
| `in_amount_raw`, `min_out_raw` | **not retained in clear** — bound by `amount_commitment` | ciphertext deleted at 90 d |

Raw amounts are deliberately not retained: retaining them would defeat the retention policy. The
trader holds their own copy of the terms (from their submission) and can recompute
`amount_commitment` from the salt; an auditor who needs the amount must obtain it from the trader or
from the on-chain transfer. That is a **deliberate, disclosed limitation**, not an oversight — it is
recorded in `TESTING_STATUS.md` and `28_REVISION_4_REPORT.md`.

**Why duplicate `commitment` into this table.** `intents.commitment` already holds it. The copy
exists so that verification needs exactly one row — the permanent one — and so that a divergence
between the two copies (a partial write, a manual edit, a bad migration) is detectable by a
consistency check rather than silently accepted. The validator asserts the two agree for
every seeded intent.

#### 2.5.4 What this changes in the retention job

The salt is created **in the same transaction as the intent** and never touched again. The retention
job is therefore purely additive in effect:

```text
retention job, per run:
  DELETE  FROM intent_secrets      -- ciphertext only; the salt is not in this table
  UPDATE  intents SET owner_wallet = NULL, wallet_purged_at = now()   -- R3-04
  UPDATE  intents SET outcome = NULL, side = NULL, expires_at = NULL,
                      mirrors_purged_at = now()
  -- intent_commitments: no statement. It is permanent by construction.
```

The absence of a statement is the design. It is asserted positively (the validator runs the real job
and finds the salt still readable after the ciphertext is gone) and negatively (negative control N-11
injects a `DELETE FROM intent_commitments` into the job and the validator fails).

### 2.6 Market makers

> **Ordering note.** This section precedes the RFQ tables because `rfq_participants` references
> `market_makers(id)`. `scripts/validate-schema.mjs` executes blocks in document order and fails if
> any block references a table that does not yet exist.

```sql
CREATE TABLE market_makers (
  id                 uuid PRIMARY KEY,
  display_name       text NOT NULL,
  signing_pubkey     text NOT NULL UNIQUE,
  status             text NOT NULL CHECK (status IN ('PENDING','ACTIVE','SUSPENDED')),
  supported_markets  text[] NOT NULL DEFAULT '{}',      -- empty = all
  supported_outcomes text[] NOT NULL DEFAULT '{yes,no}',
  -- Commercial limit only. See the note below: this is NOT inventory.
  max_quote_in_raw   bigint NOT NULL DEFAULT 0 CHECK (max_quote_in_raw >= 0),
  min_quote_in_raw   bigint NOT NULL DEFAULT 0 CHECK (min_quote_in_raw >= 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  approved_at        timestamptz,
  suspended_at       timestamptz,
  suspension_reason  text,
  CHECK (min_quote_in_raw <= max_quote_in_raw OR max_quote_in_raw = 0)
);

CREATE TABLE mm_api_keys (
  id         uuid PRIMARY KEY,
  mm_id      uuid NOT NULL REFERENCES market_makers(id) ON DELETE CASCADE,
  key_hash   bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  prefix     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX ON mm_api_keys (mm_id) WHERE revoked_at IS NULL;
```

#### 2.6.1 What `capacity_raw` meant, and why it is replaced

Revision 1 had `capacity_raw bigint NOT NULL DEFAULT 0` with **no defined unit, no defined
denomination, and no defined scope**. That is not a constraint — it is an ambiguous number that
invites a false safety claim. Three readings were possible and none was written down:

| Reading                  | Problem                                                             |
| ------------------------ | ------------------------------------------------------------------- |
| Total notional inventory | Depends on the market's outcome token, which is priced, not nominal |
| Per-market inventory     | Would need a per-market row; a scalar cannot express it             |
| Per-quote maximum size   | Plausible, but the units differ by direction (USDC in vs. token in) |

**Replacement — `max_quote_in_raw` / `min_quote_in_raw`, explicitly scoped:**

> The largest and smallest **single-quote input amount**, denominated in the **input token's base
> units** of the intent being quoted. Used only to bound RFQ fan-out and to reject a quote before
> signature verification. It is a **self-declared commercial limit, not a solvency guarantee.**

Inventory is **not** modelled here. Whether the MM actually holds the tokens is verified on-chain at
plan time (`MM_INVENTORY_UNVERIFIED`, `ADR-0008` §8) — a database column can never establish it.

**Known gap, disclosed:** nothing prevents an MM from over-committing across several _concurrent_
RFQs, because inventory is only checked when a plan is built. Concurrent-exposure accounting is
**not implemented in v1** and is tracked in `02_TECHNICAL_DEBT.md`. The per-RFQ limit does not
close it and must not be presented as if it does.

### 2.7 RFQ — with an explicit baseline-availability state (R3-05)

Revision 2 declared `amm_baseline_out_raw bigint NOT NULL` and described C1 as "a baseline is
mandatory; NULL is unrepresentable". **That encoding asserted as a database invariant something the
system cannot currently produce.** OQ-1 is open: `@pm-amm/sdk` 0.2.0 ships no exact,
fee-and-accrual-correct quote primitive, so on the day this schema is implemented there is no code
path that can compute `amm_baseline_out_raw` at all. A `NOT NULL` column would have forced either a
fabricated value or an inability to open an RFQ — both forbidden.

The correction is **not** to make the baseline optional in the product. It is to represent its
availability explicitly, so that "no baseline yet" is a state the system can be in, observe, refuse
to route on, and recover from.

```sql
CREATE TABLE rfq_sessions (
  id                   uuid PRIMARY KEY,
  intent_id            uuid NOT NULL UNIQUE REFERENCES intents(id) ON DELETE CASCADE,
  state                text NOT NULL CHECK (state IN ('OPEN','CLOSED','EXPIRED','CANCELLED')),
  -- R3-05: explicit availability. See §2.7.1 for the state machine and §2.7.2 for
  -- what the router must refuse in each state.
  baseline_state       text NOT NULL DEFAULT 'PENDING'
                         CHECK (baseline_state IN
                           ('PENDING','AVAILABLE','STALE','UNAVAILABLE')),
  -- NULL unless baseline_state = 'AVAILABLE'. The pairing is enforced below.
  amm_baseline_out_raw bigint CHECK (amm_baseline_out_raw IS NULL
                                     OR amm_baseline_out_raw > 0),
  amm_quote_json       jsonb,
  -- Which snapshot the baseline was computed from (ADR-0008 OQ-7 evidence).
  baseline_market_id   text,
  baseline_slot        bigint CHECK (baseline_slot IS NULL OR baseline_slot >= 0),
  -- Why the baseline is not AVAILABLE. Typed, so the router and the UI branch on
  -- a code rather than on a string.
  baseline_reason      text CHECK (baseline_reason IS NULL OR baseline_reason IN
                         ('QUOTE_PRIMITIVE_UNAVAILABLE',   -- OQ-1 open
                          'MARKET_STATE_UNAVAILABLE',     -- no snapshot at the needed slot
                          'MARKET_NOT_EXECUTABLE',        -- §2.7.2 eligibility
                          'ACCRUAL_MODEL_UNAVAILABLE',    -- F-05: stored reserves are stale
                          'BASELINE_STALE')),             -- produced, but past its freshness bound
  baseline_computed_at timestamptz,
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closes_at            timestamptz NOT NULL,
  CHECK (closes_at > opened_at),
  -- baseline_state ⇄ payload. Presence is tied to "was a baseline ever computed":
  -- AVAILABLE and STALE both carry it (STALE's value is still evidence — "what we
  -- quoted, and when"), while PENDING and UNAVAILABLE never do.
  CHECK ((baseline_state IN ('AVAILABLE','STALE'))
         = (amm_baseline_out_raw IS NOT NULL
            AND amm_quote_json IS NOT NULL
            AND baseline_market_id IS NOT NULL
            AND baseline_slot IS NOT NULL
            AND baseline_computed_at IS NOT NULL)),
  -- A typed reason is required exactly when the baseline is not usable: STALE and
  -- UNAVAILABLE. AVAILABLE needs none, and PENDING means "not yet attempted".
  CHECK ((baseline_state IN ('STALE','UNAVAILABLE')) = (baseline_reason IS NOT NULL)),
  -- STALE's reason is not free-form: it is the staleness code and nothing else.
  CHECK (baseline_state <> 'STALE' OR baseline_reason = 'BASELINE_STALE'),
  -- R4-05: composite FK target so a routing decision cannot name an RFQ that
  -- belongs to a different intent.
  UNIQUE (id, intent_id),
  FOREIGN KEY (baseline_market_id, baseline_slot)
    REFERENCES market_state_snapshots (market_id, slot)
);
CREATE INDEX ON rfq_sessions (state, closes_at);
CREATE INDEX ON rfq_sessions (baseline_state) WHERE baseline_state <> 'AVAILABLE';
```

#### 2.7.1 Baseline availability states — the complete set

| `baseline_state` | Meaning                                                                  | Payload present? | `baseline_reason`      | Router behaviour                                  |
| ---------------- | ------------------------------------------------------------------------ | ---------------- | ---------------------- | ------------------------------------------------- |
| `PENDING`        | Not yet attempted. The initial value on RFQ open.                        | no               | must be `NULL`         | **No route may be produced.** RFQ may still open. |
| `AVAILABLE`      | Computed from the named snapshot, within the freshness bound.            | yes              | must be `NULL`         | Baseline-dependent candidates permitted.          |
| `STALE`          | Computed once, but the snapshot is now outside `baseline_max_age_slots`. | yes              | `'BASELINE_STALE'`     | **No route may be produced**; re-quote required.  |
| `UNAVAILABLE`    | Cannot be computed, for the typed reason in `baseline_reason`.           | no               | one of the four others | **No route may be produced.** Fail closed.        |

`STALE` retains its payload because the value is still useful evidence ("what we quoted and when"),
while `UNAVAILABLE` never had one. Collapsing them into one state would have lost the ability to
distinguish "we quoted and it aged" from "we never could quote" — the same class of error R3-03 found
in `unsigned_tx_b64`.

The pairing is enforced in both directions, so all four states are the only representable ones and
each carries exactly the payload its meaning implies:

- payload present ⟺ `baseline_state IN ('AVAILABLE','STALE')`;
- reason present ⟺ `baseline_state IN ('STALE','UNAVAILABLE')`;
- `STALE`'s reason is pinned to `'BASELINE_STALE'`, so a stale baseline cannot be relabelled as a
  different failure.

`baseline_reason = 'QUOTE_PRIMITIVE_UNAVAILABLE'` is **the state the system is in today**, while
OQ-1 is open. That is a fact this schema can now represent instead of forbidding.

#### 2.7.2 AMM eligibility prerequisites — the one canonical list (R3-06, extended by R4-08)

Every document that says "the AMM is available" refers to this table. If a prerequisite is not met,
the AMM is **not executable for that market at that time**, and no document may describe AMM-only as
an unconditional fallback.

| #   | Prerequisite                                                                           | Checked how                                                    | Failure code (`ADR-0008` §8)  |
| --- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------- |
| E1  | Market exists, is not resolved, `end_ts` is at least `min_time_to_expiry_s` away       | On-chain `Market` account; `ADR-0004` §3 program preconditions | `MARKET_NOT_EXECUTABLE`       |
| E2  | `market.l_zero > 0` and reserves are non-zero (program's own liquidity guard)          | On-chain account read                                          | `AMM_INSUFFICIENT_LIQUIDITY`  |
| E3  | `dao_usdc` ATA exists                                                                  | `getAccountInfo` pre-flight                                    | `MARKET_DAO_ATA_MISSING`      |
| E4  | `creator_usdc` ATA exists **unless** the trader is `market.authority`                  | `getAccountInfo` pre-flight                                    | `MARKET_CREATOR_ATA_MISSING`  |
| E5  | Trader holds SOL for **the ATAs actually missing** (≤ 3 × 2,039,280 lamports) + tx fee | Balance check before build                                     | `INSUFFICIENT_TRADER_BALANCE` |
| E6  | A market-state snapshot exists at the slot the baseline is computed from               | `market_state_snapshots` row                                   | `MARKET_STATE_UNAVAILABLE`    |
| E7  | **An exact, fee- and accrual-correct quote can be computed**                           | `PredictPort.quoteSwap` — **not implemented, OQ-1**            | `AMM_BASELINE_REQUIRED`       |
| E8  | The program-data hash matches the configured expected hash                             | `verifyProgramDataHash()`                                      | `PROGRAM_HASH_MISMATCH`       |
| E9  | `market`, `vault`, `yes_mint`, `no_mint`, `collateral_mint` accounts are readable      | `getMultipleAccountsInfo` pre-flight                           | `MARKET_NOT_EXECUTABLE`       |
| E10 | Every MM-side ATA the plan touches exists **and** holds the required balance           | `getMultipleAccountsInfo` pre-flight, per candidate MM         | `MM_INVENTORY_UNVERIFIED`     |
| E11 | The trader's fee payer covers the transaction fee + priority fee                       | `getBalance` vs `getFeeForMessage`                             | `INSUFFICIENT_TRADER_BALANCE` |
| E12 | The composed v0 message fits 1232 bytes for this direction and leg count               | Message-size model                                             | `ATOMICITY_UNSUPPORTED`       |

**E7 is not satisfied today.** Therefore, in the current tree, the honest statement is: _the AMM is
eligible in principle for markets meeting E1–E6 and E8–E12, but no AMM quote — baseline or leg — can
be produced until OQ-1 is resolved._ AMM-only is a **conditional** path, and the condition is currently
false.

**R4-08 — what revisions 1–3 got wrong here, stated because the errors were load-bearing:**

1. **E5 counted two ATAs; the program needs three.** `pm_amm::swap` declares `user_collateral`,
   `user_yes` and `user_no`, each with `constraint = …owner == signer.key()` (`swap.rs`). Both YES and
   NO must be **initialised on-chain** even when one is unused, because Anchor deserialises every
   declared `Box<Account<TokenAccount>>`. The maximum rent exposure is 3 × 2,039,280 =
   **6,117,840 lamports**, not 4,078,560.
2. **E5 asked the wrong question.** `createAssociatedTokenAccountIdempotent` is a no-op when the
   account exists. A trader who already holds all three needs **zero** rent, and the old predicate
   ("can create both") would have refused them. The predicate is conditional on the missing set.
3. **E4 was over-strict.** `buildSwap` passes `creatorUsdc: authority.equals(p.signer) ? null : ATA`
   — when the trader _is_ the market authority, the account is not required at all (and passing it
   would be a duplicate-mutable-account error).
4. **E9–E12 did not exist.** A cached `markets` row is not proof the on-chain accounts are still
   readable; MM ATA _existence_ is not MM _inventory_; the fee payer needs lamports beyond rent; and
   the v0 1232-byte ceiling is a real feasibility gate (OQ-5), not a build-time detail.

**What E10 does not do.** It is a point-in-time existence-and-balance check, not a reservation. Two
concurrent RFQs can both pass it against the same MM balance and only one can settle
(`TECHNICAL_DEBT.md` TD-14, `25_OPEN_QUESTIONS.md` P2-Q10). It is recorded as open, not claimed as
solved.

**Why these cannot be schema-tested.** E1–E12 are on-chain and balance conditions; no `CHECK`
constraint can express them. The schema can only record the _outcome_ (`rfq_sessions.baseline_state`,
`baseline_reason`). Proving the checks themselves requires devnet integration tests, which are
blocked on funded wallets (TD-11). This is why the prerequisite list is a **documented contract with
an open test debt**, not a verified guarantee — and `TESTING_STATUS.md` says so.

#### 2.7.3 Can an intent be accepted but not routed while OQ-1 is open?

**Yes, and the schema must be able to say so.** The states are distinct and both are reachable:

| Situation                                                                           | Intent state                | RFQ `baseline_state` | Router outcome                                                                  |
| ----------------------------------------------------------------------------------- | --------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| Baseline computable, an admissible MM quote exists                                  | `QUOTE_SELECTED`            | `AVAILABLE`          | Plan selected (MM-only or split).                                               |
| Baseline computable, no MM quotes                                                   | `QUOTE_SELECTED`            | `AVAILABLE`          | AMM-only plan selected.                                                         |
| **Baseline not computable, an MM quote beats nothing because there is no baseline** | `RFQ_OPEN` → `FAILED`       | `UNAVAILABLE`        | **No route.** Typed `AMM_BASELINE_REQUIRED`; intent fails closed at RFQ expiry. |
| Baseline was computable, now stale, re-quote budget exhausted                       | `QUOTE_SELECTED` → `FAILED` | `STALE`              | `REQUOTE_BUDGET_EXHAUSTED`.                                                     |

The second row is the one this correction makes representable. **An intent may be accepted,
encrypted, stored and put into `RFQ_OPEN`, and then fail without ever being routed** — because the
platform cannot price it. That is the correct fail-closed behaviour, and it is a materially
different claim from "every intent is priced against the AMM".

**This is a product-visible degradation and it is disclosed:** while OQ-1 is open, SHROUDX cannot
complete _any_ settlement, because C2 (an MM must beat the AMM at the traded size) also requires a
baseline. The MM-only path is **not** an escape hatch — an MM leg is only admissible if it beats the
baseline, so with no baseline there is no admissible MM leg either. `ADR-0008` §2 C1/C2/C3 and
`11_SYSTEM_ARCHITECTURE.md` §5 are corrected to say this.

```sql
CREATE TABLE rfq_participants (
  rfq_id       uuid NOT NULL REFERENCES rfq_sessions(id) ON DELETE CASCADE,
  mm_id        uuid NOT NULL REFERENCES market_makers(id),
  notified_at  timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  PRIMARY KEY (rfq_id, mm_id)
);
```

**`amm_quote_json` is CONFIDENTIAL and is not encrypted.** It reconstructs the intent's size in a
market with a known reserve state. Classified and disclosed in `ADR-0006` §3.3; encryption is OQ-8.
It is `NULL` whenever `baseline_state <> 'AVAILABLE'`, so a session that never had a baseline holds
no reconstructing artifact either.

### 2.8 Quotes — versioned, immutable, explicitly superseded

```sql
CREATE TABLE quotes (
  id                 uuid PRIMARY KEY,
  rfq_id             uuid NOT NULL REFERENCES rfq_sessions(id) ON DELETE CASCADE,
  mm_id              uuid NOT NULL REFERENCES market_makers(id),
  version            integer NOT NULL CHECK (version >= 1),
  direction          text NOT NULL CHECK (direction IN
                       ('usdcToYes','usdcToNo','yesToUsdc','noToUsdc')),
  -- Exact quoted pair (a single point; see ADR-0008 §4).
  in_amount_raw      bigint NOT NULL CHECK (in_amount_raw > 0),
  out_amount_raw     bigint NOT NULL CHECK (out_amount_raw > 0),
  -- Signed fill contract (ADR-0008 §4.2).
  fill_mode          text NOT NULL CHECK (fill_mode IN ('ALL_OR_NOTHING','PARTIAL_LINEAR')),
  max_in_raw         bigint NOT NULL CHECK (max_in_raw > 0),
  min_fill_in_raw    bigint NOT NULL DEFAULT 0 CHECK (min_fill_in_raw >= 0),
  price_num          bigint CHECK (price_num IS NULL OR price_num > 0),
  price_den          bigint CHECK (price_den IS NULL OR price_den > 0),
  rounding           text NOT NULL DEFAULT 'FLOOR' CHECK (rounding IN ('FLOOR')),
  fee_bps            integer NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 10000),
  min_out_floor_raw  bigint NOT NULL DEFAULT 0 CHECK (min_out_floor_raw >= 0),
  expires_at         timestamptz NOT NULL,
  nonce              text NOT NULL,
  signature          text NOT NULL,
  state              text NOT NULL CHECK (state IN
                       ('RECEIVED','VALID','REJECTED','EXPIRED','SELECTED','SUPERSEDED')),
  rejection_code     text,
  superseded_by      uuid REFERENCES quotes(id),
  received_at        timestamptz NOT NULL DEFAULT now(),
  verified_at        timestamptz,
  -- Structural invariants
  UNIQUE (rfq_id, mm_id, version),
  UNIQUE (rfq_id, mm_id, nonce),
  -- R4-05: composite FK target; a routing leg proves the quote belongs to the
  -- decision's RFQ and to the MM the leg names.
  UNIQUE (id, rfq_id, mm_id),
  CHECK (min_fill_in_raw <= max_in_raw),
  CHECK (in_amount_raw <= max_in_raw),
  CHECK (expires_at > received_at),
  CHECK (CASE fill_mode
           WHEN 'PARTIAL_LINEAR' THEN price_num IS NOT NULL AND price_den IS NOT NULL
           WHEN 'ALL_OR_NOTHING' THEN price_num IS NULL     AND price_den IS NULL
           ELSE false
         END),
  CHECK (state <> 'SUPERSEDED' OR superseded_by IS NOT NULL),
  CHECK (state <> 'REJECTED'   OR rejection_code IS NOT NULL),
  CHECK (state NOT IN ('VALID','SELECTED') OR verified_at IS NOT NULL),
  -- R4-09: the signed fill contract is arithmetic, not advice.
  -- ALL_OR_NOTHING authorises exactly one size: max_in_raw == in_amount_raw.
  CHECK (fill_mode <> 'ALL_OR_NOTHING'
         OR (in_amount_raw = max_in_raw AND min_fill_in_raw = max_in_raw)),
  -- PARTIAL_LINEAR authorises [min_fill_in_raw, max_in_raw] at the signed
  -- rational rate, with FLOOR rounding. The quoted point must itself be exact.
  CHECK (fill_mode <> 'PARTIAL_LINEAR'
         OR out_amount_raw =
            floor(in_amount_raw::numeric * price_num / price_den)::bigint),
  -- Both modes: the quoted input must lie in the authorised interval.
  CHECK (in_amount_raw BETWEEN min_fill_in_raw AND max_in_raw)
);

-- At most one ACTIVE quote per MM per RFQ. RECEIVED is a separate bucket so that
-- a revision can arrive while the previous quote is still VALID — without that
-- split, an MM could never improve its price.
CREATE UNIQUE INDEX quotes_one_active_per_mm_rfq
  ON quotes (rfq_id, mm_id) WHERE state IN ('VALID','SELECTED');

-- At most one in-flight (unverified) quote per MM per RFQ.
CREATE UNIQUE INDEX quotes_one_pending_per_mm_rfq
  ON quotes (rfq_id, mm_id) WHERE state = 'RECEIVED';

CREATE INDEX ON quotes (rfq_id, state, out_amount_raw DESC);
```

**Why `UNIQUE(rfq_id, mm_id, version)` replaces `UNIQUE(rfq_id, mm_id)`.** The old constraint
allowed exactly one quote per MM per RFQ for all time, so an MM that improved its price had to
either be refused or have its row mutated in place. Mutating in place destroys the audit trail and
makes "which terms did we actually select?" unanswerable. Versioning makes a revision additive.

**Concurrency-safe version allocation.** The unique constraint alone does not allocate versions —
two concurrent inserts can compute the same `MAX(version)+1`, and one will fail with `23505`. That
is fail-closed and acceptable, but the intended path is explicit:

````text
-- Inside the quote-acceptance transaction (illustrative — not standalone DDL;
-- every ```sql block in this document is executable, so fragments use ```text):
SELECT 1 FROM rfq_participants
 WHERE rfq_id = $1 AND mm_id = $2
 FOR UPDATE;                                    -- per-(rfq,mm) mutex

SELECT COALESCE(MAX(version), 0) + 1
  FROM quotes WHERE rfq_id = $1 AND mm_id = $2;  -- now race-free

UPDATE quotes SET state = 'SUPERSEDED', superseded_by = $new_id
 WHERE rfq_id = $1 AND mm_id = $2 AND state IN ('RECEIVED','VALID');
````

`rfq_participants` is the natural mutex: it exists for exactly the `(rfq, mm)` pair, it is written
when the RFQ opens, and locking it serialises concurrent submissions from the same MM without
introducing a lock table.

**Immutability.** A `BEFORE UPDATE` trigger raises if any _term_ column changes on a row in
`VALID`, `SELECTED` or `SUPERSEDED`. Only `state`, `superseded_by`, `rejection_code` and
`verified_at` may change. Terms are frozen the moment a quote becomes `VALID` — a price that can
change after selection is a price the trader was never quoted.

**R4-09: the immutability claim was prose only in revisions 2 and 3.** No trigger enforced it, so an
`UPDATE` could rewrite `price_num` on a `SELECTED` quote and every downstream check would still
pass. The trigger below is the enforcement; the paragraph above is now a description of it.

```sql
-- R4-09: quote terms are frozen once the quote is VALID or later. The allowed
-- mutable set is exactly {state, superseded_by, rejection_code, verified_at}, so
-- a selected quote's price, size interval, fill mode and floor cannot be rewritten.
CREATE FUNCTION quotes_terms_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state IN ('VALID','SELECTED','SUPERSEDED')
     AND (NEW.direction        IS DISTINCT FROM OLD.direction
       OR NEW.in_amount_raw    IS DISTINCT FROM OLD.in_amount_raw
       OR NEW.out_amount_raw   IS DISTINCT FROM OLD.out_amount_raw
       OR NEW.fill_mode        IS DISTINCT FROM OLD.fill_mode
       OR NEW.max_in_raw       IS DISTINCT FROM OLD.max_in_raw
       OR NEW.min_fill_in_raw  IS DISTINCT FROM OLD.min_fill_in_raw
       OR NEW.price_num        IS DISTINCT FROM OLD.price_num
       OR NEW.price_den        IS DISTINCT FROM OLD.price_den
       OR NEW.rounding         IS DISTINCT FROM OLD.rounding
       OR NEW.fee_bps          IS DISTINCT FROM OLD.fee_bps
       OR NEW.min_out_floor_raw IS DISTINCT FROM OLD.min_out_floor_raw
       OR NEW.expires_at       IS DISTINCT FROM OLD.expires_at
       OR NEW.nonce            IS DISTINCT FROM OLD.nonce
       OR NEW.signature        IS DISTINCT FROM OLD.signature
       OR NEW.rfq_id           IS DISTINCT FROM OLD.rfq_id
       OR NEW.mm_id            IS DISTINCT FROM OLD.mm_id
       OR NEW.version          IS DISTINCT FROM OLD.version) THEN
    RAISE EXCEPTION 'quote % is frozen in state %: signed terms cannot be rewritten',
      OLD.id, OLD.state
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER quotes_terms_immutable
  BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION quotes_terms_immutable();
```

### 2.9 Routing decisions — append-only attempts

```sql
CREATE TABLE routing_decisions (
  id                   uuid PRIMARY KEY,
  intent_id            uuid NOT NULL REFERENCES intents(id),
  -- R4-05: the RFQ this decision was computed for. Not nullable: a decision
  -- without an RFQ would have no quote set and no intent binding.
  rfq_id               uuid NOT NULL,
  attempt              integer NOT NULL CHECK (attempt >= 1),
  candidates_json      jsonb NOT NULL,
  chosen_plan_json     jsonb NOT NULL,
  objective_value_raw  bigint NOT NULL CHECK (objective_value_raw > 0),
  -- R3-05: a decision is only written when a baseline existed. A decision with no
  -- baseline is not a decision, so this stays NOT NULL *here* — unlike rfq_sessions,
  -- where "no baseline yet" is a legitimate state. The difference is that this table
  -- records attempts that were actually evaluated.
  amm_baseline_out_raw bigint NOT NULL CHECK (amm_baseline_out_raw > 0),
  improvement_raw      bigint NOT NULL,
  improvement_bps      integer NOT NULL CHECK (improvement_bps BETWEEN -10000 AND 10000),
  concavity_verified   boolean NOT NULL DEFAULT false,
  policy_flags         text[] NOT NULL DEFAULT '{}',
  config_snapshot      jsonb NOT NULL,
  superseded_at        timestamptz,
  decided_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (intent_id, attempt),
  -- R4-05: composite FK targets.
  UNIQUE (id, intent_id),
  UNIQUE (id, rfq_id),
  FOREIGN KEY (rfq_id, intent_id)
    REFERENCES rfq_sessions (id, intent_id),
  CHECK (improvement_raw = objective_value_raw - amm_baseline_out_raw)
);

-- Exactly one live decision per intent, while re-routing appends history.
CREATE UNIQUE INDEX routing_decisions_one_live
  ON routing_decisions (intent_id) WHERE superseded_at IS NULL;

CREATE INDEX ON routing_decisions (decided_at);
```

**Why `UNIQUE(intent_id)` was wrong.** ADR-0008 §6 defines four freshness stages and a bounded
re-quote budget (`max_requotes`). A re-route is a **normal, expected outcome** — the plan goes
stale at S3 and is rebuilt. `UNIQUE(intent_id)` made the correct behaviour impossible: the second
routing attempt would fail with a constraint violation and the intent would be stranded in
`QUOTE_SELECTED`.

`UNIQUE(intent_id, attempt)` + the partial unique index give both properties at once: history is
append-only and complete, and at most one decision is live.

**Why there is no `superseded_by` self-FK here.** The obvious design — `superseded_at` plus
`superseded_by → routing_decisions(id)` — is **unsatisfiable** in combination with the partial
unique index. To insert attempt _N+1_ the live slot must be free, so attempt _N_ must be marked
superseded first; but `superseded_by` points at attempt _N+1_, which does not exist yet. Postgres
would reject one or the other, in every order. The successor is therefore identified by
`(intent_id, attempt + 1)`, which is unique and needs no forward reference. `superseded_at` alone
is sufficient to free the slot and to order the history.

(`quotes` keeps its `superseded_by` self-FK because there the _successor is inserted first_ — a
quote arrives as `RECEIVED` while the old one is still `VALID` — so no cycle exists.)

`improvement_raw` is now a **derived** column with a `CHECK` tying it to its own inputs, so an
internally inconsistent decision row is unrepresentable. It is still a generated-vs-stored
trade-off — `GENERATED ALWAYS AS` cannot reference another row, but here both operands are in the
same row, so it could be generated. It is kept as a stored column with a `CHECK` because
`chosen_plan_json` and `objective_value_raw` may be redacted by the retention job while the
improvement figure is retained for audit.

**Candidates and the plan are CONFIDENTIAL and unencrypted.** `ADR-0006` §3.6 states the
inference: baseline + improvement + chosen plan reconstructs the trader's `amount_raw` and
`min_out_raw`. That is the largest single gap between the privacy claim and the storage, and it is
disclosed rather than described as "never contains confidential fields".

### 2.9.1 Decision legs — binding the exact quote IDs

`chosen_plan_json` cannot be a foreign key. Without a relational record of which quote each leg
used, "the execution matches the decision" is an assertion about a JSON blob.

The `routing_decision_legs` table supplies that record. Its DDL is in **§2.10.5**, because it
references `executions`' sibling table ordering — it must be created after `quotes` and is applied
alongside the execution tables by `scripts/validate-schema.mjs`.

Two properties it buys:

- **At most one AMM leg per decision** (enforced, not documented).
- **The exact `quote_id` and the exact per-leg amounts** are relationally bound. An execution can
  then be checked against the decision it claims to implement.

### 2.10 Executions — uniqueness where `UNIQUE(quote_id)` fails, and a real lifecycle

```sql
CREATE TABLE executions (
  id                    uuid PRIMARY KEY,
  intent_id             uuid NOT NULL REFERENCES intents(id),
  routing_decision_id   uuid NOT NULL REFERENCES routing_decisions(id),
  -- R4-05: the decision must belong to the same intent as this execution.
  FOREIGN KEY (routing_decision_id, intent_id)
    REFERENCES routing_decisions (id, intent_id),
  -- NULL for an AMM-only plan. This is why UNIQUE(quote_id) is insufficient.
  mm_quote_id           uuid REFERENCES quotes(id),
  idempotency_key       text NOT NULL,
  state                 text NOT NULL CHECK (state IN
                          ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG',
                           'SUBMITTED','CONFIRMED','EXPIRED','FAILED','UNKNOWN')),
  -- R3-03: the transaction lifecycle as an explicit tri-state. See §2.10.2.
  tx_state              text NOT NULL DEFAULT 'NOT_BUILT'
                          CHECK (tx_state IN ('NOT_BUILT','BUILT','PURGED')),
  -- CONFIDENTIAL pre-settlement; PUBLIC-ON-CHAIN after CONFIRMED (ADR-0006 §3.5)
  plan_json             jsonb,
  plan_purged_at        timestamptz,
  unsigned_tx_b64       text,
  tx_purged_at          timestamptz,
  mm_signature          text,
  tx_signature          text UNIQUE,
  last_valid_block_height bigint CHECK (last_valid_block_height IS NULL
                                        OR last_valid_block_height >= 0),
  error_code            text,
  error_detail          text,
  error_purged_at       timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  terminal_at           timestamptz,
  confirmed_at          timestamptz,
  UNIQUE (idempotency_key),
  -- plan_json: present unless explicitly purged (paired marker, like the intent mirrors)
  CHECK (plan_purged_at IS NOT NULL OR plan_json IS NOT NULL),
  CHECK (plan_purged_at IS NULL OR plan_json IS NULL),
  -- tx_state ⇄ (unsigned_tx_b64, tx_purged_at): exactly one of three cases holds.
  -- These three CHECKs are mutually exclusive and jointly exhaustive, so an
  -- inconsistent combination is unrepresentable rather than merely undocumented.
  CHECK ((tx_state = 'NOT_BUILT') = (unsigned_tx_b64 IS NULL AND tx_purged_at IS NULL)),
  CHECK ((tx_state = 'BUILT')     = (unsigned_tx_b64 IS NOT NULL AND tx_purged_at IS NULL)),
  CHECK ((tx_state = 'PURGED')    = (unsigned_tx_b64 IS NULL AND tx_purged_at IS NOT NULL)),
  -- A transaction may only be purged once the execution is terminal. An UNKNOWN
  -- execution's artifact is evidence and must survive (§2.10.2, ADR-0006 §3.5.1).
  CHECK (tx_state <> 'PURGED' OR terminal_at IS NOT NULL),
  -- No state that requires a signed message may be entered without a built tx.
  -- Stated as an allow-list of the only two states that can legitimately precede a
  -- build: the initial BUILDING row, and a pre-build FAILED. Every other state
  -- implies a message existed (EXPIRED is only reachable from AWAITING_* / SUBMITTED,
  -- per the transition table in §2.12), so it cannot coexist with NOT_BUILT.
  CHECK (tx_state <> 'NOT_BUILT' OR state IN ('BUILDING','FAILED')),
  CHECK (error_detail IS NULL OR error_code IS NOT NULL),
  CHECK ((state IN ('CONFIRMED','EXPIRED','FAILED')) = (terminal_at IS NOT NULL)),
  CHECK (state <> 'CONFIRMED' OR (confirmed_at IS NOT NULL AND tx_signature IS NOT NULL))
);

-- R4-03: one BLOCKING execution per intent. The set is the five unresolved
-- states PLUS CONFIRMED. A second execution after a successful settlement is
-- therefore impossible; a definitive FAILED/EXPIRED does not block a retry.
-- UNKNOWN is inside the set: while the chain outcome is unknown, a retry could
-- double-execute.
CREATE UNIQUE INDEX executions_one_blocking_per_intent
  ON executions (intent_id)
  WHERE state IN ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG',
                  'SUBMITTED','UNKNOWN','CONFIRMED');

-- One execution per MM quote, when there is a quote.
CREATE UNIQUE INDEX executions_one_per_quote
  ON executions (mm_quote_id) WHERE mm_quote_id IS NOT NULL;

CREATE INDEX ON executions (intent_id);
CREATE INDEX ON executions (state) WHERE terminal_at IS NULL;
CREATE INDEX ON executions (tx_state) WHERE tx_state <> 'BUILT';

-- R4-03: the partial unique index is the concurrency guard for the normal path
-- (every execution is inserted as BUILDING). This trigger also closes the
-- direct-insert path: a FAILED row inserted after CONFIRMED is refused, even
-- though FAILED itself is not in the blocking index.
CREATE FUNCTION executions_block_after_success() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM executions e
     WHERE e.intent_id = NEW.intent_id
       AND e.state IN ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG',
                       'SUBMITTED','UNKNOWN','CONFIRMED')
  ) THEN
    RAISE EXCEPTION 'intent % already has a blocking execution', NEW.intent_id
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER executions_block_after_success
  BEFORE INSERT ON executions
  FOR EACH ROW EXECUTE FUNCTION executions_block_after_success();

-- R4-05: an execution may only use a SELECTED MM quote, never a superseded one.
CREATE FUNCTION executions_quote_must_be_selected() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mm_quote_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM quotes WHERE id = NEW.mm_quote_id AND state = 'SELECTED'
  ) THEN
    RAISE EXCEPTION 'execution % binds quote % which is not SELECTED',
      NEW.id, NEW.mm_quote_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER executions_quote_selected
  BEFORE INSERT ON executions
  FOR EACH ROW EXECUTE FUNCTION executions_quote_must_be_selected();

-- R4-05: identity columns are immutable. State may advance; the intent,
-- decision and quote an execution settles may not be silently rebound.
CREATE FUNCTION executions_identity_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.intent_id IS DISTINCT FROM OLD.intent_id
     OR NEW.routing_decision_id IS DISTINCT FROM OLD.routing_decision_id
     OR NEW.mm_quote_id IS DISTINCT FROM OLD.mm_quote_id THEN
    RAISE EXCEPTION 'execution identity columns are immutable (id=%)', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER executions_identity_immutable
  BEFORE UPDATE ON executions
  FOR EACH ROW EXECUTE FUNCTION executions_identity_immutable();
```

#### 2.10.1 Why the previous constraint was wrong

Revision 2 had:

```text
CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL)
```

The intent was "you may only be missing the transaction if you purged it". The effect was that a
**legitimate initial `BUILDING` row — one whose transaction has not been constructed yet — was
rejected**, because at insert time the transaction does not exist and no purge has happened. The
only ways to satisfy it were to insert the row already carrying a transaction (making `BUILDING`
meaningless) or to stamp a false `tx_purged_at` (falsifying an audit field). Both are worse than the
bug.

The deeper error was **conflating two different absences**. A `NULL` in a nullable column cannot
distinguish:

1. the transaction **has not been built yet**;
2. the transaction **was built and later purged** under retention.

Those have opposite meanings for an auditor and opposite retention consequences. One column with two
`NULL` meanings is the defect; `tx_state` is the fix.

#### 2.10.2 The execution lifecycle, and the valid column combination for every state

`tx_state` is the transaction's own lifecycle. It is deliberately **not** a ninth execution state:
adding `BUILT`/`PURGED` to the `state` enum would have forced new transition edges and a new
unresolved-set membership decision, and the two lifecycles are genuinely independent (a `CONFIRMED`
execution's transaction is purged 90 days later without the execution changing state).

| `tx_state`  | `unsigned_tx_b64` | `tx_purged_at` | Meaning                                                                                                      |
| ----------- | ----------------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| `NOT_BUILT` | `NULL`            | `NULL`         | Not yet constructed. The legitimate initial `BUILDING` row.                                                  |
| `BUILT`     | present           | `NULL`         | Constructed and persisted; awaiting signatures / submission                                                  |
| `PURGED`    | `NULL`            | set            | Constructed, then deleted under retention. Evidence of the build remains in `tx_signature` / `mm_signature`. |

Valid combinations per execution `state` — **this table is asserted exhaustively** by the validator,
which attempts all 24 `(state, tx_state)` pairs and checks acceptance against it (`R3-03: all 24
(state, tx_state) pairs match the documented matrix`):

| `state`               | `NOT_BUILT` | `BUILT`   | `PURGED`  | Notes                                                                                   |
| --------------------- | ----------- | --------- | --------- | --------------------------------------------------------------------------------------- |
| `BUILDING`            | **valid**   | valid     | —         | Initial row. `NOT_BUILT` is the normal case; `BUILT` after the builder writes the tx.   |
| `AWAITING_MM_SIG`     | rejected    | **valid** | —         | A message must exist before an MM can sign it.                                          |
| `AWAITING_TRADER_SIG` | rejected    | **valid** | —         | Same.                                                                                   |
| `SUBMITTED`           | rejected    | **valid** | —         | A submitted transaction has a signature, hence a message.                               |
| `UNKNOWN`             | rejected    | **valid** | —         | Artifact is evidence; never purged (§2.10.3).                                           |
| `CONFIRMED`           | rejected    | valid     | **valid** | `PURGED` is reachable 90 d after `confirmed_at`; `tx_signature` remains.                |
| `EXPIRED`             | rejected    | valid     | **valid** | Same rule, 90 d after the terminal timestamp.                                           |
| `FAILED`              | **valid**   | valid     | **valid** | `NOT_BUILT` + `FAILED` = a **pre-build** failure (no transaction was ever constructed). |

Two consequences worth stating, because they are what make the design honest:

- **A pre-build failure is structurally identifiable.** It is `state = 'FAILED' AND tx_state =
'NOT_BUILT'` — not a string prefix on an error code, and not a fabricated timestamp. ADR-0006
  §3.5.1's retention case for "rejected before build" now maps onto this, because **the execution
  state enum has no `REJECTED` member and does not need one** (§2.10.4).
- **A purged transaction is structurally identifiable.** `tx_state = 'PURGED'` proves a build
  happened; `tx_state = 'NOT_BUILT'` proves it did not. An auditor can tell them apart, which the
  single nullable column made impossible.

#### 2.10.3 `UNKNOWN` and purging

`tx_state = 'PURGED'` requires `terminal_at IS NOT NULL`. `UNKNOWN` is not terminal, so an
unresolved execution's transaction can never be purged while the outcome is unknown — the artifact
is the evidence needed to reconcile it. This is enforced by a `CHECK`, not by a comment.

#### 2.10.4 ADR-0006 §3.5.1's `REJECTED` case — reconciled, not adopted

Revision 2 of `ADR-0006` had a retention branch:

```text
IF state = 'REJECTED' (pre-build) -> both purged at 30 d
```

**`REJECTED` is not a member of the execution state enum.** It is a member of the _intent_ and
_quote_ enums. The branch described a real case (a plan that failed before any transaction existed)
with a state name that does not exist, so it could never have been implemented.

Reconciliation: the case is real and is now expressed with columns that exist —
`state = 'FAILED' AND tx_state = 'NOT_BUILT'` — and ADR-0006 §3.5.1 is corrected to use it. **No
execution state is added.** Adding `REJECTED` to `executions` would have required a new transition
edge, a decision about whether it belongs in the unresolved partial index, and a second meaning for
"failed"; the two columns already carry the information, so a ninth state would be unjustified.

**`plan_json` and `unsigned_tx_b64` are CONFIDENTIAL, not public.** Revision 1 classified
`unsigned_tx_b64` as INTERNAL "because it contains public transaction data". A transaction is
public _after broadcast_; an unsigned message is a pre-settlement artifact encoding every amount.
Both columns are nullable and paired with an explicit `*_purged_at` column, so "purged" is
distinguishable from "never written" — an audit can tell the difference.

#### 2.10.6 Which execution states block a new attempt (R4-03)

A successful settlement must block every later attempt at the database level, not only in the
service layer. Revision 3 had two partial unique indexes — one over the five unresolved states, one
over `CONFIRMED` — which together still permitted **one `CONFIRMED` and one new `BUILDING`** row for
the same intent: the two indexes guard disjoint sets, so a retry after success satisfied both.

Revision 4 replaces them with a single index over the union, plus a `BEFORE INSERT` trigger that
closes the path a partial index cannot see (inserting an already-`FAILED` row after a `CONFIRMED`
one is not itself in the blocked set, but the intent already has a blocking row):

| State when inserted/observed | Blocks a new execution for the same intent? | Why                                                                    |
| ---------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| `BUILDING`                   | **yes**                                     | A build is in flight                                                   |
| `AWAITING_MM_SIG`            | **yes**                                     | A signature is outstanding                                             |
| `AWAITING_TRADER_SIG`        | **yes**                                     | A signature is outstanding                                             |
| `SUBMITTED`                  | **yes**                                     | Broadcast; outcome not final                                           |
| `UNKNOWN`                    | **yes**                                     | Outcome unknown; a retry could double-execute (§2.10.3)                |
| `CONFIRMED`                  | **yes**                                     | **Settled. No second execution may ever exist.**                       |
| `FAILED`                     | **no**                                      | Definitive failure; a retry with a new quote and decision is permitted |
| `EXPIRED`                    | **no**                                      | Definitive non-execution; retry permitted                              |

The index is `executions_one_blocking_per_intent`; the trigger is
`executions_block_after_success`. Both are asserted (§9), and negative control N-16 removes the
index while N-17 removes the trigger — each makes a different assertion fail, which is how the two
are known to be independently load-bearing.

**Retry after `FAILED` is preserved, and it is a new execution.** `executions_identity_immutable`
(§2.10.5) forbids rebinding an existing row's intent, decision or quote; `executions_one_per_quote`
forbids reusing a quote that already has an execution. A retry therefore needs a new decision, a new
selected quote and a new `idempotency_key` — all representable, all append-only.

#### 2.10.1 Decision legs (created after `quotes` and `routing_decisions`)

```sql
CREATE TABLE routing_decision_legs (
  decision_id   uuid NOT NULL REFERENCES routing_decisions(id) ON DELETE CASCADE,
  leg_index     smallint NOT NULL CHECK (leg_index >= 0 AND leg_index < 8),
  kind          text NOT NULL CHECK (kind IN ('amm','mm')),
  quote_id      uuid REFERENCES quotes(id),
  -- R4-05: the leg carries the decision's intent and RFQ, and the quote's MM,
  -- so composite FKs can prove the quote belongs to this decision's RFQ.
  intent_id     uuid NOT NULL,
  rfq_id        uuid NOT NULL,
  mm_id         uuid REFERENCES market_makers(id),
  in_amount_raw bigint NOT NULL CHECK (in_amount_raw > 0),
  out_amount_raw bigint NOT NULL CHECK (out_amount_raw > 0),
  PRIMARY KEY (decision_id, leg_index),
  -- One leg per quote; this is also the FK target for executions.mm_quote_id.
  -- NULL quote_id (AMM leg) does not conflict with other NULLs in Postgres.
  UNIQUE (decision_id, quote_id),
  CHECK ((kind = 'amm' AND quote_id IS NULL AND mm_id IS NULL)
      OR (kind = 'mm'  AND quote_id IS NOT NULL AND mm_id IS NOT NULL)),
  FOREIGN KEY (decision_id, intent_id)
    REFERENCES routing_decisions (id, intent_id),
  FOREIGN KEY (decision_id, rfq_id)
    REFERENCES routing_decisions (id, rfq_id),
  FOREIGN KEY (quote_id, rfq_id, mm_id)
    REFERENCES quotes (id, rfq_id, mm_id)
);

CREATE UNIQUE INDEX routing_decision_legs_one_amm
  ON routing_decision_legs (decision_id) WHERE kind = 'amm';

-- R4-05: an MM leg may only bind a quote that is SELECTED. A superseded,
-- rejected or expired revision cannot be selected after the fact.
CREATE FUNCTION routing_leg_requires_selected_quote() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'mm' AND NOT EXISTS (
    SELECT 1 FROM quotes WHERE id = NEW.quote_id AND state = 'SELECTED'
  ) THEN
    RAISE EXCEPTION 'routing leg % binds quote % which is not SELECTED',
      NEW.decision_id, NEW.quote_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER routing_leg_quote_selected
  BEFORE INSERT ON routing_decision_legs
  FOR EACH ROW EXECUTE FUNCTION routing_leg_requires_selected_quote();

-- R4-05: the execution's MM quote must be a leg of its own decision. Added here
-- because routing_decision_legs is created after executions.
ALTER TABLE executions
  ADD CONSTRAINT executions_decision_leg_fk
  FOREIGN KEY (routing_decision_id, mm_quote_id)
  REFERENCES routing_decision_legs (decision_id, quote_id);
```

**Why the old design was unsafe.** Revision 1 relied on `UNIQUE(quote_id)`. In an **AMM-only**
plan `quote_id` is `NULL`, and in SQL `NULL` never conflicts with `NULL` — so any number of
AMM-only executions could be created for the same intent. Two of them could both reach `CONFIRMED`,
producing two settlements for one intent.

Four separate guarantees now exist, and none depends on a `NULL`:

| Guarantee                           | Mechanism                                                                                                                               |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| One unresolved execution per intent | partial unique index over the five non-terminal states                                                                                  |
| One confirmed execution per intent  | partial unique index `WHERE state = 'CONFIRMED'`                                                                                        |
| No retry while `UNKNOWN`            | `UNKNOWN` is inside the unresolved set, so a second row cannot be inserted; the state machine (§2.12) also forbids `UNKNOWN → BUILDING` |
| Idempotent creation                 | `UNIQUE(idempotency_key)` where the key is `sha256(intent_id ‖ routing_decision_id ‖ attempt)`                                          |

**Idempotency semantics.** A client retry presents the same `idempotency_key`; the insert fails
with `23505`, the caller re-reads the existing row and returns it. The retry cannot create a second
execution, and it cannot silently succeed against a _different_ plan because the key includes the
decision id.

**`plan_json` and `unsigned_tx_b64` are CONFIDENTIAL, not public.** Revision 1 classified
`unsigned_tx_b64` as INTERNAL "because it contains public transaction data". A transaction is
public _after broadcast_; an unsigned message is a pre-settlement artifact encoding every amount.
Both columns are now nullable and paired with an explicit `*_purged_at` column, so "purged" is
distinguishable from "never written" — an audit can tell the difference.

### 2.11 Receipts (append-only) and receipt verifications (separate, append-only)

```sql
CREATE TABLE receipts (
  id                   uuid PRIMARY KEY,
  execution_id         uuid NOT NULL UNIQUE REFERENCES executions(id),
  intent_commitment    text NOT NULL,
  market_id            text NOT NULL,
  mm_pubkey            text,                  -- NULL = AMM-only execution
  tx_signature         text NOT NULL UNIQUE,
  -- The AMM leg actually executed. NULL when the plan was MM-only (ADR-0008 C4).
  amm_in_raw           bigint CHECK (amm_in_raw IS NULL OR amm_in_raw > 0),
  amm_out_raw          bigint CHECK (amm_out_raw IS NULL OR amm_out_raw > 0),
  -- What the AMM WOULD have returned for the FULL input. Always present (C1).
  amm_baseline_out_raw bigint NOT NULL CHECK (amm_baseline_out_raw > 0),
  -- Evidence needed to reproduce the baseline. NULL in v1 (ADR-0008 §9.2, OQ-7).
  amm_baseline_evidence jsonb,
  mm_in_raw            bigint NOT NULL DEFAULT 0 CHECK (mm_in_raw >= 0),
  mm_out_raw           bigint NOT NULL DEFAULT 0 CHECK (mm_out_raw >= 0),
  fee_raw              bigint NOT NULL DEFAULT 0 CHECK (fee_raw >= 0),
  price_improvement_raw bigint NOT NULL CHECK (price_improvement_raw >= 0),
  executed_at          timestamptz NOT NULL,
  schema_version       smallint NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  created_at           timestamptz NOT NULL DEFAULT now(),
  -- Structural invariants
  CHECK ((amm_in_raw IS NULL) = (amm_out_raw IS NULL)),
  CHECK (amm_in_raw IS NOT NULL OR mm_out_raw > 0),
  CHECK (amm_in_raw IS NOT NULL OR mm_in_raw > 0),
  CHECK (price_improvement_raw = GREATEST(
           0,
           COALESCE(amm_out_raw, 0) + mm_out_raw - amm_baseline_out_raw))
);

CREATE TABLE receipt_verifications (
  id               uuid PRIMARY KEY,
  receipt_id       uuid NOT NULL REFERENCES receipts(id),
  seq              integer NOT NULL CHECK (seq >= 1),
  status           text NOT NULL CHECK (status IN ('VERIFIED','FAILED')),
  evidence_json    jsonb NOT NULL,
  verifier_version text NOT NULL,
  checked_slot     bigint CHECK (checked_slot IS NULL OR checked_slot >= 0),
  verified_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, seq)
);
CREATE INDEX ON receipt_verifications (receipt_id, seq DESC);
```

**Resolving the append-only conflict.** Revision 1 put `verification_status`, `verification_json`
and `verified_at` **on the receipt row**, then declared `receipts` append-only with no `UPDATE`
grant. Those two statements cannot both be true: verifying a receipt required mutating an
append-only table.

The split resolves it without weakening either property:

- `receipts` is genuinely append-only — written once at confirmation, never updated. It records
  what happened.
- `receipt_verifications` is append-only too, but **grows**: a receipt may be re-verified later
  (different RPC, different verifier version, after a reorg). The latest state is
  `ORDER BY seq DESC LIMIT 1`; the full history is preserved.

Re-verification is a real requirement, not a hypothetical: a receipt verified at slot _N_ against
an RPC that later proves to have served stale data must be re-checkable without rewriting history.

**`amm_baseline_evidence` is deliberately NULL in v1.** The column exists so that the upgrade path
in ADR-0008 §9.2 / OQ-7 is a data change rather than a migration. Until it is populated _and_ its
hash is committed in the settlement memo, the platform may **not** claim the baseline is
independently verifiable on-chain.

#### 2.11.1 Receipt integrity — what the schema does and does not guarantee (check C)

| Property                                                          | Enforced? | Mechanism / reason                                                                                                                                      |
| ----------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receipts` append-only                                            | **Yes**   | `BEFORE UPDATE OR DELETE` trigger (§2.14.2), not merely a grant                                                                                         |
| `receipt_verifications` append-only and separately growing        | **Yes**   | Same trigger + `UNIQUE(receipt_id, seq)`; latest = `ORDER BY seq DESC LIMIT 1`                                                                          |
| MM-only receipt does not fabricate AMM execution amounts          | **Yes**   | `CHECK ((amm_in_raw IS NULL) = (amm_out_raw IS NULL))` — both null or both present; there is no default and no `COALESCE` to zero                       |
| A receipt always has at least one real leg                        | **Yes**   | `CHECK (amm_in_raw IS NOT NULL OR mm_out_raw > 0)` and the `mm_in_raw` twin                                                                             |
| `price_improvement_raw` consistent with the actual execution mode | **Yes**   | `CHECK (price_improvement_raw = GREATEST(0, COALESCE(amm_out_raw,0) + mm_out_raw − amm_baseline_out_raw))` — computed from the legs that actually ran   |
| `amm_baseline_out_raw` always present                             | **Yes**   | `NOT NULL CHECK (> 0)`. Sound **only because** no receipt can be written without a route, and no route exists without an `AVAILABLE` baseline (§2.7.1). |
| `amm_baseline_evidence` present                                   | **No**    | NULL in v1 (OQ-7)                                                                                                                                       |
| The baseline is independently recomputable by a third party       | **No**    | Impossible without OQ-7 evidence **and** OQ-1's quote primitive. No document may claim otherwise (`ADR-0008` §9.2).                                     |
| The receipt proves the route was the best available               | **No**    | Losing quotes are never published (`ADR-0006` §3.6).                                                                                                    |

**The price-improvement formula is consistent across all three execution modes**, which is what
check C asked for. Worked through:

| Mode         | `amm_out_raw` | `mm_out_raw` | `price_improvement_raw` becomes                        |
| ------------ | ------------- | ------------ | ------------------------------------------------------ |
| C-A AMM-only | `E_amm`       | 0            | `GREATEST(0, E_amm − baseline)` = 0 (equal)            |
| C-B MM-only  | NULL → 0      | `M_out`      | `GREATEST(0, M_out − baseline)` = the MM's improvement |
| C-C split    | `A_out`       | `M_out`      | `GREATEST(0, A_out + M_out − baseline)`                |

In C-A the baseline is the AMM's own output at the **full** size and the leg executed at that same
full size, so the improvement is exactly zero — **not** a fabricated positive number. In C-B there
is no AMM execution, so `amm_out_raw` is `NULL` and contributes 0 rather than being invented. This
is the specific defect check C named ("MM-only receipts must not fabricate AMM execution amounts"),
and the `CHECK` makes the fabricated version unrepresentable: setting `amm_out_raw` on an MM-only
receipt would fail `(amm_in_raw IS NULL) = (amm_out_raw IS NULL)` unless `amm_in_raw` were also
fabricated, and then `fee_raw`/`price_improvement_raw` consistency would break.

### 2.12 State transitions — the enforcement that `CHECK` cannot provide

Revision 1 claimed the `CHECK (state IN (...))` constraints prevented illegal transitions. **They
do not.** A `CHECK` is a per-row predicate over the _new_ row; it cannot see `OLD.state`, so it can
only constrain the domain of values, not the edges between them. `SETTLED → BUILDING` passes every
`CHECK` in the previous schema.

Three layers now enforce transitions, and the third is the one that is actually tested.

**Layer 1 — the legal-transition table (data, not code):**

```sql
CREATE TABLE state_transitions (
  entity     text NOT NULL,
  from_state text NOT NULL,
  to_state   text NOT NULL,
  PRIMARY KEY (entity, from_state, to_state)
);

CREATE FUNCTION enforce_state_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  entity_name text := TG_ARGV[0];
BEGIN
  IF NEW.state IS NOT DISTINCT FROM OLD.state THEN
    RETURN NEW;                        -- non-state updates are not transitions
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM state_transitions
     WHERE entity = entity_name
       AND from_state = OLD.state
       AND to_state   = NEW.state
  ) THEN
    RAISE EXCEPTION 'illegal % transition: % -> %',
      entity_name, OLD.state, NEW.state
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER intents_state_guard BEFORE UPDATE ON intents
  FOR EACH ROW EXECUTE FUNCTION enforce_state_transition('intents');
CREATE TRIGGER quotes_state_guard BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION enforce_state_transition('quotes');
CREATE TRIGGER executions_state_guard BEFORE UPDATE ON executions
  FOR EACH ROW EXECUTE FUNCTION enforce_state_transition('executions');
```

**Layer 2 — grants.** The application role has `UPDATE` on `intents`, `quotes` and `executions`
only through `SECURITY DEFINER` transition functions; direct `UPDATE` is revoked. A bug in
application code cannot bypass the trigger, but it can be prevented from writing terminal states
directly.

**Layer 3 — an exhaustive test, not a claim.** `db/state-machine.test.ts` enumerates **every**
`(from, to)` pair for each entity — including the identity pairs and every terminal state — and
asserts the trigger accepts exactly the documented set and rejects the complement. The state space
is small enough to test completely, so there is no sampling and no "should be covered".

Seeded transitions:

```sql
INSERT INTO state_transitions (entity, from_state, to_state) VALUES
  -- intents
  ('intents','DRAFT','SUBMITTED'),
  ('intents','SUBMITTED','RFQ_OPEN'),
  ('intents','SUBMITTED','REJECTED'),
  ('intents','SUBMITTED','CANCELLED'),
  ('intents','SUBMITTED','EXPIRED'),
  ('intents','RFQ_OPEN','QUOTE_SELECTED'),
  ('intents','RFQ_OPEN','FAILED'),
  ('intents','RFQ_OPEN','CANCELLED'),
  ('intents','RFQ_OPEN','EXPIRED'),
  ('intents','QUOTE_SELECTED','EXECUTING'),
  ('intents','QUOTE_SELECTED','FAILED'),
  ('intents','QUOTE_SELECTED','CANCELLED'),
  ('intents','QUOTE_SELECTED','EXPIRED'),
  -- re-route: a stale plan returns to selection instead of failing the intent
  ('intents','EXECUTING','QUOTE_SELECTED'),
  ('intents','EXECUTING','SETTLED'),
  ('intents','EXECUTING','FAILED'),
  ('intents','EXECUTING','EXPIRED'),
  -- quotes
  ('quotes','RECEIVED','VALID'),
  ('quotes','RECEIVED','REJECTED'),
  ('quotes','RECEIVED','EXPIRED'),
  ('quotes','VALID','SELECTED'),
  ('quotes','VALID','SUPERSEDED'),
  ('quotes','VALID','EXPIRED'),
  ('quotes','SELECTED','SUPERSEDED'),
  ('quotes','SELECTED','EXPIRED'),
  -- executions
  ('executions','BUILDING','AWAITING_MM_SIG'),
  ('executions','BUILDING','AWAITING_TRADER_SIG'),
  ('executions','BUILDING','FAILED'),
  ('executions','AWAITING_MM_SIG','AWAITING_TRADER_SIG'),
  ('executions','AWAITING_MM_SIG','FAILED'),
  ('executions','AWAITING_MM_SIG','EXPIRED'),
  ('executions','AWAITING_TRADER_SIG','SUBMITTED'),
  ('executions','AWAITING_TRADER_SIG','FAILED'),
  ('executions','AWAITING_TRADER_SIG','EXPIRED'),
  ('executions','SUBMITTED','CONFIRMED'),
  ('executions','SUBMITTED','FAILED'),
  ('executions','SUBMITTED','EXPIRED'),
  ('executions','SUBMITTED','UNKNOWN'),
  ('executions','UNKNOWN','CONFIRMED'),
  ('executions','UNKNOWN','FAILED');
```

**Deliberately absent, and why each absence matters:**

| Absent edge                                            | Consequence                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `executions UNKNOWN → BUILDING`                        | A retry after an unknown outcome is impossible; the only exits are a reconciliation to `CONFIRMED` or `FAILED`. This is the "block retries while `UNKNOWN`" requirement. |
| `executions CONFIRMED → *`                             | A confirmed settlement cannot be rewritten.                                                                                                                              |
| `quotes SUPERSEDED → *`, `REJECTED → *`, `EXPIRED → *` | Terminal. A superseded price cannot be revived.                                                                                                                          |
| `intents SETTLED → *`, `CANCELLED → *`, `REJECTED → *` | Terminal.                                                                                                                                                                |
| `intents DRAFT → RFQ_OPEN`                             | An intent must be submitted (trader signature verified) before it can be quoted.                                                                                         |

### 2.13 Events, audit, notifications, config

```sql
CREATE TABLE domain_events (
  id           bigserial PRIMARY KEY,
  type         text NOT NULL,
  aggregate    text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload      jsonb NOT NULL,          -- allow-listed keys only (ADR-0006 §3.8)
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON domain_events (aggregate, aggregate_id);
CREATE INDEX ON domain_events (type, created_at);

CREATE TABLE audit_events (
  id         bigserial PRIMARY KEY,
  actor_type text NOT NULL CHECK (actor_type IN ('user','mm','operator','system')),
  actor_id   text,
  action     text NOT NULL,
  target     text,
  metadata   jsonb NOT NULL DEFAULT '{}',
  ip_hash    text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  payload    jsonb NOT NULL,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE protocol_config (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- R4-04: cold storage for events. The retention job archives BEFORE it deletes,
-- and the delete re-checks that the row is present here, so an event can never be
-- removed without a durable copy. Append-only by trigger (§2.14.2): re-running the
-- job inserts with ON CONFLICT DO NOTHING and never updates or deletes.
CREATE TABLE domain_events_archive (
  id          bigint PRIMARY KEY,
  type        text NOT NULL,
  aggregate   text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_events_archive (
  id          bigint PRIMARY KEY,
  actor_type  text NOT NULL,
  actor_id    text,
  action      text NOT NULL,
  target      text,
  metadata    jsonb NOT NULL,
  ip_hash     text,
  created_at  timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);

-- R4-04: the watermark is an audit record of how far the archive has advanced.
-- It does NOT authorise deletion on its own: the DELETE also requires the row to
-- exist in the archive, so a watermark that is ahead of a partial archive cannot
-- destroy anything. The column is named "high id" rather than "through id" because
-- it is the highest archived id, not a claim that every id below it is archived.
CREATE TABLE retention_watermarks (
  stream             text PRIMARY KEY
                       CHECK (stream IN ('domain_events','audit_events')),
  archived_high_id   bigint NOT NULL CHECK (archived_high_id >= 0),
  archived_through_at timestamptz NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
```

`payload` and `metadata` are `jsonb`; the database **cannot** enforce that they are free of
confidential fields. Enforcement is a typed allow-list in the emitter plus
`privacy/event-payload-allowlist.test.ts`. This is stated because revision 1 wrote "NEVER contains
confidential fields" as if the column enforced it.

### 2.14 Retention and append-only, as enforced properties (R3 findings B and C)

A retention policy that exists only as prose is not a policy. This section makes each documented
retention rule correspond to an executable statement, and each documented append-only table
correspond to an enforced property.

#### 2.14.1 The retention job — every purge target and its statement

One job, `retention/purge.ts`, runs on a schedule and executes exactly these statements in one
transaction per batch. Every target is nullable and paired with a `*_purged_at` marker.

| #   | Data                                         | Retention       | Statement                                                                                                                                                                                       | Marker column       | Never touches                                    |
| --- | -------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------ |
| R1  | `intent_secrets` (ciphertext)                | terminal + 90 d | `DELETE FROM intent_secrets WHERE intent_id IN (SELECT id FROM intents WHERE terminal_at < now() - interval '90 days')`                                                                         | — (row deleted)     | **`intent_commitments`** (R3-02)                 |
| R2  | `intents.owner_wallet`                       | terminal + 90 d | `UPDATE intents SET owner_wallet = NULL, wallet_purged_at = now() WHERE wallet_purged_at IS NULL AND terminal_at < now() - interval '90 days'`                                                  | `wallet_purged_at`  | `owner_user_id`, `commitment`, `state`           |
| R3  | `intents` mirrors                            | terminal + 90 d | `UPDATE intents SET outcome = NULL, side = NULL, expires_at = NULL, mirrors_purged_at = now() WHERE mirrors_purged_at IS NULL AND terminal_at < now() - interval '90 days'`                     | `mirrors_purged_at` | `commitment`, `state`, `terminal_at`             |
| R4  | `executions.unsigned_tx_b64`                 | terminal + 90 d | `UPDATE executions SET unsigned_tx_b64 = NULL, tx_state = 'PURGED', tx_purged_at = now() WHERE tx_state = 'BUILT' AND terminal_at IS NOT NULL AND terminal_at < now() - interval '90 days'`     | `tx_purged_at`      | `tx_signature`, `mm_signature`, `plan_json`      |
| R5  | `executions.plan_json` (non-confirmed)       | terminal + 90 d | `UPDATE executions SET plan_json = NULL, plan_purged_at = now() WHERE plan_purged_at IS NULL AND terminal_at IS NOT NULL AND state <> 'CONFIRMED' AND terminal_at < now() - interval '90 days'` | `plan_purged_at`    | confirmed plans (permanent)                      |
| R6  | `executions.error_detail`                    | 30 d            | `UPDATE executions SET error_detail = NULL, error_purged_at = now() WHERE error_purged_at IS NULL AND created_at < now() - interval '30 days'`                                                  | `error_purged_at`   | `error_code`                                     |
| R7  | `routing_decisions.candidates_json`          | 1 y             | `UPDATE routing_decisions SET candidates_json = '[]'::jsonb WHERE decided_at < now() - interval '1 year'`                                                                                       | (payload emptied)   | the decision row, `chosen_plan_json`             |
| R8  | `rfq_sessions`, `rfq_participants`, `quotes` | 1 y             | `DELETE FROM rfq_sessions s WHERE opened_at < now() - interval '1 year' AND NOT EXISTS (routing decision / leg / execution)` — referenced sessions are **retained**                             | —                   | `routing_decisions`, legs and executions (R4-01) |
| R9  | `domain_events`, `audit_events`              | 1 y             | `INSERT … SELECT … ON CONFLICT DO NOTHING` into the archive, then `DELETE … WHERE EXISTS (archive row)`; watermark recorded in `retention_watermarks`                                           | —                   | unarchived rows, the archive itself              |
| R10 | `intent_commitments`                         | **permanent**   | **no statement exists, by design**                                                                                                                                                              | —                   | —                                                |
| R11 | `receipts`, `receipt_verifications`          | **permanent**   | **no statement exists, by design**                                                                                                                                                              | —                   | —                                                |

**The job is executable SQL, not a description of one.** This matters for R3-02: the review asked
for a negative control proving the salt cannot be accidentally removed by the _standard retention
job_. That is only testable if the job is a real statement list the validator can run — so it is:

```sql
-- RETENTION_JOB_BEGIN — the standard retention job, verbatim.
-- Ordering: children before parents so no FK is ever violated mid-batch.
-- R6: error detail, 30 d (independent of terminality — a stuck BUILDING row also ages out).
UPDATE executions SET error_detail = NULL, error_purged_at = now()
 WHERE error_purged_at IS NULL
   AND error_detail IS NOT NULL
   AND created_at < now() - interval '30 days';

-- R4: the transaction artifact, 90 d after terminal. tx_state and the marker move
-- together, because the CHECK in §2.10 rejects any other combination.
UPDATE executions SET unsigned_tx_b64 = NULL, tx_state = 'PURGED', tx_purged_at = now()
 WHERE tx_state = 'BUILT'
   AND terminal_at IS NOT NULL
   AND terminal_at < now() - interval '90 days';

-- R5: plan_json, 90 d after terminal, except for confirmed executions (permanent).
UPDATE executions SET plan_json = NULL, plan_purged_at = now()
 WHERE plan_purged_at IS NULL
   AND plan_json IS NOT NULL
   AND state <> 'CONFIRMED'
   AND terminal_at IS NOT NULL
   AND terminal_at < now() - interval '90 days';

-- R2: the intent -> wallet join, 90 d after terminal.
UPDATE intents SET owner_wallet = NULL, wallet_purged_at = now(), updated_at = now()
 WHERE wallet_purged_at IS NULL
   AND owner_wallet IS NOT NULL
   AND terminal_at IS NOT NULL
   AND terminal_at < now() - interval '90 days';

-- R3: the intent mirrors, 90 d after terminal.
UPDATE intents SET outcome = NULL, side = NULL, expires_at = NULL,
                   mirrors_purged_at = now(), updated_at = now()
 WHERE mirrors_purged_at IS NULL
   AND terminal_at IS NOT NULL
   AND terminal_at < now() - interval '90 days';

-- R1: the ciphertext, 90 d after terminal. This is the ONLY statement that
-- touches intent_secrets, and the table no longer contains the commitment salt.
DELETE FROM intent_secrets
 WHERE intent_id IN (SELECT id FROM intents
                      WHERE terminal_at IS NOT NULL
                        AND terminal_at < now() - interval '90 days');

-- R7: routing candidates, 1 y. The decision row itself is retained.
UPDATE routing_decisions SET candidates_json = '[]'::jsonb
 WHERE decided_at < now() - interval '1 year';

-- R8: RFQ artifacts, 1 y — EVIDENCE-PRESERVING (R4-01).
-- A session is deleted only when no routing decision, decision leg or execution can
-- still reach it. Deleting a referenced session would either abort the batch on the
-- FK (rfq_sessions -> routing_decisions is NO ACTION) or, if those FKs cascaded,
-- destroy the quote and leg evidence a receipt is verified against. Neither is
-- acceptable, so the predicate is explicit and does not rely on the cascade.
-- The executions clause is logically implied by the decisions clause (an execution
-- reaches an RFQ only through its decision); it is written out so the intent is
-- auditable without a proof.
DELETE FROM rfq_sessions s
 WHERE s.opened_at < now() - interval '1 year'
   AND NOT EXISTS (SELECT 1 FROM routing_decisions d WHERE d.rfq_id = s.id)
   AND NOT EXISTS (SELECT 1 FROM routing_decision_legs l WHERE l.rfq_id = s.id)
   AND NOT EXISTS (SELECT 1 FROM executions e
                     JOIN routing_decisions d2 ON d2.id = e.routing_decision_id
                    WHERE d2.rfq_id = s.id);

-- R9: events, 1 y. Archive FIRST, then delete only what is provably archived.
-- Both statements run in the same transaction as the rest of the batch: if the
-- INSERT fails, the batch aborts and nothing is deleted. ON CONFLICT DO NOTHING
-- makes re-execution idempotent; the archive is append-only (§2.14.2).
INSERT INTO domain_events_archive (id, type, aggregate, aggregate_id, payload, created_at)
SELECT id, type, aggregate, aggregate_id, payload, created_at
  FROM domain_events
 WHERE created_at < now() - interval '1 year'
ON CONFLICT (id) DO NOTHING;

INSERT INTO audit_events_archive (id, actor_type, actor_id, action, target, metadata,
                                  ip_hash, created_at)
SELECT id, actor_type, actor_id, action, target, metadata, ip_hash, created_at
  FROM audit_events
 WHERE created_at < now() - interval '1 year'
ON CONFLICT (id) DO NOTHING;

-- The watermark records the highest archived id per stream. It is audit evidence,
-- not the delete authority: the DELETE below re-checks the archive per row.
INSERT INTO retention_watermarks (stream, archived_high_id, archived_through_at)
SELECT 'domain_events', COALESCE(MAX(id), 0), now()
  FROM domain_events_archive
ON CONFLICT (stream) DO UPDATE
  SET archived_high_id =
        GREATEST(retention_watermarks.archived_high_id, EXCLUDED.archived_high_id),
      archived_through_at = EXCLUDED.archived_through_at,
      updated_at = now();

INSERT INTO retention_watermarks (stream, archived_high_id, archived_through_at)
SELECT 'audit_events', COALESCE(MAX(id), 0), now()
  FROM audit_events_archive
ON CONFLICT (stream) DO UPDATE
  SET archived_high_id =
        GREATEST(retention_watermarks.archived_high_id, EXCLUDED.archived_high_id),
      archived_through_at = EXCLUDED.archived_through_at,
      updated_at = now();

-- R9_DELETE_DOMAIN_BEGIN
-- Deletion is guarded per row by archive existence. An event that was never
-- archived — because the INSERT above failed, or because it is younger than the
-- INSERT's predicate — is never deleted, regardless of the watermark.
DELETE FROM domain_events e
 WHERE e.created_at < now() - interval '1 year'
   AND EXISTS (SELECT 1 FROM domain_events_archive a WHERE a.id = e.id);
-- R9_DELETE_DOMAIN_END

-- R9_DELETE_AUDIT_BEGIN
DELETE FROM audit_events e
 WHERE e.created_at < now() - interval '1 year'
   AND EXISTS (SELECT 1 FROM audit_events_archive a WHERE a.id = e.id);
-- R9_DELETE_AUDIT_END

-- R10/R11: intent_commitments, receipts and receipt_verifications are permanent.
-- There is deliberately NO statement for them here. Adding one would be a defect,
-- and negative control fails the build if anyone does.
-- RETENTION_JOB_END
```

**R4's `tx_state = 'PURGED'` transition is part of the purge, not an afterthought.** The marker and
the tri-state must move together, or the `CHECK` in §2.10 rejects the update. That is the point: the
constraint forces the retention job to record _what_ it did.

**R10 and R11 are "no statement" deliberately.** A permanent-retention claim is only meaningful if
the retention job demonstrably does not target the table. Three independent mechanisms enforce it:

1. **No statement** — the job above contains no reference to the table (N-11 proves this is load-bearing).
2. **No grant** — the retention role cannot execute a `DELETE` even if a statement appeared (§ below).
3. **Append-only trigger** — `reject_mutation()` refuses `UPDATE`/`DELETE` at the row level (§2.14.2).

Any one of the three would suffice; all three exist because permanent data is the one category where
a single mistake is unrecoverable.

**Retention job authorization.** The job runs as a dedicated role with:

| Grant                                                                                                                  | Table                                                                          |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `DELETE`                                                                                                               | `intent_secrets`                                                               |
| `SELECT`, `UPDATE (owner_wallet, wallet_purged_at, outcome, side, expires_at, mirrors_purged_at, updated_at)`          | `intents`                                                                      |
| `SELECT`, `UPDATE (unsigned_tx_b64, tx_state, tx_purged_at, plan_json, plan_purged_at, error_detail, error_purged_at)` | `executions`                                                                   |
| `SELECT`, `UPDATE (candidates_json)`                                                                                   | `routing_decisions`                                                            |
| `DELETE`                                                                                                               | `rfq_sessions`                                                                 |
| `DELETE`                                                                                                               | `domain_events`, `audit_events`                                                |
| **no grant of any kind**                                                                                               | `intent_commitments`, `receipts`, `receipt_verifications`, `state_transitions` |

The grant list is **executable**, not aspirational. It is applied by the migration and asserted by
privilege introspection (`has_table_privilege` / `has_column_privilege`), so a later edit that widens
the role fails a test rather than quietly widening the blast radius:

```sql
-- The retention role. NOLOGIN: it is assumed by the job process, never logged into.
CREATE ROLE shroudx_retention NOLOGIN;

-- R1: ciphertext only.
GRANT DELETE ON intent_secrets TO shroudx_retention;

-- R2/R3: column-level UPDATE. The role cannot touch commitment, state, or terminal_at.
GRANT SELECT ON intents TO shroudx_retention;
GRANT UPDATE (owner_wallet, wallet_purged_at, outcome, side, expires_at,
              mirrors_purged_at, updated_at) ON intents TO shroudx_retention;

-- R4/R5/R6: column-level UPDATE. tx_signature, mm_signature and state are unreachable.
GRANT SELECT ON executions TO shroudx_retention;
GRANT UPDATE (unsigned_tx_b64, tx_state, tx_purged_at, plan_json, plan_purged_at,
              error_detail, error_purged_at) ON executions TO shroudx_retention;

-- R7
GRANT SELECT ON routing_decisions TO shroudx_retention;
GRANT UPDATE (candidates_json) ON routing_decisions TO shroudx_retention;

-- R8: session deletion only. The cascade into rfq_participants and quotes runs as
-- the table owner (RI triggers are not privilege-checked), so the role needs no,
-- and deliberately does not get, DELETE on those tables.
GRANT SELECT ON rfq_sessions TO shroudx_retention;
GRANT DELETE ON rfq_sessions TO shroudx_retention;
GRANT SELECT ON routing_decision_legs TO shroudx_retention;

-- R9: archive INSERT/SELECT and watermark INSERT/UPDATE/SELECT. NO DELETE on the
-- archive: cold storage is not a purge target.
GRANT SELECT, INSERT ON domain_events_archive TO shroudx_retention;
GRANT SELECT, INSERT ON audit_events_archive TO shroudx_retention;
GRANT SELECT, INSERT ON retention_watermarks TO shroudx_retention;
GRANT UPDATE (archived_high_id, archived_through_at, updated_at)
  ON retention_watermarks TO shroudx_retention;
GRANT SELECT ON domain_events TO shroudx_retention;
GRANT DELETE ON domain_events TO shroudx_retention;
GRANT SELECT ON audit_events TO shroudx_retention;
GRANT DELETE ON audit_events TO shroudx_retention;

-- R10/R11: deliberately NO grant on intent_commitments, receipts,
-- receipt_verifications or state_transitions. This is the second, independent
-- reason the standard retention job cannot destroy permanent data.
```

**The grant list is the second, independent enforcement.** Even if a future edit to the job's SQL
added `DELETE FROM intent_commitments`, the role cannot execute it. Column-level `UPDATE` grants
also make it impossible for the job to touch `intents.commitment` or `executions.tx_signature` —
so a retention bug cannot destroy receipt-verification inputs.

**What the grants do not cover.** `R8`'s cascade into `rfq_participants` and `quotes` is performed
by the referential-integrity machinery as the **table owner**, so the retention role needs no
`DELETE` on those two tables and deliberately does not have one. That is stated because it looks like
a missing grant: it is not, and granting it would widen the role for no reason.

**R4-01 — the R8 predicate is the whole fix.** The revision-3 statement was
`DELETE FROM rfq_sessions WHERE opened_at < now() - interval '1 year'`. Three properties made that
unsafe, and all three are why the predicate is now explicit:

| Scenario                                                         | Revision 3                                                                                                                    | Revision 4                                    |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Aged RFQ whose quote was selected, routed and executed           | `DELETE` hits `quotes.rfq_id ON DELETE CASCADE` → leg FK fails → **batch aborts** (or, with a cascade, evidence is destroyed) | **retained** — referenced by a decision       |
| Aged RFQ with quotes but no routing decision                     | deleted with its quotes                                                                                                       | deleted with its quotes (no evidence to keep) |
| Aged RFQ referenced by a leg but whose decision was somehow gone | leg FK blocks the delete                                                                                                      | **retained** — legs are checked directly      |

The retention job is therefore allowed to _prune_ commercial RFQ history and is forbidden to
_erase_ settlement evidence. The validator proves both halves against aged fixtures (§9), and
negative control N-18 restores the revision-3 statement and shows the execution-evidence assertion
fails.

#### 2.14.2 Append-only, enforced by trigger not by grant (check C)

`receipts` and `receipt_verifications` are documented as append-only. In revision 2 that was a
_privilege_ claim: the application role had no `UPDATE`/`DELETE` grant. A grant is not a property —
a migration, a `SECURITY DEFINER` function, or a role with broader privileges bypasses it silently.

```sql
CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER receipts_append_only
  BEFORE UPDATE OR DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TRIGGER receipt_verifications_append_only
  BEFORE UPDATE OR DELETE ON receipt_verifications
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TRIGGER intent_commitments_append_only
  BEFORE UPDATE OR DELETE ON intent_commitments
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- R4-04: archived events are cold storage, not a working set. Nothing may rewrite
-- or remove an archived row, including a later retention run.
CREATE TRIGGER domain_events_archive_append_only
  BEFORE UPDATE OR DELETE ON domain_events_archive
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TRIGGER audit_events_archive_append_only
  BEFORE UPDATE OR DELETE ON audit_events_archive
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
```

`intent_commitments` is included because it is the one table whose entire purpose is permanence: a
mutation of a commitment salt or commitment digest would invalidate every receipt that references
it, and the failure would be silent.

The two event archives are included for the same reason: a retention run that could rewrite or
remove an archived row would eliminate the only copy of an event the source table no longer holds.

**What this trigger does not do.** It does not prevent a `TRUNCATE` (which fires no row trigger) and
it does not survive a superuser with `ALTER TABLE ... DISABLE TRIGGER`. Both are stated here rather
than implied away. Validator assertions 34–36 cover `UPDATE`, `DELETE`, and the retention-job role's
lack of privilege; the `TRUNCATE`/superuser cases are **not** covered and are recorded as an
accepted residual in §9.2.

---

## 3. Constraint coverage — what is and is not enforced

### 3.1 Positive amounts

| Table                    | Constraint                                                                                                                                                                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quotes`                 | `in_amount_raw > 0`, `out_amount_raw > 0`, `max_in_raw > 0`, `min_fill_in_raw >= 0`, `min_fill_in_raw <= max_in_raw`, `in_amount_raw <= max_in_raw`, `in_amount_raw BETWEEN min_fill_in_raw AND max_in_raw`, `price_num > 0`, `price_den > 0`, ALL_OR_NOTHING exact size, PARTIAL_LINEAR exact rational output |
| `routing_decisions`      | `objective_value_raw > 0`, `amm_baseline_out_raw > 0`, `improvement_bps BETWEEN -10000 AND 10000`                                                                                                                                                                                                              |
| `routing_decision_legs`  | `in_amount_raw > 0`, `out_amount_raw > 0`                                                                                                                                                                                                                                                                      |
| `receipts`               | `amm_*_raw > 0` when present, `mm_*_raw >= 0`, `fee_raw >= 0`, `price_improvement_raw >= 0`                                                                                                                                                                                                                    |
| `rfq_sessions`           | `amm_baseline_out_raw > 0`                                                                                                                                                                                                                                                                                     |
| `market_state_snapshots` | `reserve_*_raw > 0`, `l_zero_raw > 0`, `slot >= 0`                                                                                                                                                                                                                                                             |

A zero-amount quote or leg is now unrepresentable. Previously only `>= 0` was checked in most
places, so a zero-output leg — which cannot execute and which would make the composed `min_out`
arithmetic in ADR-0004 §6 degenerate — was storable.

### 3.2 Versions

`quotes.version >= 1`; `routing_decisions.attempt >= 1`; `intent_secrets.key_version >= 1`;
`receipts.schema_version >= 1`; `receipt_verifications.seq >= 1`. Monotonicity is enforced by the
allocation procedure (§2.8) and detected by `UNIQUE(rfq_id, mm_id, version)` /
`UNIQUE(intent_id, attempt)` — **not** by a `CHECK`, which cannot see other rows.

### 3.3 Cross-row invariants that no `CHECK` can express

| Invariant                                                         | Enforced by                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| Version monotonicity                                              | unique constraints + `FOR UPDATE` allocation (§2.8)                 |
| One live quote per MM/RFQ                                         | partial unique index                                                |
| One live routing decision per intent                              | partial unique index                                                |
| One blocking execution per intent (incl. `CONFIRMED`)             | partial unique index + insert trigger (§2.10.6)                     |
| At most one AMM leg per decision                                  | partial unique index                                                |
| Legal state transitions                                           | trigger + transition table (§2.12)                                  |
| Exactly one execution per MM quote                                | partial unique index                                                |
| Baseline availability ⇄ baseline payload                          | paired `CHECK`s on `rfq_sessions` (§2.7.1)                          |
| Transaction lifecycle tri-state                                   | three mutually-exclusive `CHECK`s on `executions` (§2.10.2)         |
| No tx purge before terminal                                       | `CHECK (tx_state <> 'PURGED' OR terminal_at IS NOT NULL)` (§2.10.3) |
| Wallet purge ⇄ marker                                             | paired `CHECK`s on `intents` (§2.4.1)                               |
| `receipts`/`receipt_verifications`/`intent_commitments` immutable | `BEFORE UPDATE OR DELETE` trigger (§2.14.2)                         |
| Execution belongs to its decision's intent                        | composite FK `(routing_decision_id, intent_id)` (§2.10)             |
| Decision belongs to the same RFQ as the intent                    | composite FK `(rfq_id, intent_id)` (§2.9)                           |
| Leg's quote belongs to the decision's RFQ and MM                  | composite FK `(quote_id, rfq_id, mm_id)` (§2.10.5)                  |
| Leg/execution quote is `SELECTED`, never superseded               | `BEFORE INSERT` triggers (§2.10.5)                                  |
| Execution identity (intent/decision/quote) is immutable           | `BEFORE UPDATE` trigger (§2.10.5)                                   |
| An event is not deleted before it is archived                     | per-row `EXISTS` on the archive, in the job (§2.14.1)               |

### 3.4 Expiry — the constraint that cannot exist

Every `expires_at` is compared to a **column**, never to `now()`:

- `quotes.expires_at > quotes.received_at`
- `rfq_sessions.closes_at > rfq_sessions.opened_at`
- `auth_nonces.expires_at > auth_nonces.issued_at`
- `intents.expires_at` is nullable and only checked for presence (§2.4)

`CHECK` cannot reference `now()` — it is not immutable, and Postgres rejects it. **Therefore
expiry is a query predicate, not a constraint:**

```text
-- Quote is usable at this instant
WHERE state = 'VALID' AND expires_at > now()
```

This distinction matters because ADR-0008 §6 defines freshness at four _separate_ stages. A
database constraint could only ever answer "was it valid when written?", which is the weakest of
the four. Freshness is therefore re-evaluated by the router at S1–S4, and the database's only role
is to make the timestamps unambiguous and the terms immutable.

---

## 4. Sensitive-field classification (see `ADR-0006` §3 for the full per-field inventory)

| Column                                    | Class                          | Mechanism                                                                       |
| ----------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `intent_secrets.ciphertext`               | CONFIDENTIAL                   | XChaCha20-Poly1305, AAD = intent id + key version                               |
| `intent_commitments.commitment_salt`      | CONFIDENTIAL                   | random 32 bytes; anti-enumeration, **not a key**; permanent; **never on-chain** |
| `rfq_sessions.amm_quote_json`             | CONFIDENTIAL                   | **plaintext** — OQ-8; NULL unless `baseline_state = 'AVAILABLE'`                |
| `quotes.in_amount_raw` / `out_amount_raw` | CONFIDENTIAL                   | **plaintext** — OQ-8                                                            |
| `routing_decisions.candidates_json`       | CONFIDENTIAL                   | **plaintext** — OQ-8                                                            |
| `routing_decisions.chosen_plan_json`      | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**                                                                   |
| `executions.plan_json`                    | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**, purged after 90 d unless confirmed                               |
| `executions.unsigned_tx_b64`              | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**, purged after 90 d                                                |
| `executions.error_detail`                 | CONFIDENTIAL                   | **plaintext**, purged after 30 d                                                |
| `intents.owner_wallet`                    | CONFIDENTIAL                   | **plaintext**, purged 90 d after terminal (§2.4.1)                              |
| `mm_api_keys.key_hash`                    | SECRET (hash only)             | SHA-256                                                                         |
| `receipts.*`, `receipt_verifications.*`   | PUBLIC-ON-CHAIN                | plaintext by design; append-only by trigger                                     |
| `market_makers.signing_pubkey`            | PUBLIC                         | plaintext                                                                       |

No column stores a private key, seed phrase, or platform master key.

---

## 5. Retention (executable)

The authoritative statement list is **§2.14.1**; this table is the summary. Each row names the
statement that implements it, so no retention claim in this repository exists without executable
SQL behind it.

| Data                                         | Retention           | Statement                                                                          |
| -------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `intent_secrets` (ciphertext only)           | terminal + 90 d     | `DELETE` (§2.5.2)                                                                  |
| **`intent_commitments` (salt + commitment)** | **permanent**       | **no statement — excluded by grant and by append-only trigger (§2.5.3)**           |
| `intents.owner_wallet`                       | terminal + 90 d     | `UPDATE ... SET owner_wallet=NULL, wallet_purged_at=now()` (§2.4.1)                |
| `intents` mirrors                            | terminal + 90 d     | `UPDATE ... SET outcome=NULL, side=NULL, expires_at=NULL, mirrors_purged_at=now()` |
| `rfq_sessions`, `rfq_participants`, `quotes` | 1 y                 | `DELETE` **only when unreferenced by a decision/leg/execution** (§2.14.1 R8)       |
| `routing_decisions.candidates_json`          | 1 y                 | `UPDATE ... SET candidates_json='[]'`                                              |
| `executions.unsigned_tx_b64`                 | 90 d after terminal | `UPDATE ... SET unsigned_tx_b64=NULL, tx_state='PURGED', tx_purged_at=now()`       |
| `executions.plan_json` (non-confirmed)       | 90 d after terminal | `UPDATE ... SET plan_json=NULL, plan_purged_at=now()`                              |
| `executions.error_detail`                    | 30 d                | `UPDATE ... SET error_detail=NULL, error_purged_at=now()`                          |
| `receipts`, `receipt_verifications`          | permanent           | **no statement**; append-only trigger (§2.14.2)                                    |
| `domain_events`, `audit_events`              | 1 y                 | `INSERT` into archive, then guarded `DELETE` (§2.14.1 R9)                          |
| Backups                                      | ≤ 35 d              | managed-Postgres schedule                                                          |

Every purge target is nullable **and** paired with an explicit `*_purged_at` column, so a purged
row is distinguishable from one that was never populated. Without that pairing, an auditor cannot
tell whether data was legitimately purged or silently lost.

**Three properties this table did not have in revision 2:**

1. **The commitment salt is a separate row in a separate table.** The `DELETE` in row 1 cannot
   reach it (R3-02). Excluding a row from deletion was explicitly rejected: it would have retained
   the ciphertext forever.
2. **`plan_json` is a purge target.** Revision 2 declared it permanent-if-confirmed and 90 d
   otherwise, but only `unsigned_tx_b64` had a statement. A never-submitted plan is exactly the
   artifact that must not be retained (ADR-0006 §3.5.1), so the missing statement was the defect.
3. **`owner_wallet` has a statement and a marker** (R3-04), so the claim in ADR-0006 §3.2 is now
   implementable.

**Honest limitation:** the `intents` mirror and wallet purges require `UPDATE` on an otherwise
transition-only table, so they are a narrow exception to Layer 2 in §2.12 (the trigger permits
non-state updates, and these updates do not touch `state`). The retention role's column-level
`UPDATE` grants (§2.14.1) bound the exception to exactly the purgeable columns.

---

## 6. Migration strategy

- Drizzle Kit generates SQL migrations; each is reviewed and committed.
- Forward-only in production; every migration is additive first (expand → migrate → contract).
- `pnpm db:migrate` runs in CI against a throwaway PGlite/Postgres before deploy.
- A migration that drops a column requires a two-release deprecation cycle.
- **`trading_intents` → `intents` + `intent_secrets` is a breaking change.** No production data
  exists (P2 is unimplemented), so it is a rewrite of the baseline migration, not a data migration.

## 7. Recovery

| Scenario                     | Procedure                                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Accidental data loss         | PITR from managed Postgres backups (`20_OPERATIONS.md`)                                                                       |
| Receipt corruption           | Rebuild from `executions` + chain re-verification                                                                             |
| Verification dispute         | Append a new `receipt_verifications` row; never mutate the old one                                                            |
| Master key loss              | **Unrecoverable by design** — intents lost; settlements and receipts unaffected                                               |
| Master key rotation          | New `key_version`; old versions retained for decryption                                                                       |
| Stranded `UNKNOWN` execution | Reconciliation job; if unresolved after `last_valid_block_height` + N slots, transition to `FAILED` and allow a new execution |

## 8. Transaction boundaries

| Operation                      | Boundary                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| `intent: SUBMITTED → RFQ_OPEN` | one tx: update intent + insert rfq + participants + event                                         |
| `quote received`               | one tx: `FOR UPDATE` participant + insert quote + supersede prior + event                         |
| `select quote`                 | one tx: quote → SELECTED, insert routing decision + legs, intent → QUOTE_SELECTED, event          |
| `re-route`                     | one tx: supersede live decision, insert decision attempt N+1 + legs, event                        |
| `build execution`              | one tx: insert execution (BUILDING) + event; unique indexes are the concurrency guard             |
| `confirm`                      | one tx: execution → CONFIRMED, insert receipt, insert first verification, intent → SETTLED, event |

Every boundary is exercised by a concurrency test that asserts exactly-once behaviour, including
two racing `build execution` calls for the same intent.

---

## 9. Validation evidence

```
$ node scripts/validate-schema.mjs
$ node scripts/validate-schema.negtest.mjs
```

The first script extracts every `sql` block above and executes them in document order against
PGlite, then asserts the invariants behaviourally. The second mutates a **copy** of this document to
remove one guarantee at a time and asserts the validator fails each time — a gate never observed to
fail is not evidence. Recorded results are in `TESTING_STATUS.md`; the finding→document mapping is
`docs/24_TRACEABILITY_MATRIX.md`.

**What this proves:** the DDL is valid Postgres, FKs resolve in order, the `CHECK`/unique
constraints exist, and the asserted invariants behave as documented — including the Revision 3
invariants. Each is cited below by the **exact assertion label the validator prints**, because a
number in prose is unverifiable while a printed label can be matched against the command output:

| Revision 3 invariant                                      | Assertion label (printed by `validate-schema.mjs`)                                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Initial `BUILDING` row is storable (R3-03)                | `R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`                                                                                                                              |
| A signed state cannot precede a built tx (R3-03)          | `R3-03: BUILDING -> AWAITING_TRADER_SIG while tx_state='NOT_BUILT'`                                                                                                                                    |
| Exhaustive `(state, tx_state)` matrix, 24 cells (§2.10.2) | `R3-03: all 24 (state, tx_state) pairs match the documented matrix`                                                                                                                                    |
| No purge of an unresolved artifact (R3-03)                | `R3-03: UNKNOWN execution's transaction can never be purged (artifact is evidence)`                                                                                                                    |
| Purge moves tri-state and marker together (R3-03)         | `R3-03: transaction purged with tx_state and marker moved together`                                                                                                                                    |
| **Salt survives the real retention job** (R3-02)          | `R3-02/04: after the real job — ciphertext gone, salt intact (32 B), wallet+mirrors purged, tx purged but signature kept, confirmed plan kept`                                                         |
| Salt is byte-identical afterwards (R3-02)                 | `R3-02: the salt is byte-identical after the retention job ran`                                                                                                                                        |
| The aged fixture was genuinely in scope (R3-02)           | `R3-02: the aged fixture is genuinely in the retention job's scope`                                                                                                                                    |
| Permanent table is immutable (R3-02, check C)             | `R3-02: UPDATE on intent_commitments rejected (append-only trigger)` and the `DELETE` twin                                                                                                             |
| Retention role has no privilege on permanent tables       | `R3-02: retention role has NO privilege on permanent tables, and cannot touch commitment/tx_signature`                                                                                                 |
| Wallet purge and both half-purge states (R3-04)           | `R3-04: owner_wallet nulled without wallet_purged_at`, `R3-04: wallet_purged_at set while owner_wallet is still present`, `R3-04: purge removes only the wallet; owner_user_id and commitment survive` |
| All 13 baseline combinations (§2.7.1) (R3-05)             | `R3-05: all 13 baseline_state/payload/reason combinations match §2.7.1`                                                                                                                                |
| Receipts/verifications append-only (check C)              | `receipts UPDATE rejected (append-only trigger, not merely a grant)` and its `DELETE`/`receipt_verifications` twins                                                                                    |

**What it does not prove:** that the design is correct, that the indexes perform, or that the
transition table is complete. The transition table is separately exhaustively tested
(`db/state-machine.test.ts`, §2.12 Layer 3).

### 9.1 Negative controls added in revision 3

The harness does not merely require a non-zero exit. **A mutant that fails because its DDL no longer
parses would prove nothing** — it would show the document is brittle, not that the validator tests
the invariant. So `validate-schema.negtest.mjs` additionally asserts, for every control, that the
failure came from an `x`-prefixed **assertion** and not from a block-level parse error, and it prints
the assertion that broke. This check found a genuine defect on its first run: N-09 was initially
failing on a parse error because the mutation left a `tx_state` reference in the retention job. That
is fixed, and N-09 now fails on the intended assertion.

| #    | Guarantee removed                                                                                  | Assertion the harness observed breaking                                                                 |
| ---- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| N-09 | `tx_state` removed, reverting to `CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL)` | `R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet): REJECTED`                     |
| N-10 | The `tx_state ⇄ unsigned_tx_b64` pairing `CHECK`s removed                                          | `R3-03: unsigned_tx_b64 nulled without tx_state='PURGED': SUCCEEDED but should have been rejected`      |
| N-11 | `DELETE FROM intent_commitments` added to the retention job                                        | `R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted`             |
| N-12 | `receipts_append_only` trigger dropped                                                             | `receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected`               |
| N-13 | The `wallet_purged_at` pairing `CHECK`s dropped                                                    | `R3-04: owner_wallet nulled without wallet_purged_at: SUCCEEDED but should have been rejected`          |
| N-14 | The `baseline_state ⇄ payload` and `⇄ reason` pairing `CHECK`s dropped                             | `R3-05: baseline payload present but baseline_state='PENDING': SUCCEEDED but should have been rejected` |

Note on N-11: the control trips **two** independent mechanisms at once — the append-only trigger
rejects the injected `DELETE`, and the end-state assertion would also fail. That is the intended
defence-in-depth (§2.14.1), not a defect: three mechanisms exist because permanent data is
unrecoverable if any one of them fails.

Each control is a real mutation of this document, applied to `.scratch/` and never to the tracked
file.

### 9.2 Accepted residuals — what is still not enforced

| Residual                                                                 | Why it remains                                                                                                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TRUNCATE` bypasses the append-only triggers                             | `TRUNCATE` fires no row-level trigger. Not defended in v1; the retention role has no `TRUNCATE` grant.                                           |
| A superuser can `ALTER TABLE ... DISABLE TRIGGER`                        | Out of scope: superuser access is total compromise by definition (`09_TRUST_ASSUMPTIONS.md` T-12/T-16).                                          |
| `intent_commitments` durability depends on backups for the ≤ 35 d window | A hard delete is not applicable (no delete path exists), but a **restore from backup** must include this table; `20_OPERATIONS.md` must list it. |
| The retention job's schedule is not itself tested                        | The statements are tested; whether the scheduler fires is an operations concern (`ADR-0009`), tracked in `20_OPERATIONS.md`.                     |
| Salt read authorization is enforced at the API layer, not the database   | Postgres has no row-level policy here; a database reader bypasses it. Disclosed in `ADR-0006` §3.2 (the operator can read everything).           |
