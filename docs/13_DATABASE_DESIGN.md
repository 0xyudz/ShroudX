# DATABASE_DESIGN.md — Phase 2 (REVISED 2)

Status: **REVISED — NOT APPROVED. P2 migration is blocked pending review.**
Target: PostgreSQL (production) · PGlite embedded Postgres (local dev/CI, TD-1)
Access: Drizzle ORM, explicit SQL, no lazy loading. All migrations versioned and committed.

**Validation evidence for this revision:** `node scripts/validate-schema.mjs` — every `sql` block
below is executed in document order against a real Postgres engine (PGlite). Result recorded in
§9. This proves the DDL is valid SQL and that the stated constraints behave as documented. It does
**not** prove the design is right.

**Corrections in this revision (each responds to a review finding):**

| #   | Finding                                                                                | Where      |
| --- | -------------------------------------------------------------------------------------- | ---------- |
| 1   | `UNIQUE(quote_id)` cannot prevent multiple AMM-only executions when `quote_id` is NULL | §2.9       |
| 2   | Quotes were mutable-in-place; no version history, no `SUPERSEDED`                      | §2.7       |
| 3   | `UNIQUE(intent_id)` on `routing_decisions` forbade legitimate re-routing               | §2.8       |
| 4   | `CHECK(state IN (...))` does **not** prevent illegal transitions                       | §2.12      |
| 5   | Append-only `receipts` carried mutable verification fields                             | §2.10      |
| 6   | Retention was not executable against `trading_intents`                                 | §2.4, §2.5 |
| 7   | `plan_json` / `unsigned_tx_b64` / `candidates_json` were described as non-sensitive    | §2.9, §2.8 |
| 8   | No positive-amount, version, or expiry constraints                                     | throughout |
| 9   | `capacity_raw` had no defined meaning or scope                                         | §2.6       |

---

## 1. Design rules

1. **Money is `bigint`, base units (6 dp).** Never `float`. Never `numeric` in the hot path.
2. **Every state change writes an event row** in `domain_events`.
3. **Append-only tables**: `domain_events`, `audit_events`, `receipts`, `receipt_verifications`,
   `routing_decisions`, `routing_decision_legs`. No `UPDATE`/`DELETE` grants.
4. **No secret material**: MM API keys stored as SHA-256 hashes; the platform master key lives only
   in the environment.
5. **Only `intent_secrets` is encrypted.** Every other table is plaintext at rest and is classified
   in `ADR-0006` §3. No document may claim broader encryption coverage.
6. **Explicit FKs and `ON DELETE` behaviour** — no silent cascades on money tables.
7. **A constraint that cannot be expressed in SQL is not claimed as a constraint.** Transition
   legality is a trigger (§2.12), not a `CHECK`. Time-based expiry is a query predicate, not a
   constraint (§3.4).
8. **Idempotency is a database property**, not an application convention (§2.9).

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
  commitment       text NOT NULL UNIQUE,       -- SHA-256 hex, SALTED (ADR-0006 §7.2)
  owner_user_id    uuid NOT NULL REFERENCES users(id),
  owner_wallet     text NOT NULL,
  market_id        text NOT NULL REFERENCES markets(market_id),
  -- Mirrors, nullable so that retention can purge them (ADR-0006 §5.2):
  outcome          text CHECK (outcome IN ('yes','no')),
  side             text CHECK (side IN ('buy','sell')),
  expires_at       timestamptz,
  mirrors_purged_at timestamptz,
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
  CHECK ((state IN ('SETTLED','CANCELLED','EXPIRED','FAILED','REJECTED'))
         = (terminal_at IS NOT NULL))
);
CREATE INDEX ON intents (owner_user_id, created_at DESC);
CREATE INDEX ON intents (state, expires_at);
CREATE INDEX ON intents (terminal_at) WHERE terminal_at IS NOT NULL;
```

**Why the mirrors are nullable.** Revision 1 required them `NOT NULL`, which made the stated
retention policy inexecutable: you cannot purge a `NOT NULL` column without deleting the row, and
the row is the FK target for RFQ, routing and execution history. The paired
`mirrors_purged_at` column keeps the invariant ("mirrors present unless explicitly purged") while
making the purge a single `UPDATE`. The cost is disclosed: after purge the row no longer describes
its own direction.

### 2.5 Intent secrets (the only encrypted table)

```sql
CREATE TABLE intent_secrets (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE CASCADE,
  ciphertext      bytea NOT NULL,
  nonce           bytea NOT NULL CHECK (octet_length(nonce) = 24),
  key_version     smallint NOT NULL CHECK (key_version >= 1),
  commitment_salt bytea NOT NULL CHECK (octet_length(commitment_salt) = 32),
  created_at      timestamptz NOT NULL DEFAULT now()
);
```

Holds `amount_raw`, `min_out_raw`, `slippage_bps` and the MM allow-list inside the AEAD envelope,
plus the commitment salt.

**The salt is not inside the ciphertext.** It must be readable after the ciphertext is purged, to
verify historical receipts. It is an anti-enumeration value, not a key. See `ADR-0006` §7.2 — the
previous unsalted commitment was an offline oracle over the exact values the ciphertext protects.

Retention is now one statement:

```sql
DELETE FROM intent_secrets
 WHERE intent_id IN (SELECT id FROM intents
                      WHERE terminal_at IS NOT NULL
                        AND terminal_at < now() - interval '90 days');
```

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

### 2.7 RFQ

```sql
CREATE TABLE rfq_sessions (
  id                   uuid PRIMARY KEY,
  intent_id            uuid NOT NULL UNIQUE REFERENCES intents(id) ON DELETE CASCADE,
  state                text NOT NULL CHECK (state IN ('OPEN','CLOSED','EXPIRED','CANCELLED')),
  -- C1: a baseline is mandatory. NULL is unrepresentable.
  amm_baseline_out_raw bigint NOT NULL CHECK (amm_baseline_out_raw > 0),
  amm_quote_json       jsonb  NOT NULL,
  -- Which snapshot the baseline was computed from (ADR-0008 OQ-7 evidence).
  baseline_market_id   text   NOT NULL,
  baseline_slot        bigint NOT NULL CHECK (baseline_slot >= 0),
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closes_at            timestamptz NOT NULL,
  CHECK (closes_at > opened_at),
  FOREIGN KEY (baseline_market_id, baseline_slot)
    REFERENCES market_state_snapshots (market_id, slot)
);
CREATE INDEX ON rfq_sessions (state, closes_at);
```

**`amm_quote_json` is CONFIDENTIAL and is not encrypted.** It reconstructs the intent's size in a
market with a known reserve state. Classified and disclosed in `ADR-0006` §3.3; encryption is OQ-8.

```sql
CREATE TABLE rfq_participants (
  rfq_id       uuid NOT NULL REFERENCES rfq_sessions(id) ON DELETE CASCADE,
  mm_id        uuid NOT NULL REFERENCES market_makers(id),
  notified_at  timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  PRIMARY KEY (rfq_id, mm_id)
);
```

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
  CHECK (state NOT IN ('VALID','SELECTED') OR verified_at IS NOT NULL)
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

### 2.9 Routing decisions — append-only attempts

```sql
CREATE TABLE routing_decisions (
  id                   uuid PRIMARY KEY,
  intent_id            uuid NOT NULL REFERENCES intents(id),
  attempt              integer NOT NULL CHECK (attempt >= 1),
  candidates_json      jsonb NOT NULL,
  chosen_plan_json     jsonb NOT NULL,
  objective_value_raw  bigint NOT NULL CHECK (objective_value_raw > 0),
  amm_baseline_out_raw bigint NOT NULL CHECK (amm_baseline_out_raw > 0),
  improvement_raw      bigint NOT NULL,
  improvement_bps      integer NOT NULL CHECK (improvement_bps BETWEEN -10000 AND 10000),
  concavity_verified   boolean NOT NULL DEFAULT false,
  policy_flags         text[] NOT NULL DEFAULT '{}',
  config_snapshot      jsonb NOT NULL,
  superseded_at        timestamptz,
  decided_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (intent_id, attempt),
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

The `routing_decision_legs` table supplies that record. Its DDL is in **§2.10.1**, because it
references `executions`' sibling table ordering — it must be created after `quotes` and is applied
alongside the execution tables by `scripts/validate-schema.mjs`.

Two properties it buys:

- **At most one AMM leg per decision** (enforced, not documented).
- **The exact `quote_id` and the exact per-leg amounts** are relationally bound. An execution can
  then be checked against the decision it claims to implement.

### 2.10 Executions — uniqueness where `UNIQUE(quote_id)` fails

```sql
CREATE TABLE executions (
  id                    uuid PRIMARY KEY,
  intent_id             uuid NOT NULL REFERENCES intents(id),
  routing_decision_id   uuid NOT NULL REFERENCES routing_decisions(id),
  -- NULL for an AMM-only plan. This is why UNIQUE(quote_id) is insufficient.
  mm_quote_id           uuid REFERENCES quotes(id),
  idempotency_key       text NOT NULL,
  state                 text NOT NULL CHECK (state IN
                          ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG',
                           'SUBMITTED','CONFIRMED','EXPIRED','FAILED','UNKNOWN')),
  -- CONFIDENTIAL pre-settlement; PUBLIC-ON-CHAIN after CONFIRMED (ADR-0006 §3.5)
  plan_json             jsonb NOT NULL,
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
  CHECK (unsigned_tx_b64 IS NOT NULL OR tx_purged_at IS NOT NULL),
  CHECK (error_detail IS NULL OR error_code IS NOT NULL),
  CHECK ((state IN ('CONFIRMED','EXPIRED','FAILED')) = (terminal_at IS NOT NULL)),
  CHECK (state <> 'CONFIRMED' OR (confirmed_at IS NOT NULL AND tx_signature IS NOT NULL))
);

-- One UNRESOLVED execution per intent. UNKNOWN is deliberately in this set:
-- while the chain outcome is unknown, a retry could double-execute.
CREATE UNIQUE INDEX executions_one_unresolved_per_intent
  ON executions (intent_id)
  WHERE state IN ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG','SUBMITTED','UNKNOWN');

-- One CONFIRMED execution per intent.
CREATE UNIQUE INDEX executions_one_confirmed_per_intent
  ON executions (intent_id) WHERE state = 'CONFIRMED';

-- One execution per MM quote, when there is a quote.
CREATE UNIQUE INDEX executions_one_per_quote
  ON executions (mm_quote_id) WHERE mm_quote_id IS NOT NULL;

CREATE INDEX ON executions (intent_id);
CREATE INDEX ON executions (state) WHERE terminal_at IS NULL;
```

### 2.10.1 Decision legs (created after `quotes` and `routing_decisions`)

```sql
CREATE TABLE routing_decision_legs (
  decision_id   uuid NOT NULL REFERENCES routing_decisions(id) ON DELETE CASCADE,
  leg_index     smallint NOT NULL CHECK (leg_index >= 0 AND leg_index < 8),
  kind          text NOT NULL CHECK (kind IN ('amm','mm')),
  quote_id      uuid REFERENCES quotes(id),
  in_amount_raw bigint NOT NULL CHECK (in_amount_raw > 0),
  out_amount_raw bigint NOT NULL CHECK (out_amount_raw > 0),
  PRIMARY KEY (decision_id, leg_index),
  CHECK ((kind = 'amm' AND quote_id IS NULL) OR (kind = 'mm' AND quote_id IS NOT NULL))
);

CREATE UNIQUE INDEX routing_decision_legs_one_amm
  ON routing_decision_legs (decision_id) WHERE kind = 'amm';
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
```

`payload` and `metadata` are `jsonb`; the database **cannot** enforce that they are free of
confidential fields. Enforcement is a typed allow-list in the emitter plus
`privacy/event-payload-allowlist.test.ts`. This is stated because revision 1 wrote "NEVER contains
confidential fields" as if the column enforced it.

---

## 3. Constraint coverage — what is and is not enforced

### 3.1 Positive amounts

| Table                    | Constraint                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quotes`                 | `in_amount_raw > 0`, `out_amount_raw > 0`, `max_in_raw > 0`, `min_fill_in_raw >= 0`, `min_fill_in_raw <= max_in_raw`, `in_amount_raw <= max_in_raw`, `price_num > 0`, `price_den > 0` |
| `routing_decisions`      | `objective_value_raw > 0`, `amm_baseline_out_raw > 0`, `improvement_bps BETWEEN -10000 AND 10000`                                                                                     |
| `routing_decision_legs`  | `in_amount_raw > 0`, `out_amount_raw > 0`                                                                                                                                             |
| `receipts`               | `amm_*_raw > 0` when present, `mm_*_raw >= 0`, `fee_raw >= 0`, `price_improvement_raw >= 0`                                                                                           |
| `rfq_sessions`           | `amm_baseline_out_raw > 0`                                                                                                                                                            |
| `market_state_snapshots` | `reserve_*_raw > 0`, `l_zero_raw > 0`, `slot >= 0`                                                                                                                                    |

A zero-amount quote or leg is now unrepresentable. Previously only `>= 0` was checked in most
places, so a zero-output leg — which cannot execute and which would make the composed `min_out`
arithmetic in ADR-0004 §6 degenerate — was storable.

### 3.2 Versions

`quotes.version >= 1`; `routing_decisions.attempt >= 1`; `intent_secrets.key_version >= 1`;
`receipts.schema_version >= 1`; `receipt_verifications.seq >= 1`. Monotonicity is enforced by the
allocation procedure (§2.8) and detected by `UNIQUE(rfq_id, mm_id, version)` /
`UNIQUE(intent_id, attempt)` — **not** by a `CHECK`, which cannot see other rows.

### 3.3 Cross-row invariants that no `CHECK` can express

| Invariant                                | Enforced by                                         |
| ---------------------------------------- | --------------------------------------------------- |
| Version monotonicity                     | unique constraints + `FOR UPDATE` allocation (§2.8) |
| One live quote per MM/RFQ                | partial unique index                                |
| One live routing decision per intent     | partial unique index                                |
| One unresolved / one confirmed execution | partial unique indexes (§2.10)                      |
| At most one AMM leg per decision         | partial unique index                                |
| Legal state transitions                  | trigger + transition table (§2.12)                  |
| Exactly one execution per MM quote       | partial unique index                                |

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

| Column                                    | Class                          | Mechanism                                         |
| ----------------------------------------- | ------------------------------ | ------------------------------------------------- |
| `intent_secrets.ciphertext`               | CONFIDENTIAL                   | XChaCha20-Poly1305, AAD = intent id + key version |
| `intent_secrets.commitment_salt`          | CONFIDENTIAL                   | random 32 bytes; anti-enumeration, not a key      |
| `rfq_sessions.amm_quote_json`             | CONFIDENTIAL                   | **plaintext** — OQ-8                              |
| `quotes.in_amount_raw` / `out_amount_raw` | CONFIDENTIAL                   | **plaintext** — OQ-8                              |
| `routing_decisions.candidates_json`       | CONFIDENTIAL                   | **plaintext** — OQ-8                              |
| `routing_decisions.chosen_plan_json`      | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**                                     |
| `executions.plan_json`                    | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**                                     |
| `executions.unsigned_tx_b64`              | CONFIDENTIAL → PUBLIC-ON-CHAIN | **plaintext**, purged after 90 d                  |
| `executions.error_detail`                 | CONFIDENTIAL                   | **plaintext**, purged after 30 d                  |
| `mm_api_keys.key_hash`                    | SECRET (hash only)             | SHA-256                                           |
| `receipts.*`, `receipt_verifications.*`   | PUBLIC-ON-CHAIN                | plaintext by design                               |
| `market_makers.signing_pubkey`            | PUBLIC                         | plaintext                                         |

No column stores a private key, seed phrase, or platform master key.

---

## 5. Retention (executable)

| Data                                         | Retention           | Statement                                                                              |
| -------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------- |
| `intent_secrets`                             | terminal + 90 d     | `DELETE` (§2.5)                                                                        |
| `intents` mirrors                            | terminal + 90 d     | `UPDATE intents SET outcome=NULL, side=NULL, expires_at=NULL, mirrors_purged_at=now()` |
| `rfq_sessions`, `rfq_participants`, `quotes` | 1 y                 | `DELETE`                                                                               |
| `routing_decisions.candidates_json`          | 1 y                 | `UPDATE ... SET candidates_json='[]'`                                                  |
| `executions.unsigned_tx_b64`                 | 90 d after terminal | `UPDATE ... SET unsigned_tx_b64=NULL, tx_purged_at=now()`                              |
| `executions.error_detail`                    | 30 d                | `UPDATE ... SET error_detail=NULL, error_purged_at=now()`                              |
| `receipts`, `receipt_verifications`          | permanent           | —                                                                                      |
| `domain_events`, `audit_events`              | 1 y                 | archive                                                                                |
| Backups                                      | ≤ 35 d              | managed-Postgres schedule                                                              |

Every purge target is nullable **and** paired with an explicit `*_purged_at` column, so a purged
row is distinguishable from one that was never populated. Without that pairing, an auditor cannot
tell whether data was legitimately purged or silently lost.

**Honest limitation:** the `intents` mirror purge requires `UPDATE` on an otherwise
transition-only table, so it is a narrow exception to Layer 2 in §2.12 (the trigger permits
non-state updates, and this update does not touch `state`).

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
```

The script extracts every `sql` block above and executes them in document order against PGlite,
then asserts the invariants behaviourally. See `docs/24_TRACEABILITY_MATRIX.md` for the
finding→document mapping and `TESTING_STATUS.md` for the recorded result.

**What this proves:** the DDL is valid Postgres, FKs resolve in order, the `CHECK`/unique
constraints exist, and the sampled invariants behave as documented.

**What it does not prove:** that the design is correct, that the indexes perform, or that the
transition table is complete. The transition table is separately exhaustively tested
(`db/state-machine.test.ts`, §2.12 Layer 3).
