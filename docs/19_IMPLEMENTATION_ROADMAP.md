# IMPLEMENTATION_ROADMAP.md — Phase 3

Status: **PROPOSED — requires approval before any code is written**
Constraint: hackathon submissions close **2026-12-08 16:00 ET** (≈3 days from the audit date).
Judging weights _real on-chain traction_, so the critical path is the settlement path, not
breadth of features.

---

## 1. Sequencing principle

Every step leaves the application **runnable**. No step builds UI for functionality that
does not exist. The order below follows §11 of the brief, compressed where the deadline
requires it, with the compression stated explicitly.

## 2. Phases

### P1 — Foundation (must be first)

1. pnpm workspace, strict TS, ESLint + import-boundary rules, Prettier, Vitest.
2. `.env.example` (names only) + typed config module that **fails boot** on invalid config.
3. CI: typecheck, lint, format, unit, audit, single-web3.js assertion.
4. `packages/domain` skeleton with branded types + state machines + tests.
   **Exit:** `pnpm verify` green on an empty app.

### P2 — Database

5. Drizzle schema per `13_DATABASE_DESIGN.md`; PGlite for local/CI; migrations.
6. Constraint tests: `UNIQUE(quote_id)`, `UNIQUE(tx_signature)`, quote immutability trigger.
   **Exit:** migrations apply cleanly; constraint tests green.

### P3 — Crypto + intent domain

7. `packages/crypto`: envelope, commitments, signature verify; vector tests; AAD-binding test.
8. Intent aggregate: full transition table; encrypt-on-write; owner recovery.
   **Exit:** no plaintext confidential field can reach the DB (asserted).

### P4 — PREDICT adapter (critical path)

9. ~~Vendor the official quote helper + attribution + golden test.~~ **BLOCKED (OQ-1, revision 3).**
   There is no official quote helper to vendor (`05_INTEGRATION_VERIFICATION_PM_AMM.md` §2.3.1).
   This step becomes "implement or select an exact-quote primitive" and cannot start until OQ-1 is
   decided — and it gates step 10, the routing optimizer, and every settlement path.
10. `listMarkets` (batched), `getMarket`, program-data-hash check. **`quoteSwap` removed from
    this step** — it is step 9's blocked deliverable, not an SDK call.
11. `buildSettlementTx` (ATA×2 + `pm_amm::swap` + SPL transfer + memo) + **decode-and-assert**
    test on the built instruction list.
12. `simulateTransaction` preflight; error-code mapping.
    **Exit:** a script executes a **real devnet swap** and records the signature.

### P5 — RFQ + market maker network

13. RFQ open/broadcast with `MmRfqView` (minimization test).
14. MM registration, API key issuance (hash-only), Ed25519 quote submission + validation.
15. Ranking + routing (`15_SEQUENCE_DIAGRAMS.md` §5) with property tests.
    **Exit:** two MM agent processes quote; ranking deterministic.

### P6 — Execution

16. Two-signer flow: build → MM partial sign → trader sign → submit → confirm → reconcile.
17. Idempotency and double-execution tests (concurrency).
    **Exit:** end-to-end devnet settlement between trader + MM + pm-AMM, confirmed.

### P7 — Receipts

18. Receipt on confirmation; verification endpoint re-reading chain; forged-row test.
    **Exit:** receipt verifies independently; a tampered DB row fails verification.

### P8 — UI (only now, over real functionality)

19. Market list/detail (real chain data, staleness labels).
20. Intent composer + live RFQ view + quote comparison + explanation.
21. Execution review screen (exact amounts) → wallet sign → status.
22. Receipts + verification page; trader dashboard.
23. MM dashboard (scoped).

### P9 — Admin, notifications, observability

24. Admin approval/suspension, health/ready, audit trail, metrics, incident log.
25. Notification events (no confidential payloads).

### P10 — Hardening + E2E

26. Security test suite (§9 of the brief), leak tests, 403 matrix.
27. Full E2E: connect → intent → RFQ → quote → select → sign → confirm → verify → portfolio.
28. Docs, `IMPLEMENTATION_STATUS.md`, `TESTING_STATUS.md`, `SECURITY_STATUS.md`.

## 3. What is deliberately compressed for the deadline

| Full-brief requirement                    | v1 treatment                                    | Risk if not revisited                     |
| ----------------------------------------- | ----------------------------------------------- | ----------------------------------------- |
| Redis/durable queue                       | In-process jobs + lazy expiry evaluation (TD-2) | Job loss on crash (correctness preserved) |
| Multi-outcome markets, vaults, bet vaults | Out of scope                                    | Product breadth only                      |
| Playwright E2E                            | Scripted Node E2E if time is short              | Less UI regression coverage               |
| Full MM reputation model                  | Event-derived basic metrics only                | Reputation depth                          |
| Notifications via email/push              | In-app only                                     | Reach                                     |

## 4. Critical path (what actually determines success)

```
P4 (real swap on devnet) → P6 (two-signer settlement) → P7 (verified receipt) → P8 (UI)
```

If time runs short, cut from P9 and the _breadth_ of P8, never from P4/P6/P7.

## 5. Definition of "demo-ready"

A judge can, in a browser, with a burner wallet, on devnet:

1. see a real pm-AMM market with a real price;
2. submit a private intent and watch a market maker quote it;
3. see the ranked comparison and the price improvement vs the pure AMM;
4. sign one transaction that settles through pm-AMM;
5. open a receipt and have it independently verified against the chain.

Every one of those steps must be backed by real chain data, or the demo does not ship.

## 6. Approval gates

| Gate                    | Requires                                           |
| ----------------------- | -------------------------------------------------- |
| Before P1               | Approval of this roadmap + architecture docs       |
| Before P4               | Confirmation of RPC provider / devnet funding plan |
| Before any mainnet work | Explicit written approval (not part of v1)         |
