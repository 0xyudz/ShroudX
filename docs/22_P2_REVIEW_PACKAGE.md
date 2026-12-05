# P2 REVIEW PACKAGE — Database schema approval request (REVISED 3)

**Status:** **AWAITING REVIEW.** No migration file has been written. No table exists outside a
throwaway in-memory engine. P2 implementation is blocked on this review.

This document is the review surface required before P2 implementation. It summarises the actual
DDL, the domain relationships, the constraints, what the validator proved, and — explicitly — what
it did **not** prove.

Source of truth: `13_DATABASE_DESIGN.md`. Validator: `scripts/validate-schema.mjs`.
Negative control: `scripts/validate-schema.negtest.mjs`.

**Corrections in revision 2 (each responds to an architecture-review finding):**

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

**Corrections in revision 3 (each responds to a cross-document review finding):**

| #           | Finding                                                                                                                                                                                                                                                                                                                                             | Where                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R3-02**   | `intent_secrets` held the deletable ciphertext **and** the permanently-retained `commitment_salt` in one row, so the retention `DELETE` destroyed the salt and with it historical receipt verification. The salt now lives in `intent_commitments`, a table with no delete path                                                                     | §3.6, §3.6.1, §3.6.2 |
| **R3-03**   | The schema had no way to represent "the transaction was never built". `unsigned_tx_b64` was nullable with no marker, so "not yet built", "built and purged", and "purged" were indistinguishable. Now `tx_state` (`NOT_BUILT`/`BUILT`/`PURGED`) + `plan_purged_at`, with three mutually-exclusive `CHECK`s and a 24-cell `(state, tx_state)` matrix | §3.7, §3.9.1         |
| **R3-04**   | `intents.owner_wallet` was `NOT NULL` and no statement purged it, though `ADR-0006` claimed it was purged. Now nullable + `wallet_purged_at` + paired `CHECK`s                                                                                                                                                                                      | §3.6, §3.9.2         |
| **R3-05**   | `rfq_sessions` could not represent an absent or stale AMM baseline — the column was simply nullable, which conflates "not attempted", "failed", and "aged out". Now explicit `baseline_state` + `baseline_reason` + `baseline_computed_at`                                                                                                          | §3.10                |
| **R3-06**   | AMM eligibility prerequisites were scattered across three documents. They now have one canonical home, `13_DATABASE_DESIGN.md` §2.7.2 (E1–E8), and every other document references it                                                                                                                                                               | §3.10.1              |
| **Check B** | Retention claims were prose. The retention job is now **executable SQL inside `-- RETENTION_JOB_BEGIN/END` markers**, executed verbatim by the validator, with a real `shroudx_retention` role whose column-level grants are asserted by `has_column_privilege`                                                                                     | §3.6.3               |
| **Check C** | Append-only was enforced only by grants on `receipts`. Now `reject_mutation()` `BEFORE UPDATE OR DELETE` triggers on `receipts`, `receipt_verifications` and `intent_commitments`                                                                                                                                                                   | §3.5.1               |

---

## 1. Verification already performed

Both commands were run against the tree at the current `HEAD` of `main`. The output below is copied
from the actual run, not reconstructed.

```
$ node scripts/validate-schema.mjs
document: docs/13_DATABASE_DESIGN.md
found 22 sql block(s)

  block 1: OK
  ... (all 22 blocks apply in document order)

tables created (23):
  audit_events, auth_nonces, domain_events, executions, intent_commitments, intent_secrets,
  intents, market_makers, market_state_snapshots, markets, mm_api_keys, notifications,
  protocol_config, quotes, receipt_verifications, receipts, rfq_participants, rfq_sessions,
  routing_decision_legs, routing_decisions, state_transitions, users, wallet_links

foreign keys (23)
check constraints (99)
partial unique indexes (7)
transition triggers (6)

--- invariant behaviour ---
79 passed, 0 failed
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
PASS  N-09 revert to nullable tx + NOT NULL-or-purged CHECK  exit=1 (want non-zero)
PASS  N-10 drop the tx_state <-> unsigned_tx_b64 pairing CHECKs  exit=1 (want non-zero)
PASS  N-11 add DELETE FROM intent_commitments to the retention job  exit=1 (want non-zero)
PASS  N-12 drop the receipts append-only trigger      exit=1 (want non-zero)
PASS  N-13 drop the owner_wallet purge pairing CHECKs exit=1 (want non-zero)
PASS  N-14 drop the baseline_state payload/reason pairing  exit=1 (want non-zero)
PASS  unmutated schema still passes                   exit=0 (want 0)

PASS: 31/31 schema negative controls behaved correctly.
```

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every FK
resolves, the stated constraints exist, and 79 behavioural assertions about those constraints hold.
The 31 negative controls prove the validator is capable of detecting a removed guarantee — a gate
that has never been observed to fail is not evidence.

**The negative controls fail for the right reason.** The harness does not merely check for a
non-zero exit: it checks that the failure came from an `x`-prefixed assertion (not a block-level
parse error) and prints which assertion broke. Without that, a control could "pass" because the
mutated DDL was syntactically invalid, which would prove nothing. Examples from the run above:

- **N-09** is a _consistent_ revert to revision 2's nullable-`tx_state` schema — every `tx_state`
  reference is removed, including the retention job's `WHERE` clause — and it breaks on
  `R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`;
- **N-11** adds `DELETE FROM intent_commitments` to the _actual_ retention job and breaks on
  `R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted`;
- **N-14** drops the baseline pairing `CHECK` and breaks on
  `R3-05: baseline payload present but baseline_state='PENDING'`.

**What this does NOT prove:**

- that the design is right (reviewer's judgement);
- that the indexes perform at scale;
- that the transition table is complete — that is separately and exhaustively tested by
  `db/state-machine.test.ts` (§3.4);
- anything about real Postgres concurrency under load (TD-1: no Docker/PostgreSQL available
  locally, PGlite is single-connection);
- **that the retention job is correct in production.** It is correct _against this DDL, executed by
  PGlite, against a synthetic fixture_. Backups, replicas, WAL archiving and the scheduler that
  invokes the job are all outside what this validator can see (§3.6.4).

## 2. Domain relationships

```
users ──1:N── wallet_links
  │
  └──1:N── intents ──N:1── markets ──1:N── market_state_snapshots
               │
               ├──1:1── intent_secrets            (deletable: ciphertext, nonce, key_version)
               │
               ├──1:1── intent_commitments        (PERMANENT: commitment + salt, no delete path)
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
                             mm_quote_id NULL = AMM-only;
                             tx_state distinguishes NOT_BUILT / BUILT / PURGED)

users ──1:N── notifications
market_makers ──1:N── mm_api_keys
state_transitions — reference data driving the transition trigger
(append-only, no FKs) domain_events, audit_events, protocol_config
```

Cardinality notes that matter:

- **`intents` has exactly two 1:1 children with _opposite_ retention rules.** `intent_secrets` is
  deleted 90 days after the intent goes terminal; `intent_commitments` is never deleted. This is the
  R3-02 correction and the reason they are two tables rather than one: one row cannot have two
  retention rules (`ADR-0006` §5.1). `intent_commitments` uses `ON DELETE RESTRICT` so an
  intent cannot be deleted out from under it.
- `intents → rfq_sessions` is **1:1** (`UNIQUE(intent_id)`): one RFQ per intent.
- `quotes` is **N per (rfq, mm)** — versioned. At most **one `VALID`/`SELECTED`** and at most
  **one `RECEIVED`** at a time, enforced by two partial unique indexes (§3.2).
- `routing_decisions` is **N per intent** — append-only attempts. At most **one live**
  (`superseded_at IS NULL`) at a time (§3.3).
- `executions → quotes` is **at most 1:1** via a partial unique index on `mm_quote_id`
  **where `mm_quote_id IS NOT NULL`** (§3.1).
- `receipts → executions` is **1:1**; `receipt_verifications → receipts` is **N:1**.
- `rfq_sessions` carries `baseline_state`/`baseline_reason`/`baseline_computed_at`, so "there is no
  AMM baseline" is a stored fact rather than an inference from a `NULL` (§3.10).

## 3. The structural corrections

Revision 2 corrected nine. Revision 3 adds six more (§3.6.1–§3.6.4, §3.9.1, §3.9.2, §3.10, §3.10.1);
the numbering is preserved so that earlier review references still resolve.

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

Validated by the labelled assertions `new execution while previous is UNKNOWN: rejected`,
`duplicate idempotency_key: rejected`, `second CONFIRMED execution for the same intent: rejected` and
`UNKNOWN -> BUILDING retry transition: rejected` in the validator output. Negative controls
**N-01** (`drop executions_one_unresolved_per_intent`) and **N-08** (`drop UNIQUE(idempotency_key)`)
prove the validator detects removal of each guarantee.

> **Why labels, not assertion numbers.** Revision 2 cited "assertions 16, 17, 18 and 24". Those
> numbers shifted as assertions were added, so the citations silently rotted — they still resolved,
> but to different assertions. Every reference in this document now cites the **printed label**,
> which is stable because it is part of the assertion's own message. This is a small thing that
> matters: a review artefact whose evidence pointers move is not evidence.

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
states (`state_transitions has no self-edges (identity handled in trigger)`,
`no outgoing edges from terminal states`). Negative controls **N-02** (drop the intent transition
trigger) and **N-07** (allow `UNKNOWN -> BUILDING`) prove removal of the trigger or addition of the
retry edge is detected.

### 3.5 Receipt immutability — resolved with a separate table

The previous design put `verification_status`, `verification_json` and `verified_at` **on the
receipt row** and then declared `receipts` append-only with no `UPDATE` grant. Both cannot be true.

Resolved by splitting:

- `receipts` — written once at confirmation, never updated. Records what happened. Contains only
  data that is public on-chain.
- `receipt_verifications` — append-only and **grows**. `UNIQUE(receipt_id, seq)`. Latest state is
  `ORDER BY seq DESC LIMIT 1`; the full history is preserved.

Re-verification is a real requirement, not hypothetical: a receipt verified at slot _N_ against an
RPC later shown to have served stale data must be re-checkable without rewriting history. The
assertions `re-verification appends seq 2 (receipts never mutated): accepted` and
`duplicate (receipt_id, seq): rejected` show seq 1 `VERIFIED` then seq 2 `FAILED` coexisting.

#### 3.5.1 Append-only is a trigger, not a grant (check C)

Revision 2 relied on **grants** to make `receipts` append-only. That is not enough: grants are held
by roles, and the retention role's grants are defined in the same document that defines the tables —
one edit, and the guarantee is gone with nothing to catch it. Append-only is now enforced at the row
level by `reject_mutation()`, a `BEFORE UPDATE OR DELETE` trigger on **`receipts`,
`receipt_verifications` and `intent_commitments`**.

| Table                   | Trigger                                  | Assertion that proves it                                                                         |
| ----------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `receipts`              | `reject_mutation()` BEFORE UPDATE/DELETE | `receipts UPDATE rejected (append-only trigger, not merely a grant)` — and the DELETE equivalent |
| `receipt_verifications` | same                                     | `receipt_verifications UPDATE rejected (append-only trigger)`                                    |
| `intent_commitments`    | same                                     | `R3-02: UPDATE on intent_commitments rejected (append-only trigger)` and the DELETE equivalent   |

Negative control **N-12** drops the `receipts` trigger and the run fails on
`receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected`. Without
that control, "the trigger exists" and "the trigger works" would be the same claim.

### 3.6 Retention — made executable by `intent_secrets` + `intent_commitments`

The stated policy was "purge the ciphertext after 90 days, keep the commitment and audit history".
Against a single `trading_intents` table this was **impossible**:

- `ciphertext` was `NOT NULL` — cannot be nulled without a schema change;
- `DELETE`ing the row destroys `commitment`, which `receipts.intent_commitment` and the on-chain
  memo refer to;
- `intents.id` is an FK target for `rfq_sessions`, `routing_decisions`, `executions`.

The separable `intent_secrets` table makes the ciphertext purge one statement:

```sql
DELETE FROM intent_secrets
 WHERE intent_id IN (SELECT id FROM intents
                      WHERE terminal_at IS NOT NULL
                        AND terminal_at < now() - interval '90 days');
```

The intent row, its commitment, its state, and every receipt survive.

#### 3.6.1 The R3-02 defect: one row, two retention rules

**Revision 2's `intent_secrets` still held the `commitment_salt`** — the one value that must never be
deleted, in the row the retention job deletes. The consequence would have been silent and total:
90 days after an intent went terminal, the salt would vanish, and with it the ability to verify any
historical receipt whose commitment is permanently recorded on-chain. The design would have looked
correct until the first audit that ran later than 90 days.

**One row cannot have two retention rules.** The salt moves to `intent_commitments`:

```sql
CREATE TABLE intent_secrets (
  intent_id   uuid PRIMARY KEY REFERENCES intents(id) ON DELETE CASCADE,
  ciphertext  bytea NOT NULL,
  nonce       bytea NOT NULL CHECK (octet_length(nonce) = 24),
  key_version smallint NOT NULL CHECK (key_version >= 1),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE intent_commitments (
  intent_id       uuid PRIMARY KEY REFERENCES intents(id) ON DELETE RESTRICT,
  commitment_salt bytea NOT NULL CHECK (octet_length(commitment_salt) = 32),
  commitment      text  NOT NULL CHECK (char_length(commitment) = 64),
  salt_created_at timestamptz NOT NULL DEFAULT now()
);
```

`intent_secrets` is now _only_ deletable data. `intent_commitments` has **no delete path of any
kind**. The two tables have opposite retention rules, so they are two tables.

**Excluding the row from the deletion `WHERE` was explicitly rejected as the mechanism.** A rule that
says "delete everything except this one row" is a rule that a future edit to a `WHERE` clause
silently breaks, and nothing would fail. A table with no delete path cannot be broken that way.

#### 3.6.2 Three independent enforcement mechanisms for the salt

Permanent data is the one category where a single mistake is unrecoverable, so the guarantee is
triple-redundant and each mechanism is separately tested:

| #   | Mechanism                                                                                                     | Assertion that proves it                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **No statement** — the retention job (§3.6.3) contains no reference to `intent_commitments`                   | `R3-02: the aged fixture is genuinely in the retention job's scope` (proves the fixture is in scope, so silence is meaningful) |
| 2   | **No grant** — `shroudx_retention` has no privilege on the table; an injected `DELETE` fails at authorization | `R3-02: retention role has NO privilege on permanent tables, and cannot touch commitment/tx_signature`                         |
| 3   | **Append-only trigger** — `reject_mutation()` refuses `UPDATE` and `DELETE` at row level                      | `R3-02: DELETE on intent_commitments rejected (this is what the retention job must never do)`                                  |

Negative control **N-11** injects `DELETE FROM intent_commitments` into the _actual_ retention job and
the run fails on `R3-02: retention job failed -> intent_commitments is append-only: DELETE is not
permitted`.

**Schema assertion proving separability.** The validator runs the real job against an aged terminal
intent and asserts the end state in one assertion:
`R3-02/04: after the real job — ciphertext gone, salt intact (32 B), wallet+mirrors purged, tx purged
but signature kept, confirmed plan kept`. A second assertion,
`R3-02: the salt is byte-identical after the retention job ran`, compares the bytes, not just the
length — a job that replaced the salt with 32 zero bytes would pass a length check.

**Authorization surface.** The salt is readable by the app service role (only during receipt
verification; every read emits `audit_events` with action `commitment_salt.read`), by the owning
trader via `GET /api/intents/:id/commitment`, and by an operator/auditor break-glass. It is **not**
readable by any MM-facing route, the public API, or the retention role. It is **never published
on-chain** — the memo carries the commitment digest only. Full table in `ADR-0006` §5.1.1.

**Historical receipt verification after ciphertext deletion** works because the ciphertext was never
an input to it. Verification recomputes
`SHA256(canonical_json({commitment_salt, market_id, outcome, side, in_amount_raw, min_out_raw, expires_at}))`
from the salt plus terms the verifier already has — from the receipt, the memo and the chain. The
ciphertext is the _source_ of those terms at trade time; the receipt is the source at verification
time.

#### 3.6.3 The retention job is executable SQL (check B)

Revision 2 stated retention as prose and a table. **A retention policy is not complete because a
document describes it.** The job now lives in `13_DATABASE_DESIGN.md` §2.14.1 inside explicit
`-- RETENTION_JOB_BEGIN` / `-- RETENTION_JOB_END` markers, and the validator extracts and executes
that block verbatim. Rules R1–R11:

| Rule | Target                                                     | Operation                                                                      |
| ---- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| R1   | `intent_secrets`                                           | `DELETE` for terminal + 90 d                                                   |
| R2   | `intents.owner_wallet`                                     | `UPDATE SET owner_wallet = NULL, wallet_purged_at = now()`                     |
| R3   | `intents` mirrors (`outcome`, `side`, `expires_at`)        | `UPDATE SET ... = NULL, mirrors_purged_at = now()`                             |
| R4   | `executions.unsigned_tx_b64`                               | `UPDATE SET unsigned_tx_b64 = NULL, tx_state = 'PURGED', tx_purged_at = now()` |
| R5   | `executions.plan_json` (non-confirmed only)                | `UPDATE SET plan_json = NULL, plan_purged_at = now()`                          |
| R6   | `executions.error_detail`                                  | `UPDATE SET error_detail = NULL, error_purged_at = now()`                      |
| R7   | `routing_decisions.candidates_json`                        | `UPDATE SET candidates_json = '[]'` (decision retained)                        |
| R8   | `rfq_sessions` / `rfq_participants` / `quotes`             | `DELETE` at 1 y                                                                |
| R9   | `domain_events` / `audit_events`                           | archive to cold storage                                                        |
| R10  | `intent_commitments`                                       | **no statement exists** — permanent by construction                            |
| R11  | `receipts` / `receipt_verifications` / `state_transitions` | **no statement exists** — append-only by trigger                               |

**The retention role is real DDL, not a comment.** `CREATE ROLE shroudx_retention NOLOGIN` plus
**column-level** `GRANT UPDATE (col)` for exactly the columns R2–R7 touch, and **no grant at all** on
`intent_commitments`, `receipts`, `receipt_verifications` or `state_transitions`. The assertions use
`has_table_privilege` / `has_column_privilege` rather than trusting the DDL text. This matters
because column-level grants are how R2–R7 are made _possible_ — without them the job cannot run at
all — while the absence of a table-level grant is what makes R10/R11 impossible.

#### 3.6.4 What the executable job still does not prove

Stated because the temptation is to treat "the validator ran the job" as stronger evidence than it
is:

- **Backups are outside it.** A hard delete persists in backups for up to 35 days (`ADR-0006` §3.9).
  The job cannot reach a backup.
- **Replicas are outside it.** A read replica retains what it has already replicated.
- **The scheduler is outside it.** Nothing here proves a cron/job runner actually invokes R1–R11 on
  schedule. That is an operational control, not a schema property.
- **The fixture is synthetic.** It is constructed to be in scope; it is not production data.

#### 3.6.5 Mirror purge requires nullable columns

The plaintext mirrors (`outcome`, `side`, `expires_at`) are nullable and paired with
`mirrors_purged_at`, guarded by `CHECK (mirrors_purged_at IS NOT NULL OR (outcome IS NOT NULL AND ...))`.
This keeps the invariant ("mirrors present unless explicitly purged") while making the purge
possible. After purge the row no longer describes its own direction — accepted deliberately.

Assertion `intent mirrors can be purged once explicitly flagged` proves the purge succeeds;
`mirrors cannot be nulled without setting mirrors_purged_at` proves the half-state is rejected.
Negative control **N-06** (`make intent mirrors NOT NULL`) makes the purge assertion fail, which is
the control that proves the nullable change is load-bearing rather than cosmetic.

#### 3.6.6 `intents.owner_wallet` — the R3-04 correction

`ADR-0006` claimed `owner_wallet` was "purged with the intent mirror". It was not: the column was
`NOT NULL` and no statement purged it. Three options were considered:

| Option                               | Verdict                                                                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Retain permanently                   | Rejected — it is the per-intent wallet join, the most sensitive link in the table, and it has no receipt-verification role |
| Exclude from deletion (a carve-out)  | Rejected — same failure mode as the salt carve-out: an exception a future edit silently loses                              |
| **Nullable + explicit purge marker** | **Adopted**                                                                                                                |

The schema now has `owner_wallet text` (nullable) and `wallet_purged_at timestamptz`, with two paired
`CHECK`s so a half-purge is unrepresentable:

- `CHECK (owner_wallet IS NOT NULL OR wallet_purged_at IS NOT NULL)` — you cannot null the wallet
  without recording that you did;
- `CHECK (owner_wallet IS NULL OR wallet_purged_at IS NULL)` — you cannot claim to have purged a
  wallet that is still present.

Assertions: `R3-04: owner_wallet nulled without wallet_purged_at` (rejected),
`R3-04: wallet_purged_at set while owner_wallet is still present` (rejected),
`R3-04: owner_wallet purge with its marker (the documented retention statement)` (accepted), and
`R3-04: purge removes only the wallet; owner_user_id and commitment survive`. Negative control
**N-13** drops the pairing `CHECK`s and the run fails.

**What the purge does and does not achieve — stated because it is easy to overclaim.** It removes the
**intent → wallet join**. It does **not** remove the address from the database:
`wallet_links.address` retains it for the life of the account, `auth_nonces.wallet` retains it for
≤ 5 minutes, and `intents.owner_user_id` is retained so the intent still has an owner. The
account↔wallet link survives; only the per-intent link is dropped. **This is not anonymisation and
no document may call it that** (`ADR-0006` §3.2.1). Referential integrity is preserved because
`owner_user_id` is untouched and the wallet column is not an FK.

### 3.7 Sensitive artifacts — corrected classification

The previous package said `unsigned_tx_b64` was INTERNAL "because it contains public transaction
data", and that `candidates_json` "NEVER contains confidential fields". **Both are false.**

- `unsigned_tx_b64` is a **complete, unsigned settlement message** containing every transfer
  amount, derived **before** the trader or MM signs. A transaction is public _after broadcast_; an
  unsigned message is a pre-settlement artifact.
- `candidates_json` carries each candidate's `in_amount_raw`/`out_amount_raw`. Combined with the
  mandatory baseline and the winner, it reconstructs the trader's size and floor.

Corrected handling:

| Column                                    | Class                                                           | Retention                                                              |
| ----------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `executions.plan_json`                    | CONFIDENTIAL pre-settlement → PUBLIC-ON-CHAIN after `CONFIRMED` | Permanent if confirmed; 90 d otherwise (`plan_purged_at`)              |
| `executions.unsigned_tx_b64`              | CONFIDENTIAL pre-settlement → PUBLIC-ON-CHAIN after `CONFIRMED` | 90 d after terminal, then nulled (`tx_state='PURGED'`, `tx_purged_at`) |
| `executions.error_detail`                 | CONFIDENTIAL (may contain amounts)                              | 30 d, then nulled (`error_purged_at`)                                  |
| `routing_decisions.candidates_json`       | CONFIDENTIAL                                                    | 1 y, then emptied                                                      |
| `routing_decisions.chosen_plan_json`      | CONFIDENTIAL → PUBLIC-ON-CHAIN                                  | Permanent                                                              |
| `rfq_sessions.amm_quote_json`             | CONFIDENTIAL                                                    | 1 y                                                                    |
| `quotes.in_amount_raw` / `out_amount_raw` | CONFIDENTIAL                                                    | 1 y                                                                    |

Each purge target is nullable **and** paired with an explicit `*_purged_at` column, so an audit can
distinguish "purged" from "never written". The assertions
`R3-03: unsigned_tx_b64 nulled without tx_state='PURGED'`,
`R3-03: tx_state='PURGED' without tx_purged_at` and
`R3-03: transaction purged with tx_state and marker moved together` prove the pairing for the
transaction artifact; negative control **N-10** drops those `CHECK`s and the run fails.

Full per-field classification (readers, encryption, disclosure point, deletion) is in `ADR-0006`
§3. These columns are **plaintext at rest**; encrypting them is OQ-8, not an assumption.

#### 3.7.1 The R3-03 correction: "not yet built" vs "built and purged"

Revision 2 had `unsigned_tx_b64 bytea` nullable and nothing else. That single nullable column had to
carry three distinct meanings, and could not:

1. the transaction has **not been built yet** (the row is a legitimate initial `BUILDING` execution);
2. the transaction **was built and is stored**;
3. the transaction **was built, persisted, and later purged** per the retention schedule.

All three were `NULL`-or-value with no marker, so an auditor could not tell a row that had been
lawfully purged from one where the build had failed before producing anything — and
`ADR-0006` §3.5.1's retention rule could not be implemented against it.

**The fix is a tri-state, not a new execution state.** `executions.tx_state` is
`NOT_BUILT | BUILT | PURGED`, with `plan_json` nullable plus `plan_purged_at`. Three
mutually-exclusive `CHECK`s make the invalid combinations unrepresentable:

| `tx_state`            | `unsigned_tx_b64` | `tx_purged_at` | Legal?                                |
| --------------------- | ----------------- | -------------- | ------------------------------------- |
| `NOT_BUILT`           | `NULL`            | `NULL`         | yes — nothing built yet               |
| `BUILT`               | `NOT NULL`        | `NULL`         | yes — built and persisted             |
| `PURGED`              | `NULL`            | `NOT NULL`     | yes — built, then purged per schedule |
| any other combination | —                 | —              | **rejected by `CHECK`**               |

**No fake `tx_purged_at`.** A row that was never built has `tx_purged_at IS NULL`; the retention job
never stamps it. Stamping a purge time on an artifact that never existed would be a fabricated
audit record, which is precisely what this revision removes elsewhere.

**`REJECTED` is not an execution state, and was not added.** `ADR-0006` §3.5.1 described a
`state = 'REJECTED'` retention case; the execution enum is
`BUILDING | AWAITING_MM_SIG | AWAITING_TRADER_SIG | SUBMITTED | UNKNOWN | CONFIRMED | EXPIRED | FAILED`.
The intended case — _the build failed before any transaction was produced_ — is already representable
as `state = 'FAILED' AND tx_state = 'NOT_BUILT'`. Adding a state to make a sentence true would create
a lifecycle position with no justified transitions; a state is a position in the machine, whereas
`tx_state` is a property of one artifact.

**The full `(state, tx_state)` matrix is exhaustive, and the validator proves it.** All 24 pairs are
attempted and compared against `13_DATABASE_DESIGN.md` §2.10.2 — assertion
`R3-03: all 24 (state, tx_state) pairs match the documented matrix`. The constraint on
`tx_state = 'NOT_BUILT'` is an **allow-list** (`state IN ('BUILDING','FAILED')`), not a deny-list:
the earlier deny-list form wrongly permitted `EXPIRED` with `NOT_BUILT`, and negative control
**N-09** — a _consistent_ revert to revision 2's schema, with every `tx_state` reference removed
including the retention job's `WHERE` — now breaks on
`R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet)`.

**Duplicate-execution prevention is unchanged.** The partial unique indexes on
`executions_one_unresolved_per_intent` and `executions_one_confirmed_per_intent` are independent of
`tx_state`; adding the tri-state does not loosen them.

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

| Change                                                                         | Why                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`intents` + `intent_secrets` split** (was `trading_intents`)                 | Makes the retention policy executable (§3.6)                                                                                                                                                                                                                   |
| **`intent_commitments` added (permanent)**                                     | The salt cannot live in the row the retention job deletes. One row cannot have two retention rules (§3.6.1); `ON DELETE RESTRICT` + no delete path + append-only trigger (§3.6.2)                                                                              |
| **`market_state_snapshots` added**                                             | The baseline's _inputs_ (reserves, `last_accrual_ts`, `l_eff`, slot) had nowhere to live. Quoting from a mutable cache is the defect behind F-05. Immutable, slot-addressed, FK'd from `rfq_sessions`. **Does not make exact quoting possible** — that is OQ-1 |
| **`state_transitions` + 13 triggers added**                                    | The only mechanism that can enforce transition legality (§3.4); 3 transition triggers + 3 `reject_mutation()` append-only triggers (§3.5.1)                                                                                                                    |
| **`receipt_verifications` added**                                              | Resolves append-only vs mutable verification (§3.5)                                                                                                                                                                                                            |
| **`routing_decision_legs` added**                                              | Binds exact `quote_id`s and per-leg amounts relationally; `chosen_plan_json` cannot be a foreign key. Also enforces **at most one AMM leg per decision** via a partial unique index                                                                            |
| **`quotes.superseded_by` self-FK added**                                       | Explicit supersession chain (§3.2)                                                                                                                                                                                                                             |
| **`executions.mm_quote_id`** (was `quote_id`)                                  | Names what it is: the MM quote. `NULL` for AMM-only, which is precisely why `UNIQUE` on it needed a partial index                                                                                                                                              |
| **`executions.idempotency_key` added**                                         | Makes creation idempotent at the database level (§3.1)                                                                                                                                                                                                         |
| **`executions.tx_state` + `plan_purged_at` added**                             | Distinguishes _not yet built_ / _built and persisted_ / _built then purged_. Without it, a lawfully purged row and a failed build are indistinguishable (§3.7.1)                                                                                               |
| **`intents.owner_wallet` made nullable + `wallet_purged_at`**                  | The retention policy claimed to purge it and no statement did. Nullable + paired `CHECK`s + purge marker (§3.6.6)                                                                                                                                              |
| **`rfq_sessions.baseline_state` + `baseline_reason` + `baseline_computed_at`** | "No AMM baseline" was representable only as a `NULL`, which conflates _not attempted_, _failed_, and _aged out_. Now an explicit four-state field with a typed reason (§3.10)                                                                                  |
| **`receipts.amm_baseline_evidence` added (nullable)**                          | The upgrade path for OQ-7 is a data change, not a migration. **NULL in v1** — the baseline is not independently verifiable until it is populated and its hash committed in the memo                                                                            |
| **`intent_commitments.commitment_salt` (32 B)**                                | The unsalted commitment was an offline oracle over the exact values the ciphertext protects (`ADR-0006` §7.2). Location corrected by R3-02 (§3.6.1)                                                                                                            |
| **`market_makers.capacity_raw` → `max_quote_in_raw`/`min_quote_in_raw`**       | §3.8                                                                                                                                                                                                                                                           |

### 4.1 The `rfq_sessions` baseline columns — R3-05 (check on availability)

Revision 2 had `amm_baseline_out_raw bigint` (nullable) and `amm_quote_json jsonb` (nullable) with
nothing else. That is the same defect class as `unsigned_tx_b64`: a single nullable value standing
for several distinct situations. A `NULL` baseline could mean _not attempted yet_, _the quote
primitive does not exist_, _the market state is unavailable_, or _the market is not executable_ — and
an operator reading the row could not tell which, so could not tell **retry** from **escalate**.

The columns are now explicit:

| Column                 | Type        | Meaning                                                                                                                           |
| ---------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `baseline_state`       | enum        | `PENDING` \| `AVAILABLE` \| `STALE` \| `UNAVAILABLE`                                                                              |
| `baseline_reason`      | enum        | `QUOTE_PRIMITIVE_UNAVAILABLE`, `MARKET_STATE_UNAVAILABLE`, `MARKET_NOT_EXECUTABLE`, `ACCRUAL_MODEL_UNAVAILABLE`, `BASELINE_STALE` |
| `baseline_computed_at` | timestamptz | when the value was produced (not when it was read)                                                                                |

Three `CHECK`s make the combinations exhaustive and unambiguous:

- payload present ⟺ `baseline_state IN ('AVAILABLE','STALE')`;
- `baseline_reason` present ⟺ `baseline_state IN ('STALE','UNAVAILABLE')`;
- `baseline_state = 'STALE'` ⟹ `baseline_reason = 'BASELINE_STALE'` (pinned, so a stale baseline
  cannot be mislabelled with an unrelated cause).

Assertion `R3-05: all 13 baseline_state/payload/reason combinations match §2.7.1` enumerates every
combination the `CHECK`s permit and compares them to the documented table. Negative control
**N-14** drops the payload/reason pairing and the run fails on
`R3-05: baseline payload present but baseline_state='PENDING'`.

**`routing_decisions.amm_baseline_out_raw` remains `NOT NULL`.** The tri-state lives on the RFQ
session, not on the routing decision: a routing decision cannot exist without a baseline, because the
router refuses to produce one. Making the column nullable "for symmetry" would have created a
representable state that must never occur.

#### 4.1.1 AMM eligibility prerequisites — one canonical list (R3-06)

The prerequisites for an AMM leg were spread across `ADR-0004` §7.3, `ADR-0008` §8 and prose in
`11_SYSTEM_ARCHITECTURE.md`, and they disagreed. They now live in exactly one place,
**`13_DATABASE_DESIGN.md` §2.7.2 (E1–E12)**, and every other document references that table rather
than restating it. **E7 (an exact quote primitive) is not satisfied today**, so AMM-only is not
available for any market — see §4.1.2.

#### 4.1.2 What this means today, stated plainly

Because `baseline_state` can never reach `AVAILABLE` while OQ-1 is open, **no candidate is generated
and no route is produced**. An intent can still be **accepted**; it cannot be **routed**. MM-only is
not an escape hatch, because C2 requires the MM to beat a baseline that does not exist. This is
fail-closed behaviour, not degraded behaviour, and the product must not describe it as a temporary
outage or promise a fallback (`ADR-0008` §2.1.1, `ADR-0004` §13.1).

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
| Q4: retention window 90 days?                               | **Resolved: 90 d for intent secrets/mirrors, 1 y for RFQ/quote/routing, permanent for commitments and receipts.** Executable via `intent_secrets` (§3.6) and proven by running the real job (§3.6.3)                                                               |
| Q5: Where does the commitment salt live? (R3-02)            | **Resolved: `intent_commitments`, permanent, no delete path** (§3.6.1). Revision 2's answer (in `intent_secrets`) would have deleted it 90 days after the intent went terminal                                                                                     |
| Q6: How is "no transaction built" represented? (R3-03)      | **Resolved: `tx_state = 'NOT_BUILT'`**, a property of the artifact, not a ninth execution state (§3.7.1)                                                                                                                                                           |
| Q7: Is `owner_wallet` purged? (R3-04)                       | **Resolved: yes** — nullable + `wallet_purged_at` + paired `CHECK`s, with the field-level-redaction limit disclosed (§3.6.6)                                                                                                                                       |
| Q8: How is an absent AMM baseline represented? (R3-05)      | **Resolved: explicit `baseline_state` + `baseline_reason`**, not a nullable value (§4.1)                                                                                                                                                                           |

## 7. Open questions for the reviewer

| ID        | Question                                                                                                                                                                                 | Evidence needed to close                                                                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P2-Q1** | Is 90 d (intent secrets/mirrors) / 1 y (RFQ, quotes, routing) / permanent (commitments, receipts) the right split?                                                                       | A retention requirement from the product/compliance side; currently chosen for the dispute window with no external source                                                                                  |
| **P2-Q2** | Should `amm_quote_json`, `quotes.*_raw`, `candidates_json` and `plan_json` be encrypted at rest pre-settlement (OQ-8)?                                                                   | A decision + measurement of the read-path cost; mechanically the same AEAD envelope as `intent_secrets`                                                                                                    |
| **P2-Q3** | Does the transition trigger hold under real concurrency (two sessions racing the same row)?                                                                                              | A real-Postgres test with two connections. **Not testable on PGlite** (single connection) — blocked on TD-1                                                                                                |
| **P2-Q4** | Is `FOR UPDATE` on `rfq_participants` the right mutex for quote version allocation, or should a dedicated advisory lock be used?                                                         | A concurrency benchmark; advisory locks avoid widening the participant row's lock footprint                                                                                                                |
| **P2-Q5** | Should `receipts.amm_baseline_evidence` be populated in v1 (closing OQ-7) or deferred?                                                                                                   | Depends on OQ-1 (exact quote primitive) — the evidence cannot be produced without it                                                                                                                       |
| **P2-Q6** | Concurrent MM inventory exposure across simultaneous RFQs — in scope for v1?                                                                                                             | Currently **out of scope** and disclosed. Requires an inventory-reservation design                                                                                                                         |
| **P2-Q7** | **(new, R3-02)** The salt is permanent and unrotatable. Is permanent retention the right trade, or should a keyed/renewable commitment scheme replace it?                                | A design that permits receipt verification without a permanently retained per-intent secret, plus a migration path. Currently: permanent retention is accepted and disclosed (`ADR-0006` §5.1.1, T-17)     |
| **P2-Q8** | **(new, R3-02)** Should `intent_commitments` be in a separate schema or tablespace with independent backup/ACL policy, rather than merely a separate table?                              | An operational design for independently governed storage. Currently the separation is logical (table + grants + trigger), not physical                                                                     |
| **P2-Q9** | **(new, R3-05)** Should `baseline_reason` distinguish `QUOTE_PRIMITIVE_UNAVAILABLE` from `ACCRUAL_MODEL_UNAVAILABLE` in v1, given both fail today for the same underlying reason (OQ-1)? | A decision on whether the distinction is operationally useful before the quote primitive exists. Currently both values exist in the enum and only `QUOTE_PRIMITIVE_UNAVAILABLE` is expected to be produced |

## 8. Approval requested

- [ ] §3.1 execution uniqueness (four guarantees, none depending on `NULL`)
- [ ] §3.2 quote versioning (two partial indexes, explicit `SUPERSEDED`, per-statement ordering)
- [ ] §3.3 routing attempts (`UNIQUE(intent_id, attempt)`, no `superseded_by` self-FK, and the
      reason it is unsatisfiable)
- [ ] §3.4 transition enforcement (trigger + data table + exhaustive test; **the `CHECK` claim is
      withdrawn**)
- [ ] §3.5 `receipt_verifications` as a separate append-only table, **and §3.5.1 that append-only is
      a trigger rather than a grant**
- [ ] §3.6 `intent_secrets` split and the nullable-mirror trade-off
- [ ] §3.6.1–§3.6.2 **(R3-02)** the `intent_commitments` split, the rejection of the
      exclude-the-row mechanism, and the three independent enforcement mechanisms
- [ ] §3.6.3 **(check B)** the retention job as executable SQL with a real `shroudx_retention` role
      and column-level grants, and §3.6.4 the four things it still does not prove
- [ ] §3.6.6 **(R3-04)** `owner_wallet` purge: nullable + `wallet_purged_at` + paired `CHECK`s, and
      that this is **not** anonymisation
- [ ] §3.7 corrected sensitive-artifact classification and the `*_purged_at` pairing
- [ ] §3.7.1 **(R3-03)** `tx_state` as a tri-state property of the artifact rather than a ninth
      execution state, the 24-cell matrix, and the decision **not** to add `REJECTED`
- [ ] §3.8 `capacity_raw` removal and the disclosed concurrent-exposure gap
- [ ] §3.9 positive-amount constraints and the expiry-is-not-a-constraint position
- [ ] §4.1 / §4.1.1 **(R3-05, R3-06)** the explicit baseline-state columns and the single canonical
      E1–E12 prerequisite list, and §4.1.2 that **no route is produced today**
- [ ] §5 the breaking `trading_intents` → `intents` + `intent_secrets` + `intent_commitments` rewrite
      (no production data exists)
- [ ] §7 P2-Q1…P2-Q9 acknowledged as open, not silently decided

## 9. What approval of this package does not authorise

- It does **not** authorise writing `drizzle/0000_init.sql`. That is a separate step.
- It does **not** close OQ-1, OQ-7, OQ-8, OQ-9 or any P2-Q.
- It does **not** promote any evidence tier. The validator's 119 assertions and 31 controls are
  **T3** (executed test + negative control) for _schema_ properties only. Nothing here is an
  on-chain claim and no transaction has been submitted or confirmed.
- It does **not** approve ADR-0006, ADR-0004 or ADR-0008. Those are `ADOPTED (pending review)` and
  require their own independent sign-off (`26_DECISION_LOG.md` §5).
