# P2 REVIEW PACKAGE — Database schema approval request (REVISED 2)

**Status:** **AWAITING REVIEW.** No migration file has been written. No table exists outside a
throwaway in-memory engine. P2 implementation is blocked on this review.

This document is the review surface required before P2 implementation. It summarises the actual
DDL, the domain relationships, the constraints, what the validator proved, and — explicitly — what
it did **not** prove.

Source of truth: `13_DATABASE_DESIGN.md`. Validator: `scripts/validate-schema.mjs`.
Negative control: `scripts/validate-schema.negtest.mjs`.

**Corrections in this revision (each responds to an architecture-review finding):**

| #   | Finding                                                                                 | Where    |
| --- | --------------------------------------------------------------------------------------- | -------- |
| 1   | `UNIQUE(quote_id)` cannot prevent multiple AMM-only executions (`NULL` never conflicts) | §3.1     |
| 2   | Quotes were mutable in place; no version history, no `SUPERSEDED` state                 | §2, §3.2 |
| 3   | `UNIQUE(intent_id)` on `routing_decisions` forbade legitimate re-routing                | §3.3     |
| 4   | "`CHECK(state IN (...))` prevents illegal transitions" — **false**                      | §3.4     |
| 5   | Append-only `receipts` carried mutable verification fields                              | §3.5     |
| 6   | Retention was not executable against `trading_intents`                                  | §3.6     |
| 7   | `plan_json` / `unsigned_tx_b64` / `candidates_json` were described as non-sensitive     | §3.7     |
| 8   | `capacity_raw` had no defined unit, denomination or scope                               | §3.8     |
| 9   | No positive-amount, version or expiry constraints                                       | §3.9     |

---

## 1. Verification already performed

```
$ node scripts/validate-schema.mjs
found 17 sql block(s)
  block 1..17: OK

tables created (22):
  audit_events, auth_nonces, domain_events, executions, intent_secrets, intents,
  market_makers, market_state_snapshots, markets, mm_api_keys, notifications,
  protocol_config, quotes, receipt_verifications, receipts, rfq_participants,
  rfq_sessions, routing_decision_legs, routing_decisions, state_transitions,
  users, wallet_links

foreign keys (25)   check constraints (83)
critical partial unique indexes (5)
transition triggers (3)

--- invariant behaviour ---
48 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
```

```
$ node scripts/validate-schema.negtest.mjs
PASS  drop executions_one_unresolved_per_intent       exit=1 (want non-zero)
PASS  drop the intent transition trigger              exit=1 (want non-zero)
PASS  drop the receipt at-least-one-leg CHECKs        exit=1 (want non-zero)
PASS  drop UNIQUE(rfq_id, mm_id, version)             exit=1 (want non-zero)
PASS  drop routing_decisions_one_live                 exit=1 (want non-zero)
PASS  make intent mirrors NOT NULL (retention breaks) exit=1 (want non-zero)
PASS  allow UNKNOWN -> BUILDING retry                 exit=1 (want non-zero)
PASS  drop UNIQUE(idempotency_key)                    exit=1 (want non-zero)
PASS  unmutated schema still passes                   exit=0 (want 0)

PASS: 9/9 schema negative controls behaved correctly.
```

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every FK
resolves, the stated constraints exist, and 48 behavioural assertions about those constraints hold.
The 9 negative controls prove the validator is capable of detecting a removed guarantee — a gate
that has never been observed to fail is not evidence.

**What this does NOT prove:**

- that the design is right (reviewer's judgement);
- that the indexes perform at scale;
- that the transition table is complete — that is separately and exhaustively tested by
  `db/state-machine.test.ts` (§3.4);
- anything about real Postgres concurrency under load (TD-1: no Docker/PostgreSQL available
  locally, PGlite is single-connection).

## 2. Domain relationships

```
users ──1:N── wallet_links
  │
  └──1:N── intents ──N:1── markets ──1:N── market_state_snapshots
               │
               ├──1:1── intent_secrets            (separable: purge without breaking FKs)
               │
               ├──1:1── rfq_sessions ──1:N── rfq_participants ──N:1── market_makers
               │              │                                        │
               │              └──1:N── quotes ──N:1────────────────────┘
               │                          │  (UNIQUE(rfq_id, mm_id, version);
               │                          │   one ACTIVE + one PENDING per (rfq,mm))
               │                          │
               ├──1:N── routing_decisions ─┴── 1:N ── routing_decision_legs
               │            (UNIQUE(intent_id, attempt); one LIVE per intent)
               │
               └──1:N── executions ──1:1── receipts ──1:N── receipt_verifications
                            (one UNRESOLVED and one CONFIRMED per intent;
                             mm_quote_id NULL = AMM-only)

users ──1:N── notifications
market_makers ──1:N── mm_api_keys
state_transitions — reference data driving the transition trigger
(append-only, no FKs) domain_events, audit_events, protocol_config
```

Cardinality notes that matter:

- `intents → rfq_sessions` is **1:1** (`UNIQUE(intent_id)`): one RFQ per intent.
- `quotes` is **N per (rfq, mm)** — versioned. At most **one `VALID`/`SELECTED`** and at most
  **one `RECEIVED`** at a time, enforced by two partial unique indexes (§3.2).
- `routing_decisions` is **N per intent** — append-only attempts. At most **one live**
  (`superseded_at IS NULL`) at a time (§3.3).
- `executions → quotes` is **at most 1:1** via a partial unique index on `mm_quote_id`
  **where `mm_quote_id IS NOT NULL`** (§3.1).
- `receipts → executions` is **1:1**; `receipt_verifications → receipts` is **N:1**.

## 3. The nine structural corrections

### 3.1 Execution uniqueness — why `UNIQUE(quote_id)` was insufficient

`UNIQUE(quote_id)` does **not** prevent multiple AMM-only executions, because an AMM-only plan has
`quote_id IS NULL`, and in SQL `NULL` never conflicts with `NULL`. Any number of AMM-only execution
rows could be inserted for one intent, and two of them could both reach `CONFIRMED` — two
settlements for one trade.

Four guarantees now exist, none of which depends on `NULL`:

| Guarantee                           | Mechanism                                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One unresolved execution per intent | `CREATE UNIQUE INDEX executions_one_unresolved_per_intent ON executions (intent_id) WHERE state IN ('BUILDING','AWAITING_MM_SIG','AWAITING_TRADER_SIG','SUBMITTED','UNKNOWN')` |
| One confirmed execution per intent  | `... WHERE state = 'CONFIRMED'`                                                                                                                                                |
| No retry while `UNKNOWN`            | `UNKNOWN` is **inside** the unresolved set, so a second row cannot be inserted; the transition trigger also forbids `UNKNOWN → BUILDING`                                       |
| Idempotent creation                 | `UNIQUE(idempotency_key)`; a retry re-reads the existing row instead of creating a second                                                                                      |

Validated by assertions 16, 17, 18 and 24 in the validator output. Negative controls 1 and 8 prove
the validator detects removal of the unresolved-index and the idempotency key.

**Why `UNKNOWN` is in the unresolved set.** While the chain outcome is unknown, a retry could
double-execute. Blocking the insert is the only safe behaviour; the reconciliation job must resolve
the row to `CONFIRMED` or `FAILED` before anything new can be built.

### 3.2 Quote revisions — versioned, immutable, explicitly superseded

The previous schema had `version integer NOT NULL DEFAULT 1` **and** `UNIQUE(rfq_id, mm_id)`, so
`version` could only ever be 1. An MM that wanted to improve its price had to either be refused or
have its row mutated in place — destroying the audit trail and making "which terms did we select?"
unanswerable.

Now:

| Property                    | Mechanism                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| Versioned history           | `UNIQUE(rfq_id, mm_id, version)`                                                                        |
| Explicit supersession       | `state = 'SUPERSEDED'` + `superseded_by → quotes(id)`                                                   |
| One active quote per MM/RFQ | `CREATE UNIQUE INDEX quotes_one_active_per_mm_rfq ... WHERE state IN ('VALID','SELECTED')`              |
| One in-flight revision      | `CREATE UNIQUE INDEX quotes_one_pending_per_mm_rfq ... WHERE state = 'RECEIVED'`                        |
| Concurrency-safe allocation | `SELECT ... FOR UPDATE` on `rfq_participants` (the natural per-`(rfq,mm)` mutex), then `MAX(version)+1` |
| Exact quote binding         | `routing_decision_legs.quote_id → quotes(id)`; `executions.mm_quote_id → quotes(id)`                    |
| Immutable terms             | `BEFORE UPDATE` trigger; only `state`, `superseded_by`, `rejection_code`, `verified_at` may change      |

**Two partial indexes, not one, and the reason matters.** A revision arrives as `RECEIVED` while
the previous quote is still `VALID`. A single index over
`('RECEIVED','VALID','SELECTED')` would reject the revision and make price improvement impossible.
Splitting the buckets allows exactly one `VALID` and one `RECEIVED` simultaneously, which is the
real invariant.

**Ordering constraint discovered during validation:** because a partial unique index is checked per
statement, the predecessor must leave the active set **before** the successor enters it:

```text
UPDATE quotes SET state='SUPERSEDED', superseded_by=<new> WHERE id=<old>;
UPDATE quotes SET state='VALID', verified_at=now()          WHERE id=<new>;
```

Both statements in one transaction. The reverse order fails with `23505`. This is recorded because
it is a real implementation constraint, not an implementation detail.

### 3.3 Routing decisions — append-only attempts

`UNIQUE(intent_id)` made re-routing impossible. `ADR-0008` §6 defines four freshness stages and a
bounded re-quote budget; a plan going stale at S3 and being rebuilt is a **normal outcome**. Under
the old constraint the second attempt would raise `23505` and strand the intent.

Now: `UNIQUE(intent_id, attempt)` + `CREATE UNIQUE INDEX routing_decisions_one_live ON
routing_decisions (intent_id) WHERE superseded_at IS NULL`.

**A design defect found while implementing this, disclosed rather than hidden:** the obvious
`superseded_by uuid REFERENCES routing_decisions(id)` self-FK is **unsatisfiable** in combination
with the live-index. To insert attempt _N+1_ the live slot must be free, so attempt _N_ must be
superseded first; but `superseded_by` points at attempt _N+1_, which does not exist yet. Every
ordering fails. The successor is therefore identified by `(intent_id, attempt + 1)` — unique, no
forward reference — and `superseded_at` alone frees the slot.

(`quotes` _can_ keep its `superseded_by` FK because there the successor is inserted **first** as
`RECEIVED`. The asymmetry is real and is documented in both places.)

### 3.4 State transitions — the enforcement `CHECK` cannot provide

**The previous claim was false.** `CHECK (state IN (...))` is a per-row predicate over the _new_
row. It cannot see `OLD.state`, so it constrains the **domain of values**, never the **edges**
between them. `SETTLED → BUILDING` passed every `CHECK` in the previous schema.

Three layers now enforce transitions:

1. **`state_transitions(entity, from_state, to_state)`** — the legal edges as **data**.
2. **`enforce_state_transition()` trigger** on `intents`, `quotes`, `executions` — raises
   `check_violation` on any edge absent from the table. Fires only when `state` actually changes,
   so non-state updates are unaffected.
3. **Grants** — direct `UPDATE` on the state column is revoked from the application role; writes go
   through `SECURITY DEFINER` transition functions.

Plus an **exhaustive test**: `db/state-machine.test.ts` enumerates every `(from, to)` pair for each
entity, including identity pairs and every terminal state, and asserts the trigger accepts exactly
the documented set and rejects the complement. The state space is small enough that there is no
sampling.

Edges deliberately **absent**, and why each absence is load-bearing:

| Absent edge                                  | Consequence                                            |
| -------------------------------------------- | ------------------------------------------------------ |
| `executions UNKNOWN → BUILDING`              | A retry after an unknown outcome is impossible         |
| `executions CONFIRMED → *`                   | A confirmed settlement cannot be rewritten             |
| `quotes SUPERSEDED / REJECTED / EXPIRED → *` | Terminal; a superseded price cannot be revived         |
| `intents SETTLED / CANCELLED / REJECTED → *` | Terminal                                               |
| `intents DRAFT → RFQ_OPEN`                   | The trader's signature must be verified before quoting |

The validator asserts the transition table has no self-edges and no outgoing edges from terminal
states (assertions 27 and 28). Negative control 2 and 7 prove removal of the trigger or addition of
the `UNKNOWN → BUILDING` edge is detected.

### 3.5 Receipt immutability — resolved with a separate table

The previous design put `verification_status`, `verification_json` and `verified_at` **on the
receipt row** and then declared `receipts` append-only with no `UPDATE` grant. Both cannot be true.

Resolved by splitting:

- `receipts` — written once at confirmation, never updated. Records what happened. Contains only
  data that is public on-chain.
- `receipt_verifications` — append-only and **grows**. `UNIQUE(receipt_id, seq)`. Latest state is
  `ORDER BY seq DESC LIMIT 1`; the full history is preserved.

Re-verification is a real requirement, not hypothetical: a receipt verified at slot _N_ against an
RPC later shown to have served stale data must be re-checkable without rewriting history.
Assertions 23 in the validator show seq 1 `VERIFIED` then seq 2 `FAILED` coexisting.

### 3.6 Retention — made executable by `intent_secrets`

The stated policy was "purge the ciphertext after 90 days, keep the commitment and audit history".
Against a single `trading_intents` table this was **impossible**:

- `ciphertext` was `NOT NULL` — cannot be nulled without a schema change;
- `DELETE`ing the row destroys `commitment`, which `receipts.intent_commitment` and the on-chain
  memo refer to;
- `intents.id` is an FK target for `rfq_sessions`, `routing_decisions`, `executions`.

The separable table makes it one statement:

```sql
DELETE FROM intent_secrets
 WHERE intent_id IN (SELECT id FROM intents
                      WHERE terminal_at IS NOT NULL
                        AND terminal_at < now() - interval '90 days');
```

The intent row, its commitment, its state, and every receipt survive. Validator assertion 25 proves
the delete succeeds while the FK graph stays intact, and negative control 6 proves that making the
mirrors `NOT NULL` again breaks the purge assertion.

**Trade-off, disclosed:** the plaintext mirrors (`outcome`, `side`, `expires_at`) are now nullable
and paired with `mirrors_purged_at`, guarded by
`CHECK (mirrors_purged_at IS NOT NULL OR (outcome IS NOT NULL AND ...))`. This keeps the invariant
("mirrors present unless explicitly purged") while making the purge possible. After purge the row
no longer describes its own direction — accepted deliberately.

### 3.7 Sensitive artifacts — corrected classification

The previous package said `unsigned_tx_b64` was INTERNAL "because it contains public transaction
data", and that `candidates_json` "NEVER contains confidential fields". **Both are false.**

- `unsigned_tx_b64` is a **complete, unsigned settlement message** containing every transfer
  amount, derived **before** the trader or MM signs. A transaction is public _after broadcast_; an
  unsigned message is a pre-settlement artifact.
- `candidates_json` carries each candidate's `in_amount_raw`/`out_amount_raw`. Combined with the
  mandatory baseline and the winner, it reconstructs the trader's size and floor.

Corrected handling:

| Column                                    | Class                                                           | Retention                                         |
| ----------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------- |
| `executions.plan_json`                    | CONFIDENTIAL pre-settlement → PUBLIC-ON-CHAIN after `CONFIRMED` | Permanent if confirmed; 90 d otherwise            |
| `executions.unsigned_tx_b64`              | CONFIDENTIAL pre-settlement → PUBLIC-ON-CHAIN after `CONFIRMED` | 90 d after terminal, then nulled (`tx_purged_at`) |
| `executions.error_detail`                 | CONFIDENTIAL (may contain amounts)                              | 30 d, then nulled (`error_purged_at`)             |
| `routing_decisions.candidates_json`       | CONFIDENTIAL                                                    | 1 y, then emptied                                 |
| `routing_decisions.chosen_plan_json`      | CONFIDENTIAL → PUBLIC-ON-CHAIN                                  | Permanent                                         |
| `rfq_sessions.amm_quote_json`             | CONFIDENTIAL                                                    | 1 y                                               |
| `quotes.in_amount_raw` / `out_amount_raw` | CONFIDENTIAL                                                    | 1 y                                               |

Each purge target is nullable **and** paired with an explicit `*_purged_at` column, so an audit can
distinguish "purged" from "never written". Assertions 26 verify this pairing.

Full per-field classification (readers, encryption, disclosure point, deletion) is in `ADR-0006`
§3. These columns are **plaintext at rest**; encrypting them is OQ-8, not an assumption.

### 3.8 `capacity_raw` — removed, because it had no meaning

`capacity_raw bigint NOT NULL DEFAULT 0` had no defined unit, no denomination and no scope. Three
incompatible readings were possible (total notional / per-market / per-quote) and none was written
down. A constraint with an ambiguous meaning invites a false safety claim.

Replaced by `max_quote_in_raw` / `min_quote_in_raw`, explicitly scoped: the largest and smallest
**single-quote input amount**, in the **input token's base units**, used only to bound RFQ fan-out
and reject oversized quotes before signature verification. It is a **self-declared commercial
limit, not a solvency guarantee.**

**Inventory is not modelled here and cannot be.** Whether the MM holds the tokens is verified
on-chain at plan time (`MM_INVENTORY_UNVERIFIED`). A database column can never establish it.

**Known gap, disclosed:** nothing prevents an MM from over-committing across several _concurrent_
RFQs, because inventory is checked only when a plan is built. Concurrent-exposure accounting is
**not implemented in v1** (tracked in `02_TECHNICAL_DEBT.md`). The per-RFQ limit does not close it.

### 3.9 Positive amounts, versions and expiry

**Positive amounts** (previously mostly `>= 0`): `quotes.in_amount_raw > 0`, `out_amount_raw > 0`,
`max_in_raw > 0`, `price_num > 0`, `price_den > 0`; `routing_decisions.objective_value_raw > 0`,
`amm_baseline_out_raw > 0`; `routing_decision_legs.*_raw > 0`; `rfq_sessions.amm_baseline_out_raw >
0`; `receipts.amm_*_raw > 0` when present. A zero-output leg — which cannot execute and which
degenerates the composed `min_out` arithmetic in `ADR-0004` §6 — is now unrepresentable.

**Versions:** `quotes.version >= 1`, `routing_decisions.attempt >= 1`,
`intent_secrets.key_version >= 1`, `receipts.schema_version >= 1`,
`receipt_verifications.seq >= 1`. Monotonicity is enforced by the allocation procedure and detected
by the unique constraints — **not** by a `CHECK`, which cannot see other rows.

**Expiry — the constraint that cannot exist.** `CHECK` cannot reference `now()`; it is not
immutable and Postgres rejects it. Every `expires_at` is therefore compared only to a **column**
(`quotes.expires_at > quotes.received_at`, `rfq_sessions.closes_at > opened_at`,
`auth_nonces.expires_at > issued_at`). Freshness is a **query predicate** re-evaluated by the
router at all four stages (`ADR-0008` §6). A database constraint could only answer "was it valid
when written?", which is the weakest of the four questions.

## 4. Additional schema additions and why

| Change                                                                   | Why                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`intents` + `intent_secrets` split** (was `trading_intents`)           | Makes the retention policy executable (§3.6)                                                                                                                                                                                                                   |
| **`market_state_snapshots` added**                                       | The baseline's _inputs_ (reserves, `last_accrual_ts`, `l_eff`, slot) had nowhere to live. Quoting from a mutable cache is the defect behind F-05. Immutable, slot-addressed, FK'd from `rfq_sessions`. **Does not make exact quoting possible** — that is OQ-1 |
| **`state_transitions` + 3 triggers added**                               | The only mechanism that can enforce transition legality (§3.4)                                                                                                                                                                                                 |
| **`receipt_verifications` added**                                        | Resolves append-only vs mutable verification (§3.5)                                                                                                                                                                                                            |
| **`routing_decision_legs` added**                                        | Binds exact `quote_id`s and per-leg amounts relationally; `chosen_plan_json` cannot be a foreign key. Also enforces **at most one AMM leg per decision** via a partial unique index                                                                            |
| **`quotes.superseded_by` self-FK added**                                 | Explicit supersession chain (§3.2)                                                                                                                                                                                                                             |
| **`executions.mm_quote_id`** (was `quote_id`)                            | Names what it is: the MM quote. `NULL` for AMM-only, which is precisely why `UNIQUE` on it needed a partial index                                                                                                                                              |
| **`executions.idempotency_key` added**                                   | Makes creation idempotent at the database level (§3.1)                                                                                                                                                                                                         |
| **`receipts.amm_baseline_evidence` added (nullable)**                    | The upgrade path for OQ-7 is a data change, not a migration. **NULL in v1** — the baseline is not independently verifiable until it is populated and its hash committed in the memo                                                                            |
| **`intents.commitment_salt` (in `intent_secrets`)**                      | The unsalted commitment was an offline oracle over the exact values the ciphertext protects (`ADR-0006` §7.2)                                                                                                                                                  |
| **`market_makers.capacity_raw` → `max_quote_in_raw`/`min_quote_in_raw`** | §3.8                                                                                                                                                                                                                                                           |

## 5. Migration strategy

| Aspect              | Decision                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool                | Drizzle Kit generates SQL; each migration reviewed and committed                                                                                                                |
| Direction           | **Forward-only in production.** Every change additive first: expand → migrate → contract                                                                                        |
| Destructive changes | A column drop requires a **two-release** deprecation cycle                                                                                                                      |
| CI                  | `node scripts/validate-schema.mjs` + `node scripts/validate-schema.negtest.mjs` against throwaway PGlite before any deploy. Real-Postgres CI blocked on TD-1                    |
| Seed/reference data | `state_transitions` rows only (structural reference data, not fake business data). No mock markets, no demo MM, no fake balances — forbidden by `06_PRODUCT_REQUIREMENTS.md` §9 |
| Rollback            | Not supported for schema. Fix forward. Backups are PITR (managed Postgres)                                                                                                      |

**`trading_intents` → `intents` + `intent_secrets` is a breaking change.** No production data
exists (P2 is unimplemented), so it is a rewrite of the baseline migration, not a data migration.
This is stated explicitly so it cannot be mistaken for a safe in-place alteration.

**Gap to acknowledge:** the DDL is a _design document_, not a migration file. Producing
`drizzle/0000_init.sql` is the implementation step that P2 approval unblocks. **It has not been
written.**

## 6. Resolved from the previous package's open questions

| Previous question                                           | Resolution                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1: `quotes` revisions — drop `version` or relax the index? | **Resolved: versioned** (§3.2). Both options in the old question were wrong: dropping `version` forces an RFQ restart on every price move; a single relaxed index makes a revision impossible because the old quote is still `VALID`. Two partial indexes solve it |
| Q2: `unsigned_tx_b64 NOT NULL` — acceptable to store?       | **Resolved: nullable, purged 90 d after terminal** (§3.7). The premise ("public data only") was wrong                                                                                                                                                              |
| Q3: `trading_intents.expires_at` plaintext acceptable?      | **Resolved: yes, and now purged** with the other mirrors (§3.6)                                                                                                                                                                                                    |
| Q4: retention window 90 days?                               | **Resolved: 90 d for intent secrets/mirrors, 1 y for RFQ/quote/routing, permanent for receipts.** Executable via `intent_secrets` (§3.6)                                                                                                                           |

## 7. Open questions for the reviewer

| ID        | Question                                                                                                                         | Evidence needed to close                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **P2-Q1** | Is 90 d (intent secrets) / 1 y (RFQ, quotes, routing) the right split, or should all pre-settlement data share one window?       | A retention requirement from the product/compliance side; currently chosen for the dispute window with no external source |
| **P2-Q2** | Should `amm_quote_json`, `quotes.*_raw`, `candidates_json` and `plan_json` be encrypted at rest pre-settlement (OQ-8)?           | A decision + measurement of the read-path cost; mechanically the same AEAD envelope as `intent_secrets`                   |
| **P2-Q3** | Does the transition trigger hold under real concurrency (two sessions racing the same row)?                                      | A real-Postgres test with two connections. **Not testable on PGlite** (single connection) — blocked on TD-1               |
| **P2-Q4** | Is `FOR UPDATE` on `rfq_participants` the right mutex for quote version allocation, or should a dedicated advisory lock be used? | A concurrency benchmark; advisory locks avoid widening the participant row's lock footprint                               |
| **P2-Q5** | Should `receipts.amm_baseline_evidence` be populated in v1 (closing OQ-7) or deferred?                                           | Depends on OQ-1 (exact quote primitive) — the evidence cannot be produced without it                                      |
| **P2-Q6** | Concurrent MM inventory exposure across simultaneous RFQs — in scope for v1?                                                     | Currently **out of scope** and disclosed. Requires an inventory-reservation design                                        |

## 8. Approval requested

- [ ] §3.1 execution uniqueness (four guarantees, none depending on `NULL`)
- [ ] §3.2 quote versioning (two partial indexes, explicit `SUPERSEDED`, per-statement ordering)
- [ ] §3.3 routing attempts (`UNIQUE(intent_id, attempt)`, no `superseded_by` self-FK, and the
      reason it is unsatisfiable)
- [ ] §3.4 transition enforcement (trigger + data table + exhaustive test; **the `CHECK` claim is
      withdrawn**)
- [ ] §3.5 `receipt_verifications` as a separate append-only table
- [ ] §3.6 `intent_secrets` split and the nullable-mirror trade-off
- [ ] §3.7 corrected sensitive-artifact classification and the `*_purged_at` pairing
- [ ] §3.8 `capacity_raw` removal and the disclosed concurrent-exposure gap
- [ ] §3.9 positive-amount constraints and the expiry-is-not-a-constraint position
- [ ] §5 the breaking `trading_intents` → `intents` + `intent_secrets` rewrite (no production data)
- [ ] §7 P2-Q1…P2-Q6 acknowledged as open, not silently decided
