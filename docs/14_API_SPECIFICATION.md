# API_SPECIFICATION.md — Phase 2

Status: **COMPLETE (design)**
Style: REST over HTTPS, JSON, Next.js route handlers. Versioned under `/api/v1`.
All mutating endpoints require authentication + authorization + idempotency key.

---

## 1. Conventions

| Concern             | Rule                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Auth (trader)       | Session cookie established by wallet signature (`POST /auth/wallet`). HttpOnly, Secure, SameSite=Lax, 30 min TTL |
| Auth (market maker) | `Authorization: MmKey <prefix>.<secret>` + `X-MM-Signature` (Ed25519 over method+path+bodyHash+timestamp)        |
| Auth (operator)     | Session cookie with `role` ∈ {operator, admin}, checked **server-side**                                          |
| Idempotency         | `Idempotency-Key: <uuid>` required on every POST that mutates money or state                                     |
| Errors              | `{ error: { code, message, details? }, requestId }` with stable machine codes                                    |
| Pagination          | `?limit=&cursor=` (cursor = opaque), default 20, max 100                                                         |
| Amounts             | **Always strings** of integer base units (`"5500000"`). Never JSON numbers (precision)                           |
| Timestamps          | ISO-8601 UTC                                                                                                     |
| Rate limits         | `429` + `Retry-After` seconds; per-IP and per-identity budgets                                                   |
| Versioning          | Breaking changes → `/api/v2`; additive changes are non-breaking                                                  |

## 2. Error codes (exhaustive, stable)

```
AUTH_REQUIRED            UNAUTHORIZED            RATE_LIMITED
VALIDATION_FAILED        NOT_FOUND               CONFLICT
INTENT_EXPIRED           INVALID_TRANSITION      MARKET_RESOLVED
MARKET_EXPIRED           MARKET_UNAVAILABLE      INSUFFICIENT_LIQUIDITY
MIN_OUTPUT_UNREACHABLE   QUOTE_EXPIRED           QUOTE_INVALID_SIGNATURE
QUOTE_BELOW_BASELINE     QUOTE_DUPLICATE         MM_NOT_ELIGIBLE
MM_SUSPENDED             AMM_SHARE_BELOW_FLOOR   SETTLEMENT_PENDING
SETTLEMENT_CONFIRMATION_TIMEOUT  PM_AMM_ERROR    UPSTREAM_RPC_UNAVAILABLE
INTERNAL
```

## 3. Trader endpoints

### 3.1 `POST /api/v1/auth/wallet`

```jsonc
// request
{ "address": "…", "cluster": "devnet", "nonce": "…", "signature": "…" }
// response 200
{ "user": { "id": "…", "role": "trader" }, "expiresAt": "…" }
```

Nonce from `GET /api/v1/auth/nonce?address=…` (single-use, 5 min TTL, domain-separated).

### 3.2 `GET /api/v1/markets`

Query: `q`, `status=open|expiring|expired|resolved`, `limit`, `cursor`.

```jsonc
{
  "items": [
    {
      "marketId": "1234",
      "pda": "…",
      "name": "Will X happen?",
      "yesPrice": 0.61,
      "endTs": "…",
      "resolved": false,
      "winningSide": 0,
      "liquidity": { "lEff": 1234.5, "poolValueUsdc": "…" },
      "authority": "…",
      "source": "chain",
      "fetchedAt": "…",
      "stale": false,
    },
  ],
  "nextCursor": null,
  "meta": { "rpcOk": true, "programDataHash": "…" },
}
```

### 3.3 `GET /api/v1/markets/:marketId`

Returns detail + tradeable check:

```jsonc
{ "market": { … }, "tradeable": { "ok": false, "reason": "MARKET_RESOLVED" } }
```

### 3.4 `POST /api/v1/intents`

```jsonc
// request — trader must sign the intent payload first
{
  "marketId": "1234", "outcome": "yes", "side": "buy",
  "amountRaw": "5000000", "minOutRaw": "4800000", "slippageBps": 100,
  "expiresAt": "2026-12-05T18:00:00Z",
  "mmAllowlist": [],
  "intentSignature": "…", "nonce": "…"
}
// response 201
{ "intentId": "…", "commitment": "…", "state": "RFQ_OPEN",
  "rfq": { "id": "…", "closesAt": "…", "participants": 3 },
  "ammBaseline": { "expectedOutRaw": "4850000", "feeRaw": "100000" } }
```

Errors: `MARKET_RESOLVED`, `MARKET_EXPIRED`, `INSUFFICIENT_LIQUIDITY`,
`MIN_OUTPUT_UNREACHABLE`, `RATE_LIMITED`.

### 3.5 `GET /api/v1/intents?state=…&limit=&cursor=`

Owner-scoped. Never returns another user's intents (404, not 403 — no existence leak).

### 3.6 `GET /api/v1/intents/:id`

Owner-scoped. Returns decrypted terms **to the owner only**, plus state and current RFQ
status. Every read of decrypted terms writes an `audit_events` row.

### 3.7 `POST /api/v1/intents/:id/cancel`

Allowed only in `SUBMITTED | RFQ_OPEN | QUOTE_SELECTED`. Else `INVALID_TRANSITION`.

### 3.8 `GET /api/v1/intents/:id/quotes`

Only after `QUOTE_SELECTED`. Returns the ranked comparison **without** losing MMs'
identities (their prices are shown; identities are revealed only for the winner):

```jsonc
{
  "selected": { "quoteId": "…", "mmPubkey": "…", "outAmountRaw": "4900000" },
  "explanation": {
    "baselineOutRaw": "4850000",
    "candidates": [
      { "rank": 1, "outAmountRaw": "4900000", "mmPubkey": "…" },
      { "rank": 2, "outAmountRaw": "4875000", "mmPubkey": null },
    ],
    "priceImprovementRaw": "50000",
    "routing": { "mmShareBps": 4000, "ammShareBps": 6000 },
  },
}
```

### 3.9 `POST /api/v1/intents/:id/execute`

Builds the settlement plan and returns an **unsigned** transaction for the trader's wallet.

```jsonc
// response 200
{ "executionId": "…", "unsignedTxB64": "…",
  "requiresMmSignature": true, "mmSigned": false,
  "plan": { "ammLeg": {…}, "mmLeg": {…}, "commitment": "…" } }
```

Server refuses if the plan is stale or violates constraints.

### 3.10 `POST /api/v1/executions/:id/submit`

Trader submits the signed transaction (base64). Server broadcasts and confirms.

```jsonc
{ "executionId": "…", "state": "SUBMITTED" } // then poll or stream
```

**Never** returns `CONFIRMED` before chain confirmation.

### 3.11 `GET /api/v1/executions/:id`

```jsonc
{
  "state": "CONFIRMED",
  "txSignature": "…",
  "confirmedAt": "…",
  "receipt": { "id": "…", "verificationStatus": "VERIFIED" },
}
```

### 3.12 `GET /api/v1/receipts/:id` and `GET /api/v1/receipts/:id/verify`

`verify` re-reads the chain and returns evidence:

```jsonc
{
  "status": "VERIFIED",
  "checks": {
    "programIdPresent": true,
    "memoCommitmentMatches": true,
    "amountsMatch": true,
    "mmSignaturePresent": true,
    "traderSignaturePresent": true,
    "confirmed": true,
  },
  "evidence": { "slot": 123, "blockTime": "…", "explorerUrl": "…" },
}
```

### 3.13 `GET /api/v1/portfolio`

Positions derived from confirmed executions + on-chain token balances (explicitly labelled
with `fetchedAt`).

## 4. Market-maker endpoints

| Method   | Path                             | Purpose                                                      |
| -------- | -------------------------------- | ------------------------------------------------------------ |
| `POST`   | `/api/v1/mm/register`            | Request registration (public key + display name) → `PENDING` |
| `GET`    | `/api/v1/mm/me`                  | Own profile + stats                                          |
| `POST`   | `/api/v1/mm/keys`                | Rotate API key (returns secret **once**)                     |
| `DELETE` | `/api/v1/mm/keys/:id`            | Revoke                                                       |
| `GET`    | `/api/v1/mm/rfqs`                | Open RFQs assigned to this MM (**minimized view**)           |
| `POST`   | `/api/v1/mm/rfqs/:id/quotes`     | Submit a signed quote                                        |
| `GET`    | `/api/v1/mm/quotes`              | Own quote history                                            |
| `POST`   | `/api/v1/mm/executions/:id/sign` | Co-sign the settlement tx                                    |
| `GET`    | `/api/v1/mm/stats`               | Event-derived metrics                                        |

**Minimized RFQ view (contract — asserted by test):**

```jsonc
{
  "rfqId": "…",
  "marketId": "…",
  "outcome": "yes",
  "direction": "usdcToYes",
  "inAmountRaw": "5000000",
  "closesAt": "…",
  "cluster": "devnet",
}
```

It contains **no** `wallet`, `userId`, `minOutRaw`, `slippageBps`, or intent id.

**Quote submission:**

```jsonc
{
  "quoteId": "…",
  "direction": "usdcToYes",
  "inAmountRaw": "5000000",
  "outAmountRaw": "4900000",
  "expiresAt": "…",
  "nonce": "…",
  "signature": "…",
}
```

Response: `201 { "state": "VALID" }` or `422` with a `rejectionCode`.

## 5. Admin endpoints (server-side role enforced)

| Method    | Path                                      | Purpose                        |
| --------- | ----------------------------------------- | ------------------------------ |
| `GET`     | `/api/v1/admin/market-makers`             | List / filter                  |
| `POST`    | `/api/v1/admin/market-makers/:id/approve` | Approve                        |
| `POST`    | `/api/v1/admin/market-makers/:id/suspend` | Suspend + reason               |
| `GET`     | `/api/v1/admin/rfqs`                      | RFQ monitor (no terms)         |
| `GET`     | `/api/v1/admin/executions/failures`       | Failed execution monitor       |
| `GET`     | `/api/v1/admin/health`                    | RPC, DB, program hash, job lag |
| `GET/PUT` | `/api/v1/admin/config`                    | Validated config, audited      |
| `GET`     | `/api/v1/admin/audit`                     | Audit trail                    |

Every admin request: role check → action → `audit_events` insert. Tested for 403 on all
routes with a trader session.

## 6. Notifications

`GET /api/v1/notifications` — payloads contain market id + status only. No amounts, no
outcome, no counterparty.

## 7. Health

| Path              | Checks                                                                                |
| ----------------- | ------------------------------------------------------------------------------------- |
| `GET /api/health` | process alive                                                                         |
| `GET /api/ready`  | DB reachable, RPC reachable, **program data hash matches config**, migrations applied |

`/api/ready` returning 200 is a precondition for accepting traffic.

## 8. Contract tests

Every endpoint in this document has a test asserting: success shape, each documented error
code, auth requirement, and rate limit behaviour. `14_API_SPECIFICATION` is the contract;
`packages/api-contract` holds the shared zod schemas used by both server and client so the
two cannot drift.
