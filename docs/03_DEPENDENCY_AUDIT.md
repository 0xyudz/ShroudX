# DEPENDENCY_AUDIT.md — Phase 0

Status: **COMPLETE**
Method: every version below was resolved from the npm registry on 2026-12-05
(`npm view`), not from memory. Peer-dependency compatibility was read from the published
`package.json` files.

---

## 1. The single most important dependency constraint

PREDICT's SDK declares:

```json
"peerDependencies": {
  "@solana/web3.js": "^1.98.4",
  "@anchor-lang/core": "^1.0.1",
  "@solana/spl-token": "^0.4.14"
}
```

and the official docs state: _"Two copies of `@solana/web3.js` break `PublicKey instanceof`."_

### 1.1 Trap: `@solana/web3.js` `latest` is now v3

| Package           | `latest` dist-tag | What we must actually install                  |
| ----------------- | ----------------- | ---------------------------------------------- |
| `@solana/web3.js` | **3.2.1**         | **1.99.0** (last v1 line; satisfies `^1.98.4`) |

`npm i @solana/web3.js` **without a version range installs v3 and breaks the SDK.** The
lockfile must pin the v1 line, and CI must assert a single resolved copy.

### 1.2 Verified compatibility matrix

| Consumer                               | Declares                    | Resolves to | Compatible? |
| -------------------------------------- | --------------------------- | ----------- | ----------- |
| `@pm-amm/sdk@0.2.0`                    | `@solana/web3.js ^1.98.4`   | 1.99.0      | ✅          |
| `@solana/wallet-adapter-react@0.15.40` | `@solana/web3.js ^1.99.0`   | 1.99.0      | ✅          |
| `@pm-amm/sdk@0.2.0`                    | `@anchor-lang/core ^1.0.1`  | 1.2.2       | ✅          |
| `@pm-amm/sdk@0.2.0`                    | `@solana/spl-token ^0.4.14` | 0.4.15      | ✅          |

**Conclusion: a single `@solana/web3.js@1.99.0` copy satisfies every consumer.** No
compatibility shim is required, and no second web3.js may be introduced by any transitive
dependency. Enforcement: `pnpm why @solana/web3.js` must show exactly one version in CI.

### 1.3 Rejected alternative

Solana's current documentation recommends `@solana/kit` for greenfield integrations.
`@pm-amm/sdk` has **no** `@solana/kit` support, and the wallet-adapter ecosystem SHROUDX
needs is built on web3.js v1. Forcing `@solana/kit` would require a hand-written
compatibility layer around an Anchor `Program` — unverified, untested, and a direct
violation of §2.4. **Decision: stay on the documented PREDICT path (ADR-0002).**

## 2. Direct dependencies (proposed, version-verified)

### Runtime — shared / Solana

| Package             | Version                    | Purpose                          | Notes                                                |
| ------------------- | -------------------------- | -------------------------------- | ---------------------------------------------------- |
| `@pm-amm/sdk`       | 0.2.0                      | PREDICT integration              | MIT. Only imported inside `packages/predict-adapter` |
| `@solana/web3.js`   | **1.99.0 (pin `~1.99.0`)** | RPC, transactions                | Must stay v1                                         |
| `@anchor-lang/core` | 1.2.2                      | `AnchorProvider`, `Wallet`, `BN` | CJS; Node ESM caveat (PD-7)                          |
| `@solana/spl-token` | 0.4.15                     | ATA creation, SPL transfers      | Required for MM leg settlement                       |

### Frontend

| Package                           | Version | Purpose                               |
| --------------------------------- | ------- | ------------------------------------- |
| `next`                            | 16.5.0  | App framework                         |
| `react` / `react-dom`             | 19.x    | UI                                    |
| `typescript`                      | 5.x     | strict mode                           |
| `tailwindcss`                     | 4.x     | styling                               |
| `@solana/wallet-adapter-react`    | 0.15.40 | wallet context                        |
| `@solana/wallet-adapter-react-ui` | 0.9.x   | connect button                        |
| `@solana/wallet-adapter-wallets`  | 0.19.40 | adapters                              |
| `@tanstack/react-query`           | 5.x     | server-state, polling with backoff    |
| `@noble/ciphers`                  | 2.4.0   | XChaCha20-Poly1305 (browser + server) |
| `@noble/hashes`                   | 2.4.0   | SHA-256/HKDF/BLAKE2                   |
| `@noble/curves`                   | 2.4.0   | Ed25519 verify (MM quote signatures)  |

### Backend

| Package                 | Version | Purpose                                   |
| ----------------------- | ------- | ----------------------------------------- |
| `next` (route handlers) | 16.5.0  | API surface (ADR-0003)                    |
| `drizzle-orm`           | 0.45.x  | typed SQL, migrations                     |
| `drizzle-kit`           | 0.31.x  | migration generation                      |
| `pg`                    | 8.23.1  | Postgres driver (production)              |
| `@electric-sql/pglite`  | 0.6.1   | embedded Postgres for local dev/CI (TD-1) |
| `zod`                   | 4.6.7   | runtime validation at every boundary      |
| `vitest`                | 5.1.2   | unit/integration tests                    |

### Rejected / not yet justified

| Package                            | Why not                                                       |
| ---------------------------------- | ------------------------------------------------------------- |
| `@solana/kit`                      | Incompatible with the sponsor SDK (§1.3)                      |
| `@upstash/redis`                   | Requires an external service; no current use case (TD-2)      |
| Any ORM with implicit lazy loading | Hides queries; violates explicit-boundary rule                |
| `tweetnacl`                        | Superseded by audited `@noble/curves`; one crypto family only |
| Any "AI/LLM" dependency            | Not needed for the product                                    |

## 3. Supply-chain policy

1. **Lockfile committed**; CI installs with `--frozen-lockfile`.
2. **Exact single copy** of `@solana/web3.js` asserted in CI (§1.2).
3. `pnpm audit --audit-level=high` gates CI; findings triaged in `SECURITY_STATUS.md`.
4. No dependency may be added without: verified version, license check, and a line in
   `18_SECURITY_DEPENDENCIES.md`.
5. Licenses: `@pm-amm/sdk` MIT, `@noble/*` MIT, Next MIT, Drizzle Apache-2.0. All
   permissive; no copyleft contamination.
6. Install scripts (`postinstall`) disabled for third-party packages by default
   (`pnpm` `onlyBuiltDependencies` allow-list).
