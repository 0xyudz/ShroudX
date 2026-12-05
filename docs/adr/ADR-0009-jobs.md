# ADR-0009 — In-process job runner with lazy evaluation, no Redis/BullMQ in v1

**Status:** **ADOPTED (pending review) — NOT APPROVED.** No job runner is implemented; revisit at the
first multi-instance deploy; awaiting review.
**Date:** 2026-12-05

## Context

The system needs timers: RFQ close, quote expiry, intent expiry, execution reconciliation.
The environment has no Redis and no container runtime. Adding a broker would add an
operational dependency, a failure mode, and deployment complexity for zero current load.

## Decision

- **Correctness never depends on a job firing.** Expiry and state validity are evaluated
  _on read and on write_ (`isExpired()` is checked in every use case). A missed timer
  therefore produces a stale-looking row that is corrected on next access — never a wrong
  business decision.
- A lightweight in-process interval scheduler handles housekeeping (RFQ close, reconciliation
  sweep, expired-intent cleanup) with jitter and a single-flight guard.
- Every scheduled task is idempotent and safe to run concurrently with itself.

## Why this is not a hack

The invariant "authoritative state is computed, timers are an optimisation" is the same
principle used by production systems that must tolerate dropped messages. It is stricter than
a naive "fire a job and hope" design, not looser.

## Consequences

- Jobs are lost on restart; the sweep re-derives them from the DB. No data loss.
- Multi-instance deployment would duplicate timers — harmless because every task is
  idempotent, but it becomes wasteful. Repayment trigger: **first multi-instance deploy**
  (TD-2), at which point a Postgres advisory lock or a real queue is introduced.
- Reconciliation of `UNKNOWN` executions is never timer-only: `/api/ready` and the receipt
  verifier both re-check chain state.
