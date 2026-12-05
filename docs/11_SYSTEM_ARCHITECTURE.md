# SYSTEM_ARCHITECTURE.md — Phase 2 (REVISED 2)

Status: **REVISED — NOT APPROVED. Awaiting review.**
Companion documents: `12_DOMAIN_MODEL.md`, `13_DATABASE_DESIGN.md`, `14_API_SPECIFICATION.md`,
`11_SEQUENCE_DIAGRAMS.md`, `adr/`.

**Corrections in this revision (each responds to an architecture-review finding):**

| #   | Finding                                                                                     | Where        |
| --- | ------------------------------------------------------------------------------------------- | ------------ |
| 1   | "pm-AMM is in every settlement" — false for MM-only execution                               | §3 row 8, §5 |
| 2   | AMM described as a mandatory **execution leg** rather than a mandatory **pricing baseline** | §5           |
| 3   | The three compositions (AMM-only, MM-only, split) were not described accurately             | §5.1         |
| 4   | "Router blends AMM + MM quotes" mischaracterised candidate evaluation                       | §5, §5.1     |
| 5   | "Plaintext intent is never persisted" contradicted the schema                               | §7.1         |
| 6   | `quoteSwap` described as a vendored official helper that does not exist                     | §4.2         |
| 7   | Retention table contradicted `ADR-0006` and `13_DATABASE_DESIGN.md`                         | §9           |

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

| #   | Domain                  | Responsibility                                        | Key invariant                                                                        |
| --- | ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1   | Identity & wallet       | Wallet connect, signature auth, sessions, roles       | A session is bound to a verified wallet signature                                    |
| 2   | Markets                 | Read pm-AMM markets, normalize, freshness, validation | Never serves fabricated or unlabelled-stale data                                     |
| 3   | Trading intent          | Intent lifecycle + encrypted storage                  | Confidential terms encrypted in `intent_secrets`; mirrors purged on schedule         |
| 4   | RFQ                     | Session, participant selection, broadcast, collection | MMs never receive trader identity or the trader's floor                              |
| 5   | Market makers           | Registry, credentials, health, reputation, suspension | Reputation only from recorded events                                                 |
| 6   | Quote evaluation        | Validation, ranking, selection, explanation           | Deterministic; immutable once `VALID`; only authorised fills                         |
| 7   | Execution               | Build, co-sign, submit, confirm, reconcile            | Chain is the only source of truth                                                    |
| 8   | Settlement              | Plan composition: AMM-only, MM-only, or AMM+MM split  | **An AMM baseline prices every intent; the AMM executes only when the plan says so** |
| 9   | Receipts & verification | Receipt generation, on-chain verification             | DB is never proof; receipts append-only, verifications separate                      |
| 10  | Privacy & crypto        | Envelope encryption, commitments, signatures          | AAD-bound; the _disclosed_ plaintext surface matches `ADR-0006`                      |
| 11  | Notifications           | Durable lifecycle events → user channels              | No confidential fields                                                               |
| 12  | Admin & ops             | Approval, suspension, config, incidents, audit        | Server-side roles; every action audited                                              |
| 13  | Analytics               | Aggregate metrics from events                         | No PII, no amounts below threshold                                                   |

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
  /**
   * Exact AMM quote in integer base units.
   *
   * NOT IMPLEMENTED. @pm-amm/sdk 0.2.0 ships only `estimateSwapOutput`, which is
   * typed `number` (IEEE-754) and documented "client-side, for preview". It cannot
   * produce a valid on-chain min_output. The method is declared here so callers
   * depend on the contract, not on a float helper. Resolution is OQ-1.
   */
  quoteSwap(req: SwapQuoteRequest): Promise<SwapQuote>;
  /** Composes AMM-only, MM-only, or AMM+MM per the selected plan (ADR-0004 §4). */
  buildSettlementTx(req: SettlementRequest): Promise<UnsignedSettlement>;
  submitSignedTx(b64: string): Promise<TxSignature>;
  confirmTx(sig: TxSignature, lastValidBlockHeight: number): Promise<ConfirmationResult>;
  getTxEvidence(sig: TxSignature): Promise<TxEvidence>; // for receipts
  verifyProgramDataHash(): Promise<ProgramIdentity>;
}
```

Everything the rest of the app knows about Solana is in this interface.

**Correction:** an earlier revision described `quoteSwap` as a "vendored official helper
(`helpers/pm-amm-helpers.ts`)". **No such file exists in `@pm-amm/sdk` 0.2.0** — the package
contains only `dist/*`, `llms.txt`, `README.md` and `src/idl/pm_amm.json`. Grepping the SDK for
`marketState`, `quoteSwap` and `l_effective` returns zero hits. `quoteSwap` above is a **contract
this project must satisfy**, not a wrapper around something that exists. See `ADR-0004` §11 and
OQ-1.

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
2. Intent encrypted & stored      → intent row + intent_secrets (AEAD)
3. AMM baseline quoted            → predict-adapter (C1: mandatory, every intent)
4. RFQ opened, MMs notified       → domain/rfq  (minimized payload: market, direction, size)
5. MM quotes (signed)             → POST /api/mm/rfq/:id/quotes
6. Quotes verified & filtered     → domain/quote-evaluation
                                    (signature, expiry, direction, authorised fill set)
7. Router EVALUATES CANDIDATES    → domain/routing
     candidate set = { AMM-only, MM-only (per MM), AMM+MM split (per MM) }
     each candidate scored on integer base units; the best VALID plan is selected
     the AMM baseline is always present; an AMM *leg* is present only if the plan says so
8. Plan → unsigned tx             → predict-adapter.buildSettlementTx
9. MM co-signs (if the plan has an MM leg) → POST /api/executions/:id/mm-signature
10. Trader signs & submits        → wallet → RPC
11. Confirm + reconcile           → predict-adapter
12. Receipt + verification        → domain/receipts
```

### 5.1 What the router does _not_ do

| Not this                                             | This                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| "Blends AMM + MM quotes" into a single blended price | **Evaluates discrete candidate plans** and selects one by comparing total integer output    |
| Interpolates or averages two prices                  | Compares complete plans: `total_out = amm_out(N−x) + mm_out(x)`                             |
| Prorates an MM quote to a partial size               | Uses only fills the signed quote authorises (`ALL_OR_NOTHING` or `PARTIAL_LINEAR` in range) |
| Forces an AMM leg into every settlement              | AMM-only, MM-only and split are all valid outcomes                                          |
| Applies a minimum AMM share                          | **No floor exists.** `AMM_MIN_SHARE_BPS` and `REQUIRE_AMM_LEG` are deleted                  |

The three compositions, precisely (`ADR-0004` §4, `ADR-0008` §2):

| Composition            | Instructions                                                       | Signers     | AMM present? |
| ---------------------- | ------------------------------------------------------------------ | ----------- | ------------ |
| **C-A AMM-only**       | ATA creates + `pm_amm::swap` + memo                                | trader      | yes          |
| **C-B MM-only**        | ATA creates + MM SPL transfer + trader SPL payment + memo          | trader + MM | **no**       |
| **C-C AMM + MM split** | ATA creates + `pm_amm::swap` + MM transfer + trader payment + memo | trader + MM | yes          |

**In all three, the AMM baseline was computed** (C1). That is what makes the improvement claim
checkable. It is a different statement from "the AMM executed", and the product must never
conflate them.

## 6. Failure handling philosophy

| Failure                   | Behaviour                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| RPC unavailable           | Explicit degraded state; retry with backoff; never mock                                                                  |
| MM unavailable            | AMM-only candidate remains available (labelled). Not a "fallback" — it is a plan                                         |
| Quote stale               | Freshness re-checked at **all four** stages (RFQ open, selection, build, submit); bounded re-route budget `max_requotes` |
| No valid route            | Typed rejection with every candidate's reason; never a silent AMM default                                                |
| Settlement fails on-chain | Classify by pm-AMM error code; surface typed reason; no auto-retry with worse terms                                      |
| Confirmation timeout      | Poll to `lastValidBlockHeight`; final state `EXPIRED` or `UNKNOWN`; never "success"                                      |
| Execution `UNKNOWN`       | **No retry permitted.** Reconcile to `CONFIRMED` or `FAILED` first (ADR-0004 §9)                                         |
| DB unavailable            | API returns 503; no in-memory fallback store                                                                             |
| Key version missing       | Refuse to decrypt; explicit error (fail closed)                                                                          |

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
[ Adapters ]  ← platform keys and RPC credentials exist here
   │
[ Postgres ]  ← intent_secrets is AEAD ciphertext; derived artifacts are plaintext
```

### 7.1 Where plaintext intent actually exists

The earlier claim — _"the only place plaintext intent exists is inside a request scope; it is
never cached, never logged, never persisted"_ — **was false** and is withdrawn. It contradicted
`13_DATABASE_DESIGN.md`, which persists derived amounts from RFQ open onward.

Corrected statement:

| Stage                 | Plaintext location                                                              | Persisted?                            |
| --------------------- | ------------------------------------------------------------------------------- | ------------------------------------- |
| Submission → RFQ open | process memory only                                                             | no (ciphertext at rest)               |
| RFQ open onward       | `rfq_sessions.amm_quote_json`, `quotes.in_amount_raw`/`out_amount_raw`          | **yes, plaintext**                    |
| Route selection       | `routing_decisions.candidates_json`, `chosen_plan_json`, `amm_baseline_out_raw` | **yes, plaintext**                    |
| Tx build              | `executions.plan_json`, `unsigned_tx_b64`                                       | **yes, plaintext**, purged after 90 d |
| Confirmed             | chain + `receipts`                                                              | yes, public by design                 |

The confidentiality window the AEAD envelope protects is **submission → RFQ open**. Every
classification, reader set, retention period and deletion behaviour is itemised per field in
`ADR-0006` §3. Any statement in the UI, docs or marketing that claims amounts are "never
persisted" is inaccurate and must be removed.

- MM API keys are hashed with SHA-256 (high-entropy random, so no KDF is needed — rationale in
  `adr/ADR-0007`).
- The **only** place a platform private key or master key exists is the adapter/process
  environment. No key material is stored in Postgres.

## 8. Observability

| Signal          | Implementation                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Structured logs | JSON, allow-listed fields, request id, intent id (never terms)                                    |
| Metrics         | Counters/histograms for RFQ opened, quotes received, fill rate, settlement latency, failure codes |
| Health          | `/api/health` (liveness), `/api/ready` (DB + RPC + program-hash)                                  |
| Audit           | `audit_events` append-only table; every admin action and every decrypt                            |
| Alerting hooks  | Threshold config; emitted as structured events for the operator                                   |

## 9. Data retention

Authoritative per-field schedule is `ADR-0006` §5.2 and `13_DATABASE_DESIGN.md` §5; this is the
summary. The earlier table said "quotes 90 days" and "audit events indefinite", which contradicted
both documents; corrected here.

| Data                                                          | Retention                                 | Reason                                               |
| ------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------- |
| `intent_secrets` (ciphertext + salt)                          | 90 days after terminal state              | Dispute window                                       |
| `intents` plaintext mirrors (`outcome`, `side`, `expires_at`) | 90 days after terminal state, then nulled | Privacy                                              |
| `intents.commitment`, `state`                                 | Permanent                                 | Receipt/replay reference                             |
| `rfq_sessions`, `rfq_participants`, `quotes`                  | **1 year**                                | Dispute window                                       |
| `routing_decisions.candidates_json`                           | 1 year, then emptied (decision retained)  | Losing quotes are never published                    |
| `executions.plan_json` (confirmed)                            | Permanent                                 | Explains a real on-chain settlement                  |
| `executions.unsigned_tx_b64`                                  | 90 days after terminal state, then nulled | Pre-settlement artifact                              |
| `executions.error_detail`                                     | 30 days, then nulled                      | May contain amounts                                  |
| `receipts`, `receipt_verifications`                           | Permanent                                 | Public chain data; must remain verifiable            |
| `domain_events`, `audit_events`                               | 1 year, then archived                     | Security                                             |
| Session nonces                                                | 10 min after expiry                       | Replay window                                        |
| Rate-limit counters                                           | Rolling 1 h                               | Abuse control                                        |
| Application logs (no bodies)                                  | 30 days                                   | Privacy                                              |
| Backups                                                       | ≤ 35 days rolling                         | Deleted data persists here until the backup ages out |

**Honest limitation:** a hard delete of `intent_secrets` does not erase the row from an existing
backup. "Deleted" means deleted from the live database, present in encrypted backups for up to 35
days. See `ADR-0006` §3.9.

## 10. Deployment topology (v1)

Single Next.js instance + managed Postgres + one MM agent process, devnet only.
Scaling path and what changes are documented in `adr/ADR-0003` §Consequences.

## 11. What this architecture deliberately does NOT have

- No microservices (no operational justification at this scale).
- No custom on-chain program (no unaudited code holding value).
- No Redis/queue (no consumer yet) — replaced by DB-backed state + in-process jobs with
  lazy evaluation so correctness never depends on a job firing.
- No client-side business logic; the browser is a renderer + signer.
