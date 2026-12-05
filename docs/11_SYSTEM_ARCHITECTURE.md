# SYSTEM_ARCHITECTURE.md — Phase 2

Status: **COMPLETE — awaiting approval**
Companion documents: `12_DOMAIN_MODEL.md`, `13_DATABASE_DESIGN.md`, `14_API_SPECIFICATION.md`,
`11_SEQUENCE_DIAGRAMS.md`, `adr/`.

---

## 1. Architectural principle

SHROUDX is a **modular monolith** with enforced domain boundaries, plus one separate
process for the market-maker agent. Rationale in `adr/ADR-0003`.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                            NEXT.JS APPLICATION (one deploy)                   │
│                                                                              │
│  ┌────────────────────┐   ┌─────────────────────┐   ┌────────────────────┐  │
│  │  UI (React/TS)     │   │  API route handlers │   │  Jobs (in-process) │  │
│  │  no business logic │──►│  validate → authorize│──►│  expiry, reconcile │  │
│  └────────────────────┘   └──────────┬──────────┘   └─────────┬──────────┘  │
│                                      │                        │             │
│                        ┌─────────────▼────────────────────────▼──────────┐  │
│                        │        APPLICATION / DOMAIN LAYER               │  │
│                        │  intents · rfq · quotes · routing · execution   │  │
│                        │  receipts · privacy · marketmakers · admin      │  │
│                        │  (pure TypeScript, no I/O, unit-testable)       │  │
│                        └───────┬──────────────┬───────────────┬─────────┘  │
│                                │              │               │            │
│                    ┌───────────▼───┐ ┌────────▼─────┐ ┌───────▼─────────┐  │
│                    │  PORTS (in-  │ │  PORTS       │ │  PORTS          │  │
│                    │  terfaces)    │ │              │ │                 │  │
│                    └───────────┬───┘ └────────┬─────┘ └───────┬─────────┘  │
└────────────────────────────────┼──────────────┼───────────────┼────────────┘
                                 │              │               │
              ┌──────────────────▼──┐  ┌────────▼───────┐  ┌────▼─────────────┐
              │ POSTGRES (Drizzle)  │  │ PREDICT ADAPTER│  │ CRYPTO ADAPTER   │
              │ ciphertext + events │  │ @pm-amm/sdk    │  │ @noble/*         │
              └─────────────────────┘  └────────┬───────┘  └──────────────────┘
                                                │
                                       ┌────────▼─────────┐
                                       │ SOLANA RPC       │
                                       │ (configurable)   │
                                       └────────┬─────────┘
                                                │
                                       ┌────────▼─────────┐
                                       │ pm-AMM PROGRAM   │
                                       └──────────────────┘

   SEPARATE PROCESS: market-maker agent (own keys, own RPC, calls the public API only)
```

## 2. Layering rules (enforced by lint + import boundaries)

| Layer                         | May import                         | May **not** import                     |
| ----------------------------- | ---------------------------------- | -------------------------------------- |
| `domain/`                     | `domain/`, shared types            | React, DB, SDK, network, `next`        |
| `application/` (use-cases)    | `domain/`, ports                   | React, concrete adapters               |
| `adapters/`                   | `domain/`, ports, external SDKs    | React                                  |
| `app/api/` (route handlers)   | `application/`, `adapters/` wiring | `domain/` mutation directly            |
| `components/` (UI)            | `app/api` clients, shared types    | DB, adapters, SDK, `domain/` internals |
| `packages/market-maker-agent` | public HTTP API only               | SHROUDX internals, DB                  |

**No direct blockchain call may appear outside `packages/predict-adapter`.** This is a
lint-enforced rule (`no-restricted-imports`), not a convention.

## 3. Domains and responsibilities

| #   | Domain                  | Responsibility                                        | Key invariant                                     |
| --- | ----------------------- | ----------------------------------------------------- | ------------------------------------------------- |
| 1   | Identity & wallet       | Wallet connect, signature auth, sessions, roles       | A session is bound to a verified wallet signature |
| 2   | Markets                 | Read pm-AMM markets, normalize, freshness, validation | Never serves fabricated or unlabelled-stale data  |
| 3   | Trading intent          | Intent lifecycle + encrypted storage                  | Only ciphertext at rest; valid transitions only   |
| 4   | RFQ                     | Session, participant selection, broadcast, collection | MMs never receive trader identity                 |
| 5   | Market makers           | Registry, credentials, health, reputation, suspension | Reputation only from recorded events              |
| 6   | Quote evaluation        | Validation, ranking, selection, explanation           | Deterministic; immutable after validation         |
| 7   | Execution               | Build, co-sign, submit, confirm, reconcile            | Chain is the only source of truth                 |
| 8   | Settlement              | AMM-leg vs MM-leg accounting, atomicity               | pm-AMM is in every settlement                     |
| 9   | Receipts & verification | Receipt generation, on-chain verification             | DB is never proof                                 |
| 10  | Privacy & crypto        | Envelope encryption, commitments, signatures          | AAD-bound; no plaintext leakage                   |
| 11  | Notifications           | Durable lifecycle events → user channels              | No confidential fields                            |
| 12  | Admin & ops             | Approval, suspension, config, incidents, audit        | Server-side roles; every action audited           |
| 13  | Analytics               | Aggregate metrics from events                         | No PII, no amounts below threshold                |

Each domain is a folder with `domain/` (entities, value objects, pure logic),
`application/` (use cases), and its own tests. **No god services.**

## 4. Component responsibilities (concrete)

### 4.1 `packages/domain`

Pure TypeScript. Contains: value objects (`RawAmount`, `Bps`, `MarketId`, `Commitment`),
state machines (`IntentState`, `RfqState`, `ExecutionState`), the routing algorithm, the
ranking algorithm, fee/price-improvement math, and all typed errors. **Zero dependencies on
frameworks.** 100% unit-testable.

### 4.2 `packages/predict-adapter`

The **only** module allowed to import `@pm-amm/sdk`, `@solana/web3.js`,
`@anchor-lang/core`, `@solana/spl-token`.
Exposes a narrow, typed port:

```ts
interface PredictPort {
  listMarkets(query: MarketQuery): Promise<MarketSnapshot[]>;
  getMarket(marketId: string): Promise<MarketSnapshot | null>;
  quoteSwap(req: SwapQuoteRequest): Promise<SwapQuote>; // vendored official helper
  buildSettlementTx(req: SettlementRequest): Promise<UnsignedSettlement>;
  submitSignedTx(b64: string): Promise<TxSignature>;
  confirmTx(sig: TxSignature, lastValidBlockHeight: number): Promise<ConfirmationResult>;
  getTxEvidence(sig: TxSignature): Promise<TxEvidence>; // for receipts
  verifyProgramDataHash(): Promise<ProgramIdentity>;
}
```

Everything the rest of the app knows about Solana is in this interface.

### 4.3 `packages/crypto`

The **only** module allowed to import `@noble/*`. Exposes `encryptIntent`,
`decryptIntent`, `commitIntent`, `signQuote`, `verifyQuote`, `signIntent`, `verifyIntent`.
Includes a versioned envelope format so keys can rotate.

### 4.4 `packages/market-maker-agent`

A separate Node process that authenticates with an MM API key, long-polls for RFQs, prices
them from a strategy, signs quotes, and later co-signs settlements. It is the reference
implementation for external MMs — and it is what makes the demo real: **two independent
processes with independent keys must both sign a settlement.**

## 5. Data flow — the only flow that matters

```
1. Trader signs intent            → POST /api/intents
2. Intent encrypted & stored      → domain/intent + crypto adapter
3. RFQ opened, MMs notified       → domain/rfq  (minimized payload)
4. MM quotes (signed)             → POST /api/mm/rfq/:id/quotes
5. Quotes validated & ranked      → domain/quote-evaluation
6. Router blends AMM + MM quotes  → domain/routing  → execution plan
7. Plan → unsigned tx             → predict-adapter.buildSettlementTx
8. MM partial-signs               → POST /api/executions/:id/mm-signature
9. Trader signs & submits         → wallet → RPC
10. Confirm + reconcile           → predict-adapter
11. Receipt + verification        → domain/receipts
```

## 6. Failure handling philosophy

| Failure                   | Behaviour                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------- |
| RPC unavailable           | Explicit degraded state; retry with backoff; never mock                             |
| MM unavailable            | Fall back to AMM-only route (labelled)                                              |
| Quote stale               | Reject at selection and at build; re-quote or fail                                  |
| Settlement fails on-chain | Classify by pm-AMM error code; surface typed reason; no auto-retry with worse terms |
| Confirmation timeout      | Poll to `lastValidBlockHeight`; final state `EXPIRED` or `UNKNOWN`; never "success" |
| DB unavailable            | API returns 503; no in-memory fallback store                                        |
| Key version missing       | Refuse to decrypt; explicit error (fail closed)                                     |

## 7. Security boundaries

```
PUBLIC INTERNET
   │  TLS
   ▼
[ Edge rate limiter ]  ← per-IP, per-wallet
   │
[ Route handler ]  ← zod validation, session check, role check, idempotency key
   │
[ Application layer ]  ← authorization decisions live here
   │
[ Adapters ]  ← secrets only exist here
   │
[ Postgres ]  ← ciphertext for AS-1/AS-2; audit table append-only
```

- The **only** place plaintext intent exists is inside a request scope in the application
  layer. It is never cached, never logged, never persisted.
- MM API keys are hashed with SHA-256 (they are high-entropy random, so no KDF needed —
  documented rationale in `adr/ADR-0007`).

## 8. Observability

| Signal          | Implementation                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Structured logs | JSON, allow-listed fields, request id, intent id (never terms)                                    |
| Metrics         | Counters/histograms for RFQ opened, quotes received, fill rate, settlement latency, failure codes |
| Health          | `/api/health` (liveness), `/api/ready` (DB + RPC + program-hash)                                  |
| Audit           | `audit_events` append-only table; every admin action and every decrypt                            |
| Alerting hooks  | Threshold config; emitted as structured events for the operator                                   |

## 9. Data retention

| Data                  | Retention                    | Reason                                         |
| --------------------- | ---------------------------- | ---------------------------------------------- |
| Intent ciphertext     | 90 days after terminal state | Dispute window                                 |
| Quotes                | 90 days                      | Dispute window                                 |
| Executions + receipts | Indefinite                   | Auditability / receipts must remain verifiable |
| Audit events          | Indefinite                   | Security                                       |
| Session nonces        | 10 min after expiry          | Replay window                                  |
| Rate-limit counters   | Rolling 1 h                  | Abuse control                                  |
| Raw request logs      | 7 days, no bodies            | Privacy                                        |

## 10. Deployment topology (v1)

Single Next.js instance + managed Postgres + one MM agent process, devnet only.
Scaling path and what changes are documented in `adr/ADR-0003` §Consequences.

## 11. What this architecture deliberately does NOT have

- No microservices (no operational justification at this scale).
- No custom on-chain program (no unaudited code holding value).
- No Redis/queue (no consumer yet) — replaced by DB-backed state + in-process jobs with
  lazy evaluation so correctness never depends on a job firing.
- No client-side business logic; the browser is a renderer + signer.
