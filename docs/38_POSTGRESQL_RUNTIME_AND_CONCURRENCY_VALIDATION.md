# 38 — POSTGRESQL RUNTIME AND CONCURRENCY VALIDATION

**Status:** engineering record, **unapproved**. Nothing here is `APPROVED`, `RATIFIED`, or
`PRODUCTION READY`.
**Date:** 2026-12-07.
**Baseline:** Revision 5 at `01a9f0dcf2fb6bd3884884e11b041f0ee9881d45`, verified as Git `HEAD` and
`origin/main` before any change.
**Scope:** WS-D of Revision 6 — obtain a real PostgreSQL server, run the shipped DDL against it, and
record exactly what that proves and what it does not.

---

## 0. The claim, stated before the evidence

Revision 5 recorded PostgreSQL as `BLOCKED` (R5-D-01/02/03) because no server binary existed on the
work machine. Revision 6 does **not** accept that as final. A real server was obtained and the schema
was executed against it.

**The claim:** the shipped DDL applies to a real PostgreSQL server, its append-only triggers fire, the
retention role's privileges are exactly as `docs/13` §2.14.1 documents, the 32-byte salt `CHECK` is
enforced by the engine, two concurrent writers serialise on a row lock, and `jsonb` does not preserve
key order.

**The claim is not:** that PGlite is a PostgreSQL test, that the schema is production-ready, that
concurrency is correct in general, or that any of this is `E2`/`E3`/`E4` evidence.

---

## 1. How a server was obtained, and why that mattered

The environment had **no** PostgreSQL: no `psql`, no `pg_ctl`, no `postgres`, no `initdb`, no `docker`,
no `podman`, no PostgreSQL service, port 5432 closed, no `/Program Files/PostgreSQL`, and WSL present
with **no distributions installed**.

Revision 5 stopped there. Revision 6 checked the npm registry, which was reachable, and found
`@embedded-postgres/windows-x64` — a package containing the **genuine PostgreSQL 19.0 server binaries**
(`initdb.exe`, `pg_ctl.exe`, `postgres.exe`), not a reimplementation.

| Property       | Value                                                                |
| -------------- | -------------------------------------------------------------------- |
| Server         | PostgreSQL **19.0**, `x86_64-windows`, msvc-19.44.35230, 64-bit      |
| Obtained via   | `@embedded-postgres/windows-x64@19.0.0-beta.20` (**beta** packaging) |
| Listening on   | `127.0.0.1:55432`                                                    |
| Data directory | `C:\Users\Caussel\pgtest_r6\data` — **outside the repository**       |
| Client         | `pg@8.23.1` (devDependency, test-only)                               |
| Auth           | `trust` locally; server reports `password_encryption=scram-sha-256`  |

**The data directory had to live outside the repository.** With it inside, `autovacuum` died with
`0xC0000142` (`STATUS_DLL_INIT_FAILED`) and the postmaster terminated and reinitialised. This is the
same Windows Defender interference that forced `CARGO_TARGET_DIR` outside the repo for the Rust probes
in Revision 5. It is an environment constraint, not a database defect, and it is recorded because a
future run will hit it again.

**`pg_ctl -w start` hangs under PowerShell.** The server starts, but the wait-for-ready loop never
returns to the shell. `postgres.exe` must be launched directly via `Start-Process -WindowStyle Hidden`
and readiness confirmed by probing the port.

---

## 2. What the gate checks

`scripts/verify-real-postgres.mjs` — **20 assertions**, all executed on the real server.

| #   | Assertion                                                                           | Result |
| --- | ----------------------------------------------------------------------------------- | ------ |
| 1   | All 23 DDL blocks apply, in document order                                          | pass   |
| 2   | Schema creates 26 tables                                                            | pass   |
| 3   | `intent_commitments_append_only` trigger exists                                     | pass   |
| 4   | `receipts_append_only` trigger exists                                               | pass   |
| 5   | `shroudx_retention` role exists                                                     | pass   |
| 6   | **Positive control:** block 22's GRANTs were actually applied (17 rows / 11 tables) | pass   |
| 7   | Retention role holds **zero** privileges on `intent_commitments`                    | pass   |
| 8   | Contrast: retention role **does** hold `DELETE` on `intent_secrets`                 | pass   |
| 9   | Append-only trigger **refuses** `DELETE` on `intent_commitments`                    | pass   |
| 10  | Append-only trigger **refuses** `UPDATE` on `intent_commitments`                    | pass   |
| 11  | The commitment row survived both attempts unchanged                                 | pass   |
| 12  | A **16-byte** salt is rejected by `CHECK`                                           | pass   |
| 13  | A **33-byte** salt is rejected by `CHECK`                                           | pass   |
| 14  | **Discrimination control:** a 32-byte salt **is** accepted                          | pass   |
| 15  | Retention role cannot `DELETE intent_commitments` (privilege, not trigger)          | pass   |
| 16  | **Discrimination control:** the same `SET ROLE` **can** delete `intent_secrets`     | pass   |
| 17  | Two concurrent transitions serialise — exactly one writer commits                   | pass   |
| 18  | The loser was blocked on a row lock, not silently accepted                          | pass   |
| 19  | `jsonb` reorders keys, matching `(length, bytewise)` prediction                     | pass   |
| 20  | Server reports its auth configuration (recorded, not asserted)                      | pass   |

**Result: 20/20.** Negative controls: **5/5** (§5).

### 2.1 Two defects in the _gate itself_, found while building it

Both are recorded because they are the same class as R5-D-03 — a green assertion that cannot fail for
the reason it claims.

**(a) A vacuous privilege assertion.** `CREATE ROLE shroudx_retention` is **cluster-global**, not
per-database. On the second run against the same cluster it raised `role "shroudx_retention" already
exists`, which aborted block 22 — and block 22 is where **all 18 GRANTs** live. The consequence:
`retention role holds NO privilege on intent_commitments` passed because _nothing had been granted to
anything_. The first run's "10/14" output showed exactly this.

Three defences were added:

1. the cluster is reset before each run — the database is dropped **and** the role is removed, after
   surrendering its grants in every database via `DROP OWNED BY`;
2. a **positive control** asserts the grants that _should_ exist are present (17 rows / 11 tables), so
   the negative assertion cannot be satisfied by an empty grant table;
3. a **discrimination control** asserts the same `SET ROLE` _can_ delete `intent_secrets`, proving the
   role switch genuinely dropped superuser powers rather than silently doing nothing.

**(b) A blind salt `CHECK`.** The negative-control harness (§5) revealed that deleting the
`octet_length(commitment_salt) = 32` constraint went **completely undetected** — the gate still reported
17/17. A short salt produces a different digest and would silently break every commitment. Three
assertions were added (16-byte rejected, 33-byte rejected, 32-byte accepted as a discrimination control),
and the corresponding negative control now fails for its named reason.

**This is the value of the exercise.** Neither defect was visible from a passing run. Both were found by
demanding that the gate fail when it should.

---

## 3. The concurrency finding (TD-16)

This is the assertion PGlite structurally cannot make, because PGlite is single-connection (TD-1/TD-16).

**Measured behaviour, not assumed.** Two sessions both `BEGIN`, both `SELECT` the same row in state
`SUBMITTED`, and both attempt `UPDATE ... SET state='RFQ_OPEN'`. The second writer does **not** fail on
the transition trigger. It **blocks on the row lock** held by the first transaction.

The first attempt at this test hung for **15 minutes** and the postmaster logged:

```
process 14952 acquired ShareLock on transaction 711 after 898061.156 ms
CONTEXT:  waiting for ShareLock on transaction 711
          while locking tuple (0,2) in relation "intents"
STATEMENT: UPDATE intents SET state='RFQ_OPEN' WHERE id='...'
```

`lock_timeout = '2s'` and `statement_timeout = '10s'` are therefore **mandatory**; without them the
suite hangs rather than failing.

The observed outcome, with the timeout in place:

```
final=RFQ_OPEN; c1ok=true; c2ok=false (canceling statement due to lock timeout)
```

**What this proves:** PostgreSQL serialises the two writers, and exactly one commits. The state machine
cannot be driven to two conflicting terminal states by a simple race, because the tuple lock orders
them.

**What this does NOT prove:**

- **It is not a race matrix.** One interleaving was executed, twice. It is not a systematic enumeration
  of isolation levels, retry policies, or deadlock orderings.
- **It does not show the application handles the loser correctly.** `c2` received a _lock timeout_, not
  a domain-level rejection. Whether the application retries, fails the request, or surfaces an error is
  application behaviour that does not exist yet.
- **The trigger's own rejection was never exercised concurrently.** The loser blocked before the trigger
  could evaluate, so this run says nothing about trigger behaviour under contention.
- **TD-16 stays open.** One bounded observation on one server version is not "state-transition
  enforcement is tested under real concurrency".

---

## 4. The `jsonb` finding

The commitment preimage must not depend on `jsonb` text order. The gate proves the hazard is real by
predicting the stored order **independently** and then comparing.

`jsonb` orders keys by `(length, then bytewise)`. For the eight canonical terms this predicts:

```
side(4) | domain(6) | outcome(7) | intent_id(9) | market_id(9) | expires_at(10) |
amount_commitment(17) | mm_allowlist_hash(17)
```

Observed order matched the prediction exactly, and is **not** the specification order
(`domain, intent_id, market_id, outcome, side, expires_at, amount_commitment, mm_allowlist_hash`).

`side` sorts **first** because it is the shortest key, not because it was inserted first. This is why
`docs/34` rebuilds the preimage from **fields** in a specified order rather than calling
`JSON.stringify` on whatever object is in memory — the database will not hand back the order you wrote.

---

## 5. Negative controls: proving the gate can fail

`scripts/verify-real-postgres.negtest.mjs` — **5 controls**, each applied to a temporary copy of the
DDL document. The tracked document is never modified.

| Control                                                    | Expected | Observed                                          |
| ---------------------------------------------------------- | -------- | ------------------------------------------------- |
| Baseline (unmutated)                                       | **pass** | pass                                              |
| `GRANT DELETE ON intent_commitments` to the retention role | fail     | `retention role holds NO privilege ... -> DELETE` |
| Drop `intent_commitments_append_only` trigger              | fail     | `intent_commitments append-only trigger exists`   |
| Drop `receipts_append_only` trigger                        | fail     | `receipts append-only trigger exists`             |
| Drop the `commitment_salt` 32-byte `CHECK`                 | fail     | `a 16-byte salt is rejected ... -> ACCEPTED`      |

**Result: 5/5.** Each failure names the specific assertion that caught it, so a crash or an import
error cannot be mistaken for detection.

The baseline control matters as much as the mutations: without it, a harness that fails everything for
an unrelated reason (no server, bad path) would report 5/5.

---

## 6. What PGlite cannot prove — and the reverse

Both engines are kept. Neither replaces the other.

| Property                                      | PGlite (`verify:schema`)   | Real PostgreSQL (`verify:pg`)   |
| --------------------------------------------- | -------------------------- | ------------------------------- |
| DDL parses and applies in document order      | yes                        | yes                             |
| `CHECK` / FK / partial unique index behaviour | yes                        | yes                             |
| Transition trigger fires on a single session  | yes                        | yes                             |
| **Role and privilege system**                 | **no**                     | yes                             |
| **Concurrent sessions / row locks**           | **no** (single connection) | yes                             |
| **Real `jsonb` serialisation**                | partial                    | yes                             |
| Runs on every `pnpm run verify`               | yes                        | **no** — opt-in, needs a server |
| Runs in CI                                    | yes (inline)               | yes (`real-postgres` job)       |

**PGlite success must never be reported as PostgreSQL verification** (TD-22). The converse also holds:
the real-server gate is a bounded set of 20 assertions, not a full behavioural equivalence proof, and
`pnpm run verify` deliberately does **not** include it, so a workstation pass of `verify` says nothing
about PostgreSQL.

The gate **fails closed**: if it cannot reach a server it exits non-zero with
`no PostgreSQL server at <host>:<port>`. A missing server can never be reported as a pass.

---

## 7. Honest status of every PostgreSQL-adjacent claim

| Claim                                                   | Status                                                 |
| ------------------------------------------------------- | ------------------------------------------------------ |
| The DDL applies to real PostgreSQL 19.0                 | **Verified** — 23/23 blocks                            |
| Append-only triggers fire on a real server              | **Verified** — `DELETE` and `UPDATE` both refused      |
| Retention role has no privilege on `intent_commitments` | **Verified** — with a positive control against vacuity |
| The 32-byte salt `CHECK` is enforced                    | **Verified** — 16/33 rejected, 32 accepted             |
| Two concurrent writers serialise                        | **Verified for one interleaving**, bounded by timeout  |
| `jsonb` does not preserve key order                     | **Verified** — prediction matched observation          |
| The schema is production-ready                          | **Not claimed** — no migration file (TD-20)            |
| State transitions are safe under real concurrency       | **Not claimed** — TD-16 stays open                     |
| Behaviour under a production workload                   | **Not claimed** — no load, no tuning, no failover      |
| Backup / restore preserves the invariants               | **Not claimed** — TD-18                                |
| PGlite is a PostgreSQL test                             | **False, and never claimed** — TD-1/TD-22              |
| Any `E2`/`E3`/`E4` evidence                             | **None** — this is `T2` (executed test)                |

### 7.1 Residual risks specific to this setup

- **The binary packaging is beta.** `@embedded-postgres/windows-x64@19.0.0-beta.20` is tagged beta; every
  published version of the package is. The _server_ is genuine PostgreSQL 19.0, but the packaging and
  the wrapper are not a supported distribution. The CI job pins `postgres:16` — a **different major
  version** — deliberately, so the gate is not tied to one packaging.
- **PostgreSQL 19.0 vs 16 in CI.** The DDL was written for 16+. It applied cleanly to 19.0 locally; the
  CI job exercises 16. If a version-specific difference exists, the two runs are what will reveal it.
- **`trust` authentication locally.** Privilege assertions use `SET ROLE` from a superuser, which is a
  stronger test than a `LOGIN` role would be (it proves the role switch really restricts), but it is not
  the same as connecting as the role over the network.
- **The server was not run under load.** No concurrency beyond two sessions, no long-running
  transactions, no deadlock scenarios, no isolation-level variations.

---

## 8. Files

| File                                       | Change                                                     |
| ------------------------------------------ | ---------------------------------------------------------- |
| `scripts/verify-real-postgres.mjs`         | New. 20 assertions against a real server                   |
| `scripts/verify-real-postgres.negtest.mjs` | New. 5 controls, incl. baseline-must-pass                  |
| `package.json`                             | `verify:pg`, `verify:pg:negtest`; `pg` devDependency added |
| `.github/workflows/ci.yml`                 | New `real-postgres` job with a `postgres:16` service       |
| `pnpm-lock.yaml`                           | `pg@8.23.1` and its transitive deps                        |
| `docs/02_TECHNICAL_DEBT.md`                | TD-22 updated with the real-server result                  |

**Dependency change:** one **devDependency**, `pg@8.23.1`, test-only. It is not shipped, not imported by
any package under `packages/`, and does not cross the `@shroudx/crypto` import boundary
(`docs/17_DEPENDENCY_POLICY.md` §3).

---

## 9. Disposition

**WS-D: `VERIFIED WITH LIMITATIONS`.**

Verified: a real PostgreSQL **19.0** server was obtained and the shipped DDL applied to it — 23/23
blocks, 26 tables; both append-only triggers refuse `DELETE` and `UPDATE`; the retention role holds
**zero** privileges on `intent_commitments` while holding `DELETE` on `intent_secrets`, proven against a
positive control so the assertion cannot pass vacuously; the 32-byte salt `CHECK` rejects 16 and 33 bytes
and accepts 32; two concurrent writers serialise with exactly one committing; and `jsonb` key reordering
was predicted independently and confirmed. **20/20** assertions and **5/5** negative controls pass, and
building the controls exposed two real defects in the gate itself (§2.1).

Limited because: the server is a **beta-packaged** embedded binary, not a supported distribution, and the
CI job runs a different major version (`postgres:16`); the concurrency evidence is **one bounded
interleaving**, not a race matrix, and it exercised a row lock rather than the trigger under contention,
so **TD-16 remains open**; there is no migration file (**TD-20**), no load testing, and no backup/restore
validation (**TD-18**); and `pnpm run verify` deliberately excludes this gate, so a local `verify` pass
still says nothing about PostgreSQL.

**No production-readiness claim is made, and none of this is `E2`, `E3` or `E4` evidence.**
