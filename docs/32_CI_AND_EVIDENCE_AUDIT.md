# 32 — CI AND EVIDENCE AUDIT (Revision 5, Workstream E)

**Status:** review artifact, **unapproved**.
**Scope:** what the CI gates actually prove, whether they fail closed, and whether the Revision 5
evidence is reproducible.
**Date:** 2026-12-06.
**Baseline:** Revision 4 at `1d5e60ba4b74c21886502ef04f805f0799c868e5`.

---

## 0. Disposition

| Claim                                                          | Disposition                   | Evidence                                     |
| -------------------------------------------------------------- | ----------------------------- | -------------------------------------------- |
| Every gate in the `verify` chain passes on the Revision 4 tree | **VERIFIED**                  | executed, exit 0                             |
| The gates fail closed when the property they check is removed  | **VERIFIED WITH LIMITATIONS** | executed negative controls, §3               |
| Every gate that exists is actually run by `verify` and by CI   | **NOT VERIFIED**              | three gates are unwired (§4)                 |
| The staged-index EOL check proves anything in CI               | **NOT VERIFIED**              | it reads an empty staged set in CI (R5-E-02) |
| The Revision 5 probes are reproducible from CI                 | **NOT VERIFIED**              | local, gitignored, not in CI (§5)            |
| PostgreSQL behaviour is exercised                              | **NOT VERIFIED / BLOCKED**    | PGlite only (§6)                             |

**Short version: the gates that run are real and fail closed for the properties they assert. Three
gates exist but are not wired into `verify` or CI, one of those is vacuous in CI, and the Revision 5
evidence lives in `.scratch/` rather than in a reproducible CI job.**

---

## 1. Gate inventory

`package.json` defines the chain:

```
verify = verify:deps && verify:schema && verify:schema:negtest && verify:audit &&
         verify:claims && verify:claims:negtest && format:check && lint && typecheck && test
```

| Gate                         | What it asserts                                                          | In `verify`? | In `ci.yml`? |
| ---------------------------- | ------------------------------------------------------------------------ | ------------ | ------------ |
| `verify:deps`                | single web3.js v1 copy, pinned SDK, no kit, no empty tree (fails closed) | yes          | yes          |
| `verify:schema`              | the DDL in `13_DATABASE_DESIGN.md` applies and behaves (PGlite)          | yes          | yes          |
| `verify:schema:negtest`      | 31 schema negative controls fail for the **right reason**                | yes          | yes          |
| `verify:audit`               | no critical; no un-allowlisted high                                      | yes          | yes          |
| **`verify:audit:negtest`**   | the audit gate fails on a planted critical/high                          | **no**       | **no**       |
| `verify:claims`              | no new withdrawn claim; no stale baseline                                | yes          | yes          |
| `verify:claims:negtest`      | the claim gate fails on a planted claim                                  | yes          | yes          |
| **`verify:claims:selftest`** | 32 matcher fixtures in both directions                                   | **no**       | **no**       |
| **`verify:eol`**             | the staged index has LF only                                             | **no**       | **no**       |
| `format:check`               | Prettier                                                                 | yes          | yes          |
| `lint`                       | ESLint incl. import boundaries                                           | yes          | yes          |
| `typecheck`                  | `tsc` across the workspace                                               | yes          | yes          |
| `test`                       | Vitest                                                                   | yes          | yes          |
| `scan-secrets`               | no key material                                                          | (CI only)    | yes          |

This is **R5-E-01**: three gates are defined and (individually) pass, but a regression that only they
would catch does not fail CI.

---

## 2. Gate results on the Revision 5 tree (clean local run)

```
$ pnpm run verify
verify-deps: all dependency constraints satisfied.
119 passed, 0 failed
PASS: P2 schema applies and its invariants behave as documented.
PASS: 31/31 schema negative controls behaved correctly.
dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0
banned-claim gate: 48 files, 155 hits, 155 baselined, 0 new, 0 stale.
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.
PASS: the banned-claim gate fails when it should, for the stated reason.
All matched files use Prettier code style!
<lint> <typecheck>
 ✓ packages/config/src/index.test.ts (22 tests)
      Tests  22 passed (22)
```

**Exit 0.** Unwired gates run separately:

```
$ pnpm run verify:audit:negtest      -> 5/5 controls behaved correctly   (exit 0)
$ pnpm run verify:claims:selftest    -> 32/32 fixtures behaved correctly (exit 0)
$ pnpm run verify:eol                -> PASS (checked 0 files here)      (exit 0)
```

Exact counts for the clean run are in `.scratch/r5-verify-clean.log` (a local run; the Revision 5
tree has not been pushed to CI).

---

## 3. Fail-closed proofs (observed, not asserted)

Each probe below was executed; the observed exit code is recorded, not inferred.

| Probe                                                                   | Observed | Output fragment                                            |
| ----------------------------------------------------------------------- | -------- | ---------------------------------------------------------- |
| `verify-deps` from an **isolated empty tree**                           | exit 1   | `verify-deps: dependency tree was empty - failing closed.` |
| `verify-deps` on the normal tree                                        | exit 0   | all constraints satisfied                                  |
| `verify:schema` with an **injected crash** after the assertions         | exit 1   | `119 passed, 0 failed` then `Error: injected crash`        |
| `verify:schema:negtest` (normal)                                        | exit 0   | `31/31` behaved correctly                                  |
| `verify:claims` with the **baseline deleted**                           | exit 1   | `155 new, 0 stale`                                         |
| `verify:claims` with a **stale/phantom** baseline entry                 | exit 1   | `1 stale`                                                  |
| `verify:claims` with a **new planted claim** (rejected AMM-share floor) | exit 1   | `1 new`                                                    |
| `scan-secrets` with a **planted keypair array**                         | exit 1   | `[solana-keypair-json]`                                    |
| `scan-secrets` on the clean tree                                        | exit 0   | no key material                                            |
| `vitest` on a directory with **no matching tests**                      | exit 1   | (no tests found)                                           |

The schema negative controls reject a **block-level parse failure** as a pass reason and print the
assertion that broke. So a control that "fails" for the wrong reason is not counted as a pass.

**What this proves:** the existing gates are sensitive to the property they name.
**What it does not prove:** that the property is the right one, or that the application layer honours it
(`24_TRACEABILITY_MATRIX.md` §9).

---

## 4. CI gaps (R5-E-01, R5-E-02)

### 4.1 Three gates are unwired

`verify:audit:negtest`, `verify:claims:selftest` and `verify:eol` are defined in `package.json` and
are not referenced in `.github/workflows/ci.yml`. The first two are substantive:

- `verify:audit:negtest` (5/5) proves the audit gate fails on a planted critical/high. Without it, an
  audit gate that silently returns "OK" on a broken input would pass CI.
- `verify:claims:selftest` (32/32) proves the banned-claim matcher works in both directions. Without it,
  a matcher that stops matching would pass CI.

They are reported here as passing, and they are not part of the green build.

### 4.2 `verify:eol` is vacuous in CI

`scripts/check-index-eol.mjs` runs `git diff --cached --name-only`. In a fresh CI checkout nothing is
staged, so the file list is empty, `checked` is `0`, and the check prints `PASS`. It cannot fail in CI
even if a CRLF file is committed. It is also not invoked by `ci.yml` at all.

This is **R5-E-02**. The gate may be useful locally (before `git commit`), but it is not a CI control,
and no document should cite it as one.

### 4.3 What CI has actually run

GitHub Actions workflow `CI` (id `442702484`) has **one green run** (run id `47615174314`, run_number
`1`) on the Revision 4 head `1d5e60b…`. That run is evidence about the Revision 4 commit. The Revision 5
tree has **not** been pushed or run through CI at the time this document is written; the fresh `pnpm
run verify` above is a local run. A local green run is not a CI run.

---

## 5. Evidence reproducibility

The Revision 5 probes are **not** in CI:

| Workstream     | Probe location                                      | Depends on                                      |
| -------------- | --------------------------------------------------- | ----------------------------------------------- |
| A (quote)      | `.scratch/r5-bitexact*.mjs`                         | pinned upstream fetch + Rust harness + LUT JSON |
| B (settlement) | `packages/predict-adapter/evidence/*.mts` (tracked) | live devnet RPC                                 |
| D (commitment) | `.scratch/r5-workstream-d.mjs`                      | `node:crypto` + tracked docs (self-contained)   |
| E (CI)         | `.scratch/r5-ci-probe*.mjs`                         | local gate invocations                          |

`.scratch/` is gitignored. The Workstream D verifier is trivially reproducible because it needs only
Node and the documents; the Workstream A proof needs the pinned repo and a Rust toolchain, and the
golden vectors must be regenerated from the pinned build (generating them from the JS port would be
circular). The Workstream B probes are tracked but need network access and a funded wallet for `E3`/`E4`.

**Therefore:** the Revision 5 evidence is reproducible **by procedure**, not by CI. That distinction is
the point of this workstream, and it is not glossed.

---

## 6. PGlite is not PostgreSQL

`verify:schema` passes against **PGlite 0.6.1**. It is not a PostgreSQL server run:

- PGlite is single-connection, so a concurrent-transition race cannot be exercised (TD-1, TD-16).
- No `psql`, `pg_ctl`, `postgres`, `docker` or `podman` is installed; port 5432 is closed.
- `verify:schema` passing is **not** PostgreSQL verification. See `33_REVISION_5_REPORT.md` Workstream C.

`verify:audit` reports one allowlisted high (`bigint-buffer`); it has no patched version and SHROUDX
never calls `toBigIntLE()` on attacker-controlled buffers (`18_SECURITY_DEPENDENCIES.md` §4.2).

---

## 7. Verdict

**`VERIFIED WITH LIMITATIONS`.** The gates that run pass and fail closed for the properties they assert;
the fail-closed behaviour is observed, not assumed. But three gates are unwired, the EOL check is
vacuous in CI, the Revision 5 probes are not in CI, and the schema gate runs against PGlite rather than
PostgreSQL. The green build is a real signal about the Revision 4 tree and a weaker signal about the
Revision 5 tree until CI runs on it.
