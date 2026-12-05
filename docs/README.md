# SHROUDX — Documentation Index

Codename only. The product name has **not** been approved.

**Status: Phase 0–3 complete. No implementation code has been written.** Implementation
begins only after architecture approval (see `19_IMPLEMENTATION_ROADMAP.md` §6).

## Phase 0 — Audit

| Doc                                     | Contents                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `00_REPOSITORY_AUDIT.md`                | Repository is empty; verified toolchain, network and live chain state                      |
| `01_EXISTING_ARCHITECTURE.md`           | The pre-existing system we depend on: PREDICT pm-AMM (34 instructions, 1 event, 55 errors) |
| `02_TECHNICAL_DEBT.md`                  | Inherited platform debt, deliberate debt with repayment triggers, debt we refuse           |
| `03_DEPENDENCY_AUDIT.md`                | Verified versions; the `@solana/web3.js` v3 trap; single-copy proof                        |
| `04_SECURITY_FINDINGS.md`               | F-01…F-14 findings, R-01…R-12 product risks                                                |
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
| `15_SEQUENCE_DIAGRAMS.md`     | Auth, RFQ, settlement, receipt flows + the ranking spec            |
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

## ADRs

`adr/ADR-0001` modular monolith · `ADR-0002` web3.js v1 path · `ADR-0003` PGlite/Postgres ·
`ADR-0004` settlement composition (revised, pending review) ·
`ADR-0005` privacy construction · `ADR-0006` partial plaintext ·
`ADR-0007` MM authentication · `ADR-0008` execution routing (revised, pending review) ·
`ADR-0009` jobs

## Live status documents (created at implementation start)

`CHANGELOG.md` · `IMPLEMENTATION_STATUS.md` · `TESTING_STATUS.md` · `SECURITY_STATUS.md` ·
`TECHNICAL_DEBT.md`
