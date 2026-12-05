# OPERATIONS.md — Reliability, Observability, Incident Response

Status: **DESIGN COMPLETE** (implemented in P9)
Companion: `13_DATABASE_DESIGN.md` §5 (recovery), `04_SECURITY_FINDINGS.md`.

---

## 1. Health model

| Endpoint          | Meaning                                                                                                | Failure action                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `GET /api/health` | Process alive                                                                                          | Restart                                         |
| `GET /api/ready`  | DB reachable **and** migrations current **and** RPC reachable **and** program-data hash matches config | Remove from rotation; do **not** accept traffic |

`/api/ready` failing on the program-data hash is a **hard fail**: it means the settlement
program changed under us (F-01). The app must not quote or build transactions in that state.

## 2. Structured logging

- JSON, one line per event, `requestId` correlation.
- **Allow-listed fields only.** The logger accepts a typed `LogFields` object; it is
  impossible to pass an intent entity (compile-time).
- Denylist enforced at runtime as defence in depth: keys matching
  `/(amount|minOut|slippage|wallet|secret|key|signature|outcome)/i` are dropped and a
  `log.redacted` warning is emitted.
- No request bodies logged, ever. No query strings logged.

## 3. Metrics (counters/histograms)

```
rfq_opened_total{market}                  quote_received_total{mm}
quote_rejected_total{reason}              quote_selected_total{mm}
settlement_build_seconds                  settlement_confirm_seconds
settlement_failed_total{pm_error_code}    receipt_verified_total{status}
rpc_request_seconds{method}               rpc_errors_total{kind}
intent_state_total{state}                 rate_limited_total{scope}
```

Alert thresholds (operator-configurable): settlement failure rate > 5% over 10 min; RPC error
rate > 20%; ready-check failing; program-data hash mismatch (**page immediately**).

## 4. RPC resilience

| Concern         | Policy                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Retry           | Bounded: 3 attempts, exponential backoff with jitter (250 ms → 2 s), only for transient errors           |
| Circuit breaker | Open after 5 consecutive failures; half-open probe after 30 s                                            |
| Timeouts        | Every RPC call has an explicit timeout (default 15 s; confirmation 90 s)                                 |
| Rate limits     | Client-side token bucket below the provider's limit; batch reads (`fetchMarkets`, `getMultipleAccounts`) |
| Polling         | Never faster than 15 s for market data; pause when the tab is hidden                                     |
| Degraded state  | UI shows `UPSTREAM_RPC_UNAVAILABLE`; **never** substitutes cached data as live                           |

## 5. Transaction monitoring

Every execution is tracked to a terminal state:
`BUILDING → AWAITING_MM_SIG → AWAITING_TRADER_SIG → SUBMITTED → CONFIRMED|EXPIRED|FAILED|UNKNOWN`.
A reconciliation job sweeps `SUBMITTED`/`UNKNOWN` executions older than 60 s, re-checks the
signature on-chain, and resolves them. `UNKNOWN` is a first-class state — it is never
silently mapped to `FAILED`.

## 6. Graceful shutdown

On `SIGTERM`: stop accepting new requests → finish in-flight settlements to their current
safe state → **never** abandon a transaction between MM-signature and submit (the execution
row is already durable, so it is recoverable) → close DB pool → exit. Hard kill after 30 s.

## 7. Backup and restore

| Item         | Policy                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------- |
| Postgres     | Managed PITR, daily full + continuous WAL; restore drill documented                               |
| Receipts     | Reconstructible from `executions` + chain re-verification                                         |
| Master key   | Out-of-band secret store; **loss is unrecoverable by design** (intents lost, receipts unaffected) |
| Restore test | Quarterly restore into a scratch DB and run the integration suite against it                      |

### 7.1 Retention, backups and the commitment salt (revision 3, R3-02)

A retention job that deletes rows from the primary database does **not** delete them from
backups, replicas, or WAL archives. That gap is now stated rather than assumed away:

| Concern                                         | Status                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Retention job deletes from primary              | Designed; executable SQL in `13_DATABASE_DESIGN.md` §2.14.1, proven by `verify:schema`                                                           |
| Retention reaches PITR / WAL / replicas         | **Not solved.** A purged `intent_secrets` row survives in a backup taken before the purge until that backup expires                              |
| Disclosed retention horizon vs backup horizon   | The longer of the two is the real horizon; the product must not quote the shorter one                                                            |
| `intent_commitments` (the salt) in backups      | **Intended to persist.** It is permanent by design, so backup copies are consistent with policy — unlike the salt's old home in `intent_secrets` |
| Restoring a backup re-creates purged ciphertext | **Yes.** A restore is a re-disclosure event and must be treated as one in the incident runbook                                                   |

**The salt and restore.** Because `intent_commitments` is append-only and never deleted
(`13_DATABASE_DESIGN.md` §2.5.4), restoring a backup cannot _lose_ a salt. That is the point of
moving it out of `intent_secrets`: under revision 2's design, a restore taken after the retention
job ran would have contained ciphertext but no salt, and historical receipts would have been
unverifiable with no way to notice until someone tried.

**The salt and operator duty.** Any restore that brings back purged `intent_secrets` rows is a
**SEV-2** event, not routine maintenance: the retention promise was temporarily undone. Runbook 4
(§9) must say so explicitly.

## 8. Incident response

| Severity | Example                                        | Response                                                                                                             |
| -------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| SEV-1    | Wrong funds moved / settlement integrity doubt | **Halt new intents immediately** (config flag), publish status, preserve logs, notify users, post-mortem within 48 h |
| SEV-1    | Program-data hash mismatch                     | Halt settlement, investigate upgrade, do not resume until verified                                                   |
| SEV-2    | RPC provider down                              | Degraded banner, retry, no new quotes until healthy                                                                  |
| SEV-2    | MM abuse detected                              | Suspend MM, void its open quotes                                                                                     |
| SEV-3    | Elevated error rate                            | Investigate, no user-facing action                                                                                   |

Kill switches (config-driven, audited): `intents_enabled`, `settlement_enabled`,
`mm_onboarding_enabled`. Each toggle writes an audit event.

## 9. Runbooks to write in P9

1. Rotate the platform master key (and why old ciphertexts stay readable).
2. Revoke a market maker.
3. Reconcile an `UNKNOWN` execution.
4. Restore the database and re-verify receipts.
5. Respond to a pm-AMM program upgrade.
6. Rotate RPC credentials.

## 10. Deployment (v1, devnet only)

Single Next.js instance + managed Postgres + one MM agent process.
Reproducible build: pinned Node, frozen lockfile, `pnpm build`, image digest recorded.
Mainnet requires a separate approval gate (§12 of the brief) and is out of scope for v1.
