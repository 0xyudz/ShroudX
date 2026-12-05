# 28 — REVISION 4 REPORT

**Status:** review response artifact, **unapproved**. Nothing in this package is approved, merged or
implemented.
**Scope:** the ten findings of the revision-4 review (R4-01…R4-10), plus the validator-hardening and
cross-document-consistency work those findings required.
**Date:** 2026-12-06.
**Baseline reviewed:** the revision-3 tree at `HEAD` of `main` (`aa6576d`), read in full before any
edit. Every finding below was **reproduced against those files** — not taken from a summary of them.

---

## 0. How to read this report

### 0.1 The two evidence scales

Two scales are used and they are never mixed (`26_DECISION_LOG.md` D-027).

| Scale     | Tier | Meaning                                                                                 |
| --------- | ---- | --------------------------------------------------------------------------------------- |
| Chain     | E0   | design assumption                                                                       |
| Chain     | E1   | source / IDL / package inspection                                                       |
| Chain     | E2   | compiled message                                                                        |
| Chain     | E3   | simulation                                                                              |
| Chain     | E4   | **confirmed on-chain transaction + signature**                                          |
| Off-chain | T1   | source inspection                                                                       |
| Off-chain | T2   | executed test passes                                                                    |
| Off-chain | T3   | executed test **plus** a negative control proving it fails when the property is removed |

**No `E4` claim exists anywhere in this repository.** No devnet transaction has been submitted,
simulated, or confirmed; no signature is claimed in any document. A unit test is never graded `E2`.

### 0.2 The rule this report follows

For every resolution it states **what kind of evidence it is**:

- **schema-level** — an assertion executed by `scripts/validate-schema.mjs` against the DDL, with a
  negative control in `scripts/validate-schema.negtest.mjs`;
- **application-level** — a test against TypeScript code. **There are none for any R4 finding.**
  Where a finding needs one, this report says so;
- **on-chain** — a compiled/simulated/confirmed Solana operation. **There are none.** R4-08 is the one
  finding whose resolution requires on-chain evidence, and it is therefore recorded as **`Open`**.

### 0.3 The headline, before the detail

Revision 4 fixed **wording, DDL, validator assertions and negative controls**. It added **no product
code, no application test, and no transaction**.

**Four of the ten findings were claims that were not true** (R4-06, R4-07, R4-08, R4-10). Two more
were guarantees that had been written in prose and never implemented (R4-03's after-success block,
R4-09's immutability trigger). Two were executable SQL that did not exist (R4-01's retention rule,
R4-04's archive-then-delete). One was a specification that five documents disagreed about and that
could not have worked even if they had agreed (R4-02). One is **still open** (R4-08), because
completeness of an account-prerequisite list cannot be established by reading.

The single most consequential finding is **R4-02**. The commitment preimage in `ADR-0006` covered
`in_amount_raw` and `min_out_raw` — the two fields the retention job **destroys** 90 days after an
intent goes terminal. Historical receipt verification was impossible as specified, and would have
failed silently, years later, when someone first tried it. That is the same class of defect as
revision 3's R3-02 (the salt deleted with the ciphertext), and it survived the revision-3 review
because five documents each described a _different_ formula and none was compared against the
retention schedule.

---

## 1. Findings reproduced — what was actually observed

Each row records what the revision-3 files contained, not what a summary said. Where the finding as
stated was **not** accurate against the tree, that is recorded too — a review response that confirms
every finding uncritically is not a review response.

| ID        | Reproduced?                              | What was actually in the revision-3 tree                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **R4-01** | **Yes**                                  | `13_DATABASE_DESIGN.md` §2.14.1 rule **R8** read `DELETE FROM rfq_sessions WHERE intent_id IN (terminal, aged)` with no reference check. `quotes.rfq_id`, `routing_decision_legs.decision_id → routing_decisions → intent_id`, and `executions.intent_id` all reach an RFQ session. Deleting an aged session that a `SELECTED` quote and a `CONFIRMED` execution reference raises `23503`. **Observed behaviour: the job aborts.** No test covered it.                                                                                     |
| **R4-02** | **Yes**                                  | Five different preimages: `08` §4.3 (`intent_id, market, outcome, side, amount, minOut, expiry, allowlist`), `ADR-0006` §7.2 (same field list, canonical JSON, unsalted in the formula as written), `13` §2.5.4 (`commitment` column with no preimage), `14` §3.14 (no preimage, "the salt and the commitment"), `08` §7.1 (a third ordering). **The `ADR-0006` form covers `in_amount_raw` and `min_out_raw`, which retention destroys** — post-retention verification is impossible. No golden vector existed anywhere.                  |
| **R4-03** | **Yes, and worse than stated**           | Two partial unique indexes: `executions_one_unresolved_per_intent` over `(BUILDING, AWAITING_MM_SIG, AWAITING_TRADER_SIG, SUBMITTED, UNKNOWN)` and `executions_one_confirmed_per_intent` over `(CONFIRMED)`. **A `FAILED` row could be appended beside a `CONFIRMED` one**, because `FAILED` was in neither index. So "one unresolved + one confirmed" permitted a third, terminal-but-not-confirmed row — and an application could then read that as licence to retry. The finding said "a second BUILDING"; the actual hole was broader. |
| **R4-04** | **Yes**                                  | Between `-- RETENTION_JOB_BEGIN` and `-- RETENTION_JOB_END`, rules R1–R11 existed as SQL — but **no rule archived `domain_events` or `audit_events`**. The prose in §2.14 described an archive-and-delete; the SQL simply did not contain it, and no archive table existed. A permission grant to the retention role was the only artifact that could be mistaken for the job.                                                                                                                                                             |
| **R4-05** | **Yes**                                  | `executions.routing_decision_id → routing_decisions(id)` — no intent column in the FK. `routing_decisions.intent_id` existed but had no `rfq_id`, so a decision could name an RFQ belonging to a different intent. `routing_decision_legs(decision_id, quote_id)` referenced `quotes(id)` only, so a leg could cite a quote from another RFQ. `quotes.state` was checked by no trigger at binding time, so a `SUPERSEDED` quote could be bound. **Every one of these was reachable.**                                                      |
| **R4-06** | **Yes**                                  | `08_PRIVACY_MODEL.md` §4.3 claimed the salt could not leave the platform — **withdrawn, false**; `14_API_SPECIFICATION.md` §3.14 specified `GET /api/v1/intents/:id/commitment` returning `{commitmentSalt, commitment}` to the owning trader. **Both sentences were in the tree simultaneously.** `ADR-0006` §5.1.1 said "never published on-chain and never appears in a receipt" but did not resolve the API contradiction.                                                                                                             |
| **R4-07** | **Yes**                                  | `ADR-0006` §3.7 stated "every field in them is readable from the chain". `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` are in the `receipts` DDL and describe what the AMM _would_ have paid. That counterfactual is in no transaction. `14` §3.12 had no per-field provenance map.                                                                                                                                                                                                                                |
| **R4-08** | **Yes, and the list was wrong**          | `13_DATABASE_DESIGN.md` §2.7.2 listed **E1–E8**. `ADR-0008` §2.1 referenced "eight prerequisites". Against the canonical `pm_amm::swap` IDL (**12 accounts**) and `buildSwap`, the list **omitted**: the market PDA / vault / mint readability check, the **MM's own ATA existence and balance**, the fee payer's lamport balance, and the 1232-byte v0 size limit. And **E5 said "two ATAs" when the program declares three** (`user_collateral`, `user_yes`, `user_no`, each `owner == signer.key()`), so the rent figure was wrong too. |
| **R4-09** | **Yes, and one guarantee was fictional** | `quotes` had `fill_mode`, `price_num`, `price_den`, `max_in_raw`, `min_fill_in_raw`, `min_out_floor_raw` and a `CASE` `CHECK` — but **no `CHECK` tied `fill_mode` to the amounts**, so an `ALL_OR_NOTHING` quote could carry `min_fill_in_raw < max_in_raw` and be prorated with no signed authorization. **`13` §2.8 claimed a `BEFORE UPDATE` trigger `quotes_terms_immutable` that did not exist in the DDL.** A prose-only guarantee. No integer-arithmetic spec and no boundary vectors anywhere.                                     |
| **R4-10** | **Yes**                                  | `ADR-0006` §3.2.1 described the `owner_wallet` purge in terms that implied the trader became unlinkable. `intents.owner_user_id` is never purged; `wallet_links.address` holds the address for the life of the account; `auth_nonces.wallet` holds it briefly; `domain_events`/`audit_events` retain it. Backups, WAL, replicas and restored backups were mentioned nowhere in that section.                                                                                                                                               |

**One finding was understated and one was overstated.** R4-03's stated hole ("a second `BUILDING`") was
narrower than the real one (`FAILED` beside `CONFIRMED`). R4-04's stated defect ("no archival
workflow") was accurate but incomplete: the archive _tables_ did not exist either, so there was
nothing to archive into.

---

## 2. Per-finding resolution and evidence

Every assertion label quoted below is the **printed label** from a real run, not a number. Numbers rot;
labels are part of the assertion's own message.

### R4-01 — retention destroyed settlement evidence

|                      |                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**          | R8 deleted every aged `rfq_sessions` row. `quotes`, `routing_decision_legs` and `executions` all reference it, so the job either aborted on a foreign key or — if the FKs were ever relaxed — would have taken the routing and execution evidence with it.                                                                             |
| **Resolution**       | R8 rewritten: delete only RFQs with **no** referencing `routing_decisions`, `routing_decision_legs` or `executions` row. The rule is expressed as `NOT EXISTS`, so it fails closed — an RFQ with any reference is retained regardless of age. **Historical routing/execution evidence is never deleted to satisfy the retention job.** |
| **Where**            | `13_DATABASE_DESIGN.md` §2.14.1 rule R8; §2.5.3 retained-preimage inventory.                                                                                                                                                                                                                                                           |
| **Evidence tier**    | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                |
| **Assertion**        | `R4-01: R8 retained the referenced RFQ + quote + leg + execution, and pruned the unreferenced aged RFQ + quote` and `R4-01: the retained leg still resolves to its quote and terms`                                                                                                                                                    |
| **Negative control** | **N-18** — "restore unconditional R8 delete". Observed: `broke: R3-02: retention job failed -> update or delete on table "rfq_sessions" violates foreign key constraint` (exit 1).                                                                                                                                                     |
| **What it proves**   | The fixture contains a `SELECTED` quote referenced by a routing decision, a leg and a `CONFIRMED` execution. R8 retains that RFQ, prunes a genuinely unreferenced aged one, and the retained leg still resolves to its quote **and its terms**. Removing the guard makes the job fail rather than delete evidence.                     |
| **Not proven**       | That a TypeScript job issues this statement; that it is scheduled. Application test specified, unwritten.                                                                                                                                                                                                                              |

### R4-02 — the commitment preimage was five formulas, one of them unsatisfiable

|                                                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Finding**                                    | Five documents each paraphrased the preimage differently, and the `ADR-0006` form covered `in_amount_raw` and `min_out_raw` — the two fields retention destroys at terminal + 90 days. Post-retention verification was impossible as written. A single salted hash over the raw amounts is also an **amount oracle** for anyone holding the salt, and both the app role and the owning trader can hold it.                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Resolution**                                 | **D-036.** `08_PRIVACY_MODEL.md` §4.3.1–§4.3.8 is now the single authoritative definition. Two-level construction: <br>`amount_commitment = SHA-256("shroudx.intent.amount.v1" ‖ 0x00 ‖ intent_id ‖ 0x00 ‖ in_amount_raw ‖ 0x00 ‖ min_out_raw)`<br>`mm_allowlist_hash = SHA-256("shroudx.intent.mm_allowlist.v1" ‖ 0x00 ‖ join(sorted(mm_ids), ","))`<br>`commitment = SHA-256("shroudx.intent.commitment.v1" ‖ 0x00 ‖ salt[32] ‖ 0x00 ‖ canonical_terms_json)`<br>`canonical_terms_json` = exactly 8 keys in fixed order: `domain`, `intent_id`, `market_id`, `outcome`, `side`, `expires_at`, `amount_commitment`, `mm_allowlist_hash`. No whitespace, all values JSON strings, no Unicode escaping, no trailing newline. Salt = 32 CSPRNG bytes, raw in the preimage, never reused or derived.            |
| **Why two levels**                             | The outer digest covers public terms plus two opaque digests, so the **published** commitment is not a direct function of the amounts. An attacker holding the salt can still confirm a candidate amount set — the salt is not a key — but that requires the salt _and_ a guess, not the published digest alone. Stated in §4.3.8, tracked as TD-15.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Where**                                      | `08_PRIVACY_MODEL.md` §4.3.1–§4.3.8 (authoritative); `13_DATABASE_DESIGN.md` §2.5.3 (`intent_commitments` columns + retained-preimage inventory); `ADR-0006` §7.2; `14_API_SPECIFICATION.md` §3.12/§3.14. **The formula appears in one place and is referenced, not restated, elsewhere.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Evidence tier**                              | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Assertions (10)**                            | `R4-02: golden vector reproduces — SHA-256(domain‖0x00‖salt‖0x00‖canonical_json) matches the published digest`<br>`R4-02: identical digest via an independently-ordered terms object`<br>`R4-02: all 8 preimage components are binding (no mutation collides)`<br>`R4-02: commitment recomputes from retained public_terms after the retention job purged the intent mirrors`<br>`R4-02: public_terms.amount_commitment disagreeing with the column is rejected`<br>`R4-02: public_terms.intent_id disagreeing with the row is rejected`<br>`R4-02: public_terms missing a required preimage key is rejected`<br>`R4-02: public_terms with a foreign domain is rejected`<br>`R4-02: a fully consistent intent_commitments row is accepted (control)`<br>`R4-02: no receipt row contains the commitment salt` |
| **Golden vector**                              | intent `…b9`, salt `000102…1e1f`, `in=1000000`, `min_out=950000`, MM `…a1` → `amount_commitment=03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93`, `mm_allowlist_hash=c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984`, `commitment=d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5`, preimage 409 bytes.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Negative controls**                          | **N-29** — "drop the `intent_commitments` `public_terms` binding `CHECK`s". Observed: `broke: R4-02: public_terms.amount_commitment disagreeing with the column is rejected: SUCCEEDED` (exit 1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Field-by-field answer to the review's list** | `intent_id` ✅ in preimage (outer) · `market_id` ✅ (outer) · `outcome` ✅ (outer) · `side` ✅ (outer) · `in_amount_raw` ✅ (inner) · `min_out_raw` ✅ (inner) · `expires_at` ✅ (outer) · `mm_allowlist` ✅ (as `mm_allowlist_hash`, inner). **All eight are bound**; the assertion `all 8 preimage components are binding` mutates each and requires a different digest.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **What survives retention**                    | `intent_commitments.commitment`, `.commitment_salt`, `.commitment_version`, `.public_terms`, `.amount_commitment`, `.mm_allowlist_hash`. The raw `in_amount_raw`/`min_out_raw` do **not** survive — which is why the inner digests exist. §2.5.3 tabulates this.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Not proven**                                 | That the TypeScript implementation produces these bytes. The golden vector is executed by the validator against a JS reimplementation of the spec; it does not prove the (unwritten) `packages/crypto` module agrees.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### R4-03 — a second execution could sit beside a successful one

|                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**               | Two partial unique indexes (`one_unresolved`, `one_confirmed`) left `FAILED` and `EXPIRED` in neither. A `FAILED` row could therefore be appended beside a `CONFIRMED` settlement. Worse, the guarantee was **two indexes**, which is two properties to keep consistent, not one.                                                                                                                                                                          |
| **Resolution**            | **D-031/D-032.** The two indexes are replaced by **one** `executions_one_blocking_per_intent` over the six blocking states `BUILDING, AWAITING_MM_SIG, AWAITING_TRADER_SIG, SUBMITTED, UNKNOWN, CONFIRMED`. A `BEFORE INSERT` trigger `executions_block_after_success` refuses **any** new row once a `CONFIRMED` exists. A retry after a definitive `FAILED` remains permitted; `UNKNOWN` blocks until reconciliation. §2.10.6 tabulates the full matrix. |
| **Where**                 | `13_DATABASE_DESIGN.md` §2.10, §2.10.6.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Evidence tier**         | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Assertions (4)**        | `R4-03: a retry is permitted after a definitive FAILED execution: accepted`<br>`R4-03: no new BUILDING execution after a CONFIRMED settlement: rejected`<br>`R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index): rejected`<br>`R4-03: exactly one FAILED and one CONFIRMED execution exist; no third row`                                                                                                            |
| **Negative controls**     | **N-16** (drop the index) → `broke: partial unique index MISSING: executions_one_blocking_per_intent`. **N-17** (drop the trigger) → `broke: R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index): SUCCEEDED`. Both exit 1.                                                                                                                                                                                            |
| **Blocking-state matrix** | BUILDING ✓ blocks · AWAITING_MM_SIG ✓ · AWAITING_TRADER_SIG ✓ · SUBMITTED ✓ · UNKNOWN ✓ (blocks until reconciled) · CONFIRMED ✓ · **FAILED ✗ does not block** · **EXPIRED ✗ does not block**.                                                                                                                                                                                                                                                              |
| **Not proven**            | Real concurrency (PGlite is single-connection — TD-1, P2-Q3). The index and trigger are proven per-statement, not under two racing sessions.                                                                                                                                                                                                                                                                                                               |

### R4-04 — the archive-and-delete was prose, not SQL

|                         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Finding**             | Between `RETENTION_JOB_BEGIN`/`END` there was **no archival** of `domain_events` or `audit_events`, and **no archive table to archive into**. The documented archive-and-delete existed only in prose. A grant to the retention role was the only artifact that could be mistaken for the job.                                                                                                                                                                                                                                       |
| **Resolution**          | **New DDL**: `domain_events_archive`, `audit_events_archive` (append-only by trigger), `retention_watermarks`. R9 now: `INSERT … SELECT … ON CONFLICT DO NOTHING` into the archive, **then** `DELETE` guarded per-row by `EXISTS (SELECT 1 FROM …archive WHERE id = …)`. The watermark advances with `GREATEST`, so a re-run cannot move it backwards. Archive-completion precedes deletion because the delete is conditioned on the archive row existing.                                                                           |
| **Where**               | `13_DATABASE_DESIGN.md` §2.13 (tables), §2.14.1 (R9), §2.14.2 (grants).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Evidence tier**       | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Assertions (6)**      | `R4-04: aged events archived then deleted; the fresh event is neither archived nor deleted`<br>`R4-04: watermarks advanced (domain_events=9002, audit_events=8002)`<br>`R4-04: the R9 DELETE refuses an unarchived aged event (archive EXISTS guard)`<br>`R4-04: a second run is idempotent — no duplicate archive rows, and the unarchived event is now archived then deleted`<br>`R4-04: UPDATE on domain_events_archive rejected (append-only trigger)`<br>`R4-04: DELETE on audit_events_archive rejected (append-only trigger)` |
| **Negative controls**   | **N-19** (drop the archive `INSERT`) → `broke: R4-04: archive/delete outcome wrong: {"aged_archived":0,"aged_remaining":2,…}`. **N-20** (drop the `EXISTS` guard) → `broke: R4-04: an unarchived event was deleted — the guard is not enforced`. **N-30** (drop archive append-only triggers) → `broke: R4-04: UPDATE on domain_events_archive rejected (append-only trigger): SUCCEEDED`. All exit 1.                                                                                                                               |
| **Failure behaviour**   | If the archive `INSERT` fails, the `DELETE`'s `EXISTS` predicate is false for every row, so **nothing is deleted** — fail-closed. The watermark is not advanced past unarchived rows.                                                                                                                                                                                                                                                                                                                                                |
| **Idempotency**         | Proven by the fourth assertion: a second run creates no duplicate archive rows and completes the rows the first run left.                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Watermark semantics** | `archived_high_id` = highest archived source id; `archived_through_at` = the cut-off used. Both advance with `GREATEST`. Per-table row in `retention_watermarks`.                                                                                                                                                                                                                                                                                                                                                                    |
| **Not proven**          | That a scheduler runs it; that it reaches backups/WAL/replicas; that an _external_ archival workflow (S3, warehouse) exists — none does, and none is claimed.                                                                                                                                                                                                                                                                                                                                                                        |

### R4-05 — nothing tied an execution to its intent, or a leg to its RFQ

|                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Finding**              | Four independent holes: (a) `executions.routing_decision_id` had no intent component, so an execution could name another intent's decision; (b) `routing_decisions` had no `rfq_id`, so a decision could name another intent's RFQ; (c) a leg's `quote_id` referenced `quotes(id)` only, so a leg could cite another RFQ's quote; (d) nothing required a bound quote to be `SELECTED`, so a `SUPERSEDED` quote could be bound.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Resolution**           | Composite keys and FKs: `rfq_sessions UNIQUE (id, intent_id)`; `quotes UNIQUE (id, rfq_id, mm_id)`; `routing_decisions.rfq_id NOT NULL` + `UNIQUE (id, intent_id)` + `UNIQUE (id, rfq_id)` + composite FK `(rfq_id, intent_id) → rfq_sessions(id, intent_id)`; `routing_decision_legs` gains `intent_id`, `rfq_id`, `mm_id` + `UNIQUE (decision_id, quote_id)` + composite FKs to decision `(id,intent_id)`, `(id,rfq_id)` and quote `(id,rfq_id,mm_id)`; `executions` gains composite FK `(routing_decision_id, intent_id) → routing_decisions(id, intent_id)` and FK `(routing_decision_id, mm_quote_id) → routing_decision_legs(decision_id, quote_id)`. Triggers `routing_leg_quote_selected` and `executions_quote_selected` require `quotes.state = 'SELECTED'`; `executions_identity_immutable` forbids rebinding a historical execution. |
| **Where**                | `13_DATABASE_DESIGN.md` §2.7, §2.8, §2.9, §2.9.1, §2.10.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Evidence tier**        | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Assertions (8)**       | `R4-05: execution whose decision belongs to a different intent: rejected`<br>`R4-05: routing decision naming an RFQ that belongs to a different intent: rejected`<br>`R4-05: the same decision with its own RFQ is accepted (control for the assertion above): accepted`<br>`R4-05: leg whose quote belongs to a different RFQ: rejected`<br>`R4-05: leg binding a SUPERSEDED quote (trigger requires SELECTED): rejected`<br>`R4-05: execution binding an MM quote that is not a leg of its own decision: rejected`<br>`R4-05: an execution's quote cannot be rebound after the fact: rejected`<br>`R4-05: an execution's intent cannot be rebound after the fact: rejected`                                                                                                                                                                    |
| **Negative controls**    | **N-21** (drop the same-intent composite FK) → `broke: R4-05: execution whose decision belongs to a different intent: SUCCEEDED`. **N-22** (drop the decision→RFQ composite FK) → `broke: R4-05: routing decision naming an RFQ that belongs to a different intent: SUCCEEDED`. **N-23** (weaken the leg→quote composite FK) → `broke: R4-05: leg whose quote belongs to a different RFQ: SUCCEEDED`. **N-24** (drop `routing_leg_quote_selected`) → `broke: R4-05: leg binding a SUPERSEDED quote (trigger requires SELECTED): SUCCEEDED`. **N-25** (drop `executions_identity_immutable`) → `broke: R4-05: an execution's quote cannot be rebound after the fact: SUCCEEDED`. All exit 1.                                                                                                                                                      |
| **Positive controls**    | Two assertions exist specifically to prove the negatives are not satisfied by _any_ rejection: `the same decision with its own RFQ is accepted (control …)` and `a fully consistent intent_commitments row is accepted (control)`. The first was added after the cross-RFQ assertion was found passing for the wrong reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Relationship diagram** | `intents → rfq_sessions (intent_id) → quotes (rfq_id) → routing_decision_legs (quote_id, rfq_id, mm_id) → executions (routing_decision_id, mm_quote_id)`; `routing_decisions (intent_id, rfq_id) → routing_decision_legs (decision_id, intent_id, rfq_id)`. Every arrow is a composite FK whose shared columns are `intent_id` and/or `rfq_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Not proven**           | That the application never attempts these inserts. The database refuses them; the router's own correctness is untested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### R4-06 — the salt-policy claim was false

|                               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**                   | `08` §4.3 claimed the salt could not leave the platform — **withdrawn, false**; `14` §3.14 returned it to the owning trader. Both were in the tree. The phrase is also unactionable: it does not say who may read it, which is the only question that matters.                                                                                                                                                                                                                                                                                    |
| **Resolution**                | **D-037.** The slogan is withdrawn (**W-020**) and replaced by a **nine-row reader table**: on-chain observer **no**; public API **no**; market maker (any route) **no**; non-owning authenticated trader **no** (`404`, not `403` — existence is not disclosed); owning trader **yes** (`GET /api/v1/intents/:id/commitment`); app service role **yes** (verification only, every read emitting `audit_events` `commitment_salt.read`); operator/auditor **yes** (audited, break-glass); retention role **no**; receipt/receipt response **no**. |
| **Where**                     | `08_PRIVACY_MODEL.md` §4.3.7; `ADR-0006` §5.1.1; `14_API_SPECIFICATION.md` §3.14; `SECURITY_STATUS.md` §4.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Evidence tier**             | **`T1` — documentation.** No route exists to test, so there is nothing to assert. Mechanically enforced by banned-claim rule **B-11** (plus the gate's negative controls).                                                                                                                                                                                                                                                                                                                                                                        |
| **On-chain publication**      | Never. The memo carries the commitment digest only. The reader table states this and `R4-02: no receipt row contains the commitment salt` proves the receipt half at the schema layer.                                                                                                                                                                                                                                                                                                                                                            |
| **Auditing privileged reads** | Specified: every read emits `audit_events` action `commitment_salt.read`. **Not implemented, not tested.** The app role holds the privilege directly, so a read outside the audited path is possible and only detectable afterwards — `SECURITY_STATUS.md` §7 open question 8.                                                                                                                                                                                                                                                                    |
| **What this does not claim**  | That the salt is protected from the operator. It is not. Privacy is from other traders, non-participating MMs and on-chain observers — not from the service itself.                                                                                                                                                                                                                                                                                                                                                                               |

### R4-07 — receipt fields were classified as chain-observable and were not

|                            |                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Finding**                | `ADR-0006` §3.7 said "every field in them is readable from the chain". `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` describe what the AMM _would_ have paid — a counterfactual in no transaction. Classifying a platform computation as chain-observable is exactly the overclaim the evidence tiers exist to prevent, and it would have rendered as a checkmark in a UI.                                                                       |
| **Resolution**             | **D-038.** Four provenance classes: **CHAIN-OBSERVABLE** (the four executed amounts, the memo commitment), **DERIVED-FROM-CHAIN** (`fee_raw` — computable from the swap amounts and the published `SWAP_FEE_BPS`), **SHROUDX-COMPUTED** (`amm_baseline_out_raw`, `price_improvement_raw`, `improvement_bps`, `receipt_verifications.*`), **NOT-INDEPENDENTLY-REPRODUCIBLE** (`amm_baseline_evidence` — NULL in v1). `baselineIndependentlyVerifiable` **stays `false`**. |
| **Where**                  | `ADR-0006` §3.7.1–§3.7.2 (15-row field table); `14_API_SPECIFICATION.md` §3.12 (per-field `provenance` map); `08` receipt section.                                                                                                                                                                                                                                                                                                                                       |
| **Evidence tier**          | **`T1` — classification audit.** The claim is about what a third party can compute, which is demonstrable only once OQ-7 closes. Enforced by banned-claim rules **B-13** and **B-15**.                                                                                                                                                                                                                                                                                   |
| **Field-by-field**         | `amm_in_raw` CHAIN-OBSERVABLE · `amm_out_raw` CHAIN-OBSERVABLE · `mm_in_raw` CHAIN-OBSERVABLE · `mm_out_raw` CHAIN-OBSERVABLE · `fee_raw` DERIVED-FROM-CHAIN · memo commitment CHAIN-OBSERVABLE · `amm_baseline_out_raw` **SHROUDX-COMPUTED** · `price_improvement_raw` **SHROUDX-COMPUTED** · `improvement_bps` **SHROUDX-COMPUTED** · `receipt_verifications.*` **SHROUDX-COMPUTED** · `amm_baseline_evidence` NOT-INDEPENDENTLY-REPRODUCIBLE (NULL in v1).            |
| **Actual AMM leg amounts** | CHAIN-OBSERVABLE — they appear as token-balance deltas in the transaction. This is the one part of "the AMM leg" a third party _can_ check.                                                                                                                                                                                                                                                                                                                              |
| **Consistency**            | The four classes are used with the same names and the same membership in `ADR-0006`, `ADR-0008`, `08`, `14` and the receipt docs. There is no second vocabulary.                                                                                                                                                                                                                                                                                                         |
| **Not proven**             | That the UI renders `provenance` rather than a checkmark. No UI exists.                                                                                                                                                                                                                                                                                                                                                                                                  |

### R4-08 — the prerequisite list was incomplete and one entry was wrong — **STILL OPEN**

|                                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**                              | The list was **E1–E8** and omitted four real prerequisites. Against the canonical `pm_amm::swap` IDL (12 accounts) and `buildSwap`, it missed: market PDA / vault / mint readability, the **MM's own ATA existence and balance**, the fee payer's lamport balance, and the 1232-byte v0 size limit. And **E5 said two trader ATAs when the program declares three** — `user_collateral`, `user_yes`, `user_no`, each constrained `owner == signer.key()` — so the rent figure (2 × 2,039,280) was wrong by a third.                                                                                                                                                                                                                                                         |
| **Resolution**                           | **E1–E12**, in `13_DATABASE_DESIGN.md` §2.7.2 (canonical) and `ADR-0008` §2.1. E5 corrected to **three** ATAs, max **6,117,840 lamports**, charged only for ATAs actually missing (the create-idempotent is a no-op when the account exists). E4 corrected to be conditional — `buildSwap` passes `creatorUsdc: authority.equals(p.signer) ? null : ATA`, so `creator_usdc` is only required when the trader is not the creator. **New**: E9 (market/vault/mint PDA readability), E10 (MM ATA existence **and** balance), E11 (fee payer lamports), E12 (1232-byte v0 limit). New §2.1.2 is the account graph (12-account IDL, ownership/debit table, existence-vs-creation-vs-payer-vs-rent table); new §2.1.3 maps each prerequisite to the instruction that consumes it. |
| **Where**                                | `13_DATABASE_DESIGN.md` §2.7.2; `ADR-0008` §2.1, §2.1.2, §2.1.3, §8; `ADR-0004` §7; `05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3.2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Evidence tier**                        | **`T1` only** — source inspection of the IDL and `buildSwap`. **No on-chain or integration evidence.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Status**                               | **`Open`.** Recorded as `Open` in `24_TRACEABILITY_MATRIX.md` §4.1 — the **only** open row. Tracked as **OQ-10** (completeness) and **OQ-11** (rent figure), deferred as DF-011/DF-012, debt as **TD-19**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Why it cannot be closed by editing**   | The finding asks whether the list covers _every_ account the composition needs. That is answerable only by a devnet matrix in which each of E1–E12 is individually violated and produces the typed reason code rather than an on-chain error. Blocked on funded wallets (TD-11) and RPC provider selection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Why the list cannot be schema-tested** | It is not a database property. It is a property of a Solana program's account expectations, verified by executing a transaction. `13` §2.7.2 says this explicitly rather than implying a `CHECK` could cover it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Account ownership / token flow**       | Documented in `ADR-0008` §2.1.2: `signer` (trader, fee payer, sole signer), `market`/`vault`/`yes_mint`/`no_mint`/`collateral_mint`/`dao_usdc` (program-owned or mint PDAs, read-only), `user_collateral`/`user_yes`/`user_no` (trader-owned ATAs, debited/credited), `creator_usdc` (optional, credited), `token_program` (invoked). Existence ≠ creation ≠ payer ≠ rent funding — the four are tabulated separately.                                                                                                                                                                                                                                                                                                                                                      |
| **Tests for missing prerequisites**      | **Specified, none written.** They require a funded devnet matrix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### R4-09 — the fill contract was prose, and an immutability trigger was fictional

|                                    |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**                        | `fill_mode` had no `CHECK` tying it to the amounts, so an `ALL_OR_NOTHING` quote could carry `min_fill_in_raw < max_in_raw` and be prorated with no signed authorization. **`13` §2.8 claimed a `BEFORE UPDATE` trigger `quotes_terms_immutable` that did not exist in the DDL** — a prose-only guarantee. No integer-arithmetic spec, no boundary vectors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Resolution**                     | **D-040.** `CHECK`s: `ALL_OR_NOTHING` requires `min_fill_in_raw = max_in_raw` **and** `in_amount_raw = max_in_raw`; `PARTIAL_LINEAR` requires `out_amount_raw = floor(max_in_raw × price_num / price_den)`; `in_amount_raw BETWEEN min_fill_in_raw AND max_in_raw` for both. `quotes_terms_immutable` written as a real trigger; the mutable set is exactly `{state, superseded_by, rejection_code, verified_at}`. Exact integer spec: `PARTIAL_LINEAR out(x) = floor(x × price_num / price_den)`, **always toward the MM**; multiplication evaluated as `floor(x::numeric * p_num / p_den)::bigint` so a large `price_num` cannot overflow. Seven normative boundary vectors published in `ADR-0008` §4.3.3.                                                                                                                          |
| **Where**                          | `13_DATABASE_DESIGN.md` §2.8; `ADR-0008` §4.3.1–§4.3.4; `14_API_SPECIFICATION.md` §4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Evidence tier**                  | **`T3`, schema-level.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Assertions (11)**                | `R4-09: PARTIAL_LINEAR out = floor(in * num / den) accepted`<br>`R4-09: PARTIAL_LINEAR out = floor(in*num/den) + 1 rejected`<br>`R4-09: rounding vector in=3 num=1 den=3 -> out=1 (exact) accepted`<br>`R4-09: rounding vector in=4 num=1 den=3 -> out=2 (ceiling) rejected; FLOOR is 1`<br>`R4-09: ALL_OR_NOTHING with min_fill_in_raw < max_in_raw (would authorise a partial fill): rejected`<br>`R4-09: ALL_OR_NOTHING whose in_amount_raw is below max_in_raw: rejected`<br>`R4-09: a SELECTED quote's price cannot be mutated: rejected`<br>`R4-09: a SELECTED quote's max_in_raw cannot be mutated: rejected`<br>`R4-09: a VALID quote's signed rate cannot be mutated: rejected`<br>`R4-09: a VALID quote's expiry cannot be extended: rejected`<br>`R4-09: a state-only update on a VALID quote is still permitted (control)` |
| **Negative controls**              | **N-26** (drop the `ALL_OR_NOTHING` exact-size `CHECK`) → `broke: R4-09: ALL_OR_NOTHING with min_fill_in_raw < max_in_raw (would authorise a partial fill): SUCCEEDED`. **N-27** (drop the `PARTIAL_LINEAR` rational-output `CHECK`) → `broke: R4-09: PARTIAL_LINEAR out = floor(in*num/den) + 1 rejected: SUCCEEDED but should have been rejected`. **N-28** (drop `quotes_terms_immutable`) → `broke: R4-09: a VALID quote's expiry cannot be extended: SUCCEEDED but should have been rejected`. All exit 1.                                                                                                                                                                                                                                                                                                                        |
| **Boundary vectors**               | `3 × 1/3 = 1` exact · `4 × 1/3 = 1` (floor, **not** 2) · `1 × 1/3 = 0` (unfillable) · `0 × p/d = 0` · `max_in_raw × 1/1 = max_in_raw` · ceiling-rejected case · exact-rational case. Tabulated in `ADR-0008` §4.3.3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Unauthorized proration**         | Refused by the database: an `ALL_OR_NOTHING` quote cannot carry a range at all, so there is no proration to authorize. An `in_amount_raw` below `min_fill_in_raw` is refused. **API-side refusal (`QUOTE_FILL_NOT_AUTHORIZED`) is specified and unwritten** — today the client would see a constraint violation, not a typed error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Immutability of selected terms** | Proven: price, `max_in_raw`, signed rate and expiry are all frozen once `VALID`/`SELECTED`; only `state`/`superseded_by`/`rejection_code`/`verified_at` may change, and a state-only update is explicitly proven to still work (the control).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Fee inclusion**                  | MM quotes are fee-inclusive by contract; the AMM leg's fee is `floor(a × 200/10000)` and is disclosed separately. `min_out_floor_raw` is compared against the **net** receipt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Canonical signing payload**      | `ADR-0008` §4.3.1 — `min_out_raw` was **removed** from the MM quote signature (the MM never receives it, so it cannot sign it). This was a revision-2 correction that survived.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### R4-10 — purging `owner_wallet` is not anonymisation and not erasure

|                                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finding**                       | `ADR-0006` §3.2.1 implied the trader became unlinkable after the purge. `owner_user_id` is never purged, `wallet_links.address` holds the address for the life of the account, and `auth_nonces.wallet` and the event tables retain it. The account→wallet→intent chain is never broken. Backups/WAL/replicas were mentioned nowhere.                                                                                                                                |
| **Resolution**                    | **D-039.** Five operations distinguished: **wallet-field purge (yes)** · **pseudonymisation (partially — `owner_user_id` survives)** · **anonymisation (no)** · **complete erasure (no)** · account deletion (not implemented). Surviving-linkage table: `intents.owner_user_id`, `wallet_links.address`, `auth_nonces.wallet`, `domain_events`, `audit_events`. Backup/WAL/replica/restoration limits tabulated. New debt **TD-18** for analytics/export snapshots. |
| **Where**                         | `ADR-0006` §3.2.1; `13_DATABASE_DESIGN.md` §2.4.1; `02_TECHNICAL_DEBT.md` TD-18; `SECURITY_STATUS.md` §5.                                                                                                                                                                                                                                                                                                                                                            |
| **Evidence tier**                 | **`T1` — data-lifecycle audit.** Enforced by banned-claim rule **B-12**.                                                                                                                                                                                                                                                                                                                                                                                             |
| **Trace of every field**          | `intents.owner_wallet` → **NULLed** + `wallet_purged_at` set (two paired `CHECK`s make a half-purge unrepresentable; proven by `R3-04: owner_wallet nulled without wallet_purged_at` under N-13). `intents.owner_user_id` → **survives**. `wallet_links.address` → **survives** for the life of the account. `auth_nonces.wallet` → **survives** briefly. `domain_events`/`audit_events` → **survive** (append-only, and archived by R9).                            |
| **Backup / WAL / replica limits** | Backups ≤ 35 days retain the pre-purge value. WAL/PITR can replay to a pre-purge point. Replicas hold whatever they last replicated. **Restoring a backup re-discloses the purged field** — an operational event that must be handled as a SEV-2, not as a retention bug. All four are stated in `ADR-0006` §3.2.1 and `20_OPERATIONS.md` §7.1.                                                                                                                      |
| **Analytics snapshots**           | Uncontrolled — no analytics pipeline exists, and none is specified. Any warehouse export or BI replica copying `intents` re-discloses the field outside every mechanism in §3.2.1. **TD-18**, added in revision 4 because the review asked where the purge's boundary ends and the honest answer was "at the primary database".                                                                                                                                      |
| **What is NOT claimed**           | Anonymisation · unlinkability · complete erasure · that backups are purged. **The account→wallet→intent chain survives every purge in this design**, and no document says otherwise.                                                                                                                                                                                                                                                                                 |

---

## 3. Validator hardening

The review required that the validator not present SQL-block execution as proof of production
migration correctness, and that it gain targeted assertions and negative controls. Six changes:

1. **119 assertions, up from 79.** 41 new, in six blocks (R4-01 ×2, R4-02 ×10, R4-03 ×4, R4-04 ×6,
   R4-05 ×8, R4-09 ×11). Every one is a behavioural claim — attempt the violating operation, require
   a rejection — not a catalogue lookup. The six `partial unique index present: …` assertions are the
   only name-presence checks, and they exist because a rename once made the count _smaller_ rather
   than failing.
2. **31 negative controls, up from 16.** N-16…N-30 are new, one per corrected invariant. Each
   mutates a `.scratch/` copy, requires a non-zero exit **from an `x`-prefixed assertion** (a
   block-level parse failure is rejected as a pass reason), and prints which assertion broke.
3. **Positive controls beside negatives.** N-22 (cross-RFQ decision) is meaningless without the
   assertion proving the _same_ decision is accepted when its RFQ matches. Without the positive half,
   a negative assertion is satisfied by _any_ rejection — including a typo in the fixture, which is
   exactly how the cross-RFQ assertion first "passed".
4. **A missing fixture can no longer false-pass.** `rowExists(table, key, id)` runs before every
   mutating assertion, because an `UPDATE` matching zero rows succeeds in Postgres and proves nothing.
5. **A crash reports failure, not success.** `runAssertions()` is wrapped: an escaped exception becomes
   an assertion failure (`x validator aborted before completing its assertions: …`) and sets
   `exitCode = 1`. This closed the revision-3 defect where a libuv teardown crash (`0xC0000409`)
   was read as a detected invariant.
6. **Which guarantees are schema-level vs application-level is now stated per assertion block.**
   `13_DATABASE_DESIGN.md` §2.7.2 says plainly that E1–E12 cannot be schema-tested. `TESTING_STATUS.md`
   §1.0.1 and `IMPLEMENTATION_STATUS.md` §2.4.1 both carry the "what this does not prove" paragraph,
   and `SECURITY_STATUS.md` §6 gates list which R4 findings need application tests.

**Production-migration verification remains outstanding and is now stated as such in five places.**
There is **no migration file** (TD-20). The validator executes SQL blocks extracted from a Markdown
document against **PGlite**. A Drizzle migration against server PostgreSQL is a different artifact and
has never been executed. `IMPLEMENTATION_STATUS.md` §2.4.1, `TESTING_STATUS.md` §1.0.1,
`SECURITY_STATUS.md` §6, `02_TECHNICAL_DEBT.md` TD-20 and `26_DECISION_LOG.md` §5 all say so; no
document implies otherwise.

**Defects found in revision 4 — fourteen total across four revisions, seven of them this round:**

8. **N-23 weakened a foreign key instead of dropping it**, leaving a syntactically invalid fragment.
   The control "passed" on a parse error rather than on the invariant. The harness now rejects a
   block-level parse failure as a pass reason.
9. **N-28/N-29 initially passed for the wrong reason** — the fixture never reached the `CHECK`, so the
   assertion was not sensitive to the mutation. Fixed by adding a `VALID`-state quote fixture and four
   `public_terms` binding assertions.
10. **A cross-RFQ decision assertion was rejected for the wrong reason** — a `NOT NULL` violation
    before the composite FK was reached. Fixed with a dedicated intent `I9` and its own RFQ `R9`, plus
    the positive control.
11. **`13_DATABASE_DESIGN.md` §2.8 claimed a `BEFORE UPDATE` immutability trigger that did not
    exist.** A prose-only guarantee. `quotes_terms_immutable` was written to make the claim true, and
    N-28 proves it is load-bearing.
12. **Five documents and one full ADR table still asserted the superseded E1–E8 range** after the
    first pass corrected the canonical table. Found by the §4.1 sweep, not by the gate. This is the
    one defect on the list that **no automated check could have caught**: the validator tests the
    DDL, and the claim gate tests withdrawn _phrasings_, and neither reads a cross-reference for
    truth.
13. **Six ADRs said `Status: Accepted`** while `26_DECISION_LOG.md` §5, `docs/README.md` and
    `IMPLEMENTATION_STATUS.md` all stated that every decision is `ADOPTED (pending review)` and that
    **nothing** is `APPROVED`. "Accepted" is the vocabulary of an approved ADR. The register was
    correct and the ADR bodies were wrong, so a reviewer opening `ADR-0001` would have read a
    stronger status than the project is entitled to claim. All nine now read
    `ADOPTED (pending review) — NOT APPROVED`, each with a note on what actually exists
    (implemented, specified-only, or unverified in production).
14. **`ADR-0004` and `ADR-0006` were titled `REVISED 3`** despite both being modified in revision 4
    (36 and 136 inserted lines) and despite `CHANGELOG.md`, `docs/README.md` and
    `26_DECISION_LOG.md` §5 already calling them REVISED 4. Neither had a revision-4 changelog
    block, so the R4-08 and R4-02/06/07/10 corrections were present in the body but invisible from
    the header. Both are now titled REVISED 4 with an explicit revision-4 changelog table.

---

## 4. Cross-document consistency

The review asked for consistency across `08`, `ADR-0006`, `13`, `14`, the receipt docs, `ADR-0004`,
`ADR-0008`, the traceability matrix and the decision log. Three mechanisms:

1. **One authoritative location per fact, with references instead of restatements.** The commitment
   formula lives in `08_PRIVACY_MODEL.md` §4.3.1 only; `ADR-0006` §7.2 and `14` §3.12 now reference
   it rather than paraphrasing. E1–E12 live in `13_DATABASE_DESIGN.md` §2.7.2 only; `ADR-0008` §2.1
   and `ADR-0004` §7 cite them. The blocking-state matrix lives in `13` §2.10.6 only.
2. **The banned-claim gate, extended.** Rules **B-11**…**B-15** were added for the four withdrawn
   claims plus the baseline-independently-verifiable overclaim, each with a **narrow `unless`
   retraction guard**. The guard is tested in **both** directions: 5 `mustStillHit` fixtures (the
   claim with no retraction vocabulary, which must be caught) and 5 `mustNotHit` fixtures (real
   withdrawal sentences, which must not be). **32/32 pass.** Without `mustStillHit`, the guard could
   be widened until the gate was decorative and every fixture would still pass.
3. **Baseline re-reviewed.** 155 entries, each with a reason true of that specific line. The gate
   fails on a new occurrence **and** on a stale entry, so it cannot rot into a list of permissions.

**The gate found 19 of its own lines during this revision** — 15 reworded, 4 baselined as denials;
§8.6 records the exact per-file breakdown. Every one was a case where the retraction vocabulary sat
on a _neighbouring_ line. They were reworded so each line carries its own retraction — **not**
silenced by widening the guard, and only 4 were baselined, each because the line is a **denial** of
the claim rather than an assertion of it. The obvious fix (add `--update`) would have taught exactly
the habit the ratchet exists to prevent.

### 4.1 A consistency sweep found five documents the first pass missed

After the first commit, a repository-wide sweep for every stale revision-3 figure found **five live
documents still stating E1–E8** while `13` §2.7.2 defined E1–E12:

| File                                | Stale statement                                                        |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `06_PRODUCT_REQUIREMENTS.md`        | the AMM-availability requirement cited `§2.7.2, E1–E8`                 |
| `07_THREAT_MODEL.md`                | T-10: "available only when the baseline is `AVAILABLE` and E1–E8 hold" |
| `10_FEATURE_ACCEPTANCE_CRITERIA.md` | two F5 rows: "Conditional on E1–E8"                                    |
| `12_DOMAIN_MODEL.md`                | §7 prerequisite range, plus a pseudo-code comment                      |
| `21_RESPONSIBILITY_MATRIX.md`       | "requires all of E1–E8"                                                |

It also found **`ADR-0004` §4 still carrying the entire obsolete E1–E8 table** — including the wrong
E5 ("can create **both** YES and NO ATAs, ~0.00204 SOL rent each") and an E4 that was not conditional
on the trader being the market creator. That table had been contradicted by `13` §2.7.2 and
`ADR-0008` §2.1 since the first pass, and by the time of the sweep it was the **only** place in the
tree where the wrong ATA count still appeared as a live prerequisite. It is now E1–E12.

**This is the finding worth recording, because it is the pattern this whole revision is about.** The
first pass corrected the documents the review named, and updated the canonical table. It did **not**
grep for every reference to the old range. Five documents and one full table were left asserting a
superseded list, and a reader who opened `ADR-0004` §4 would have gotten the wrong answer from the
most authoritative-looking table in the set. **Correcting the source of a fact does not correct its
copies, and nothing in the toolchain checks that a cross-reference still points at a true statement.**

The sweep also corrected two live counts (`SECURITY_STATUS.md` "42 markdown files" → 43;
`22_P2_REVIEW_PACKAGE.md` "16 negative controls" → 31, "79 assertions" → 119, "6 triggers" → 13) and
the B-06 rule's own `why` text, which still said E1–E8 — a stale range inside the gate that exists to
catch stale claims. Two more live references said `E1–E8` in their **"what is true instead"** columns:
`26_DECISION_LOG.md` rows `W-016` and `W-018`. A withdrawal row's right-hand column is a present-tense
statement of current state, so those two were genuinely wrong rather than historical, and both now say
`E1–E12`.

**The sweep found two things the review did not name at all.**

**Six ADRs carried `Status: Accepted`.** `ADR-0001`, `0002`, `0003`, `0005`, `0007` and `0009` each
opened with that word, while `26_DECISION_LOG.md` §5, `docs/README.md` and `IMPLEMENTATION_STATUS.md`
all stated — correctly — that every decision is `ADOPTED (pending review)` and that **nothing** is
`APPROVED`. "Accepted" is the vocabulary of an ADR that has been through review and approved. A reader
opening `ADR-0001` would have read a stronger status than the project is entitled to claim, and would
have had no reason to check the register. All nine now read `ADOPTED (pending review) — NOT APPROVED`,
each with a short note on what actually exists: implemented and lint-enforced (`0001`), pinned and
dependency-checked (`0002`), used by the validator (`0003`), implemented in `packages/crypto` (`0005`),
**specified only** (`0007`), and **not implemented at all** (`0009`).

**Two ADRs were mislabelled.** `ADR-0004` and `ADR-0006` were both titled `REVISED 3`, despite 36 and
136 inserted lines in revision 4 and despite `CHANGELOG.md`, `docs/README.md` and `26_DECISION_LOG.md`
§5 already describing them as REVISED 4. Neither had a revision-4 changelog block. The corrections were
in the body — R4-08's E1–E12 table in `ADR-0004`, R4-02/R4-06/R4-07/R4-10 in `ADR-0006` — but a reader
who trusted the header would not have known to look for them. Both are now titled REVISED 4 with an
explicit revision-4 changelog table.

**Both of these are the same class as defect 12 and are invisible to every gate in the repository.**
The status word is not a withdrawn claim, so the claim gate does not look for it. The revision number
is not a schema property, so the validator does not see it. Neither is a cross-reference. What caught
them was opening each ADR and reading its first three lines against the approval register — a manual
act, performed once, which nothing will repeat automatically.

**What this does not fix.** The sweep was manual and pattern-based. It found the stale range because
the string `E1–E8` is greppable; it cannot find a document that paraphrases the prerequisite list
without naming the range. That limitation is unchanged and is stated in §6.
---

## 5. What changed, by category

Every count below is derived from `git diff --name-only aa6576d` (the revision-3 tip) or from a run
recorded in §8, not estimated. **33 files differ from revision 3.**

**File inventory — reconciles to the 33 files that differ from revision 3:**

| Category                     | Count  | Files                                                                                                                                                                              |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/*.md` revised          | **15** | `02`, `05`, `06`, `07`, `08`, `10`, `12`, `13`, `14`, `21`, `22`, `24`, `25`, `26`, `README` — the five in **bold** were found by the §4 consistency sweep, after the first commit |
| ADRs revised                 | **9**  | `ADR-0001`…`ADR-0009` — six status lines aligned to the approval register, and `ADR-0004`/`ADR-0006` retitled REVISED 4 with revision-4 changelogs                                 |
| Root status documents        | **4**  | `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `SECURITY_STATUS.md`, `CHANGELOG.md`                                                                                              |
| Markdown documents **added** | **1**  | `docs/28_REVISION_4_REPORT.md` (this file)                                                                                                                                         |
| Scripts revised              | **3**  | `validate-schema.mjs`, `validate-schema.negtest.mjs`, `check-banned-claims.mjs`                                                                                                    |
| Data files revised           | **1**  | `banned-claims-baseline.json` (155 reviewed entries)                                                                                                                               |
| **Total files changed**      | **33** | 15 + 9 + 4 + 1 + 3 + 1 = 33, which is `git diff --name-only aa6576d`                                                                                                               |

**Quantity of change — each figure re-derived in this revision:**

| Category                     | Count  | Derivation                                                                                                             |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| New schema tables            | **3**  | `domain_events_archive`, `audit_events_archive`, `retention_watermarks` — validator prints `tables created (26)`       |
| New schema assertions        | **41** | The rev-3 validator re-run against the rev-3 document prints `79 passed`; this tree prints `119 passed`. 119 − 79 = 41 |
| New schema negative controls | **15** | `16/16` in rev 3 → `31/31` now                                                                                         |
| New claim-gate rules         | **5**  | B-11…B-15                                                                                                              |
| New claim-gate fixtures      | **15** | The rev-3 script re-run prints `17/17`; this tree prints `32/32`. 32 − 17 = 15                                         |
| New decisions                | **5**  | D-036…D-040                                                                                                            |
| New withdrawn claims         | **4**  | W-020…W-023                                                                                                            |
| New deferrals                | **2**  | DF-011, DF-012                                                                                                         |
| New open questions           | **3**  | OQ-10, OQ-11, P2-Q10                                                                                                   |
| New debt items               | **3**  | TD-18, TD-19, TD-20 (TD-15 narrowed)                                                                                   |
| **New application tests**    | **0**  | **This is the gap. See §6.**                                                                                           |
| **New product code**         | **0**  | Phase order forbids it before architecture approval                                                                    |
| **New transactions**         | **0**  | No signature is claimed anywhere                                                                                       |

---

## 6. What is still not done — the honest list

Ordered by how much it blocks.

| #   | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Blocks                                                                       | Open question / debt                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------- |
| 1   | **No exact pm-AMM quote primitive.** `estimateSwapOutput` is `number`-typed and accrual-unaware and is banned as a substitute.                                                                                                                                                                                                                                                                                                                                                                                                                                         | The AMM baseline (C1) → the split optimizer → **every route, incl. MM-only** | **OQ-1**                                  |
| 2   | **No application tests for any R4 finding.** R4-06, R4-07 and R4-10 are _not_ database invariants; for those this revision has documentation only.                                                                                                                                                                                                                                                                                                                                                                                                                     | Every privacy, provenance and purge claim in `08`/`ADR-0006`/`14`            | B9                                        |
| 3   | **The E1–E12 prerequisite list is source-inspected, not executed.** A missed prerequisite is invisible until a settlement fails inside a composed tx.                                                                                                                                                                                                                                                                                                                                                                                                                  | Any claim that the prerequisite list is complete                             | **OQ-10**, **OQ-11**, TD-19, R4-08 `Open` |
| 4   | **No production migration file.** The DDL has only ever run against PGlite.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Any production-readiness claim                                               | TD-20                                     |
| 5   | **No settlement implementation**, and no devnet transaction submitted or confirmed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Any E2/E3/E4 claim                                                           | TD-11                                     |
| 6   | **The salt reader table is `T1`.** No route exists to test; the app role holds the privilege directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Any claim that salt reads are audited                                        | `SECURITY_STATUS.md` §7.8                 |
| 7   | **Analytics/export snapshots are outside the retention and erasure controls.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | A complete erasure guarantee                                                 | TD-18                                     |
| 8   | **Retention does not reach backups, WAL or replicas.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | A complete retention guarantee                                               | `20` §7.1                                 |
| 9   | **Nothing checks that a cross-reference still points at a true statement, or that a document's header matches its body.** The §4.1 sweep found five documents and a full ADR table asserting the superseded E1–E8 range (by grepping the literal string), plus six ADRs claiming `Status: Accepted` against a register that says nothing is approved, plus two ADRs titled `REVISED 3` after being revised in revision 4. A paraphrase that never names the old range would not be found; a wrong status word and a stale revision number are invisible to both gates. |
| 10  | **The claim gate cannot catch a paraphrase, and covers `*.md` only.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | A _proof_ of cross-document consistency                                      | stated limit                              |
| 11  | **The `E1–E12` evaluation is not stored per routing attempt**, so "why was this refused" is answerable only from logs.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Auditing a refusal after the fact                                            | P2-Q9                                     |
| 12  | **No ADR is approved.** All are `ADOPTED (pending review)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Any implementation                                                           | independent review                        |

**No item on this list is closed by this report.** Its purpose is to make the list complete and
checkable, not to shorten it.

---

## 7. What this revision does NOT claim

- **Not** that SHROUDX works. There is no product code. An intent can be accepted and stored; it
  cannot be priced, routed or settled.
- **Not** that the commitment construction is implemented. The golden vector is executed by the
  validator against a JS reimplementation; `packages/crypto` does not exist.
- **Not** that the salt is confined to the platform. It is returned to the owning trader. What is true
  is narrower: never on-chain, never in a receipt, never MM-facing, never public.
- **Not** that receipt fields are chain-observable. Three of them are `SHROUDX-COMPUTED`
  counterfactuals, and `baselineIndependentlyVerifiable` is `false`.
- **Not** that purging `owner_wallet` anonymises anyone, or erases anything. The
  account→wallet→intent chain survives every purge in this design.
- **Not** that the E1–E12 prerequisite list is complete. It is source-inspected (`T1`), and R4-08 is
  recorded as `Open`.
- **Not** that the AMM is in every trade. An MM-only plan contains no `pm_amm::swap`, and with no
  baseline no plan of any kind exists.
- **Not** that the AMM is always available. Availability is conditional on E1–E12, and **E7 fails
  today**.
- **Not** that the router is provably optimal. Optimality holds only over an enumerated candidate set,
  under a tested concavity precondition, with a bounded exhaustive check (40,000 cases) that is
  **specified, not written**.
- **Not** that the DDL is production-verified. It has only ever run against PGlite, and no migration
  file exists.
- **Not** that a `T3` schema assertion proves the application behaves correctly. It proves the
  _database_ refuses an invalid state.
- **Not** that the system is anonymous, untraceable, fully confidential, or trustless. Settlement is
  public on Solana; the backend decrypts; the operator is inside the trust boundary.
- **Not** that the documents are now internally consistent. They are consistent **against the exact
  withdrawn phrasings**, enforced by a gate that cannot catch a paraphrase. And they were **not**
  internally consistent when the first pass of this revision was committed: five documents and one
  full ADR table still asserted the superseded E1–E8 range until a manual sweep found them (§4.1,
  §6 gap 9). The sweep is evidence that the first pass was incomplete, not evidence that the tree is
  now consistent.
- **Not** that any ADR is approved. **Nothing is approved until independently reviewed.**
- **No `E4` claim exists.** No transaction has been submitted, simulated, or confirmed.

---

## 8. Gate evidence (verbatim)

Every command below was executed in this working tree on 2026-12-06. Exit codes are as reported by the
shell, not inferred.

### 8.1 Schema validator

```
$ node scripts/validate-schema.mjs
document: docs/13_DATABASE_DESIGN.md
found 23 sql block(s)
  block 1: OK … block 23: OK

tables created (26):
  audit_events, audit_events_archive, auth_nonces, domain_events, domain_events_archive, executions,
  intent_commitments, intent_secrets, intents, market_makers, market_state_snapshots, markets,
  mm_api_keys, notifications, protocol_config, quotes, receipt_verifications, receipts,
  retention_watermarks, rfq_participants, rfq_sessions, routing_decision_legs, routing_decisions,
  state_transitions, users, wallet_links

foreign keys (30)   check constraints (112)
partial unique indexes (6)   transition triggers (13)

--- invariant behaviour ---
… 119 assertion lines, all prefixed '+ ' …
119 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
```

**Exit code: 0.** Assertions: **119 passed, 0 failed.** Of these, **78** are pre-revision-4 and **41**
are new (R4-01 ×2, R4-02 ×10, R4-03 ×4, R4-04 ×6, R4-05 ×8, R4-09 ×11).

**This is schema-level evidence.** It proves the DDL in the document parses and applies in document
order against a real Postgres engine (PGlite), and that the stated invariants hold behaviourally. It
does **not** prove the DDL is correct in server PostgreSQL, and it does **not** prove the application
issues these statements.

### 8.2 Schema negative controls

```
$ node scripts/validate-schema.negtest.mjs
PASS  drop executions_one_blocking_per_intent              exit=1 (want non-zero)
        broke: partial unique index MISSING: executions_one_blocking_per_intent
PASS  drop the intent transition trigger                   exit=1 (want non-zero)
        broke: illegal intent transition SUBMITTED -> SETTLED: SUCCEEDED but should have been rejected
… 28 more …
PASS  N-16 drop executions_one_blocking_per_intent         exit=1 (want non-zero)
        broke: partial unique index MISSING: executions_one_blocking_per_intent
PASS  N-17 drop executions_block_after_success trigger     exit=1 (want non-zero)
        broke: R4-03: a FAILED row cannot be appended after a CONFIRMED settlement (trigger, not index): SUCCEEDED
PASS  N-18 restore unconditional R8 delete                 exit=1 (want non-zero)
        broke: R3-02: retention job failed -> update or delete on table "rfq_sessions" violates foreign key constraint
PASS  N-19 drop the domain_events archive INSERT           exit=1 (want non-zero)
        broke: R4-04: archive/delete outcome wrong: {"aged_archived":0,"aged_remaining":2,...}
PASS  N-20 drop the R9 archive-existence delete guard      exit=1 (want non-zero)
        broke: R4-04: an unarchived event was deleted — the guard is not enforced
PASS  N-21 drop the executions same-intent composite FK    exit=1 (want non-zero)
        broke: R4-05: execution whose decision belongs to a different intent: SUCCEEDED but should have been rejected
PASS  N-22 drop the routing_decisions -> rfq_sessions composite FK exit=1 (want non-zero)
        broke: R4-05: routing decision naming an RFQ that belongs to a different intent: SUCCEEDED
PASS  N-23 weaken the leg -> quote composite FK            exit=1 (want non-zero)
        broke: R4-05: leg whose quote belongs to a different RFQ: SUCCEEDED but should have been rejected
PASS  N-24 drop the routing_leg_quote_selected trigger     exit=1 (want non-zero)
        broke: R4-05: leg binding a SUPERSEDED quote (trigger requires SELECTED): SUCCEEDED
PASS  N-25 drop executions_identity_immutable trigger      exit=1 (want non-zero)
        broke: R4-05: an execution's quote cannot be rebound after the fact: SUCCEEDED
PASS  N-26 drop the ALL_OR_NOTHING exact-size CHECK        exit=1 (want non-zero)
        broke: R4-09: ALL_OR_NOTHING with min_fill_in_raw < max_in_raw (would authorise a partial fill): SUCCEEDED
PASS  N-27 drop the PARTIAL_LINEAR rational-output CHECK   exit=1 (want non-zero)
        broke: R4-09: PARTIAL_LINEAR out = floor(in*num/den) + 1 rejected: SUCCEEDED but should have been rejected
PASS  N-28 drop quotes_terms_immutable trigger             exit=1 (want non-zero)
        broke: R4-09: a VALID quote's expiry cannot be extended: SUCCEEDED but should have been rejected
PASS  N-29 drop the intent_commitments public_terms binding CHECKs exit=1 (want non-zero)
        broke: R4-02: public_terms.amount_commitment disagreeing with the column is rejected: SUCCEEDED
PASS  N-30 drop the archive append-only triggers           exit=1 (want non-zero)
        broke: R4-04: UPDATE on domain_events_archive rejected (append-only trigger): SUCCEEDED
PASS  unmutated schema still passes                        exit=0 (want 0)

PASS: 31/31 schema negative controls behaved correctly.
```

**Exit code: 0.** Controls: **31/31 behaved correctly.** Each failed for the _right reason_: the
harness rejects a block-level parse failure as a pass reason and prints the assertion that broke.

**This is schema-level evidence.** It proves the validator is sensitive to each of the 31 guarantees.
It does not prove the guarantees are the right ones.

### 8.3 Banned-claim gate

```
$ node scripts/check-banned-claims.mjs
banned-claim gate: 43 files, 155 hits, 155 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
```

**Exit code: 0.** Rules **15** (B-01…B-15), baseline **155** entries, all with reviewed reasons.

```
$ node scripts/check-banned-claims.mjs --self-test
PASS: 32/32 banned-claim gate fixtures behaved correctly.
```

**Exit code: 0.** 32 fixtures, including 5 `mustStillHit` and 5 `mustNotHit` for the `unless` guard,
tested in both directions.

```
$ node scripts/check-banned-claims.negtest.mjs
7/7 banned-claim negative controls behaved correctly.
PASS: the banned-claim gate fails when it should, for the stated reason.
```

**Exit code: 0.**

### 8.4 Application tests

```
$ pnpm run test
 ✓ packages/config/src/index.test.ts (22 tests)
 Test Files  1 passed (1)
      Tests  22 passed (22)
```

**Exit code: 0.** **22/22, and not one of them covers an R4 finding.** The only application test file
in the repository tests configuration parsing. There is no application-level evidence for any R4
finding, and this report does not pretend otherwise.

### 8.5 Dependency audit

```
$ pnpm run verify:audit
dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
```

**Exit code: 0.** The single allowlisted high is `bigint-buffer` ≤ 1.1.5, which has no patched
version; SHROUDX never calls `toBigIntLE()` on attacker-controlled buffers (`18_SECURITY_DEPENDENCIES.md`
§4.2). The gate fails if a fix ships and the entry is not removed.

### 8.6 Banned-claim check on the revision-4 prose

The gate was run after every prose edit, and it flagged **19 of this revision's own lines** across two
rounds. None was silenced with `--update`; 15 were **reworded** so each line carries its own retraction
vocabulary, and 4 were **baselined with a reviewed reason** because they are denials, not assertions.

**Round 1 — 11 flagged, all reworded** (`11 new, 0 stale`):

| File                       | Lines | What was wrong                                                    |
| -------------------------- | ----- | ----------------------------------------------------------------- |
| `CHANGELOG.md`             | 5     | The four withdrawal bullets plus the §4.3.7 reader-table sentence |
| `docs/26_DECISION_LOG.md`  | 3     | The `W-020`/`W-021` table rows and process rule 9                 |
| `SECURITY_STATUS.md`       | 2     | Two header sentences in the revision-4 corrections list           |
| `IMPLEMENTATION_STATUS.md` | 1     | The `owner_wallet`-purge non-claim bullet                         |

**Round 2 — 8 flagged while writing this report** (`8 new, 0 stale`): 4 reworded, 4 baselined. The
four baselined lines are §7's `- **Not** that …` non-claim list, where the withdrawn phrase is the
**object of a denial** rather than an assertion — the same category the revision-3 report's non-claim
list is baselined under, with a reason that says so. Baselining them is correct; rewording them would
have meant deleting the denial.

**The lesson, recorded because it is the gate working on the document that documents it:** the first
round's 11 failures were all cases where the retraction vocabulary sat on a _neighbouring_ line. The
obvious fix — widen the `unless` guard — would have made the guard broad enough to swallow real
assertions, which is exactly what the 5 `mustStillHit` fixtures exist to prevent. The second obvious
fix — `--update` — would have taught the habit the ratchet exists to prevent. So the prose was changed
instead. **A gate that fails on its own fix notes is a gate that is still working.**

### 8.7 Clean-clone verification

A working-tree `verify` can pass while a committed tree fails, if something is uncommitted or if the
working tree is formatted differently from the index. So the exact CI sequence was executed against a
**fresh clone** of the revision-4 commit:

```
$ git clone "D:\Hackathon Project\ShroudX" .scratch-clone
Cloning into '.scratch-clone'...
done.

$ cd .scratch-clone && pnpm install --frozen-lockfile
Done in 6.8s using pnpm v10.33.0                        (exit 0)

$ pnpm run verify
verify-deps: all dependency constraints satisfied.
119 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
PASS: 31/31 schema negative controls behaved correctly.
dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
banned-claim gate: 43 files, 155 hits, 155 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
PASS: the banned-claim gate fails when it should, for the stated reason.
All matched files use Prettier code style!
      Tests  22 passed (22)
```

**Exit code: 0.** The clone was of commit `8ef0b6a` (revision 4 plus both follow-up sweeps). Every
count in §8.1–§8.6 reproduces identically in the clone, which is the point: the numbers in this report
are properties of the committed tree, not of this working directory. Clones of the two earlier
revision-4 commits (`fdf7248`, `d6830ca`) were also verified at exit 0 with the same counts;
`8ef0b6a` is the final tree.

**Three separate clean-clone runs were needed because the first two were not the end of the
revision.** Each follow-up sweep — the cross-reference sweep (§4.1) and the ADR-header sweep (§4.1,
defects 13–14) — changed files after the previous clone had already passed. A green clone is evidence
about the commit it cloned and about nothing later.

**What this does not prove.** That GitHub Actions has run. It has not — there is no remote configured
(B4). A local clone is the strongest available substitute for a CI run, and it is not the same thing as
a CI run.

---

## 9. Reviewer's checklist

Each line is answerable from the documents, in this order.

1. **`24_TRACEABILITY_MATRIX.md` §4.1** — read the ten R4 rows. Do you agree with the recorded
   observation of what was in the revision-3 tree? **R4-08 is `Open`**; check that you agree it
   cannot be closed by editing.
2. **`26_DECISION_LOG.md` §1.2** — read D-036…D-040. Do you agree with the five decisions?
3. **`08_PRIVACY_MODEL.md` §4.3.1–§4.3.8** — is the commitment construction right? Recompute the
   golden vector independently; the validator's own recomputation is not independent evidence.
4. **`13_DATABASE_DESIGN.md`** — is the DDL right? Run `pnpm run verify:schema` and
   `pnpm run verify:schema:negtest`. Then check the two things the validator cannot check: §2.7.2
   (E1–E12, not schema-testable) and §2.14.1 (is R8/R9 the retention policy you want?).
5. **`adr/ADR-0008-execution-routing.md`** §2.1, §2.1.2, §2.1.3, §4.3 — is the account graph
   complete, and is the fill contract arithmetic correct? **This is the one area where a mistake
   reaches production as a failed transaction the trader paid for.**
6. **`adr/ADR-0006-partial-plaintext.md`** §3.2.1, §3.7.1–§3.7.2, §5.1.1 — are the five operations
   and the four provenance classes the right ones, and is the reader table the right policy?
7. **`22_P2_REVIEW_PACKAGE.md`** — approve or reject the P2 DDL. **P2 implementation is blocked on
   this.**
8. **`25_OPEN_QUESTIONS.md`** — are OQ-1…OQ-11 and P2-Q1…P2-Q10 the right open list? Is anything
   missing?
9. **`SECURITY_STATUS.md` §7** and **`20_OPERATIONS.md` §7.1** — are the accepted, disclosed gaps
   acceptable, particularly TD-18 (uncontrolled snapshots) and the backup horizon?
10. **Approve nothing on the basis of this report alone.** It is a map of what changed and what did
    not; the documents are the artifact.

---

## 10. Changed files

**Documents — 15 `docs/*.md` revised + 9 ADRs (4 rows) + 1 new = 20 rows:**

| File                                               | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Findings                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `docs/13_DATABASE_DESIGN.md`                       | 26 tables, 30 FKs, 112 checks, 6 indexes, 13 triggers. `intent_commitments` extended (§2.5.3 + retained-preimage inventory); `quotes` composite key + fill-contract `CHECK`s + `quotes_terms_immutable` (§2.8); `rfq_sessions UNIQUE (id, intent_id)` (§2.7); `routing_decisions.rfq_id` + composite FKs (§2.9); `routing_decision_legs` composite FKs + `routing_leg_quote_selected` (§2.9.1); `executions` composite FK + `executions_one_blocking_per_intent` + `executions_block_after_success` + `executions_quote_selected` + `executions_identity_immutable` (§2.10); blocking matrix (§2.10.6); archive tables + `retention_watermarks` (§2.13); R8 rewritten, R9 archive-then-delete (§2.14.1); E1–E12 (§2.7.2) | R4-01…R4-05, R4-08, R4-09  |
| `docs/08_PRIVACY_MODEL.md`                         | §4.3 rewritten as the single authoritative commitment spec (§4.3.1–§4.3.8); §4.3.7 nine-row salt reader table; two-level construction rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | R4-02, R4-06               |
| `docs/adr/ADR-0006-partial-plaintext.md`           | **Retitled REVISED 4** (was REVISED 3) + revision-4 changelog block naming R4-02/R4-06/R4-07/R4-10; status line now `ADOPTED (pending review)`; §3.2.1 five operations + surviving-linkage + backup/WAL/replica/restoration tables; §3.7.1–§3.7.2 four provenance classes + 15-row field table; §5.1.1 salt policy corrected; §7.2 two-level construction                                                                                                                                                                                                                                                                                                                                                                | R4-02, R4-06, R4-07, R4-10 |
| `docs/adr/ADR-0008-execution-routing.md`           | REVISED 4 header + changelog; §2.1 E1–E12; new §2.1.2 account graph; new §2.1.3 prerequisite→instruction map; §4.3.1–§4.3.4 fill contract + integer arithmetic + 7-row vector table + immutability; §8 gates extended                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | R4-08, R4-09               |
| `ADR-0001`, `0002`, `0003`, `0005`, `0007`, `0009` | **Status lines aligned to the approval register.** All six said "**Accepted**", while `26_DECISION_LOG.md` §5 and `docs/README.md` both state every decision is `ADOPTED (pending review)` and nothing is `APPROVED`. "Accepted" is the vocabulary of an approved ADR, so the ADR bodies contradicted the register. Each now reads `ADOPTED (pending review) — NOT APPROVED` plus what actually exists                                                                                                                                                                                                                                                                                                                   | all                        |
| `docs/adr/ADR-0004-settlement-composition.md`      | **Retitled REVISED 4** (was REVISED 3) + revision-4 changelog block; status line now `ADOPTED (pending review)`; §4 prerequisite table replaced with E1–E12; §7 ATA table: three trader ATAs, 6,117,840 lamports max, charged only for missing; `creator_usdc` conditional on trader-is-creator                                                                                                                                                                                                                                                                                                                                                                                                                          | R4-08                      |
| `docs/14_API_SPECIFICATION.md`                     | revised-4 header + changelog; §2 eight new error codes; §3.12 per-field `provenance` map; §3.14 verification kit + corrected salt wording; §4 quote submission rules + `inAmountRaw`/`outAmountRaw` + arithmetic; §8 contract tests 9–11                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | R4-06, R4-07, R4-09        |
| `docs/05_INTEGRATION_VERIFICATION_PM_AMM.md`       | new §2.3.2 — 12-row account-level verification table from the IDL and `buildSwap`, labelled `T1`, with the missing devnet matrix stated                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | R4-08                      |
| `docs/25_OPEN_QUESTIONS.md`                        | OQ-10, OQ-11, P2-Q10 added; OQ-9 corrected to the two-level construction; revision-4 changelog table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | R4-02, R4-08               |
| `docs/24_TRACEABILITY_MATRIX.md`                   | §4.1 with all ten R4 rows; §7 recounted 105 → 115 with an `Open` bucket; §8 revision-4 file table; §9 gate counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | all                        |
| `docs/26_DECISION_LOG.md`                          | D-036…D-040; W-020…W-023; DF-011/DF-012; process rule 9; §5 rewritten (nothing `APPROVED`, three explicit non-assertions)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | all                        |
| `docs/02_TECHNICAL_DEBT.md`                        | TD-15 narrowed; TD-18/TD-19/TD-20 added                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | R4-08, R4-10               |
| `docs/06_PRODUCT_REQUIREMENTS.md`                  | §2 E1–E8 → E1–E12 in the AMM-availability requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | R4-08                      |
| `docs/07_THREAT_MODEL.md`                          | T-10: the AMM-only alternative is available only when E1–E12 hold                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | R4-08                      |
| `docs/10_FEATURE_ACCEPTANCE_CRITERIA.md`           | F5 rows: conditional on E1–E12, not E1–E8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | R4-08                      |
| `docs/12_DOMAIN_MODEL.md`                          | §7 AMM prerequisites E1–E12; §8 pseudo-code comment updated                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | R4-08                      |
| `docs/21_RESPONSIBILITY_MATRIX.md`                 | AMM-only plan requires all of E1–E12                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | R4-08                      |
| `docs/22_P2_REVIEW_PACKAGE.md`                     | Q7 wording: "field-level-redaction limit" (banned-claim B-12)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | R4-10                      |
| `docs/README.md`                                   | Status header moved to "revised twice"; new revision-4 review-response index table; ADR list marked REVISED 4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | all                        |
| `docs/28_REVISION_4_REPORT.md`                     | **New.** This document                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | all                        |

**Scripts and data (4):**

| File                                  | Change                                                                                                                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/validate-schema.mjs`         | 26 tables / 6 indexes / 13 triggers / **119 assertions**; helpers `publicTerms()`, `commitmentRow()`, `canonicalTerms()`, `recomputeCommitment()`; six R4 assertion blocks |
| `scripts/validate-schema.negtest.mjs` | **31 controls**; N-01 repointed at `executions_one_blocking_per_intent`; N-16…N-30 added; rejects parse failures as pass reasons                                           |
| `scripts/check-banned-claims.mjs`     | Rules B-11…B-15 with a narrow `unless` retraction guard; **32 self-test fixtures** in both directions                                                                      |
| `scripts/banned-claims-baseline.json` | Regenerated to **155** reviewed entries, each with a reason true of that line                                                                                              |

**Status documents (4):** `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `SECURITY_STATUS.md`,
`CHANGELOG.md` — all moved to revision-4 counts and revision-4 non-claims.

**The arithmetic:** 24 revised documents (15 `docs/*.md` + 9 ADRs) + 1 new document + 4 status
documents + 3 scripts + 1 data file = **33 files**, which is exactly what
`git diff --name-only aa6576d` reports.

---

## 11. Closing note

The review asked for ten specific things to be investigated rather than asserted. Nine were
investigated and corrected. **One is still open, and it is recorded as open.**

The pattern worth noticing is that **four of the ten findings were claims that were simply not true**,
and none of them was a code defect — they were sentences in documents that a reviewer or a user would
have relied on. The banned-claim gate exists because per-document fixing does not converge: revision 3
corrected twelve documents and a sweep found ten more. **Revision 4's four new rules flagged 19 of its
own lines while it was being written** — 15 were reworded, 4 baselined as denials (§8.6). That is the
mechanism working, and it is still a spell-checker for known phrasings, not a proof of consistency.

The second pattern is that **two guarantees were prose that had never been implemented** — an
immutability trigger and an after-success block — and both would have shipped as "we thought of that".
They were found by reading the DDL against the sentence that described it, which is the only technique
that finds them.

The third is that **R4-08 cannot be closed by this process at all.** A corrected prerequisite list is
not a proven one, and a trade that fails on a missing ATA inside a composed transaction costs the
trader real lamports. It is the only `Open` row in the traceability matrix, and it will stay open until
a devnet matrix runs.

The fourth is the one this revision learned the hard way. **Correcting the canonical statement of a
fact does not correct its copies.** The first pass fixed `13` §2.7.2 and `ADR-0008` §2.1 and left five
documents and an entire `ADR-0004` §4 table still asserting E1–E8 — including the wrong "two ATAs" that
R4-08 was specifically about. They were found by a manual grep for the old range, days after the
"corrected" revision was committed, and **no gate in this repository would have caught them**: the
validator tests DDL, and the claim gate tests withdrawn phrasings. A reader opening the wrong document
would have gotten a confidently-stated, superseded answer, and the fact that the right answer existed
elsewhere would not have helped. That is now gap 9 in §6, and it is unresolved.
