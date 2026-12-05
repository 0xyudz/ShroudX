# SYSTEM_ARCHITECTURE.md — Phase 2 (REVISED 3)

Status: **REVISED — NOT APPROVED. Awaiting review.**
Companion documents: `12_DOMAIN_MODEL.md`, `13_DATABASE_DESIGN.md`, `14_API_SPECIFICATION.md`,
`11_SEQUENCE_DIAGRAMS.md`, `adr/`.

**Corrections in revision 2 (each responds to an architecture-review finding):**

| #   | Finding                                                                                     | Where        |
| --- | ------------------------------------------------------------------------------------------- | ------------ |
| 1   | "pm-AMM is in every settlement" — false for MM-only execution                               | §3 row 8, §5 |
| 2   | AMM described as a mandatory **execution leg** rather than a mandatory **pricing baseline** | §5           |
| 3   | The three compositions (AMM-only, MM-only, split) were not described accurately             | §5.1         |
| 4   | "Router blends AMM + MM quotes" mischaracterised candidate evaluation                       | §5, §5.1     |
| 5   | "Plaintext intent is never persisted" contradicted the schema                               | §7.1         |
| 6   | `quoteSwap` described as a vendored official helper that does not exist                     | §4.2         |
| 7   | Retention table contradicted `ADR-0006` and `13_DATABASE_DESIGN.md`                         | §9           |

**Corrections in revision 3:**

| #         | Finding                                                                                                                                                                                    | Where                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| **R3-01** | §3 row 4 said only "MMs never receive trader identity or the trader's floor" — true but incomplete: a **participating** MM receives the RFQ size. §7.1 now states all three privacy limits | §3 row 4, §5, §7.1     |
| **R3-02** | §9 listed `intent_secrets` as "ciphertext + salt, 90 days" — the salt is permanent and no longer lives there                                                                               | §9                     |
| **R3-04** | §9 did not mention `owner_wallet` purge at all                                                                                                                                             | §9                     |
| **R3-05** | §3 row 8 and §5 asserted the AMM baseline as an unconditional fact. It is conditional and **currently unavailable** (OQ-1)                                                                 | §3 row 8, §5, §5.1, §6 |
| **R3-06** | §5.1 implied all three compositions were available. None is, until OQ-1 closes                                                                                                             | §5.1                   |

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

| #   | Domain                  | Responsibility                                        | Key invariant                                                                                                                                                     |
| --- | ----------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Identity & wallet       | Wallet connect, signature auth, sessions, roles       | A session is bound to a verified wallet signature                                                                                                                 |
| 2   | Markets                 | Read pm-AMM markets, normalize, freshness, validation | Never serves fabricated or unlabelled-stale data                                                                                                                  |
| 3   | Trading intent          | Intent lifecycle + encrypted storage                  | Confidential terms encrypted in `intent_secrets`; mirrors purged on schedule; `owner_wallet` purged with an explicit marker                                       |
| 4   | RFQ                     | Session, participant selection, broadcast, collection | Participating MMs receive market, direction and RFQ size; **no MM** receives the trader's wallet address, floor, or another MM's quote                            |
| 5   | Market makers           | Registry, credentials, health, reputation, suspension | Reputation only from recorded events                                                                                                                              |
| 6   | Quote evaluation        | Validation, ranking, selection, explanation           | Deterministic; immutable once `VALID`; only authorised fills                                                                                                      |
| 7   | Execution               | Build, co-sign, submit, confirm, reconcile            | Chain is the only source of truth; `tx_state` distinguishes not-built / built / purged                                                                            |
| 8   | Settlement              | Plan composition: AMM-only, MM-only, or AMM+MM split  | **A baseline gates every route, and a baseline requires an exact quote primitive — which does not exist yet (OQ-1), so no route is produced today (fail closed)** |
| 9   | Receipts & verification | Receipt generation, on-chain verification             | DB is never proof; receipts append-only, verifications separate                                                                                                   |
| 10  | Privacy & crypto        | Envelope encryption, commitments, signatures          | AAD-bound; the _disclosed_ plaintext surface matches `ADR-0006`                                                                                                   |
| 11  | Notifications           | Durable lifecycle events → user channels              | No confidential fields                                                                                                                                            |
| 12  | Admin & ops             | Approval, suspension, config, incidents, audit        | Server-side roles; every action audited                                                                                                                           |
| 13  | Analytics               | Aggregate metrics from events                         | No PII, no amounts below threshold                                                                                                                                |

Row 8's invariant was stated in revision 2 as "an AMM baseline prices every intent; the AMM executes
only when the plan says so". That is true only **when a baseline exists**, and no baseline can be
computed today (OQ-1, ADR-0004 §11.2). The invariant is restated conditionally because the
unconditional form described a capability the system does not have (R3-05, R3-06).

Row 4's invariant is the R3-01 correction: revision 2 said only "MMs never receive trader identity
or the trader's floor", which was true but incomplete — it did not say that a participating MM
**does** receive the RFQ size. The full normative table is `ADR-0006` §2.3.1.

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
2. Intent encrypted & stored      → intent row + intent_secrets (AEAD) + intent_commitments (salt)
3. AMM baseline ATTEMPTED         → predict-adapter (C1: required for routing)
     outcome recorded explicitly on the RFQ session:
       AVAILABLE   → the quote primitive produced a value from a named snapshot
       STALE       → it did once, the snapshot has aged out (payload kept as evidence)
       UNAVAILABLE → it cannot be produced; baseline_reason names why
                     (today: QUOTE_PRIMITIVE_UNAVAILABLE, OQ-1)
       PENDING     → not yet attempted
4. RFQ opened, MMs notified       → domain/rfq
     payload to a PARTICIPATING MM: market, direction, RFQ size, quote window.
     NOT sent to any MM: trader wallet, min_out_raw, other MMs' quotes, the salt.
     Non-participating MMs receive nothing and can observe nothing.
5. MM quotes (signed)             → POST /api/mm/rfq/:id/quotes
6. Quotes verified & filtered     → domain/quote-evaluation
                                    (signature, expiry, direction, authorised fill set)
7. Router EVALUATES CANDIDATES    → domain/routing
     GATE: baseline_state must be 'AVAILABLE'. If not, NO candidate is generated and
           the intent fails closed with the typed reason. MM-only is not an escape
           hatch — C2 also needs a baseline to beat.
     candidate set = { AMM-only, MM-only (per MM), AMM+MM split (per MM) }
     each candidate scored on integer base units; the best VALID plan is selected
     the AMM *leg* is present only if the plan says so
8. Plan → unsigned tx             → predict-adapter.buildSettlementTx
9. MM co-signs (if the plan has an MM leg) → POST /api/executions/:id/mm-signature
10. Trader signs & submits        → wallet → RPC
11. Confirm + reconcile           → predict-adapter
12. Receipt + verification        → domain/receipts
```

**Steps 3 and 7 are conditional, and step 7 is where the system currently stops.** Revision 2 drew
this flow as though step 3 always succeeded and step 7 always had candidates. It does not: with no
exact quote primitive there is no baseline, and with no baseline there is no route. The flow above
states the outcome of step 3 as a state rather than an assumption, so the diagram cannot be read as
promising execution the system cannot deliver (R3-05, R3-06).

### 5.1 What the router does _not_ do

| Not this                                             | This                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| "Blends AMM + MM quotes" into a single blended price | **Evaluates discrete candidate plans** and selects one by comparing total integer output    |
| Interpolates or averages two prices                  | Compares complete plans: `total_out = amm_out(N−x) + mm_out(x)`                             |
| Prorates an MM quote to a partial size               | Uses only fills the signed quote authorises (`ALL_OR_NOTHING` or `PARTIAL_LINEAR` in range) |
| Forces an AMM leg into every settlement              | AMM-only, MM-only and split are all valid outcomes                                          |
| Applies a minimum AMM share                          | **No floor exists.** `AMM_MIN_SHARE_BPS` and `REQUIRE_AMM_LEG` are deleted                  |

The three compositions, precisely (`ADR-0004` §4, `ADR-0008` §2):

| Composition            | Instructions                                                       | Signers     | AMM present? | Available today?                              |
| ---------------------- | ------------------------------------------------------------------ | ----------- | ------------ | --------------------------------------------- |
| **C-A AMM-only**       | ATA creates + `pm_amm::swap` + memo                                | trader      | yes          | **No** — E7 fails (no exact quote, OQ-1)      |
| **C-B MM-only**        | ATA creates + MM SPL transfer + trader SPL payment + memo          | trader + MM | **no**       | **No** — C2 needs a baseline the MM must beat |
| **C-C AMM + MM split** | ATA creates + `pm_amm::swap` + MM transfer + trader payment + memo | trader + MM | yes          | **No** — needs `E_amm` and a baseline         |

**When a baseline exists, all three are evaluated and the improvement claim is checkable against it.**
That is a different statement from "the AMM executed", and the product must never conflate them.

**Today none of the three is available**, because no baseline can be produced. The table is retained
because it is the design that will apply once OQ-1 closes; the "Available today?" column exists so
that no reader mistakes a design for a capability (R3-05, R3-06).

**There is no fourth, unconditional path.** If the AMM cannot execute, the product says so and
refuses; it does not promise a fallback. A market missing `creator_usdc` or `dao_usdc`, or one whose
snapshot has aged out, is not tradeable at all in v1 — that is a product limitation, disclosed in
`06_PRODUCT_REQUIREMENTS.md` §2.1, not a routing detail.

## 6. Failure handling philosophy

| Failure                   | Behaviour                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| RPC unavailable           | Explicit degraded state; retry with backoff; never mock                                                                  |
| MM unavailable            | AMM-only candidate remains available **if the baseline is `AVAILABLE`**. Not a "fallback" — it is a plan                 |
| Baseline unavailable      | **No route is produced.** Fail closed with the typed `baseline_reason`. MM-only is not an escape hatch                   |
| Market not executable     | Typed `MARKET_NOT_EXECUTABLE` / `MARKET_CREATOR_ATA_MISSING` / `MARKET_DAO_ATA_MISSING`. The product says so and refuses |
| Quote stale               | Freshness re-checked at **all four** stages (RFQ open, selection, build, submit); bounded re-route budget `max_requotes` |
| No valid route            | Typed rejection with every candidate's reason; never a silent AMM default                                                |
| Settlement fails on-chain | Classify by pm-AMM error code; surface typed reason; no auto-retry with worse terms                                      |
| Confirmation timeout      | Poll to `lastValidBlockHeight`; final state `EXPIRED` or `UNKNOWN`; never "success"                                      |
| Execution `UNKNOWN`       | **No retry permitted.** Reconcile to `CONFIRMED` or `FAILED` first (ADR-0004 §9)                                         |
| DB unavailable            | API returns 503; no in-memory fallback store                                                                             |
| Key version missing       | Refuse to decrypt; explicit error (fail closed)                                                                          |
| Salt missing              | Refuse to verify the receipt; explicit error. The salt cannot be recreated, so this is a data-integrity incident         |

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

**What the AEAD envelope does not do, stated here because §7 is the security-boundary section.** It
does not hide the intent from a **participating** market maker, because a participating MM is told
the market, the direction and the **RFQ size** — it cannot quote a size it is not told. It does not
hide the intent from the **backend operator**, which holds the master key and must decrypt to build
the transaction. It does not hide the trader's wallet address from anyone after broadcast, because
the trader is the fee payer. Those are the three limits; the full normative table is `ADR-0006`
§2.3.1, and `08_PRIVACY_MODEL.md` §8 is the user-facing statement of the same boundary.

What the envelope **does** protect: the size and limit price of an intent that is not yet in an RFQ,
against a database reader, a stolen backup, or a compromised replica — for the window between
submission and RFQ open. That is a real and narrow guarantee, and it is the only one claimed.

- MM API keys are hashed with SHA-256 (high-entropy random, so no KDF is needed — rationale in
  `adr/ADR-0007`).
- The **only** place a platform private key or master key exists is the adapter/process
  environment. No key material is stored in Postgres. **The commitment salt is not key material** —
  it is anti-enumeration material, stored in `intent_commitments`, never published, and readable only
  by the app role (audited), the owning trader, and an operator/auditor break-glass.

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

| Data                                                          | Retention                                                       | Reason                                             |
| ------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------- |
| `intent_secrets` (ciphertext only)                            | 90 days after terminal state                                    | Dispute window; **deletable**                      |
| **`intent_commitments` (salt + commitment)**                  | **Permanent — no delete path**                                  | Historical receipt verification (§ADR-0006 §5.1.1) |
| `intents.owner_wallet`                                        | 90 days after terminal state, then nulled + `wallet_purged_at`  | Removes the per-intent account link                |
| `intents` plaintext mirrors (`outcome`, `side`, `expires_at`) | 90 days after terminal state, then nulled + `mirrors_purged_at` | Privacy                                            |
| `intents.commitment`, `state`, `owner_user_id`                | Permanent                                                       | Receipt/replay reference                           |
| `rfq_sessions`, `rfq_participants`, `quotes`                  | **1 year**                                                      | Dispute window                                     |
| `routing_decisions.candidates_json`                           | 1 year, then emptied (decision retained)                        | Losing quotes are never published                  |
| `executions.plan_json` (confirmed)                            | Permanent                                                       | Explains a real on-chain settlement                |
| `executions.plan_json` (not confirmed)                        | 90 days after terminal state, then nulled                       | No settlement to explain                           |
| `executions.unsigned_tx_b64`                                  | 90 days after terminal state, then nulled (`tx_state='PURGED'`) | Pre-settlement artifact                            |
| `executions.error_detail`                                     | 30 days, then nulled                                            | May contain amounts                                |
| `receipts`, `receipt_verifications`                           | Permanent                                                       | Public chain data; must remain verifiable          |
| `domain_events`, `audit_events`                               | 1 year, then archived                                           | Security                                           |
| Session nonces                                                | 10 min after expiry                                             | Replay window                                      |
| Rate-limit counters                                           | Rolling 1 h                                                     | Abuse control                                      |
| Application logs (no bodies)                                  | 30 days                                                         | Privacy                                            |

**Revision 2's row for `intent_secrets` read "ciphertext + salt, 90 days".** That was the R3-02
defect stated in a second document: the salt must never be deleted, and it is no longer in that
table. Each "then nulled" row above is paired with a `*_purged_at` marker column and enforced by
`CHECK` constraints, so a purge that forgets its marker is rejected by the database rather than
silently producing a row that cannot distinguish "purged" from "lost" (`13_DATABASE_DESIGN.md`
§2.4.1, §2.10.3).

**Every row claiming deletion is backed by an executable statement** in `13_DATABASE_DESIGN.md`
§2.14.1 and by a validator assertion that ran it. Rows without an executable statement are
permanent by construction, which is the point of listing them here.
| Backups | ≤ 35 days rolling | Deleted data persists here until the backup ages out |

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
