# ADR-0003 — Postgres semantics via PGlite locally, managed Postgres in production

**Status:** **ADOPTED (pending review) — NOT APPROVED.** Used by the validator and the test suite;
production PostgreSQL is unverified (TD-1, TD-20); awaiting review.
**Date:** 2026-12-05

## Context

The brief calls for PostgreSQL, typed access and explicit migrations. Verified environment
facts: **Docker is not installed**, **no PostgreSQL server or client is installed**, and no
service is listening on 5432. Installing a server on this machine is possible but fragile
and slow, and it would not be reproducible for other contributors.

## Decision

- **Schema and queries target PostgreSQL** — `bigint`, `jsonb`, `bytea`, partial indexes,
  `CHECK` constraints, triggers.
- **Local development and CI run PGlite** (`@electric-sql/pglite`), a WASM build of real
  Postgres, via Drizzle's `drizzle-orm/pglite` driver.
- **Production uses `pg`** against managed Postgres.
- The Drizzle schema is written **once**; only the driver differs (a single factory function
  selects it from config).

## Why this is safe

PGlite _is_ Postgres compiled to WASM, so SQL dialect, constraints, and triggers behave the
same — unlike SQLite, which would diverge on `bigint`, `jsonb`, and partial indexes.

## Consequences

- **Positive:** zero-install local dev, fast CI, no Docker dependency, same SQL as prod.
- **Negative:** PGlite is single-connection and not a substitute for testing concurrency
  behaviour. **Mitigation:** concurrency tests (double-execution, `SELECT … FOR UPDATE`) run
  in CI against a real Postgres service in the deployment pipeline before any release; the
  PGlite run covers everything else.
- **Risk accepted:** TD-1, with the repayment trigger "first deployment to managed Postgres".
