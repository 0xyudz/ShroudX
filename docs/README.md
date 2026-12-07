# SHROUDX — Documentation Index

Codename only. The product name has **not** been approved.

**Status: Phase 0–3 complete; Phase 2 (architecture) revised four times in response to review
(revision 3, revision 4, then the revision 5 independent validation), and revision 6 added the first
implementation code — a commitment library and an AMM quote engine — plus a real-PostgreSQL
verification path. That code is **unapproved** and reaches `T2`/`T3` only.** Implementation of the
trading path still begins only after architecture approval (see `19_IMPLEMENTATION_ROADMAP.md` §6).
**No document in this repository is `APPROVED`** — see `26_DECISION_LOG.md` §5.

## Phase 0 — Audit

| Doc                                     | Contents                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `00_REPOSITORY_AUDIT.md`                | Repository is empty; verified toolchain, network and live chain state                      |
| `01_EXISTING_ARCHITECTURE.md`           | The pre-existing system we depend on: PREDICT pm-AMM (34 instructions, 1 event, 55 errors) |
| `02_TECHNICAL_DEBT.md`                  | Inherited platform debt, deliberate debt with repayment triggers, debt we refuse           |
| `03_DEPENDENCY_AUDIT.md`                | Verified versions; the `@solana/web3.js` v3 trap; single-copy proof                        |
| `04_SECURITY_FINDINGS.md`               | F-01…F-15 findings, R-01…R-12 product risks                                                |
| `05_INTEGRATION_VERIFICATION_PM_AMM.md` | Every external fact, its source, verified vs unverified                                    |

## Phase 1 — Requirements & threat model

| Doc                                 | Contents                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `06_PRODUCT_REQUIREMENTS.md`        | Functional requirements A–L, NFRs, non-goals                                                                 |
| `07_THREAT_MODEL.md`                | Assets, adversaries, T-01…T-32, accepted risks                                                               |
| `08_PRIVACY_MODEL.md`               | Data classification, field-by-field guarantees, construction, rejected mechanisms, the one claim we may make |
| `09_TRUST_ASSUMPTIONS.md`           | What we trust, what breaks if it fails, what is disclosed                                                    |
| `10_FEATURE_ACCEPTANCE_CRITERIA.md` | Evidence-based acceptance criteria per module                                                                |

## Phase 2 — Architecture

| Doc                           | Contents                                                           |
| ----------------------------- | ------------------------------------------------------------------ |
| `11_SYSTEM_ARCHITECTURE.md`   | Layers, domains, ports, security boundaries, retention, deployment |
| `12_DOMAIN_MODEL.md`          | Value objects, aggregates, state machines, routing & ranking rules |
| `13_DATABASE_DESIGN.md`       | Full DDL, constraints, indexes, triggers, retention, recovery      |
| `14_API_SPECIFICATION.md`     | Every endpoint, error codes, contract rules                        |
| `15_SEQUENCE_DIAGRAMS.md`     | Auth, RFQ, settlement, receipt flows + the routing spec            |
| `21_RESPONSIBILITY_MATRIX.md` | On-chain vs off-chain vs browser-crypto vs MM infra vs providers   |

## Phase 3 — Stack

| Doc                            | Contents                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `16_TECH_STACK.md`             | Every choice with reason and rejected alternative                                 |
| `17_DEPENDENCY_POLICY.md`      | Rules, import matrix, vendoring exception                                         |
| `18_SECURITY_DEPENDENCIES.md`  | Per-dependency risk assessment                                                    |
| `19_IMPLEMENTATION_ROADMAP.md` | Phased plan, critical path, compression, gates                                    |
| `20_OPERATIONS.md`             | Health, logging, metrics, RPC resilience, incidents, backups                      |
| `22_P2_REVIEW_PACKAGE.md`      | **P2 approval request** — DDL, relationships, constraints, migration              |
| `23_SPONSOR_REQUIREMENTS.md`   | **Verified sponsor bounty text** — the citation for every sponsor-driven decision |

## Review response (revision 6 — current)

Revision 6 is a **bounded implementation revision**. It converts Revision 5's findings into committed,
gated artifacts: it repairs the commitment specification and implements it, wires every CI gate, ships a
production AMM quote engine, and establishes a real-PostgreSQL verification path. It is not a design
change — **no ADR was approved, no open question was closed, and no evidence tier was promoted past
`T2`.**

| Doc                                                   | Contents                                                                                                                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `34_COMMITMENT_CANONICALIZATION_REPAIR.md`            | **Start here for the commitment.** The explicit ten-point canonicalization analysis, why the formula wins over the published vector, the four outer/inner combinations, and D-044 as `PROPOSED — PENDING REVIEW` |
| `35_SALT_LIFECYCLE_AND_ACCESS_CONTROL.md`             | The salt's life: created, read by 3 of 9 readers, never deleted, three independent retention mechanisms, and N-11                                                                                                |
| `36_CI_ENFORCEMENT_AND_NEGATIVE_CONTROLS.md`          | The 17-gate inventory, the 83 negative controls, the R5-blindness reproduction, and what CI does **not** establish                                                                                               |
| `37_PREDICT_AMM_QUOTE_ENGINE_IMPLEMENTATION.md`       | The bit-exact engine: `I80F48`, the math, both LUTs, six directions, both solvers, accrual, the 18-mutant table, and why the entry point is `quoteAmmSwap`                                                       |
| `38_POSTGRESQL_RUNTIME_AND_CONCURRENCY_VALIDATION.md` | The real PostgreSQL **19.0** record: 20/20 assertions, 5/5 controls, the lock-blocking finding, the PGlite contrast table, and the honest-status table                                                           |

### Revision 6.1 — independent audit (current)

Revision 6.1 is an **audit, not an implementation revision**. It re-derived Revision 6's claims from source,
spec text and live execution rather than trusting the reports, and it corrected documentation only where a
statement was objectively demonstrable as wrong. **It approves nothing**: no ADR, no open question, no
evidence tier.

| Doc                                    | Contents                                                                                                                                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `39_REVISION_6_1_INDEPENDENT_AUDIT.md` | **Start here.** The read-only audit: golden vector re-derived from spec text, upstream byte comparison, LUT bit-identity, CI SHA reconciliation, and five findings Revision 6 did not report. Status `AUDITED — PENDING HUMAN REVIEW` |

**Revision 6 closed no open question and approved nothing.** OQ-1 stays **open** — the engine matches the
pinned **source**, not the deployed BPF, whose bytecode differs between devnet and mainnet. OQ-12 stays
**open** because D-044 is a proposal awaiting review. **CI passed on the final SHA** (`95fbbfe`, run
47655761136, both jobs `success`). Two debts were added or narrowed: **TD-24** (no AEAD, no Ed25519) is
new; TD-21, TD-22 and TD-23 are narrowed without being closed.

## Review response (revision 5 — retained for provenance)

Revision 5 is an **independent validation** of the revision-4 design against the real PREDICT pm-AMM
program, a PostgreSQL runtime, and the CI harness. It changes no design and approves nothing. Read the
report first, then the workstream it points at.

| Doc                                         | Contents                                                                                                                                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `33_REVISION_5_REPORT.md`                   | **Start here.** All five workstreams, dispositions, the changed-file list, Workstream C (`BLOCKED`), and a reviewer checklist                                               |
| `29_AMM_QUOTE_FEASIBILITY.md`               | **Workstream A.** Exact swap algorithm; a JS port bit-exact against the verbatim Rust on 40/40 vectors; Approaches B/C rejected; **OQ-1 resolved in principle, not closed** |
| `30_SETTLEMENT_FEASIBILITY.md`              | **Workstream B.** 12-account `swap` graph, one signer, three signer-owned ATAs, two-signer message compiled (`E2`), delegate path; `E3`/`E4` blocked on an unfunded wallet  |
| `31_COMMITMENT_AND_PRIVACY_VERIFICATION.md` | **Workstream D.** R5-D-01 (the golden vector contradicts the formula), R5-D-02 (salt matrix is prose), R5-D-03 (the gate is blind to the inner digests); **OQ-12**          |
| `32_CI_AND_EVIDENCE_AUDIT.md`               | **Workstream E.** Gate inventory, observed fail-closed behaviour, R5-E-01 (three gates unwired) and R5-E-02 (`verify:eol` is vacuous in CI)                                 |
| `24_TRACEABILITY_MATRIX.md`                 | Every finding → the doc that resolves it, with a tier. The R5 rows are in §4.2 and the R6 rows in §4.3                                                                      |
| `25_OPEN_QUESTIONS.md`                      | OQ-1…OQ-12, P2-Q1…P2-Q10 — what is undecided, what evidence closes it, what is blocked while it stays open                                                                  |
| `26_DECISION_LOG.md`                        | D-001…D-044, W-001…W-024 (withdrawn claims, kept so they cannot return), DF-001…DF-013 (deferrals), process rule 10                                                         |

**Revision 5 closed no open question, promoted no evidence tier, and submitted no transaction.** The
headline is deliberately mixed: Approach A is **bit-exact in a harness** (40/40) but has **no production
port**; the settlement graph is confirmed at `E1`/`E2` but `E3`/`E4` are blocked; **PostgreSQL is
`BLOCKED`** (PGlite only); the commitment specification has **three recorded defects**; and three CI
gates are unwired. **OQ-1 is resolved in principle, not closed. OQ-12 is open. Nothing is `APPROVED`.**

> **Superseded in part by revision 6.** The "no production port" and "PostgreSQL `BLOCKED`" statements
> are historical: Revision 6 ships a port and ran a real PostgreSQL 19.0 server. The three CI gates are
> wired. **What did not change: OQ-1 and OQ-12 remain open, nothing is approved, and no `E3`/`E4`
> evidence exists.** See the Revision 6 section above.

## Review response (revision 4 — retained for provenance)

These documents exist to make the review answerable. Read them together, starting with the report.

| Doc                         | Contents                                                                                                                                                                                                                               |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `28_REVISION_4_REPORT.md`   | **Start here.** The ten findings (R4-01…R4-10): what was actually observed in the revision-3 tree, what changed, the evidence that exists today with exact commands and exit codes, what is still unresolved, and a reviewer checklist |
| `27_REVISION_3_REPORT.md`   | The previous response: six findings (R3-01…R3-06) + four check areas (A–D). Retained for provenance                                                                                                                                    |
| `24_TRACEABILITY_MATRIX.md` | Every review finding → the document that resolves it, with an evidence tier per row. **115 rows**, one of them `Open` (R4-08)                                                                                                          |
| `25_OPEN_QUESTIONS.md`      | OQ-1…OQ-11, P2-Q1…P2-Q10 — what is undecided, what evidence closes it, what is blocked while it stays open                                                                                                                             |
| `26_DECISION_LOG.md`        | D-001…D-040, W-001…W-023 (withdrawn claims, kept so they cannot return), DF-001…DF-012 (deferrals)                                                                                                                                     |

**Revision 4 closed no open question and promoted no evidence tier.** It added no application code.
Ten findings were reproduced against the actual files and corrected across **33 changed files**; the
schema validator grew to **119 assertions** with **31 negative controls**, and the banned-claim gate
to **15 rules** with a **155-entry** reviewed baseline. **R4-08 is recorded as `Open`, not `Closed`** —
the E1–E12 prerequisite list is source-inspected, not executed (OQ-10, OQ-11).

## Review response (revision 3 — retained for provenance)

| Doc                         | Contents                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `27_REVISION_3_REPORT.md`   | The six findings (R3-01…R3-06) + four check areas (A–D): finding, decision, test, evidence today, unresolved |
| `24_TRACEABILITY_MATRIX.md` | Every review finding → the document that resolves it, with an evidence tier per row                          |
| `25_OPEN_QUESTIONS.md`      | OQ-1…OQ-9, P2-Q1…P2-Q9 — what is undecided, what evidence closes it, what is blocked while it stays open     |
| `26_DECISION_LOG.md`        | D-001…D-035, W-001…W-019 (withdrawn claims, kept so they cannot return), DF-001…DF-010 (deferrals)           |

**No ADR is approved.** Every decision is `ADOPTED (pending review)`; `26_DECISION_LOG.md` §5 records
this. Nothing is approved until independently reviewed.

**Two evidence scales**, because most of this review is about off-chain artifacts:

- **On-chain (transaction) tiers** — **E0** design assumption · **E1** source/IDL/package
  inspection · **E2** compiled message · **E3** simulation · **E4** confirmed on-chain.
  **No E4 evidence exists anywhere in this project.** No transaction has been submitted or
  confirmed; no signature is claimed in any document.
- **Off-chain tiers** — **T1** source inspection · **T2** executed test passes · **T3** executed
  test **plus a negative control proving the test fails when the property is removed**. Config and
  schema claims are graded on this scale, not stretched onto E2.

Grading a unit test as `E2` would rank it alongside a compiled transaction. The two scales are kept
separate for exactly that reason. Full definitions: `24_TRACEABILITY_MATRIX.md` §0 and §0.1.

## ADRs

`adr/ADR-0001` modular monolith · `ADR-0002` web3.js v1 path (Revision 5 note: no exact SDK quote
helper; OQ-1 direction is a first-party port) · `ADR-0003` PGlite/Postgres ·
`ADR-0004` settlement composition (**REVISED 5, not approved**) ·
`ADR-0005` privacy construction · `ADR-0006` sensitive-data inventory (**REVISED 5, not approved**) ·
`ADR-0007` MM authentication · `ADR-0008` execution routing (**REVISED 4, not approved**) ·
`ADR-0009` jobs

## Live status documents

`CHANGELOG.md` · `IMPLEMENTATION_STATUS.md` · `TESTING_STATUS.md` · `SECURITY_STATUS.md` ·
`TECHNICAL_DEBT.md` (canonical copy at `docs/02_TECHNICAL_DEBT.md`)
