# ADR-0001 — Modular monolith with enforced domain boundaries

**Status:** **ADOPTED (pending review) — NOT APPROVED.** Implemented in `packages/*` and enforced
by the ESLint import-boundary rules; awaiting review.
**Date:** 2026-12-05

## Context

SHROUDX has 13 domains (identity, markets, intent, RFQ, market makers, quote evaluation,
execution, settlement, receipts, privacy, notifications, admin, analytics). The team is small
and the deadline is three days. The brief forbids both god-services and gratuitous
microservices.

## Decision

A **single Next.js deployable** containing UI, API route handlers and an in-process job
runner, organised as strict layers:

```
domain (pure) → application (use cases) → adapters (I/O) → app/api (wiring) → components (UI)
```

Boundaries are enforced mechanically by ESLint `no-restricted-imports`, not by convention.
Solana access is confined to `packages/predict-adapter`; cryptography to `packages/crypto`;
SQL to `packages/db`.

## Consequences

- **Positive:** one build, one deploy, shared types end-to-end, no network hop between API
  and domain, trivially testable domain layer, no distributed-transaction problems.
- **Negative:** a single process is a single blast radius; scaling is vertical first.
- **Migration path:** because every external concern sits behind a port, the execution and
  RFQ domains can be extracted into a separate service without touching domain logic. That
  is the intended v2 scaling move if load requires it.
- **Explicitly rejected:** microservices (no operational justification, would triple the
  work), a separate Express API (duplicate deploy + type drift at this deadline).
