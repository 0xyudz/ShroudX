# IMPLEMENTATION_STATUS.md

**Last updated:** 2026-12-07 (revision 6 — bounded implementation revision)
**Phase:** P1 (foundation) — **complete and green**. P2 (database) — **designed; validated against
PGlite _and_ a real PostgreSQL 19.0 server; concurrency still unproven; awaiting review**. P3/P4 —
**not started**.
**Overall gate:** `pnpm run verify` → **exit 0** (17 gates, local). **CI PASSED on the final SHA**
(`95fbbfe`): both jobs green — run [47655761136](https://github.com/0xyudz/ShroudX/actions/runs/47655761136).

This file reports what is actually built and verified. Anything not verified is marked
`NOT VERIFIED` rather than assumed. Every claim below has a command, a test name, or an
evidence script behind it.

**Revision 6 changes (bounded implementation).** Revision 6 converted Revision 5's findings into
committed, gated artifacts. It added **real code** for the first time since Phase 1 — a commitment
library and an AMM quote engine — plus a real-PostgreSQL verification path:

| Workstream             | Result                                                                                                                                                    | Disposition                 | Evidence             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------- |
| A — commitment + salt  | `packages/crypto` implements the two-level commitment; 48 tests, 11/11 mutants; R4-02 gate repaired (124/124, 6/6 mutants)                                | `VERIFIED WITH LIMITATIONS` | `docs/34`, `docs/35` |
| B — CI enforcement     | 17 gates wired (was 13); `ci.yml` 19 named steps + `real-postgres` job; 83 negative controls; EOL gate no longer vacuous                                  | `VERIFIED WITH LIMITATIONS` | `docs/36`            |
| C — AMM quote engine   | `packages/predict-adapter/src/amm/`: 1314 quote vectors + 8 rejections + 28 LUT + 20 arith, all bit-exact against pinned source; 237 tests; 18/18 mutants | `VERIFIED WITH LIMITATIONS` | `docs/37`            |
| D — PostgreSQL runtime | Real **PostgreSQL 19.0** server: 23/23 DDL blocks, 20/20 assertions, 5/5 controls; triggers, grants, salt CHECK, concurrency, jsonb all verified          | `VERIFIED WITH LIMITATIONS` | `docs/38`            |

**Revision 6 moved no phase to "done", approved no ADR, closed no open question, and promoted no
evidence tier past `T2`.** OQ-1 stays **open** (the port matches _source_, not the deployed BPF, whose
bytecode differs between devnet and mainnet). OQ-12 stays **open** — the canonicalization decision
(D-044) is **`PROPOSED — PENDING REVIEW`**, so the commitment digest is not settled. Two new debts were
recorded (**TD-24**: no AEAD/Ed25519) and three were narrowed without being closed (TD-21, TD-22,
TD-23).

**Revision 6 also found two defects in its own new gate** (R6-SELF-01): a privilege assertion that passed
vacuously because a cluster-global `CREATE ROLE` abort took all 18 GRANTs with it, and a salt `CHECK` that
could be deleted undetected. Both were caught by negative controls and fixed. See `docs/38` §2.1.

**Revision 5 changes (independent validation).** No application code was added and no gate was
changed. Revision 5 re-tested the design against the real PREDICT program, a PostgreSQL runtime and
the CI harness across five workstreams:

| Workstream                 | Result                                                                       | Evidence                                         |
| -------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------ |
| A — exact AMM quote (OQ-1) | Approach A bit-exact in a harness (40/40); **no production port; OQ-1 open** | `docs/29_AMM_QUOTE_FEASIBILITY.md`               |
| B — settlement accounts    | Account/signer graph `E1`/`E2`; **`E3`/`E4` blocked** (unfunded wallet)      | `docs/30_SETTLEMENT_FEASIBILITY.md`              |
| C — PostgreSQL runtime     | **`BLOCKED`** — no server; PGlite 0.6.1 only                                 | `docs/32` §6, `docs/33` §4                       |
| D — commitment & privacy   | **`NOT VERIFIED`** — R5-D-01/02/03; OQ-12 open                               | `docs/31_COMMITMENT_AND_PRIVACY_VERIFICATION.md` |
| E — CI & reproducibility   | Gates pass and fail closed; **3 unwired; EOL vacuous**                       | `docs/32_CI_AND_EVIDENCE_AUDIT.md`               |

**Revision 5 moved no phase, approved nothing, closed no open question, and promoted no evidence
tier.** P2 is no longer described as "PostgreSQL-validated" — it is validated against **PGlite**, and
the PostgreSQL path is `BLOCKED` (TD-22). The AMM quote is proven _feasible_, not _built_ (TD-21).
OQ-1 is resolved in principle, not closed.

**Revision 4 changes:** the schema validator grew from 79 to **119** behavioural assertions and from
16 to **31** negative controls; the DDL from 22 to **23** `sql` blocks, 23 to **26** tables
(`domain_events_archive`, `audit_events_archive`, `retention_watermarks` added), 23 to **30** foreign
keys and 6 to **13** triggers. The banned-claim gate grew from 10 to **15** rules, from 17 to **32**
self-test fixtures and from 147 to **155** reviewed baseline entries. Ten review findings
(R4-01…R4-10) were reproduced against the actual revision-3 tree and addressed across **33 changed
files** — nineteen documents, nine ADRs, four root status documents and four script/data files.
**No application code was added.** There is still no routing, settlement, retention job
runner, or API implementation — those remain blocked on review and on OQ-1.

**What revision 4 did not change: no phase moved, no ADR was approved, no open question was closed,
and no evidence tier was promoted.** The schema layer is better tested and the privacy claims are
narrower; the system is not more built. **R4-08 remains `Open`** — its prerequisite list is
source-inspected, not executed (OQ-10, OQ-11).

**Revision 3 changes (retained for provenance):** the schema validator grew from 48 to **79**
behavioural assertions and from 9 to **16** negative controls, the DDL from 17 to **22** `sql` blocks
and 22 to **23** tables (`intent_commitments` added), and six cross-document findings (R3-01…R3-06)
were corrected across twelve documents.

**Revision 2 changes (retained for provenance):** the schema validator grew from 4 to 48 behavioural
assertions, a negative control for it was added (`verify:schema:negtest`, 9/9), the config suite went
21 → 22 tests, and the review response added `docs/24_TRACEABILITY_MATRIX.md`,
`docs/25_OPEN_QUESTIONS.md` and `docs/26_DECISION_LOG.md`.

---

## 1. Phase status

| Phase | Scope                                             | Status                                                                                                      | Evidence                                                                                 |
| ----- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 0     | Repository & dependency audit                     | **Complete**                                                                                                | `docs/00_REPOSITORY_AUDIT.md`, `docs/03_DEPENDENCY_AUDIT.md`                             |
| 1     | Requirements, threat model, privacy, architecture | **Complete — revised, unapproved**                                                                          | `docs/06`–`docs/21`, 9 ADRs, `docs/24`–`docs/26`                                         |
| 2     | Database schema (DDL + migrations)                | **Designed — validated against PGlite _and_ real PostgreSQL 19.0; concurrency unproven; no migration file** | `docs/13`; `verify:schema` → PASS (PGlite); `verify:pg` → 20/20 (real server); `docs/38` |
| 3     | Foundation: workspace, config, CI, gates          | **Complete**                                                                                                | §2 below                                                                                 |
| 3b    | Crypto commitment + AMM quote engine              | **Implemented — `VERIFIED WITH LIMITATIONS`; unapproved**                                                   | `docs/34`, `docs/35`, `docs/37`; `packages/crypto`, `packages/predict-adapter/src/amm`   |
| 4     | PREDICT adapter (read path)                       | **Not started**                                                                                             | blocked on ADR-0004/0008 review                                                          |
| 5     | Core trading lifecycle                            | **Not started**                                                                                             | —                                                                                        |

**Nothing in Phase 4+ is implemented.** There is no trading code, no mock, and no stub that
returns fabricated data. This is deliberate: ADR-0004 and ADR-0008 are unapproved.

**Phase 3b is a primitive, not a product.** `packages/crypto` computes and verifies a commitment but
has **no AEAD and no Ed25519** (TD-24), so it is not a privacy layer. `packages/predict-adapter/src/amm`
quotes a swap from already-fetched reserves but is **not wired to any router, RFQ or settlement path**,
so `receipts.amm_baseline_evidence` is still `NULL` (TD-13) and the split optimizer stays blocked.

**No phase is `APPROVED`.** `docs/26_DECISION_LOG.md` §5 records that every ADR, the architecture
document and the schema are `ADOPTED (pending review)`. Nothing carries `APPROVED` status, and no
document in this repository claims otherwise. `D-044` (canonicalization) is explicitly
**`PROPOSED — PENDING REVIEW`**.

---

## 2. What is implemented (P1)

### 2.1 Workspace and toolchain

| Item            | Detail                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Package manager | `pnpm@10.33.0`, workspace `apps/*` + `packages/*`                                                                                                                              |
| Node            | `>=22 <25` (engines-enforced)                                                                                                                                                  |
| TypeScript      | 5.9.3, `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noUnusedLocals/Parameters`, `verbatimModuleSyntax` |
| Lint            | ESLint 9 flat config, `recommendedTypeChecked`                                                                                                                                 |
| Format          | Prettier 3, `format:check` in CI                                                                                                                                               |

### 2.2 Architectural enforcement (lint rules, not conventions)

`eslint.config.mjs` makes ADR-0001/0002 mechanically true rather than aspirational:

- `@pm-amm/sdk`, `@pm-amm/sdk/math`, `@solana/web3.js`, `@solana/spl-token`,
  `@anchor-lang/core` may only be imported inside `packages/predict-adapter`.
- `@noble/*` may only be imported inside `packages/crypto`.
- `no-explicit-any`, `no-floating-promises`, `no-misused-promises`, `require-await`,
  `switch-exhaustiveness-check`, `no-empty` (no empty catch), `no-console`.

Verified: `pnpm run lint` → exit 0.

### 2.3 Strict configuration (`packages/config`)

Typed, validated, **fail-closed** configuration. `loadConfig()` throws `ConfigError` listing
**every** problem at once. Cross-field invariants enforced:

| Invariant                                            | Why                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| Collateral mint must match the selected cluster      | A cluster/mint mismatch would silently trade the wrong asset                |
| `mainnet-beta` cannot use a `localhost` RPC          | Prevents a mainnet config from being satisfied by a local validator         |
| Secondary RPC must differ from primary               | Otherwise the "cross-check" is meaningless                                  |
| Session secret must differ from the master key       | Operational key separation                                                  |
| Master key / session secret must be exactly 32 bytes | Wrong length = broken crypto                                                |
| Pubkeys validated as base58, **43 or 44 chars**      | Solana keys are 43 _or_ 44 (verified: `7xBof5AD…` is 43, `GV1FMGHR…` is 44) |

`redactConfig()` is the only loggable shape: secrets → `[redacted]`, RPC URLs stripped of
credentials and query parameters.

**Tests: 22 passing** (`packages/config/src/index.test.ts`), including:

- `produces a frozen, typed config from a valid environment`
- `reports every problem at once, not just the first`
- `rejects a master key that is not exactly 32 bytes`
- `rejects a plaintext http RPC that is not localhost`
- `rejects the devnet mint on mainnet-beta` / `rejects the mainnet mint on devnet`
- `rejects reusing the master key as the session secret`
- `never exposes secrets` / `strips RPC credentials and query parameters before logging`
- `defaults split routing on and legs to 2 when unspecified`
- `rejects a max-legs value beyond the v1 capability (ADR-0008 §8)`
- `bounds the re-route budget (ADR-0008 §6)` — `SHROUDX_ROUTING_MAX_REQUOTES` in `0..5`, default 2
- `exposes no minimum-AMM-share knob and no require-AMM-leg knob (ADR-0008 §7)`
- `does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all`

The last two are the regression guards for the deleted routing floor. `requireAmmLeg` was
**removed from the schema, the type and the environment example** — not defaulted to `false` —
because a retained knob that can only be `false` is dead configuration that falsely implies the
product can be configured to pin an AMM leg.

### 2.4 Gates

| Gate                              | Command                          | Status                               |
| --------------------------------- | -------------------------------- | ------------------------------------ |
| Dependency constraints            | `pnpm run verify:deps`           | ✅ exit 0                            |
| **Schema validation (P2)**        | `pnpm run verify:schema`         | ✅ **119/119**                       |
| **Schema negative control**       | `pnpm run verify:schema:negtest` | ✅ **31/31**                         |
| **Banned-claim gate**             | `pnpm run verify:claims`         | ✅ **155 baselined, 0 new, 0 stale** |
| **Banned-claim negative control** | `pnpm run verify:claims:negtest` | ✅ **7/7**                           |
| Dependency audit                  | `pnpm run verify:audit`          | ✅ exit 0                            |
| Format                            | `pnpm run format:check`          | ✅ exit 0                            |
| Lint (incl. import boundaries)    | `pnpm run lint`                  | ✅ exit 0                            |
| Typecheck                         | `pnpm run typecheck`             | ✅ exit 0                            |
| Tests                             | `pnpm run test`                  | ✅ 22/22                             |
| Secret scan                       | `node scripts/scan-secrets.mjs`  | ✅ exit 0                            |
| Full gate                         | `pnpm run verify`                | ✅ exit 0                            |

#### 2.4.0 Banned-claim gate (`scripts/check-banned-claims.mjs`)

Revision 3's own review process produced the finding this gate answers. The first pass corrected the
twelve documents the six findings **named**; a second manual sweep then found **ten more** documents
still asserting the same defects — one of them a Phase-0 evidence table marking a nonexistent SDK
helper `✅ verified`, another a dependency policy granting a vendoring exception for a file that does
not exist. Per-document fixes do not converge, so the unit of enforcement is the **phrase**.

| Property               | Value                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules                  | **15** (`B-01`…`B-15`): salt location, receipt mutation, share floor, deleted knob, nonexistent helpers, unconditional AMM availability, AMM-in-every-trade, anonymity claims, plaintext denial, unverifiable-baseline claims, plus revision 4's B-11 (salt-never-leaves), B-12 (anonymisation), B-13 (receipt-fields-all-on-chain), B-14 (two-ATAs), B-15 (baseline-independently-verifiable) |
| Files scanned          | **54** markdown files                                                                                                                                                                                                                                                                                                                                                                          |
| Hits                   | **155**, all baselined with a line-specific reason                                                                                                                                                                                                                                                                                                                                             |
| New violations         | **0**                                                                                                                                                                                                                                                                                                                                                                                          |
| Stale baseline entries | **0**                                                                                                                                                                                                                                                                                                                                                                                          |
| Self-test              | **32/32** fixtures                                                                                                                                                                                                                                                                                                                                                                             |
| Negative controls      | **7/7**, including a control-of-controls                                                                                                                                                                                                                                                                                                                                                       |

```
banned-claim gate: 54 files, 155 hits, 155 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
```

> **Revision 6.1 correction (D-8).** The file count read **53** at Revision 6. This audit added
> `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md`, which the gate scans, so the same command now prints
> **54 files** with the hit and baseline counts unchanged at 155/155. Both figures were regenerated by
> running the gate, not adjusted by hand. See `docs/39` §10 D-8.

**It is a ratchet, not a linter.** `scripts/banned-claims-baseline.json` records each occurrence a
human reviewed as legitimate, keyed by `file | rule | SHA-256(normalized line)`, with a reason that is
true of that specific line. The gate fails on a **new** occurrence (the ratchet only turns one way)
and on a **stale** entry (the baseline cannot rot into permissions for text that no longer exists).
`--update` preserves existing reasons, so regeneration cannot silently downgrade them.

**Why not a smarter matcher.** The first version tried to infer from the line whether it _asserted_
or merely _mentioned_ the claim, via an allow-token list. The self-test caught it passing
`"the knob defaults to false"` — because `false` was an allow token. That is the dangerous direction:
a claim that a deleted config key still exists would have shipped. Every added exception was a hole,
so the approach was abandoned rather than tuned.

**Revision 4 added a narrow `unless` guard, and it is tested in both directions.** Rules B-11…B-15
match phrasings that also appear in the _withdrawal tables that retract them_ — a findings table row
quoting "salt never leaves the platform" in order to record that it is withdrawn. Flagging retractions
trains reviewers to run `--update` blind, which destroys the ratchet. Each new rule therefore carries
a second pattern that cancels the hit on the same line when the line contains retraction vocabulary
(`withdrawn`, `is false`, `must not`, `not`, `?`, …). The guard is dangerous in the opposite
direction, so the self-test has **two** fixture sets: `mustStillHit` (the same claim with no
retraction vocabulary, which must be caught) and `mustNotHit` (real withdrawal sentences, which must
not be). 32/32 pass. Without `mustStillHit`, the guard could be widened until the gate was decorative
and every fixture would still pass.

**Whitespace is collapsed before hashing.** Prettier realigns markdown tables on every
`pnpm run format`; keying on raw text made the gate fail on formatting-only churn (the first run after
format produced 10 new + 10 stale, all padding), which is the fastest way to train a reviewer to run
`--update` blind. Every word must still match, so a reworded line is still a new violation.

**What it cannot do.** It cannot catch a **paraphrase** — "the AMM will always be there as a backstop"
passes every rule — and it covers `*.md` only, so a withdrawn claim restated in a TS comment or a UI
string is not caught. It is a spell-checker for known-bad phrasings, not a semantic proof of
consistency. Both limits are recorded in the script header and in `TESTING_STATUS.md` §1.0.0 so the
claim cannot drift from the mechanism.

#### 2.4.1 Schema validation evidence (P2 review package)

`scripts/validate-schema.mjs` extracts every ```sql block from `docs/13_DATABASE_DESIGN.md` and
executes them **in document order** against PGlite (a real Postgres engine), then asserts the
documented invariants **behaviourally** — 124 assertions, each tied to a review finding.

```
document: docs/13_DATABASE_DESIGN.md
found 23 sql block(s)
  block 1..23: OK

tables created (26):
  audit_events, audit_events_archive, auth_nonces, domain_events, domain_events_archive, executions,
  intent_commitments, intent_secrets, intents, market_makers, market_state_snapshots, markets,
  mm_api_keys, notifications, protocol_config, quotes, receipt_verifications, receipts,
  retention_watermarks, rfq_participants, rfq_sessions, routing_decision_legs, routing_decisions,
  state_transitions, users, wallet_links

foreign keys (30)   check constraints (112)
partial unique indexes (6)
transition triggers (13):
  intents: intents_state_guard
  intent_commitments: intent_commitments_append_only
  quotes: quotes_terms_immutable
  quotes: quotes_state_guard
  executions: executions_block_after_success
  executions: executions_quote_selected
  executions: executions_identity_immutable
  executions: executions_state_guard
  routing_decision_legs: routing_leg_quote_selected
  receipts: receipts_append_only
  receipt_verifications: receipt_verifications_append_only
  domain_events_archive: domain_events_archive_append_only
  audit_events_archive: audit_events_archive_append_only

--- invariant behaviour ---
124 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
```

**What revision 4 added to the validator.** Forty-one new assertions in six blocks, each keyed to a
finding and each with a matching negative control (§2.4.2):

| Block     | Assertions | What it proves                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R4-01** | 2          | R8 retains an RFQ referenced by a decision, a leg and a `CONFIRMED` execution, prunes an unreferenced aged one, and the retained leg still resolves to its quote and terms                                                                                                                                                                                                                         |
| **R4-02** | 10         | The golden vector reproduces; an independently-ordered terms object produces the identical digest; all 8 preimage components are binding; the commitment recomputes from retained `public_terms` **after** the retention job purged the intent mirrors; four `public_terms`-vs-column disagreements are rejected; one fully consistent row is accepted (control); no receipt row contains the salt |
| **R4-03** | 4          | A retry after a definitive `FAILED` is permitted; no new `BUILDING` after `CONFIRMED`; a `FAILED` row cannot be appended after `CONFIRMED` (trigger, not index); exactly one `FAILED` + one `CONFIRMED` exist                                                                                                                                                                                      |
| **R4-04** | 6          | Aged events archived then deleted while the fresh one is untouched; watermarks advanced; the R9 `DELETE` refuses an unarchived aged event; a second run is idempotent; both archives are append-only by trigger                                                                                                                                                                                    |
| **R4-05** | 8          | Cross-intent execution rejected; cross-RFQ decision rejected **with a positive control**; cross-RFQ leg rejected; `SUPERSEDED` quote binding rejected; MM quote that is not a leg of its own decision rejected; execution quote cannot be rebound; execution intent cannot be rebound                                                                                                              |
| **R4-09** | 11         | `PARTIAL_LINEAR` exact rational output accepted and off-by-one rejected; two rounding vectors (exact and ceiling); `ALL_OR_NOTHING` with a range rejected; `ALL_OR_NOTHING` below `max_in_raw` rejected; four immutability refusals on `SELECTED`/`VALID` quotes; a state-only update still permitted (control)                                                                                    |

**Exit code is trustworthy — and this was a real defect, found and fixed during revision 3.** The
script sets `process.exitCode` after `await db.close()` instead of calling `process.exit()`: PGlite's
WASM runtime holds live libuv async handles, and forcing exit during teardown trips
`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94` on Windows,
which masks a passing run as exit code `0xC0000409`.

That rule covered the _early-exit_ path but not an exception thrown **out of** `runAssertions()`.
Negative control N-09 exposes it: the mutant removes `tx_state`, so the aged-retention fixture's
`INSERT` (which names `tx_state`) threw, the throw escaped into teardown, and the process died with
`0xC0000409` — which the harness read as a passing non-zero exit. A crash was being scored as a
detected invariant. `runAssertions()` is now wrapped: an escaped exception is reported in the
assertion channel (`x validator aborted before completing its assertions: ...`) and sets
`exitCode = 1`. N-09 now exits `1` and names the assertion it broke.

This validator found **eleven real defects** across four revisions — each one would have shipped:

1. **DDL was not in dependency order** (revision 1). `rfq_participants` referenced
   `market_makers` before it existed.
2. **`routing_decisions.superseded_by` was unsatisfiable** (revision 2). The self-FK requires the
   successor to exist before the predecessor is superseded; the one-live partial index requires
   the predecessor to be superseded before the successor is inserted. No ordering works. Removed;
   successor is `(intent_id, attempt + 1)`.
3. **A single quotes index forbade price revisions.** One index over
   `('RECEIVED','VALID','SELECTED')` rejects a revision that arrives while the prior quote is
   still `VALID`. Split into two partial indexes.
4. **`BUILDING → SUBMITTED` was the wrong fix for a failing assertion.** The validator's failure
   was a test bug (an AMM-only execution must pass through `AWAITING_TRADER_SIG`); adding the edge
   would have permitted submitting an unsigned transaction. The test was fixed, not the state
   machine.
5. **Zero-row `UPDATE`s reported as passes.** An `UPDATE` matching no rows "succeeds" in Postgres,
   so a typo'd fixture id could masquerade as a satisfied invariant. Every mutating assertion now
   proves its target row exists first.
6. **The `tx_state` constraint was a deny-list** (revision 3). Written as "signed states may not be
   `NOT_BUILT`", it left `EXPIRED` + `NOT_BUILT` permitted — a pair with no meaning. Found by
   enumerating all 24 `(state, tx_state)` pairs rather than testing the ones that came to mind;
   rewritten as an allow-list.
7. **A negative control scored a crash as a pass** (revision 3, above). The harness's own
   wrong-reason detection could not see it, because the exit code was non-zero for the wrong reason.
8. **N-23 weakened a foreign key instead of dropping it** (revision 4). The mutation left a
   syntactically invalid fragment, so the control "passed" on a parse error rather than on the
   invariant. The harness now rejects a block-level parse failure as a pass reason and prints which
   assertion broke.
9. **N-28/N-29 initially passed for the wrong reason** (revision 4). The `public_terms` binding
   assertions were not sensitive to the mutation because the fixture never reached the `CHECK`. Fixed
   by adding a VALID-state quote fixture and four `public_terms` binding assertions.
10. **A cross-RFQ decision assertion was rejected for the wrong reason** (revision 4). It failed on a
    `NOT NULL` violation before reaching the composite FK. Fixed with a dedicated intent `I9` and its
    own RFQ `R9`, plus a positive control proving the same decision is accepted with its own RFQ.
11. **`13_DATABASE_DESIGN.md` §2.8 claimed a `BEFORE UPDATE` immutability trigger that did not
    exist** (revision 4). A prose-only guarantee. `quotes_terms_immutable` was written to make the
    claim true, and N-28 proves it is load-bearing.

**What the validator does not prove.** That the design is right; that the indexes perform at scale;
that the transition table is complete (`db/state-machine.test.ts` is specified and unwritten); real
concurrency (PGlite is single-connection — TD-1, P2-Q3); or that the **application** issues these
statements. It executes the retention job _as written in the document_, against a synthetic fixture.
It cannot prove a scheduler runs it, or that it reaches backups and replicas.

**It also does not prove the DDL is production-correct.** There is **no migration file** (TD-20).
The validator executes SQL blocks extracted from a Markdown document against PGlite; a Drizzle
migration run against server PostgreSQL is a different artifact and has never been executed.
Production-migration verification is **outstanding**, and this file says so rather than implying
otherwise.

#### 2.4.2 Schema negative control (`scripts/validate-schema.negtest.mjs`)

A validator that has never been observed to fail is not evidence. This harness mutates a **copy**
of the schema document in `.scratch/schema-negtest/mutant.md` — the tracked document is never
written, so a crash cannot corrupt it — removing exactly one review-mandated guarantee per case:

```
PASS  drop executions_one_blocking_per_intent              exit=1 (want non-zero)
        broke: partial unique index MISSING: executions_one_blocking_per_intent
PASS  drop the intent transition trigger                   exit=1 (want non-zero)
        broke: illegal intent transition SUBMITTED -> SETTLED: SUCCEEDED but should have been rejected
PASS  drop the receipt at-least-one-leg CHECKs             exit=1 (want non-zero)
        broke: receipt with neither AMM nor MM leg: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(rfq_id, mm_id, version)                  exit=1 (want non-zero)
        broke: duplicate (rfq, mm, version): SUCCEEDED but should have been rejected
PASS  drop routing_decisions_one_live                      exit=1 (want non-zero)
        broke: second live routing decision for same intent: SUCCEEDED but should have been rejected
PASS  make intent mirrors NOT NULL (retention breaks)      exit=1 (want non-zero)
        broke: intent mirrors can be purged once explicitly flagged: REJECTED -> null value in column "outcome"
PASS  allow UNKNOWN -> BUILDING retry                      exit=1 (want non-zero)
        broke: UNKNOWN -> BUILDING retry transition: SUCCEEDED but should have been rejected
PASS  drop UNIQUE(idempotency_key)                         exit=1 (want non-zero)
        broke: duplicate idempotency_key: SUCCEEDED but should have been rejected
PASS  N-09 revert to nullable tx + NOT NULL-or-purged CHECK exit=1 (want non-zero)
        broke: R3-03: initial BUILDING execution with tx_state='NOT_BUILT' (no tx yet): REJECTED -> column "tx_state"
PASS  N-10 drop the tx_state <-> unsigned_tx_b64 pairing CHECKs exit=1 (want non-zero)
        broke: R3-03: unsigned_tx_b64 nulled without tx_state='PURGED': SUCCEEDED but should have been rejected
PASS  N-11 add DELETE FROM intent_commitments to the retention job exit=1 (want non-zero)
        broke: R3-02: retention job failed -> intent_commitments is append-only: DELETE is not permitted
PASS  N-12 drop the receipts append-only trigger           exit=1 (want non-zero)
        broke: receipts DELETE rejected (append-only trigger): SUCCEEDED but should have been rejected
PASS  N-13 drop the owner_wallet purge pairing CHECKs      exit=1 (want non-zero)
        broke: R3-04: owner_wallet nulled without wallet_purged_at: SUCCEEDED but should have been rejected
PASS  N-14 drop the baseline_state payload/reason pairing  exit=1 (want non-zero)
        broke: R3-05: baseline payload present but baseline_state='PENDING': SUCCEEDED but should have been rejected
PASS  N-15 rename a partial unique index                   exit=1 (want non-zero)
        broke: partial unique index MISSING: quotes_one_pending_per_mm_rfq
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

Each case also prints **which assertion broke**, and the harness rejects a parse failure as a pass
reason. "Exited non-zero" is not accepted as evidence, because a mutant that merely breaks the DDL's
syntax would satisfy that without testing anything. N-09 and N-11 required a _consistent_ multi-line
revert rather than one deleted line, since the guarantee they target is referenced in more than one
place.

Control 3 originally failed for an instructive reason: the "at least one leg" invariant is enforced
by **two** `CHECK`s (a leg must consume input and produce output), so removing one was masked by
the other. The control now removes both — the guarantee, not one of its two enforcements.

**N-16…N-30 are the revision-4 controls**, one per corrected invariant: the blocking-execution index
and its trigger (R4-03), R8's `NOT EXISTS` guard (R4-01), archive-then-delete and the archive guard
(R4-04), the four composite FKs and two binding triggers (R4-05), the two fill-contract `CHECK`s and
the immutability trigger (R4-09), and the `public_terms` binding `CHECK`s (R4-02). Three of them
initially passed for the wrong reason and were fixed rather than accepted:

- **N-23** weakened a foreign key instead of dropping it, leaving a syntactically invalid fragment —
  the control "passed" on a parse error. The harness now rejects a block-level parse failure as a
  pass reason.
- **N-28/N-29** were not sensitive to their mutations because the fixture never reached the `CHECK`.
  Fixed by adding a VALID-state quote fixture and four `public_terms` binding assertions.
- A cross-RFQ decision assertion was rejected for the **wrong reason** — a `NOT NULL` violation
  before the composite FK was reached. Fixed with a dedicated intent `I9` and its own RFQ `R9`, plus
  a positive control proving the same decision is accepted with its own RFQ.

The final case matters as much as the mutations: if the unmutated document also failed, every
control above would be vacuous.

### 2.5 Dependency verification (`scripts/verify-deps.mjs`)

**Fail-closed**: if the tree cannot be read, or a required package is absent, it exits non-zero.
(A verification gate that silently skips is worse than no gate — this was a real bug, now fixed.)

Enforced: one copy of `@solana/web3.js` (R2), on the v1 line (R3), no `@solana/kit` (R4),
`@pm-amm/sdk` pinned to `0.2.0` (R5).

```
verify-deps: OK    @solana/web3.js 1.99.0 (single copy, v1 line)
verify-deps: OK    @pm-amm/sdk 0.2.0
verify-deps: OK    @solana/spl-token 0.4.15
verify-deps: OK    @anchor-lang/core 1.2.2
verify-deps: all dependency constraints satisfied.
```

### 2.6 Secret scanning (`scripts/scan-secrets.mjs`)

Detects Solana keypair arrays, private key blocks, AWS key ids, and literal credential
assignments. **Verified with negative controls** (both rules fire on planted secrets, and the
files were removed afterwards):

```
leaktest_probe.txt:1  [generic-api-key-assignment] A credential appears to be assigned a literal value.
leaktest_probe.txt:1  [solana-keypair-json] Looks like a Solana secret key array. Never commit keypairs.
```

Two real bugs were found and fixed during verification: `\s*` spanned newlines (false positive
on the _next_ line's variable name), and the scanner skipped `.scratch/` so an early negative
control silently passed.

### 2.7 CI

`.github/workflows/ci.yml`: frozen-lockfile install → dependency constraints → **schema
validation** → **schema negative control** → **dependency audit gate** → format → lint → typecheck
→ tests → secret scan.

**The repository exists** (git initialized, branch `main`, committed) and **a remote is configured**:
`origin` → `https://github.com/0xyudz/ShroudX.git`, with revisions 1–5 pushed. The revision-2 note that
"no remote is configured" was true then and is stale now; it is corrected here.

**A green CI run on the final SHA was observed.** Run
[47655761136](https://github.com/0xyudz/ShroudX/actions/runs/47655761136) executed against
`95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1` and **both jobs completed `success`**: `verify` (19 named
steps, all green) and `real-postgres` (3 named steps, green, against a `postgres:16` service container).
The `gh` CLI is not installed on the work machine, so the run was observed through the public GitHub
Actions REST API instead; the run's `head_sha` matches `git rev-parse HEAD` exactly.

> **Revision 6.1 correction.** This paragraph previously cited run 47654303290 / `a51f7a0` and
> "`real-postgres` (2 steps)". `a51f7a0` is the parent commit; its run is genuinely green, but it is not
> the final SHA's run. The final SHA is `95fbbfe`, and its run is 47655761136. `real-postgres` has
> 3 named steps (13 including setup/teardown). See `docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md` §6 D-1,
> D-4.

What _has_ been proven is stronger than "the workflow file parses": the exact CI command
sequence was executed against a **fresh clone** of the repository, on a clean install, and passed —
twice for revision 1, twice more as revision 2 was corrected, and once more for revision 3 (recorded
below).

**Revision 3 working-tree gate** (`pnpm run verify`, run after the last document edit):

```
found 22 sql block(s)                 -> block 1..22: OK
tables created (23)   foreign keys (23)   check constraints (99)
partial unique indexes (7)   transition triggers (6)
79 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
PASS: 16/16 schema negative controls behaved correctly.
dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
All matched files use Prettier code style!
Tests  22 passed (22)
exit 0
```

**Revision-2 fresh-clone run** (commit `106f9e1`, 71 tracked files, empty install cache) — retained
as provenance, and deliberately _not_ rewritten with revision-3 numbers, because it is a record of
what that tree printed:

```
git clone <repo> %TEMP%\shroudx-rev2-clone
node scripts/check-index-eol.mjs     -> PASS: index is LF-clean
pnpm install --frozen-lockfile      -> exit 0 (15.6s)
pnpm run verify                     -> exit 0
   verify-deps: OK    @solana/web3.js 1.99.0 (single copy, v1 line)
   verify-deps: OK    @pm-amm/sdk 0.2.0
   verify-deps: OK    @solana/spl-token 0.4.15
   verify-deps: OK    @anchor-lang/core 1.2.2
   found 17 sql block(s)
   tables created (22)   foreign keys (25)   check constraints (83)
   critical partial unique indexes (5)   transition triggers (3)
   48 passed, 0 failed
   PASS: P2 schema applies and its invariants behave as documented.
   PASS: 9/9 schema negative controls behaved correctly.
   dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
   All matched files use Prettier code style!
   Tests  22 passed (22)
```

Every count quoted elsewhere in these documents is the number printed by a real run, not by the
working tree.

**Why the revision-2 block was not edited to match revision 3.** A run record that gets rewritten
whenever the numbers change is not a record. The revision-2 counts are what that tree printed; the
revision-3 counts are stated separately above. A reader can tell which tree each set belongs to,
which would be impossible if the older block were silently updated.

**On citing a commit hash here.** These documents deliberately do **not** pin the final run to a
hash. A commit that records "verified at `<hash>`" changes the tree and therefore changes the hash,
so any pinned value is stale the moment it is written — and re-pinning it recurses forever. What is
claimed instead is checkable: the tree at `HEAD` of `main` (71 tracked files) is the one
that was cloned, installed with `--frozen-lockfile`, and verified. The counts above are what that
run printed. A reviewer reproduces it with the three commands in `TESTING_STATUS.md` §6.

The revision-1 clean-room run **caught a real defect** that the working tree did not reveal: a
document edited after the last format pass was committed unformatted, so `format:check` failed on
the clone. Fixed and re-verified. This is why the clone test is now part of the definition of done —
and it is why the revision-2 commits were each preceded by a full format pass.

**What this is not:** a GitHub Actions run. The workflow **has** executed on GitHub — `origin` is
`https://github.com/0xyudz/ShroudX.git` and every revision has been pushed to `main`. **A green run on
the final Revision 6 SHA was observed** (run 47655761136, both jobs `success`), so this is no longer a
gap. (The revision-2 note that "no remote is configured" was true then and is stale now; it is
corrected here.) A local `pnpm run verify` proves the commands are reproducible on this machine; the CI
run proves the workflow itself is correct on a hosted runner. The two are recorded separately because
they answer different questions.

### 2.7.1 Line endings (a Windows-only failure mode, fixed)

The repo is developed on Windows (`core.autocrlf=true`) and CI runs on Linux, while Prettier
enforces `endOfLine: "lf"`. Without intervention, a Windows checkout would commit CRLF and break
`format:check` on Linux.

`.gitattributes` now forces `text=auto eol=lf` for the whole tree. Verified on the revision-2 clone:

- `node scripts/check-index-eol.mjs` → `with CRLF in the index: none (all LF)` → exit 0
- The clone contains **0** CRLF files.

### 2.7.2 Generated files are not formatted

`.prettierignore` excludes `pnpm-lock.yaml`, `dist/`, `coverage/`, `*.tsbuildinfo` and
`.scratch/`. Without it, every `pnpm install` rewrote the lockfile in pnpm's own style, which then
failed `prettier --check` — a self-inflicted, recurring red build.

---

## 3. Evidence artifacts

| Script                                                            | Purpose                                                                                      | Result                                                                                                     |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `packages/predict-adapter/evidence/evidence-swap-accounts.mts`    | Prove `pm_amm::swap` has exactly one signer and its token accounts are ATAs _of that signer_ | Built against live devnet market `3wW37bDR…`; 1 signer confirmed                                           |
| `packages/predict-adapter/evidence/evidence-settlement-shape.mts` | Token-flow and delegation analysis for candidate settlements                                 | 2 instructions, per-instruction authorities proven independent                                             |
| `packages/predict-adapter/evidence/evidence-two-signer.mts`       | Prove a viable 2-signer settlement compiles and signs                                        | **2 instructions, 2 programs, 2 signers, both signatures 64 bytes, 703 bytes**; creator-ATA probe included |
| `scripts/validate-schema.mjs`                                     | PGlite schema gate, incl. the repaired R4-02 commitment block                                | **124/124** assertions; 31/31 negative controls                                                            |
| `scripts/verify-real-postgres.mjs`                                | Real PostgreSQL 19.0 gate (opt-in; needs a server)                                           | **20/20** assertions; 5/5 negative controls; fails closed if no server                                     |
| `scripts/verify-commitment.negtest.mjs`                           | Commitment suite mutation control                                                            | **11/11** mutants caught by a named test                                                                   |
| `scripts/verify-commitment-gate.negtest.mjs`                      | Commitment **gate** mutation control + R5-blindness reproduction                             | **6/6** inner-preimage defects caught; old design proven blind                                             |
| `scripts/verify-quote-engine.negtest.mjs`                         | AMM quote engine mutation control                                                            | **18/18** mutants caught, 0 survived, 0 wrong-reason                                                       |

These are throwaway evidence scripts, not product code. They are kept because they are the
proof behind ADR-0004 and they must be re-runnable when the SDK version changes.

### 3.1 Product code added in Revision 6

For the first time since Phase 1, Revision 6 added code under `packages/` that is not a test, a config
loader or an evidence script:

| Module                                        | What it is                                                                                                                            | What it is NOT                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `packages/crypto/src/commitment.ts`           | The two-level commitment: explicit byte assembly, `0x00` separators, branded 32-byte salt, `verifyCommitment` (constant-time compare) | Not AEAD, not Ed25519, not a privacy layer (**TD-24**)       |
| `packages/crypto/src/independent-verifier.ts` | The same three digests re-implemented with **only** `node:crypto`, to detect a systematic error in the production module              | Not a second opinion on the _spec_ — it shares the same spec |
| `packages/predict-adapter/src/amm/*.ts`       | Bit-exact `I80F48`, `erf`/CDF/quantile/`exp`/`sqrt`/`ln`, both LUTs, six swap directions, both solvers, accrual, and `quoteAmmSwap`   | Not wired to any router/RFQ/settlement path; not BPF-parity  |

**No mocks, no fake RPC, no synthetic market data, no hardcoded market state.** Every expected value in
the fixtures comes from native execution of the pinned upstream Rust source, and the test files say so.
The `accrual.test.ts` states are hand-built fixtures and are labelled as such.

---

## 4. Known gaps and blockers

| #   | Gap                                                                                              | Impact                                                                                                                                                                         | Blocked on                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| B1  | **ADR-0004 not approved**                                                                        | No settlement code may be written                                                                                                                                              | Reviewer sign-off on instruction sequence, token flow, test plan                                                                   |
| B2  | **ADR-0008 not approved**                                                                        | No router code may be written                                                                                                                                                  | Reviewer sign-off on C1–C5, split sizing, quote fill contract, freshness stages                                                    |
| B3  | **P2 DB not approved**                                                                           | No schema, no migrations                                                                                                                                                       | Reviewer sign-off on the DDL (validated: `verify:schema` **124/124**, `negtest` 31/31; real PostgreSQL `verify:pg` **20/20**, 5/5) |
| B4  | ~~No git repository~~ **RESOLVED** · ~~No remote~~ **RESOLVED** · ~~CI unobserved~~ **RESOLVED** | Repo initialised; `origin` is `github.com/0xyudz/ShroudX`; revisions 1–6 pushed to `main`. **CI PASSED on the final R6 SHA** (`95fbbfe`, run 47655761136, both jobs `success`) | —                                                                                                                                  |
| B5  | **Devnet faucet closed** (HTTP 410)                                                              | Cannot fund the two devnet signing wallets programmatically                                                                                                                    | Manual faucet claim (TD-11)                                                                                                        |
| B6  | **Public RPC is flaky** (`UND_ERR_CONNECT_TIMEOUT`)                                              | Intermittent evidence-script failures                                                                                                                                          | Authenticated RPC provider (Helius/OrbitFlare hackathon plans)                                                                     |
| B7  | ~~No exact AMM quote primitive~~ **NARROWED — a port exists** (OQ-1)                             | The AMM quote is now computed bit-exactly against the pinned **source**, but not against the **deployed** program, so the baseline is still not executable evidence            | `E3`/`E4` comparison against a cluster-pinned deployed program on ≥100 random vectors (TD-21)                                      |
| B8  | **`amm_baseline_evidence` is NULL** (OQ-7)                                                       | "We beat the AMM" is internally consistent only, not independently checkable                                                                                                   | OQ-1 first, then populate evidence + commit its hash in the memo                                                                   |
| B9  | **No application tests for R3/R4 invariants**                                                    | The schema refuses invalid states; nothing proves the application never attempts them                                                                                          | Tests 15–22 (`08_PRIVACY_MODEL.md` §9) and API contract tests 9–11 (`14` §8) are specified and unwritten                           |
| B10 | **The retention job is not implemented**                                                         | The SQL is proven against the DDL; no scheduler, no TypeScript job, no effect on backups/replicas                                                                              | P2 approval, then a job with its own tests (`22_P2_REVIEW_PACKAGE.md` §3.6.4)                                                      |
| B11 | **E1–E12 prerequisite list is source-inspected only** (R4-08, OQ-10, OQ-11)                      | A missed prerequisite is invisible until a settlement fails for an unpredicted reason; the rent figure is derived, not chain-observed                                          | A devnet matrix over 4 directions × 3 compositions, each prerequisite violated individually (TD-11, TD-19)                         |
| B12 | **No production migration file exists** (TD-20)                                                  | The DDL has now run against a real PostgreSQL 19.0 server (`verify:pg`), but a Drizzle migration against server PostgreSQL is a different artifact and has never been executed | Generate `drizzle/0000_init.sql` and run it against real PostgreSQL in CI                                                          |
| B13 | **No AEAD, no Ed25519** (TD-24)                                                                  | `packages/crypto` is a commitment primitive; the `intent_secrets` envelope and MM signature verification are unimplemented                                                     | Implement both with the fixture + mutation treatment the commitment received                                                       |

**B2 was corrected in revision 2.** The previous wording said the reviewer must sign off on
"`REQUIRE_AMM_LEG` retention". That knob is now **deleted** (ADR-0008 §7.1), not retained — it was
a minimum-AMM floor with extra steps, and a configuration state the product must never enter. The
sign-off is on the quote fill contract and the four-stage freshness model instead.

**B7 is narrower than it reads, and revision 3 made the consequence explicit.** With OQ-1 open, no AMM
baseline can be computed, so `rfq_sessions.baseline_state` can never reach `AVAILABLE`, so the router
produces no candidate at all — **including MM-only**, because C2 requires the MM to beat a baseline that
does not exist. An intent can be **accepted** but not **routed**. The product therefore has no working
trade path today, and no document claims otherwise (`ADR-0004` §13.1, `ADR-0008` §2.1.1,
`25_OPEN_QUESTIONS.md` OQ-1). This is fail-closed behaviour, not a temporary outage, and the UI must
not promise an AMM fallback for a market that is not executable.

**Revision 6 added a bit-exact quote engine and did not change the sentence above.** The engine matches
native execution of the pinned **source** across 1314 vectors. That is a necessary condition for closing
OQ-1 and not a sufficient one: devnet and mainnet run **different bytecode**, and neither has been
compared with the port. Until an `E3`/`E4` comparison exists, the baseline is still not executable
evidence and the routing path is still closed.

---

## 5. What is explicitly NOT claimed

- No claim of full anonymity, full confidentiality, or trustlessness. See `ADR-0006` §2.1.
- **No claim that amounts are never persisted in plaintext.** They are persisted from RFQ open
  onward in five places (`ADR-0006` §3, `11_SYSTEM_ARCHITECTURE.md` §7.1). The AEAD envelope
  protects `intent_secrets` only.
- **No claim that a participating market maker learns nothing.** A participating MM receives the
  market, direction and **RFQ size** — it cannot price a trade without the size. Only
  _non-participating_ MMs are blind. It does not receive other MMs' quote terms, the trader's wallet,
  or the floor (`ADR-0006` §2.3.1, `08_PRIVACY_MODEL.md` §8.2).
- **No claim that ShroudX protects information from its own backend operator.** The operator can read
  plaintext amounts from RFQ open onward and can read the commitment salt. Privacy is from other
  traders, non-participating MMs and on-chain observers — not from the service itself
  (`ADR-0006` §2.4, `09_TRUST_ASSUMPTIONS.md` §5).
- **No claim that `owner_wallet` purge is anonymisation.** It removes the intent→wallet join only;
  `wallet_links.address`, `owner_user_id` and `auth_nonces.wallet` survive (`ADR-0006` §3.2.1).
  Revision 4 (D-039) distinguishes five operations — wallet-field purge, pseudonymisation,
  anonymisation, complete erasure — and asserts only the first two, partially; **it does not claim
  anonymisation, and neither does any other document**. Backups (≤ 35 d), WAL/PITR, replicas, restored
  backups and uncontrolled analytics snapshots (TD-18) can re-disclose the purged field.
- No claim that the AMM is in every settlement transaction. With no share floor, an MM can take
  100% of an intent if it beats the AMM (`ADR-0008` §2). The AMM is the mandatory **pricing
  baseline** (C1), not a mandatory execution leg.
- **No claim that the AMM is available.** AMM eligibility has **twelve** prerequisites
  (`13_DATABASE_DESIGN.md` §2.7.2, E1–E12) and **E7 — an exact quote primitive — is not satisfied
  today**, so AMM-only is unselectable for every market. Availability is conditional, never asserted
  (`ADR-0008` §2.1, `ADR-0004` §4). **No claim that the E1–E12 list is complete** — it is
  source-inspected (`T1`), not executed (R4-08 `Open`, OQ-10, OQ-11).
- **No claim that the AMM baseline is independently verifiable on-chain.** A third party cannot
  recompute it from a receipt; `amm_baseline_evidence` is NULL in v1 (OQ-7). Revision 4 (D-038)
  classifies `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` as
  `SHROUDX-COMPUTED` — they describe a counterfactual that appears in no transaction.
- No claim that the router is "provably optimal". The claim was withdrawn (`ADR-0008` §5.2); it is
  optimal over an enumerated candidate set, conditional on a **tested** concavity hypothesis.
- No claim that settlement is audited. The PREDICT program has no published audit (F-02).
- **No claim of any confirmed on-chain transaction.** No devnet transaction has been submitted or
  confirmed; no transaction signature appears in any document. There is **no E4 evidence**, and no
  `E1`–`E4` claim exists anywhere in revision 4.
- **No claim that the DDL is production-verified.** It has only ever been executed against **PGlite**.
  No migration file exists (TD-20); production PostgreSQL verification is **outstanding**.
- **No claim that a `T3` schema assertion proves the application behaves correctly.** It proves the
  _database_ refuses an invalid state. Nothing proves the TypeScript retention job issues the right
  statement, that the router checks `baseline_state`, or that an MM-facing endpoint omits the salt.
- No claim that GitHub Actions has run. It has not — there is no remote yet (B4). The same commands
  _have_ been proven to pass on a **fresh clone of revision 2** (§2.7), which is the strongest
  available substitute for a CI run; it is not the same thing as a CI run.
- No claim that the settlement test matrix (T1–T22) has been executed. Every cell is
  `BLOCKED (TD-11)`.
- No claim that the P2 migration exists. `drizzle/0000_init.sql` has **not been written**; the DDL
  is a design document, and approval is what unblocks producing it.
