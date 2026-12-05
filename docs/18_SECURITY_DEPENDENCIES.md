# SECURITY_DEPENDENCIES.md — Phase 3

Status: **COMPLETE**
Purpose: for each security-relevant dependency, state what it does, its maturity, and what
happens if it is wrong. This is the review record required by §2.4.

---

## 1. Cryptographic dependencies

### `@noble/ciphers` 2.4.0 — XChaCha20-Poly1305

| Property              | Assessment                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Maintainer            | Paul Miller (single maintainer, very high reputation in the JS crypto ecosystem)                        |
| Maturity              | Widely used; audited implementations; dependency-free                                                   |
| What we use           | `xchacha20poly1305` only                                                                                |
| Failure mode          | Catastrophic (confidentiality loss)                                                                     |
| Mitigation            | Pin `~2.4.0`; wrap behind `packages/crypto`; test with published RFC test vectors; no other cipher used |
| Alternatives rejected | Node `crypto` (server-only — breaks the browser path), `tweetnacl` (no AEAD with 192-bit nonce)         |

### `@noble/hashes` 2.4.0 — SHA-256, HKDF

Audited, dependency-free, standard algorithms. Used for commitments and key derivation only.
Tested against published vectors.

### `@noble/curves` 2.4.0 — Ed25519 verify/sign

Used to verify market-maker quote signatures and trader intent signatures. Solana wallets
produce Ed25519 signatures over `signMessage`, so a single verification path covers both.
Tested against RFC 8032 vectors.

### Web Crypto / Node `crypto` — `getRandomValues`

Nonce and key generation. Never `Math.random()` for any security value (lint-enforced).

## 2. Platform dependencies

### `@pm-amm/sdk` 0.2.0

| Property     | Assessment                                                                                                                                                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trust        | **High for correctness of encoding, low for safety guarantees** — it builds instructions; the program enforces rules                                                                                                                                                          |
| Risk         | A malformed instruction could route funds wrongly                                                                                                                                                                                                                             |
| Mitigation   | We use `ix.*` builders (raw, typed); every built transaction is **decoded and asserted** in tests before signing (program id, accounts, amounts, direction); amounts are branded types; settlement is simulated with `simulateTransaction` before the trader is asked to sign |
| Supply chain | Pinned exactly (`0.2.0`), lockfile, audit                                                                                                                                                                                                                                     |

### `@solana/web3.js` 1.99.0

| Property   | Assessment                                                                      |
| ---------- | ------------------------------------------------------------------------------- |
| Risk       | `latest` is v3 (breaking). Two copies break `PublicKey instanceof`              |
| Mitigation | Pin `~1.99.0`; CI asserts a single resolved copy; no other package may bring v3 |

### `@anchor-lang/core` 1.2.2

Provides `AnchorProvider`, `Wallet`, `BN`. CJS — Node ESM caveat (PD-7). Backend loads it
through the predict-adapter's CJS-safe path, verified by a boot smoke test.

### `@solana/spl-token` 0.4.15

ATA creation and the MM leg transfer. Amounts always raw base units.

## 3. Application dependencies

| Package                      | Risk if wrong                             | Mitigation                                                                                                                                       |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `next` 16.5                  | SSR data leakage; header misconfiguration | Security headers set explicitly; no secret in `NEXT_PUBLIC_*`; CI greps the client bundle for secret names                                       |
| `drizzle-orm` 0.45           | SQL injection if raw SQL used carelessly  | Parameterised queries only; `sql` template tag restricted to reviewed files                                                                      |
| `pg` 8.23                    | Connection/credential handling            | `DATABASE_URL` from env only; TLS in production                                                                                                  |
| `@electric-sql/pglite` 0.6.1 | **Dev/CI only**                           | Must never be a production dependency — CI asserts it is not in the production bundle                                                            |
| `zod` 4.6                    | Validation bypass                         | Every boundary validates; schemas shared client/server                                                                                           |
| `@solana/wallet-adapter-*`   | Phishing/incorrect signing UI             | We display our own review screen with the exact amounts before calling `signTransaction`; wallet adapter never receives un-reviewed transactions |

## 4. Supply-chain controls

| Control         | Implementation                                                                                                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lockfile        | `pnpm-lock.yaml` committed; `--frozen-lockfile` in CI                                                                                                                                                      |
| Audit           | `pnpm run verify:audit` (`scripts/audit-deps.mjs`) — see §4.1                                                                                                                                              |
| Install scripts | Allow-list only (`pnpm.onlyBuiltDependencies`)                                                                                                                                                             |
| Provenance      | **No vendored file exists today** (revision 3, R3-05 — the helper this row referred to is not in `@pm-amm/sdk` 0.2.0). Any ported quote code is first-party and needs source URL + upstream version + hash |
| Review          | Every new dependency requires the §1 checklist in `17_DEPENDENCY_POLICY.md`                                                                                                                                |
| Secrets         | Secret scanning in CI; `.env*` gitignored; `.env.example` contains names only, no values                                                                                                                   |
| Line endings    | `.gitattributes` forces LF in the index, so a Windows checkout cannot break CI formatting                                                                                                                  |

### 4.1 The audit gate, and why it is not `pnpm audit || true`

`pnpm audit --audit-level=high` fails on **any** high advisory. That is correct as a default, but
it makes CI permanently red when a high-severity advisory exists in a transitive dependency that
publishes **no fix at all**. The available bad responses are to drop the gate, swallow its exit
code, or silently ignore it — each turns a real signal into a permanent blind spot.

`scripts/audit-deps.mjs` instead:

1. **fails on any critical advisory, with no exceptions**;
2. **fails on any high advisory not in an explicit allowlist**;
3. requires every allowlisted entry to carry a **reason, an owner, and a review date**;
4. **fails if an allowlisted advisory is no longer flagged** (stale entry) — so the allowlist
   cannot silently accumulate permanent exceptions, and a fix forces its removal;
5. **fails closed** if the audit cannot run (no output, unparseable JSON).

**Verified by negative controls** (`pnpm run verify:audit:negtest`, 5/5 passing):

```
PASS  critical advisory present              exit=1 (want 1)
PASS  un-allowlisted high advisory           exit=1 (want 1)
PASS  stale allowlist entry                  exit=1 (want 1)
PASS  only the allowlisted high              exit=0 (want 0)
PASS  audit output unreadable (fail closed)  exit=1 (want 1)
```

### 4.2 Audit result at the time of writing (2026-12-05)

The gate found **3 critical and 8 high** advisories on first execution. Two real defects were
fixed rather than suppressed:

| Finding                                                                                                                            | Action                                                                                            | Result          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------- |
| `vitest` < 3.2.6 and `tinypool` ≤ 2.1.0 — **critical** (Vitest UI arbitrary file read/execute; tinypool prototype-pollution → RCE) | Upgraded `vitest`/`@vitest/coverage-v8` 2.1.9 → **5.1.2**, added `vite` 8.4.1 to satisfy the peer | **critical: 0** |
| `toml` ≤ 5.0.0 — **high** (prototype pollution, uncontrolled recursion, quadratic DoS), via `@anchor-lang/core`                    | `pnpm.overrides` → `toml ^5.0.1`                                                                  | resolved        |
| `uuid` < 11.1.1, `stream-json` < 3.6.0 — moderate, via `@solana/web3.js` → `jayson`                                                | `pnpm.overrides`                                                                                  | resolved        |

Remaining, accepted and documented:

| Advisory                                                                          | Severity | Status                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bigint-buffer` ≤ 1.1.5 — buffer overflow in `toBigIntLE()` (GHSA-3gc7-fjrx-p6mg) | high     | **No patched version exists** (`patched: <0.0.0`). Transitive via `@solana/spl-token` → `@solana/buffer-layout-utils`. SHROUDX never calls `toBigIntLE()` on attacker-controlled buffers; amounts come from decoding on-chain account data written by the PREDICT program. Blocked upstream. |

**Current state:** `dependency-audit: OK    critical=0  high=1 (all allowlisted)  moderate=0  low=0`

## 5. Known accepted risks

| Risk                                                       | Why accepted                                                             | Compensating control                                                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@pm-amm/sdk` is v0.2.0, 5 stars, single maintainer (F-13) | Mandated by the sponsor; no alternative                                  | Single adapter module, pinned version, decode-and-assert tests                                                                                                                      |
| `@noble/*` single maintainer                               | Best-in-class JS crypto; audited                                         | Pinned, isolated, vector-tested                                                                                                                                                     |
| pm-AMM program upgradeable (F-01)                          | Outside our control                                                      | Program-data hash pinning, monitoring, disclosure                                                                                                                                   |
| No published audit of pm-AMM (F-02)                        | Outside our control                                                      | Notional caps, no custody, disclosure                                                                                                                                               |
| `bigint-buffer` unpatched (GHSA-3gc7-fjrx-p6mg)            | No fix exists upstream; required transitively by the sponsor's SPL stack | Never called on untrusted input; amounts decoded from chain data written by the PREDICT program; tracked by the audit gate, which fails if a fix ships and the entry is not removed |
