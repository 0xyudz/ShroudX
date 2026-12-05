# P2 REVIEW PACKAGE — Database schema approval request

**Status:** **AWAITING REVIEW.** No migration has been written. No table has been created
outside a throwaway in-memory engine.

This document is the review surface required before P2 implementation. It summarises the actual
DDL, the domain relationships, the constraints, and the migration strategy — and it reports what
the validator proved and what it did **not**.

Source of truth: `13_DATABASE_DESIGN.md`. Validator: `scripts/validate-schema.mjs`.

---

## 1. Verification already performed

```
$ pnpm run verify:schema
found 10 sql block(s)
  block 1..10: OK

tables created (17):
  audit_events, auth_nonces, domain_events, executions, market_makers, markets,
  mm_api_keys, notifications, protocol_config, quotes, receipts, rfq_participants,
  rfq_sessions, routing_decisions, trading_intents, users, wallet_links

foreign keys (14)   check constraints (22)

--- invariant behaviour ---
  ✓ receipt with neither AMM nor MM leg: rejected
  ✓ receipt with amm_in but no amm_out: rejected
  ✓ receipt with MM leg only (no AMM leg): accepted — required by ADR-0008
  ✓ routing_decision without a config snapshot: rejected

PASS: P2 schema applies and its invariants behave as documented.
```

**What this proves:** the DDL is valid Postgres, applies top-to-bottom in document order, every
FK resolves, and the four structural invariants behave as documented.

**What this does NOT prove:** that the schema is the _right_ design, that it performs, or that
the migration path is safe. Those are the reviewer's judgement.

## 2. Domain relationships

```
users ──1:N── wallet_links
  │
  └──1:N── trading_intents ──N:1── markets
                │
                ├──1:1── rfq_sessions ──1:N── rfq_participants ──N:1── market_makers
                │              │                                          │
                │              └──1:N── quotes ──N:1───────────────────────┘
                │                          │
                ├──1:1── routing_decisions │
                │                          │
                └──1:N── executions ───────┘  (quote_id NULL = AMM-only)
                             │
                             └──1:1── receipts

users ──1:N── notifications
market_makers ──1:N── mm_api_keys
(append-only, no FKs) domain_events, audit_events, protocol_config
```

Cardinality notes that matter:

- `trading_intents → rfq_sessions` is **1:1** (`UNIQUE(intent_id)`), so an intent cannot have two
  concurrent RFQs.
- `quotes` is **1 per (rfq, mm)** (`UNIQUE(rfq_id, mm_id)`) — an MM gets one live quote per RFQ;
  revisions are a new `version` row is **not** allowed, so a re-quote must be a new RFQ. _(See
  open question Q3.)_
- `executions → quotes` is **1:1** via `UNIQUE(quote_id)` — the primary double-execution guard.
- `receipts → executions` is **1:1** — a receipt cannot be duplicated or rewritten.

## 3. Constraints that encode product rules

| Constraint                                       | Table                                           | Rule it enforces                                          |
| ------------------------------------------------ | ----------------------------------------------- | --------------------------------------------------------- |
| `UNIQUE(address, cluster)`                       | `wallet_links`                                  | A wallet links to one user per cluster                    |
| `UNIQUE(intent_id)`                              | `rfq_sessions`                                  | One RFQ per intent                                        |
| `UNIQUE(rfq_id, mm_id)`                          | `quotes`                                        | One live quote per MM per RFQ                             |
| `UNIQUE(rfq_id, mm_id, nonce)`                   | `quotes`                                        | Quote replay guard (R-04)                                 |
| `UNIQUE(quote_id)`                               | `executions`                                    | **Double-execution guard** (R-03)                         |
| `UNIQUE(tx_signature)`                           | `executions`, `receipts`                        | A chain transaction settles exactly once                  |
| `UNIQUE(intent_id)`                              | `routing_decisions`                             | One routing decision per intent, replayable               |
| `CHECK ((amm_in IS NULL) = (amm_out IS NULL))`   | `receipts`                                      | An AMM leg is all-or-nothing                              |
| `CHECK (amm_in IS NOT NULL OR mm_out > 0)`       | `receipts`                                      | A receipt with no leg is unrepresentable                  |
| `CHECK (amm_baseline_out_raw >= 0)` + `NOT NULL` | `receipts`, `routing_decisions`, `rfq_sessions` | **ADR-0008 C1**: a baseline is mandatory                  |
| `config_snapshot NOT NULL`                       | `routing_decisions`                             | A decision is never replayed against the wrong policy     |
| `fetched_at NOT NULL`                            | `markets`                                       | "Static data presented as live" is unrepresentable (F-09) |
| `winning_side IN (0,1,2)`                        | `markets`                                       | Unresolved / YES / NO — no other state                    |
| `state IN (...)` on every stateful table         | multiple                                        | Illegal transitions are a DB error, not just an app bug   |

## 4. Tables added or changed since the previous draft

| Change                                                  | Why                                                                                                                                                                   |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`routing_decisions` added**                           | ADR-0008 §9 requires every routing decision to be replayable and every rejected candidate to carry a typed reason. Without it, "we route optimally" is unfalsifiable. |
| **`receipts.amm_in_raw` / `amm_out_raw` made nullable** | An MM-only plan has no AMM leg (ADR-0008). The previous `NOT NULL` made the correct outcome unrepresentable.                                                          |
| **`receipts.amm_baseline_out_raw` added, `NOT NULL`**   | The AMM's price for the full size must be recorded even when the AMM did not execute, so price improvement stays verifiable on-chain.                                 |
| **§2.4/§2.5 reordered**                                 | `rfq_participants` referenced `market_makers` before it existed. The validator caught this.                                                                           |
| **Section numbers fixed**                               | `2.8` was used twice.                                                                                                                                                 |

## 5. Migration strategy

| Aspect              | Decision                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tool                | Drizzle Kit generates SQL; each migration is reviewed and committed                                                                                                     |
| Direction           | **Forward-only in production.** Every change is additive first: expand → migrate → contract                                                                             |
| Destructive changes | A column drop requires a **two-release** deprecation cycle                                                                                                              |
| CI                  | `pnpm run verify:schema` applies the full DDL to a throwaway PGlite before any deploy; the same DDL is applied to real Postgres in CI once a server is available (TD-1) |
| Seed/reference data | None. No fake rows, no mock markets, no demo MM — forbidden by `06_PRODUCT_REQUIREMENTS.md` §9                                                                          |
| Rollback            | Not supported for schema. A bad migration is fixed forward. Backups are PITR (managed Postgres)                                                                         |

**Gap to acknowledge:** the DDL is currently a _design document_, not a migration file. Turning
it into `drizzle/0000_init.sql` is the implementation step that P2 approval unblocks.

## 6. Open questions for the reviewer

1. **`quotes` revisions.** `UNIQUE(rfq_id, mm_id)` forbids a second quote from the same MM in
   one RFQ, but the table has a `version` column that is therefore always 1. Either (a) drop
   `version` and require a new RFQ to re-quote, or (b) relax the unique index to
   `(rfq_id, mm_id, version)` and let MMs improve their quote within the window. **Recommendation:
   (b)** — MM re-quoting is normal market behaviour, and (a) would force an RFQ restart on every
   price move. This is a real design decision that needs a call.
2. **`executions.unsigned_tx_b64 NOT NULL`.** An AMM-only execution still needs the stored
   message for audit, so `NOT NULL` is right — but confirm that storing a full unsigned
   transaction (which contains public data only) is acceptable for retention.
3. **`trading_intents.expires_at` plaintext vs encrypted.** It is stored in both places: plaintext
   for scheduling, inside the ciphertext as an authenticated term. Confirm the plaintext copy is
   acceptable given ADR-0006 §4.1 (it is: it is INTERNAL, not a term an attacker profits from).
4. **Retention enforcement.** ADR-0006 §4.9 specifies hard-deleting ciphertext after the
   retention window. That requires a scheduled job (ADR-0009, in-process). Confirm the retention
   window (90 days after terminal state) before it is encoded.

## 7. Approval requested

- [ ] §2 domain relationships are correct
- [ ] §3 constraints encode the intended product rules
- [ ] §4 changes (especially nullable `amm_*` and the new `routing_decisions`) are approved
- [ ] §5 migration strategy is acceptable
- [ ] §6 Q1 (`quotes` revision policy) is decided
