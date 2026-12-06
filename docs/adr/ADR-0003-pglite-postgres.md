# ADR-0003 — Postgres semantics via PGlite locally, managed Postgres in production

**Status:** **ADOPTED (pending review) - NOT APPROVED.** Used by the validator and the test suite;
production PostgreSQL is **partially verified**: a real PostgreSQL **19.0** server executed the schema
in revision 6 (23/23 blocks, 20/20 assertions, 5/5 controls — `docs/38`), but concurrency is one bounded
interleaving and there is still no migration file (TD-16, TD-20, TD-22); awaiting review.
**Date:** 2026-12-05
**Revision 6 note (2026-12-07):** the Context below records that no PostgreSQL server is installed. That
remains true of the _system_, but a real server was obtained as an npm binary package
(`@embedded-postgres/windows-x64`, beta packaging) and used for verification. The decision itself is
unchanged: PGlite stays the default local engine because it needs no server, and **PGlite success is
never reported as PostgreSQL verification**. The two engines are independent and both must agree; only
PGlite runs in `pnpm run verify`.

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
