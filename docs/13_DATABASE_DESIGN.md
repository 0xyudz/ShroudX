# DATABASE_DESIGN.md — Phase 2

Status: **COMPLETE**
Target: PostgreSQL (production) · PGlite embedded Postgres (local dev/CI, TD-1)
Access: Drizzle ORM, explicit SQL, no lazy loading. All migrations versioned and committed.

---

## 1. Design rules

1. **No plaintext confidential data.** `trading_intents` stores `ciphertext`, `nonce`,
   `key_version` only. Amounts live inside the ciphertext.
2. **Money is `bigint`.** Never `float`, never `numeric` with a fractional scale in the hot
   path. Base units (6 dp) as `bigint`.
3. **Every state change writes an event row** in `domain_events` — the event log is the
   audit trail and the source for metrics and reputation.
4. **Append-only tables**: `domain_events`, `audit_events`, `receipts`. No `UPDATE` grants.
5. **No secret material**: MM API keys stored as SHA-256 hashes; the platform master key
   lives only in the environment.
6. **Explicit FKs and `ON DELETE` behaviour** — no silent cascades on money tables.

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
  address     text NOT NULL,
  cluster     text NOT NULL CHECK (cluster IN ('devnet','mainnet-beta')),
  verified_at timestamptz NOT NULL,
  UNIQUE (address, cluster)
);
CREATE INDEX ON wallet_links (user_id);

CREATE TABLE auth_nonces (            -- single-use replay protection
  nonce      text PRIMARY KEY,
  wallet     text NOT NULL,
  purpose    text NOT NULL,
  issued_at  timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX ON auth_nonces (expires_at);
```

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
  yes_price_bps     integer,                 -- last observed, for listing only
  l_eff             numeric,
  program_data_hash text NOT NULL,
  fetched_at        timestamptz NOT NULL,    -- freshness is mandatory
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON markets (end_ts) WHERE resolved = false;
CREATE INDEX ON markets (fetched_at);
```

`fetched_at` is `NOT NULL` **by design**: it is impossible to store a market without
declaring when it was observed, which makes "static data presented as live" unrepresentable.

### 2.3 Trading intents

```sql
CREATE TABLE trading_intents (
  id               uuid PRIMARY KEY,
  commitment       text NOT NULL UNIQUE,       -- SHA-256 hex
  owner_user_id    uuid NOT NULL REFERENCES users(id),
  owner_wallet     text NOT NULL,
  market_id        text NOT NULL REFERENCES markets(market_id),
  -- public, non-sensitive mirrors used for routing/listing:
  outcome          text NOT NULL CHECK (outcome IN ('yes','no')),
  side             text NOT NULL CHECK (side IN ('buy','sell')),
  expires_at       timestamptz NOT NULL,
  state            text NOT NULL CHECK (state IN
                     ('DRAFT','SUBMITTED','RFQ_OPEN','QUOTE_SELECTED',
                      'EXECUTING','SETTLED','CANCELLED','EXPIRED','FAILED','REJECTED')),
  -- confidential payload (amountRaw, minOutRaw, slippageBps, expiry, allowlist):
  ciphertext       bytea NOT NULL,
  nonce            bytea NOT NULL,
  key_version      smallint NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON trading_intents (owner_user_id, created_at DESC);
CREATE INDEX ON trading_intents (state, expires_at);
```

**Design note (deliberate, documented):** `outcome` and `side` are mirrored in plaintext
because they are required to (a) select eligible market makers and (b) list the user's own
intents cheaply. The **amount, min-output and slippage** — the exploitable fields — remain
confidential. This is a conscious trade-off, recorded in `08_PRIVACY_MODEL.md` §2 and
reviewed in `ADR-0006`. An alternative (encrypting outcome too) was rejected because it
forces full-table decryption for every listing.

### 2.4 Market makers

> **Ordering note.** This section precedes the RFQ tables because `rfq_participants`
> references `market_makers(id)`. The DDL blocks in this document are ordered so they apply
> top-to-bottom against an empty database; `scripts/validate-schema.mjs` executes them in
> document order and fails if any block references a table that does not yet exist.

```sql
CREATE TABLE market_makers (
  id                 uuid PRIMARY KEY,
  display_name       text NOT NULL,
  signing_pubkey     text NOT NULL UNIQUE,      -- Ed25519, base58
  status             text NOT NULL CHECK (status IN ('PENDING','ACTIVE','SUSPENDED')),
  supported_markets  text[] NOT NULL DEFAULT '{}',   -- empty = all
  supported_outcomes text[] NOT NULL DEFAULT '{yes,no}',
  capacity_raw       bigint NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  approved_at        timestamptz,
  suspended_at       timestamptz,
  suspension_reason  text
);

CREATE TABLE mm_api_keys (
  id           uuid PRIMARY KEY,
  mm_id        uuid NOT NULL REFERENCES market_makers(id) ON DELETE CASCADE,
  key_hash     bytea NOT NULL,               -- SHA-256, never the key
  prefix       text NOT NULL,                -- for UI identification only
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE INDEX ON mm_api_keys (mm_id) WHERE revoked_at IS NULL;
```

### 2.5 RFQ

```sql
CREATE TABLE rfq_sessions (
  id             uuid PRIMARY KEY,
  intent_id      uuid NOT NULL UNIQUE REFERENCES trading_intents(id) ON DELETE CASCADE,
  state          text NOT NULL CHECK (state IN ('OPEN','CLOSED','EXPIRED','CANCELLED')),
  -- The AMM baseline is captured at open and is NOT NULL: an RFQ without a
  -- baseline violates ADR-0008 C1 and must be unrepresentable.
  amm_baseline_out_raw bigint NOT NULL,     -- snapshot at open
  amm_quote_json jsonb NOT NULL,            -- full AMM quote incl. fee breakdown
  opened_at      timestamptz NOT NULL DEFAULT now(),
  closes_at      timestamptz NOT NULL
);
CREATE INDEX ON rfq_sessions (state, closes_at);

CREATE TABLE rfq_participants (
  rfq_id      uuid NOT NULL REFERENCES rfq_sessions(id) ON DELETE CASCADE,
  mm_id       uuid NOT NULL REFERENCES market_makers(id),
  notified_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  PRIMARY KEY (rfq_id, mm_id)
);
```

### 2.6 Quotes

```sql
CREATE TABLE quotes (
  id                uuid PRIMARY KEY,
  rfq_id            uuid NOT NULL REFERENCES rfq_sessions(id) ON DELETE CASCADE,
  mm_id             uuid NOT NULL REFERENCES market_makers(id),
  version           integer NOT NULL DEFAULT 1,
  direction         text NOT NULL CHECK (direction IN
                      ('usdcToYes','usdcToNo','yesToUsdc','noToUsdc')),
  in_amount_raw     bigint NOT NULL,
  out_amount_raw    bigint NOT NULL,
  expires_at        timestamptz NOT NULL,
  nonce             text NOT NULL,
  signature         text NOT NULL,
  state             text NOT NULL CHECK (state IN
                      ('RECEIVED','VALID','REJECTED','EXPIRED','SELECTED')),
  rejection_code    text,
  received_at       timestamptz NOT NULL DEFAULT now(),
  verified_at       timestamptz,
  UNIQUE (rfq_id, mm_id)                     -- one live quote per MM per RFQ
);
CREATE INDEX ON quotes (rfq_id, state, out_amount_raw DESC);
CREATE UNIQUE INDEX ON quotes (rfq_id, mm_id, nonce);   -- replay guard
```

**Immutability:** a `BEFORE UPDATE` trigger raises if `state = 'VALID'` and any term column
changes. Defence in depth alongside the domain guard.

### 2.7 Routing decisions (append-only; every route is explainable)

Required by `ADR-0008` §9: a routing decision must be replayable in a dispute, and every
rejected candidate must be recorded with its typed reason. Without this table the claim "we
route optimally" is unfalsifiable, which is exactly what ADR-0008 forbids.

```sql
CREATE TABLE routing_decisions (
  id                  uuid PRIMARY KEY,
  intent_id           uuid NOT NULL UNIQUE REFERENCES trading_intents(id),
  -- Every candidate considered, with its rejection reason (ADR-0008 §5).
  -- NEVER contains confidential fields: amounts here are post-selection and are
  -- public on-chain once settled, or are candidates that were never executed.
  candidates_json     jsonb NOT NULL,
  chosen_plan_json    jsonb NOT NULL,
  objective_value_raw bigint NOT NULL,
  amm_baseline_out_raw bigint NOT NULL,      -- C1: baseline is mandatory
  improvement_raw     bigint NOT NULL,       -- chosen - baseline (may be 0 for AMM-only)
  improvement_bps     integer NOT NULL,
  policy_flags        text[] NOT NULL DEFAULT '{}',   -- e.g. {amm_required}
  config_snapshot     jsonb NOT NULL,        -- routing config in force at decision time
  decided_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (improvement_bps >= -10000 AND improvement_bps <= 10000),
  CHECK (amm_baseline_out_raw >= 0),
  CHECK (objective_value_raw >= 0)
);
CREATE INDEX ON routing_decisions (decided_at);
```

`config_snapshot` is `NOT NULL` so a decision can never be replayed against the wrong policy.
`amm_baseline_out_raw` is `NOT NULL` because a decision without a baseline violates C1 and must
be unrepresentable.

### 2.8 Executions

```sql
CREATE TABLE executions (
  id                     uuid PRIMARY KEY,
  intent_id              uuid NOT NULL REFERENCES trading_intents(id),
  quote_id               uuid REFERENCES quotes(id),        -- NULL = AMM-only
  state                  text NOT NULL CHECK (state IN
                           ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG',
                            'SUBMITTED','CONFIRMED','EXPIRED','FAILED','UNKNOWN')),
  plan_json              jsonb NOT NULL,
  unsigned_tx_b64        text NOT NULL,
  mm_signature           text,
  tx_signature           text UNIQUE,                        -- chain uniqueness
  last_valid_block_height bigint,
  error_code             text,
  error_detail           text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  confirmed_at           timestamptz,
  UNIQUE (quote_id)                                          -- one execution per quote
);
CREATE INDEX ON executions (intent_id);
CREATE INDEX ON executions (state) WHERE state NOT IN ('CONFIRMED','FAILED','EXPIRED');
```

`UNIQUE(quote_id)` + `UNIQUE(tx_signature)` are the database-level guarantees against
double execution. The state machine is the application-level guarantee. Both are tested.

### 2.9 Receipts (append-only)

```sql
CREATE TABLE receipts (
  id                  uuid PRIMARY KEY,
  execution_id        uuid NOT NULL UNIQUE REFERENCES executions(id),
  intent_commitment   text NOT NULL,
  market_id           text NOT NULL,
  mm_pubkey           text,                  -- NULL = AMM-only execution
  tx_signature        text NOT NULL UNIQUE,
  -- The AMM leg actually executed. NULL when the plan was MM-only (ADR-0008).
  amm_in_raw          bigint,                -- NULL = no AMM leg in this settlement
  amm_out_raw         bigint,
  -- What the AMM WOULD have returned for the full input. ALWAYS present (C1), so
  -- price improvement is verifiable on-chain even for an MM-only execution.
  amm_baseline_out_raw bigint NOT NULL,
  mm_in_raw           bigint NOT NULL DEFAULT 0,
  mm_out_raw          bigint NOT NULL DEFAULT 0,
  fee_raw             bigint NOT NULL,
  price_improvement_raw bigint NOT NULL,
  executed_at         timestamptz NOT NULL,
  verification_status text NOT NULL DEFAULT 'UNVERIFIED'
                        CHECK (verification_status IN ('UNVERIFIED','VERIFIED','FAILED')),
  verification_json   jsonb,
  verified_at         timestamptz,
  schema_version      smallint NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  -- Structural invariants (ADR-0008): an AMM leg is all-or-nothing, and at least
  -- one leg must exist. A receipt with neither leg is unrepresentable.
  CHECK ((amm_in_raw IS NULL) = (amm_out_raw IS NULL)),
  CHECK (amm_in_raw IS NOT NULL OR mm_out_raw > 0),
  CHECK (amm_baseline_out_raw >= 0),
  CHECK (price_improvement_raw >= 0)
);
```

### 2.10 Events, audit, notifications, config

```sql
CREATE TABLE domain_events (          -- append-only; drives metrics & reputation
  id          bigserial PRIMARY KEY,
  type        text NOT NULL,
  aggregate   text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload     jsonb NOT NULL,         -- NEVER contains confidential fields
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON domain_events (aggregate, aggregate_id);
CREATE INDEX ON domain_events (type, created_at);

CREATE TABLE audit_events (           -- append-only; security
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
  payload    jsonb NOT NULL,          -- no confidential fields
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

## 3. Sensitive-field encryption (column-level contract)

| Column                         | Class              | Mechanism                                         |
| ------------------------------ | ------------------ | ------------------------------------------------- |
| `trading_intents.ciphertext`   | CONFIDENTIAL       | XChaCha20-Poly1305, AAD = intent id + key version |
| `trading_intents.nonce`        | —                  | 24 random bytes                                   |
| `mm_api_keys.key_hash`         | SECRET (hash only) | SHA-256 of a 32-byte random key                   |
| `market_makers.signing_pubkey` | PUBLIC             | plaintext (it is a public key)                    |
| `executions.unsigned_tx_b64`   | INTERNAL           | contains public tx data; no secrets               |

No column stores a private key, seed phrase, or platform master key.

## 4. Migration strategy

- Drizzle Kit generates SQL migrations; each is reviewed and committed.
- Forward-only in production; every migration is additive first (expand → migrate → contract).
- `pnpm db:migrate` runs in CI against a throwaway PGlite/Postgres before deploy.
- A migration that drops a column requires a two-release deprecation cycle.

## 5. Recovery

| Scenario                 | Procedure                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Accidental data loss     | PITR restore from managed Postgres backups (documented in `20_OPERATIONS.md`)                                                            |
| Receipt table corruption | Rebuild from `executions` + chain re-verification                                                                                        |
| Master key loss          | **Unrecoverable by design** — intents are lost; settlements and receipts unaffected (they hold no secrets). Documented operator runbook. |
| Master key rotation      | New `key_version`; old versions retained for decryption                                                                                  |

## 6. Transaction boundaries

| Operation                      | Boundary                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `intent: SUBMITTED → RFQ_OPEN` | one tx: update intent + insert rfq + insert participants + event                                      |
| `quote received`               | one tx: insert quote + insert event                                                                   |
| `select quote`                 | one tx: update quote → SELECTED, intent → QUOTE_SELECTED, insert event, `SELECT FOR UPDATE` on intent |
| `build execution`              | one tx: insert execution (BUILDING) + event                                                           |
| `confirm`                      | one tx: update execution → CONFIRMED, insert receipt, intent → SETTLED, event                         |

Every boundary is exercised by a concurrency test that asserts exactly-once behaviour.
