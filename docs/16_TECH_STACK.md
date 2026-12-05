# TECH_STACK.md — Phase 3

Status: **COMPLETE**
Every choice below has a reason and a rejected alternative. Versions were resolved from the
npm registry on 2026-12-05 (`03_DEPENDENCY_AUDIT.md`).

---

## 1. Frontend

| Concern          | Choice                                                                                       | Why                                                                                                               | Rejected                                              |
| ---------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Framework        | **Next.js 16.5 (App Router)**                                                                | One deployable for UI + API; RSC keeps secrets server-side; first-class Solana guidance                           | Vite SPA (needs separate API host, no server secrets) |
| Language         | **TypeScript 5.x, `strict: true`**, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` | Correctness over convenience                                                                                      | JS; loose TS                                          |
| UI               | **React 19 + Tailwind 4**                                                                    | Standard, accessible, no design-system lock-in                                                                    | Component kits that bundle a11y regressions           |
| Server state     | **TanStack Query 5**                                                                         | Explicit stale/loading/error states map 1:1 to the "no fake live data" requirement; built-in polling with backoff | Raw `useEffect` fetching                              |
| Wallet           | **`@solana/wallet-adapter-react` 0.15.40**                                                   | The only wallet layer compatible with web3.js v1, which `@pm-amm/sdk` requires                                    | `@solana/kit`-based wallets (incompatible, §`03` 1.3) |
| Forms/validation | **zod 4** shared between client and server                                                   | One schema, no drift                                                                                              | Hand-written validation                               |

## 2. Solana / PREDICT

| Concern       | Choice                                                                                        | Why                                                               |
| ------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| PREDICT SDK   | **`@pm-amm/sdk` 0.2.0**                                                                       | Mandated source of truth for pm-AMM                               |
| Solana client | **`@solana/web3.js` 1.99.0 — pinned `~1.99.0`**                                               | Peer dep of the SDK; `latest` is v3 and **breaks** the SDK        |
| Anchor        | **`@anchor-lang/core` 1.2.2**                                                                 | `AnchorProvider`, `Wallet`, `BN`; CJS (see PD-7)                  |
| SPL           | **`@solana/spl-token` 0.4.15**                                                                | ATA creation + MM leg transfers                                   |
| RPC           | **Configurable authenticated endpoint** (Helius/OrbitFlare offered to hackathon participants) | Public devnet RPC is rate-limited and egress here is flaky (F-12) |
| Settlement    | **`client.ix.*` builders**, not `client.send.*`                                               | Settlement is a composed two-signer tx (ADR-0004)                 |

## 3. Backend

| Concern    | Choice                                                          | Why                                                                         | Rejected                                                        |
| ---------- | --------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Runtime    | **Node.js 24**                                                  | Matches the ecosystem; no Rust/Go justification                             | Bun (wallet/SDK ecosystem risk)                                 |
| API        | **Next.js route handlers**                                      | Same deployable, same types, no second build                                | Express/Fastify (duplicate deploy + type drift at the deadline) |
| Validation | **zod 4** at every boundary                                     | Fail closed on malformed input                                              | Trusting `as` casts                                             |
| Jobs       | **DB-backed state + in-process scheduler with lazy evaluation** | Correctness never depends on a job firing: expiry is also evaluated on read | Redis/BullMQ (no consumer, extra infra — TD-2)                  |
| Logging    | **pino-style structured JSON with an allow-list**               | Prevents accidental intent leakage                                          | `console.log`                                                   |

## 4. Persistence

| Concern    | Choice                                     | Why                                                                                  |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| Database   | **PostgreSQL**                             | Transactions, constraints, `bigint`, `jsonb`, PITR                                   |
| Local/CI   | **PGlite 0.6.1** (embedded Postgres, WASM) | **No Docker, no Postgres installed** (verified Phase 0); same SQL dialect as prod    |
| Access     | **Drizzle ORM 0.45 + Drizzle Kit 0.31**    | Typed SQL, explicit migrations, no lazy-loading magic, supports both `pg` and PGlite |
| Migrations | Generated SQL, committed, forward-only     | Reviewable, reproducible                                                             |

## 5. Cryptography

| Concern     | Choice                                                                              | Why                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AEAD        | **XChaCha20-Poly1305** via `@noble/ciphers` 2.4.0                                   | 192-bit random nonce removes nonce-reuse risk; audited, pure-JS, identical in browser and Node                                                                                                                                     |
| KDF         | **HKDF-SHA-256** via `@noble/hashes`                                                | Standard per-intent key derivation                                                                                                                                                                                                 |
| Commitments | **SHA-256** via `@noble/hashes`, over canonical JSON **plus a random 32-byte salt** | Cheap, collision-resistant. **The salt is not optional** (R3-02): an unsalted commitment over `amount_raw`/`min_out_raw` is a key-independent offline oracle published on-chain. Salt retained permanently in `intent_commitments` |
| Signatures  | **Ed25519** via `@noble/curves` 2.4.0                                               | Matches Solana wallet signing; one verification path for traders and MMs                                                                                                                                                           |
| Rejected    | threshold encryption, TEE, ZK, FHE, MPC                                             | See `08_PRIVACY_MODEL.md` §6 — none adds a real guarantee for this threat model within the deadline                                                                                                                                |

**Rule: no custom cryptography.** Only these primitives, behind `packages/crypto`.

## 6. Testing

| Layer       | Tool                                                       | Scope                                                           |
| ----------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| Unit        | **Vitest 5**                                               | domain, state machines, ranking, routing, crypto envelopes      |
| Integration | Vitest + PGlite                                            | DB constraints, API contracts, concurrency                      |
| Chain       | Vitest + devnet RPC                                        | real market read, real swap, confirmation, receipt verification |
| Security    | Vitest                                                     | replay, duplicates, forged signatures, leaks, 403s              |
| E2E         | Playwright (if time allows; otherwise a scripted node E2E) | full lifecycle                                                  |

## 7. Tooling

`pnpm` workspaces · ESLint 9 + `typescript-eslint` · Prettier · `tsc --noEmit` in CI ·
`pnpm audit` gate · import-boundary lint rules · secret scanning.

## 8. Explicitly not used (and why)

| Not used                 | Why                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Custom Anchor program    | Would be unaudited code holding value — forbidden by §12 and unnecessary: pm-AMM + SPL transfers already express the settlement |
| `@solana/kit`            | Incompatible with the sponsor SDK                                                                                               |
| Docker                   | Not installed; PGlite removes the need locally                                                                                  |
| Redis / message broker   | No consumer yet                                                                                                                 |
| GraphQL                  | REST + typed client is smaller and sufficient                                                                                   |
| Microservices            | No operational justification                                                                                                    |
| Any mock/fake data layer | Forbidden by §2.2                                                                                                               |
