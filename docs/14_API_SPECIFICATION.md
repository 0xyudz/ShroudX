# API_SPECIFICATION.md — Phase 2

Status: **COMPLETE (design) — revised 4, unapproved**
Style: REST over HTTPS, JSON, Next.js route handlers. Versioned under `/api/v1`.
All mutating endpoints require authentication + authorization + idempotency key.

**Revision 3 changes (R3-01…R3-06, Checks A and C).** Four defects, each of which would have shipped:

1. **§2 error codes** listed `AMM_SHARE_BELOW_FLOOR` — the code for the **rejected 25% floor** — and
   the non-canonical `INSUFFICIENT_LIQUIDITY`/`MARKET_UNAVAILABLE`. Replaced with the canonical
   routing set from `ADR-0008` §8 (R3-05/R3-06).
2. **§3.4's 201 response** returned `ammBaseline` unconditionally. It is now a
   `baseline: { state, reason }` object, because **no baseline can be computed today** (E7 fails,
   OQ-1) and an intent can be accepted without one (R3-05).
3. **§3.11/§3.12** reported `verificationStatus` **on the receipt**. `receipts` is append-only;
   verification state is derived from the latest `receipt_verifications` row (Check C).
4. **`GET /api/v1/intents/:id/commitment` did not exist**, though `ADR-0006` §5.1.1,
   `13_DATABASE_DESIGN.md` §2.5.4, `22_P2_REVIEW_PACKAGE.md` §3.6.2 and `26_DECISION_LOG.md` D-030
   all cite it as the owning trader's only way to read the salt. Added as §3.14 (R3-02).

**Revision 4 changes (R4-06, R4-07, R4-09).**

| #         | Change                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R4-06** | §3.14's `algorithm` field said `"SHA-256(canonical_json \|\| salt)"` — a fifth paraphrase of a formula that five documents each paraphrased differently, and one that omits the two-level construction. It is now a **pointer** to `08_PRIVACY_MODEL.md` §4.3.1, and the response carries `publicTerms` + both inner digests so the trader can actually recompute. The "salt never leaves the platform" wording is withdrawn. |
| **R4-07** | §3.12 gains a per-field `provenance` map and a four-class vocabulary (`CHAIN-OBSERVABLE` / `DERIVED-FROM-CHAIN` / `SHROUDX-COMPUTED` / `NOT-INDEPENDENTLY-REPRODUCIBLE`). `ammBaselineOutRaw`, `priceImprovementRaw` and `improvementBps` are `SHROUDX-COMPUTED` — they describe a counterfactual present in no transaction. `baselineIndependentlyVerifiable` stays `false`.                                                 |
| **R4-09** | §3.6 (MM quote submission) must reject a quote whose declared fill contract is internally inconsistent (`ALL_OR_NOTHING` with a range, `PARTIAL_LINEAR` whose `out_amount_raw` disagrees with its own rate). The database enforces it (`13` §2.8); the API must return a typed `QUOTE_TERMS_INVALID` rather than surfacing a raw `23514`.                                                                                     |

Nothing here is implemented. No endpoint has been built or tested.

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
MARKET_EXPIRED           MIN_OUTPUT_UNREACHABLE  QUOTE_EXPIRED
QUOTE_INVALID_SIGNATURE  QUOTE_BELOW_BASELINE    QUOTE_DUPLICATE
MM_NOT_ELIGIBLE          MM_SUSPENDED            MM_FLOOR_VIOLATED
BELOW_TRADER_MIN_OUT     SETTLEMENT_PENDING      SETTLEMENT_CONFIRMATION_TIMEOUT
PM_AMM_ERROR             UPSTREAM_RPC_UNAVAILABLE INTERNAL

-- Routing rejection codes (canonical, ADR-0008 §8). Each maps to one AMM
-- eligibility prerequisite E1-E12 in 13_DATABASE_DESIGN.md §2.7.2.
AMM_BASELINE_REQUIRED    BASELINE_STALE          MARKET_NOT_EXECUTABLE
AMM_INSUFFICIENT_LIQUIDITY  MARKET_DAO_ATA_MISSING  MARKET_CREATOR_ATA_MISSING
INSUFFICIENT_TRADER_BALANCE  MARKET_STATE_UNAVAILABLE  PROGRAM_HASH_MISMATCH
MM_INVENTORY_UNVERIFIED  ATOMICITY_UNSUPPORTED

-- Quote fill-contract codes (R4-09). A quote whose signed terms are internally
-- inconsistent is refused at submission, not stored and discovered later.
QUOTE_TERMS_INVALID      QUOTE_FILL_NOT_AUTHORIZED  QUOTE_SIZE_EXCEEDED
INCOMPATIBLE_DIRECTION   INSUFFICIENT_IMPROVEMENT   TOO_MANY_LEGS
```

**Revision 4 correction (R4-09).** `QUOTE_TERMS_INVALID` and the per-quote fill codes were missing
from the exhaustive list even though `ADR-0008` §4.4 and §8 depend on them. A client that receives a
raw Postgres `23514` (check violation) instead of a typed code cannot distinguish "your quote is
malformed" from "our database rejected something we did not model" — and the first is the MM's
problem while the second is ShroudX's.

**Revision 3 correction.** `AMM_SHARE_BELOW_FLOOR` was removed: it encoded the 25%
`AMM_MIN_SHARE_BPS` floor, which was rejected and deleted (`ADR-0008` §7). A stable API error code
for a policy the product does not have is worse than dead code — clients would handle a rejection
that can never occur, and its presence implies the floor still exists. `MARKET_UNAVAILABLE` and
`INSUFFICIENT_LIQUIDITY` were replaced by the canonical, more specific routing codes so this list
and `ADR-0008` §8 cannot drift apart. The finer _causes_ of an absent baseline (e.g.
`ACCRUAL_MODEL_UNAVAILABLE`) are recorded in `rfq_sessions.baseline_reason` and surfaced via
`baseline.reason` in §3.4 — they are **not** API error codes.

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
  // Baseline is an OUTCOME, never an assumption. See R3-05 below.
  "baseline": { "state": "UNAVAILABLE", "reason": "QUOTE_PRIMITIVE_UNAVAILABLE" } }
```

**The baseline is conditional (R3-05/R3-06).** The earlier version of this response returned
`"ammBaseline": { "expectedOutRaw": …, "feeRaw": … }` **unconditionally**. That was wrong twice
over: (a) no exact quote primitive exists, so the object could never have been populated truthfully
(E7, OQ-1), and (b) a 201 with a baseline implies the intent will be routed, when it will not.

`baseline.state` mirrors `rfq_sessions.baseline_state` (`13_DATABASE_DESIGN.md` §2.7.1):

| `state`       | Meaning                                                      | `reason` present?      |
| ------------- | ------------------------------------------------------------ | ---------------------- |
| `PENDING`     | Baseline not yet attempted (session just opened)             | no                     |
| `AVAILABLE`   | Fresh exact quote exists; payload present                    | no                     |
| `STALE`       | Quote exists but aged past its bound; a re-quote is required | yes (`BASELINE_STALE`) |
| `UNAVAILABLE` | No usable quote; no route of any kind can be produced        | yes                    |

**Today, in this tree, `state` is always `UNAVAILABLE` with
`reason: "QUOTE_PRIMITIVE_UNAVAILABLE"`.** An intent is **accepted** but not **routed**
(`ADR-0008` §2.1.1). MM-only is not an escape hatch, because C2 measures the MM's quote against
the baseline.

Errors: `MARKET_RESOLVED`, `MARKET_EXPIRED`, `MARKET_NOT_EXECUTABLE`, `RATE_LIMITED`.
`MIN_OUTPUT_UNREACHABLE` is **not** reachable at this endpoint while OQ-1 is open — the baseline
gate fails first, and the intent is accepted with `baseline.state = "UNAVAILABLE"` rather than
rejected. `INSUFFICIENT_LIQUIDITY` was replaced by `AMM_INSUFFICIENT_LIQUIDITY`, which is a
_routing_ rejection reported via §3.8, not an intent-creation error.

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
    "baselineState": "AVAILABLE",
    "candidates": [
      { "rank": 1, "outAmountRaw": "4900000", "mmPubkey": "…" },
      { "rank": 2, "outAmountRaw": "4875000", "mmPubkey": null },
    ],
    "priceImprovementRaw": "50000",
    "legs": [{ "kind": "mm", "quoteId": "…", "inAmountRaw": "5000000", "outAmountRaw": "4900000" }],
  },
}
```

**Revision 3 correction (R3-05, Check A).** The response previously carried
`"routing": { "mmShareBps": 4000, "ammShareBps": 6000 }`. Two problems:

1. **It implied a share split that the router does not compute.** There is no share _target_ and no
   floor (`ADR-0008` §7) — the shares are an _output_ of whichever plan won, and expressing them in
   bps invited exactly the "we route 60% through the AMM" reading the sponsor requirements forbid.
   Replaced by `legs`, which reports the actual selected legs with their exact amounts.
2. **`priceImprovementRaw` is meaningless without `baselineState`.** The improvement is
   `totalOut − baselineOut`; if the baseline is absent there is no denominator. `baselineState` is
   now returned alongside it so a client cannot render a comparison against a baseline that does not
   exist.

**Reveal rule (Check A).** `selected.quoteId` is the **exact** quote bound to execution; the
response must never return a quote id that was not the one persisted in
`routing_decision_legs.quote_id`. Non-winning MMs appear with `mmPubkey: null` — their _prices_
are shown, their _identities_ are not. This is a deliberate disclosure (it lets the trader see they
got the best price) and is recorded in `08_PRIVACY_MODEL.md` §8.2.

### 3.9 `POST /api/v1/intents/:id/execute`

Builds the settlement plan and returns an **unsigned** transaction for the trader's wallet.

```jsonc
// response 200
{
  "executionId": "…",
  "unsignedTxB64": "…",
  "requiresMmSignature": true,
  "mmSigned": false,
  "plan": {
    "legs": [{ "kind": "mm", "quoteId": "…", "inAmountRaw": "…", "outAmountRaw": "…" }],
    "ammBaselineOutRaw": "4850000", // always present (C1)
    "minOutRaw": "4800000",
    "commitment": "…",
  },
}
```

**Revision 3 correction (C4).** The plan previously showed `"ammLeg": {…}` and `"mmLeg": {…}` as if
both were always present. A plan has **one or both** legs; an MM-only plan has no AMM leg at all
(`ADR-0004` §6.3). `ammBaselineOutRaw` is the field that is always present, because C1 requires a
baseline for every route even when the AMM does not execute.

Server refuses if the plan is stale or violates constraints — including a quote whose terms changed
after selection (Check A: the selected quote is immutable, enforced by trigger, and the plan carries
the exact `quoteId`).

**While OQ-1 is open this endpoint always fails closed** with `AMM_BASELINE_REQUIRED`: there is no
plan to build, so there is no unsigned transaction to return.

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
  "txState": "BUILT",
  "txSignature": "…",
  "confirmedAt": "…",
  "receipt": {
    "id": "…",
    // DERIVED from the latest receipt_verifications row - not a receipt column.
    "latestVerification": { "seq": 2, "status": "VERIFIED", "checkedAt": "…" },
  },
}
```

**Revision 3 correction (Check C).** `verificationStatus` was presented as a field _of the receipt_.
It is not: `receipts` is append-only (a `reject_mutation()` trigger refuses `UPDATE` and `DELETE`),
so a mutable status cannot live on that row. It is derived from the newest
`receipt_verifications` row, and `seq` is returned so a client can tell a fresh verification from a
cached one. `txState` is exposed too, so "no transaction was ever built" (`NOT_BUILT`) is
distinguishable from "built and later purged" (`PURGED`) — `13_DATABASE_DESIGN.md` §2.10.

### 3.12 `GET /api/v1/receipts/:id` and `GET /api/v1/receipts/:id/verify`

`GET` returns the immutable receipt. `verify` re-reads the chain, **appends** a
`receipt_verifications` row, and returns that row plus its evidence:

```jsonc
{
  "receiptId": "…",
  "seq": 2, // this verification's position in the append-only history
  "status": "VERIFIED",
  "checks": {
    "programIdPresent": true,
    "memoCommitmentMatches": true,
    "amountsMatch": true,
    "mmSignaturePresent": true,
    "traderSignaturePresent": true,
    "confirmed": true,
    // Reported as null - NOT true - while OQ-1/OQ-7 are open. See below.
    "baselineRecomputed": null,
    "baselineIndependentlyVerifiable": false,
  },
  "evidence": { "slot": 123, "blockTime": "…", "explorerUrl": "…" },
}
```

**Revision 3 corrections (Checks C and D).**

1. **`verify` appends; it does not update the receipt.** Calling it twice produces `seq` 1 and 2.
   The receipt's terms are never rewritten, so a verification performed against an RPC that later
   turns out to have served stale data remains visible _as a past verification_ rather than being
   silently overwritten.
2. **`baselineRecomputed` is `null`, not `true`.** A third party cannot recompute the AMM baseline
   from a receipt: it needs the reserves, `l_eff`, slot and program version bound to that receipt,
   and `amm_baseline_evidence` is NULL in v1 (**OQ-7**). Reporting `true` would be a fabricated
   verification — the exact failure mode the evidence tiers exist to prevent.
   `baselineIndependentlyVerifiable: false` is stated explicitly so a UI cannot render a checkmark
   for a check that was not performed.
3. **MM-only receipts report the AMM columns as `null`, never `"0"`.** Writing `0` would assert an
   AMM execution amount for a trade in which the AMM did not execute (C4). `ammBaselineOutRaw` is
   always present and non-null.

**R4-07 correction — the receipt body must carry provenance per field.** Revision 3's receipt
response presented every amount as if a verifier could check it. Three of them cannot be checked at
all. The response therefore gains a `provenance` object and the receipt document gains a matching
table (`ADR-0006` §3.7.2 is the authoritative field-by-field table):

```jsonc
{
  "receiptId": "…",
  "amounts": {
    "ammInRaw": "…", // CHAIN-OBSERVABLE
    "ammOutRaw": "…", // CHAIN-OBSERVABLE (null for MM-only)
    "mmInRaw": "…", // CHAIN-OBSERVABLE
    "mmOutRaw": "…", // CHAIN-OBSERVABLE
    "feeRaw": "…", // DERIVED-FROM-CHAIN
    "ammBaselineOutRaw": "…", // SHROUDX-COMPUTED — a counterfactual
    "priceImprovementRaw": "…", // SHROUDX-COMPUTED — depends on the line above
    "improvementBps": "…", // SHROUDX-COMPUTED — depends on the line above
  },
  "provenance": {
    // R4-07: four classes, defined once in ADR-0006 §3.7.1.
    "ammInRaw": "CHAIN-OBSERVABLE",
    "ammOutRaw": "CHAIN-OBSERVABLE",
    "mmInRaw": "CHAIN-OBSERVABLE",
    "mmOutRaw": "CHAIN-OBSERVABLE",
    "feeRaw": "DERIVED-FROM-CHAIN",
    "ammBaselineOutRaw": "SHROUDX-COMPUTED",
    "priceImprovementRaw": "SHROUDX-COMPUTED",
    "improvementBps": "SHROUDX-COMPUTED",
    "intentCommitment": "CHAIN-OBSERVABLE",
    "txSignature": "CHAIN-OBSERVABLE",
    "receiptVerifications": "SHROUDX-COMPUTED",
  },
  "baselineIndependentlyVerifiable": false, // stays false until OQ-7 closes
}
```

**The rule this encodes, in one sentence:** _the executed amounts are on-chain; the improvement claim
is not._ `amm_baseline_out_raw`, `price_improvement_raw` and `improvement_bps` describe what the AMM
_would_ have paid had no MM quoted — a counterfactual that appears in no transaction. They are
ShroudX's assertion about its own routing decision, and a UI must not render them with the same
visual weight as a chain-verified balance delta.

**What this does not undermine.** `amm_in_raw`, `amm_out_raw`, `mm_in_raw`, `mm_out_raw`, `fee_raw`
and `intent_commitment` _are_ independently checkable from the confirmed transaction. The receipt is
a **partially** independently verifiable artifact, and the honest label is exactly that.

### 3.13 `GET /api/v1/portfolio`

Positions derived from confirmed executions + on-chain token balances (explicitly labelled
with `fetchedAt`).

### 3.14 `GET /api/v1/intents/:id/commitment` — **new in revision 3 (R3-02), corrected in revision 4 (R4-02/R4-06)**

Returns the commitment **and its salt**, to the owning trader only.

```jsonc
{
  "intentId": "…",
  "commitment": "…", // hex, 64 lowercase chars — the digest published in the on-chain memo
  "commitmentSalt": "…", // hex, 32 bytes (64 hex chars) — never on-chain, never in a receipt
  "saltCreatedAt": "…",
  "amountCommitment": "…", // hex, 64 lowercase chars — the inner digest over the amounts
  "mmAllowlistHash": "…", // hex, 64 lowercase chars
  "publicTerms": {
    // exactly the eight canonical preimage fields; see 08 §4.3.2
    "domain": "shroudx.intent.commitment.v1",
    "intent_id": "…",
    "market_id": "1",
    "outcome": "yes",
    "side": "buy",
    "expires_at": "2027-01-01T00:00:00Z",
    "amount_commitment": "…",
    "mm_allowlist_hash": "…",
  },
  "commitmentVersion": 1,
  // R4-02: this field is a POINTER, not a formula. Revision 3 wrote
  // "SHA-256(canonical_json || salt)", which was a fifth paraphrase of a
  // formula that five documents each paraphrased differently. The algorithm
  // is defined once, in 08_PRIVACY_MODEL.md §4.3.1; this string names the spec.
  "algorithm": "shroudx.intent.commitment.v1 (08_PRIVACY_MODEL.md §4.3.1)",
}
```

**`publicTerms` and the digests are returned because verification is not a one-line check.** A trader
who has only `commitment` and `commitmentSalt` cannot recompute anything: the preimage needs the
eight named fields, the serialisation order, and the two inner digests. Returning them makes the
endpoint a _verification kit_ rather than a digest dump, and none of them is a secret — every field
except the salt is already plaintext in the intent row or derivable from it.

**Authorization.** The session must match `intents.owner_user_id`. Any other caller receives
`404` (not `403`) — the same no-existence-leak rule as §3.5/§3.6. This endpoint is the _only_
trader-facing route that returns the salt.

**Why it must exist, and why it is audited.** The salt is retained **permanently** in
`intent_commitments` so that a historical receipt can be re-verified years after the ciphertext has
been purged (`ADR-0006` §5.1.1, `13_DATABASE_DESIGN.md` §2.5.4). Without a trader-accessible read
path, "retained so you can verify your own receipt" would be a claim with no mechanism behind it.
Every response **must** emit an `audit_events` row with action `commitment_salt.read` before the
body is written — the same rule that applies to the app service role reading the salt during
verification.

**R4-06 — the wording "the salt never leaves the platform" is withdrawn.** Revision 3 asserted it in
`08_PRIVACY_MODEL.md` §4.3 while this endpoint returned the salt to the trader. Both statements were
in the tree, and they contradict. The corrected statement is in `08_PRIVACY_MODEL.md` §4.3.7:

> The salt is never published on-chain and never appears in a receipt, a receipt endpoint response,
> or any market-maker-facing response. It is returned **only** to the authenticated owning trader,
> and to the application service role for receipt verification (every such read is audited).

**What it must never do:**

| Forbidden                                       | Why                                                                    |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| Return the salt to any MM-facing route          | A participating MM holding salt + commitment can enumerate the amounts |
| Include the salt in a receipt                   | Receipts are long-lived and widely shared; that re-creates the oracle  |
| Put the salt in the memo / any on-chain payload | The chain is permanent and public                                      |
| Let the retention role read it                  | That role's job is deletion; it must have no path to permanent data    |
| Serve it from a cache without an audit row      | An unaudited read is indistinguishable from no audit at all            |
| Return `403` for a non-owner                    | That confirms the intent exists; `404` is required                     |

**This endpoint is not implemented.** It is specified here because four documents already cite it as
the mechanism for D-030; a citation to a route that does not exist is a broken link, not a control.
Tests 18–19 (`08_PRIVACY_MODEL.md` §9) are the ones that would enforce it.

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

**Minimized RFQ view (contract — asserted by test 15):**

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

**Revision 3 correction (R3-01) — state the disclosure positively.** The sentence above defines the
view by exclusion, which invites the false reading "the MM learns almost nothing". What a
**participating** MM receives is:

| Field             | Disclosed? | Why                                                                 |
| ----------------- | ---------- | ------------------------------------------------------------------- |
| Market            | **yes**    | It cannot price an unknown outcome                                  |
| Direction         | **yes**    | Long/short changes the curve side                                   |
| **RFQ size**      | **yes**    | It cannot quote without the notional — `inAmountRaw` is the size    |
| Trader wallet     | no         | Revealed only at co-sign, and publicly at broadcast (§3.12)         |
| Trader floor      | no         | `minOutRaw`/`slippageBps` are never disclosed to an MM              |
| Other MMs' quotes | no         | Enforced by the response shape; a separate leak path would be a bug |
| Intent id         | no         | Prevents cross-referencing RFQs for the same trader                 |

The **RFQ size is disclosed to every invited MM even if none of them quotes** — a larger disclosure
set than "the MMs that traded". That is structural (the minimum information needed to price) and is
recorded as an open question in `SECURITY_STATUS.md` §7.9, not glossed as a minimization win.

**Quote submission:**

```jsonc
{
  "quoteId": "…",
  "direction": "usdcToYes",
  "fillContract": "PARTIAL_LINEAR", // or "ALL_OR_NOTHING" (ADR-0008 §4.3)
  "inAmountRaw": "5000000", // the quoted point: the size this quote is priced at
  "outAmountRaw": "4900000", // MUST equal floor(inAmountRaw * priceNum / priceDen)
  "priceNum": "98", // exact rational: out(x) = floor(x * priceNum / priceDen)
  "priceDen": "100",
  "minFillInRaw": "1000000", // smallest input this MM authorises
  "maxInRaw": "5000000", // largest input this MM authorises
  "minOutFloorRaw": "9700000", // MM's own floor; NOT the trader's minOut
  "expiresAt": "…",
  "nonce": "…",
  "signature": "…",
}
```

**R4-09 — `inAmountRaw` and `outAmountRaw` are back, and they are not redundant.** Revision 3
removed them after noting they "cannot express the signed fill contract", which was true but led to
the opposite error: with only `priceNum`/`priceDen` the **quoted point** is not part of the signed
payload, so a quote has no size at which it is priced and the receipt's `mm_in_raw`/`mm_out_raw` have
nothing to reconcile against. Both are present now, and the schema forces them to agree with the rate
(`13_DATABASE_DESIGN.md` §2.8):

- `inAmountRaw` is the point the MM priced (`CHECK in_amount_raw BETWEEN min_fill_in_raw AND max_in_raw`);
- `outAmountRaw` must equal `floor(inAmountRaw × priceNum / priceDen)` for `PARTIAL_LINEAR`, and for
  `ALL_OR_NOTHING` the point _is_ the only authorised size.

A quote whose declared point disagrees with its own rate is refused with `QUOTE_TERMS_INVALID`.

Response: `201 { "state": "VALID" }` or `422` with a `rejectionCode`.

**Revision 3 correction (Check A).** The earlier body had only `inAmountRaw`/`outAmountRaw`,
which cannot express the signed fill contract `ADR-0008` §6 requires. Without it:

- A **partial** fill could be prorated by the router to whatever size it liked, with no signed
  authorization — the MM would have signed a _price_ but not a _size range_.
- `PARTIAL_LINEAR` vs `ALL_OR_NOTHING` would be indistinguishable, so a router could split an
  all-or-nothing quote and silently break the MM's inventory commitment.

The terms are now **exact rationals** (`priceNum`/`priceDen`) with integer `FLOOR` rounding, so
fees and rounding are deterministic and reproducible bit-for-bit — a float `outAmountRaw` would make
the signed payload ambiguous. `minOutFloorRaw` is the **MM's** floor; the trader's `minOutRaw` is
never disclosed to the MM and is **not** part of this signature payload (it was removed in
revision 2 for exactly that reason — the MM cannot sign a value it never receives).

**Quote terms are immutable after submission.** The signature covers these fields; a `PATCH` does
not exist, and a revised price must arrive as a new `version` with the prior one explicitly
`SUPERSEDED` (`13_DATABASE_DESIGN.md` §2.6.2). The router binds the **exact** `quoteId` to the
routing decision and the execution, so a quote cannot mutate between selection and fill.

**R4-09 — the submission contract, validated before the row is written.** Revision 3 described the
two fill modes and enforced neither. The API now rejects an internally inconsistent quote with
`422 QUOTE_TERMS_INVALID` _before_ attempting the insert, so an MM gets a precise reason instead of a
raw `23514`:

| Rule                                                                                          | Applies to     | Violation                 |
| --------------------------------------------------------------------------------------------- | -------------- | ------------------------- |
| `priceNum > 0` and `priceDen > 0`                                                             | both           | `QUOTE_TERMS_INVALID`     |
| `minFillInRaw ≤ maxInRaw`                                                                     | both           | `QUOTE_TERMS_INVALID`     |
| `fillContract = 'ALL_OR_NOTHING'` ⟹ `minFillInRaw = maxInRaw = inAmountRaw`                   | ALL_OR_NOTHING | `QUOTE_TERMS_INVALID`     |
| `fillContract = 'PARTIAL_LINEAR'` ⟹ `outAmountRaw = floor(inAmountRaw × priceNum / priceDen)` | PARTIAL_LINEAR | `QUOTE_TERMS_INVALID`     |
| `minFillInRaw ≤ inAmountRaw ≤ maxInRaw`                                                       | both           | `QUOTE_TERMS_INVALID`     |
| `minOutFloorRaw ≤ floor(inAmountRaw × priceNum / priceDen)`                                   | both           | `QUOTE_TERMS_INVALID`     |
| `maxInRaw` must not exceed the MM's declared commercial limit                                 | both           | `VALIDATION_FAILED`       |
| A new `version` requires the prior version for `(rfqId, mmId)` to be `SUPERSEDED` first       | both           | `CONFLICT`                |
| `signature` verifies over the canonical payload (ADR-0007)                                    | both           | `QUOTE_INVALID_SIGNATURE` |

**The exact arithmetic, stated once (the authority is `ADR-0008` §4.3.2):**

```text
PARTIAL_LINEAR  out(x) = floor(x * priceNum / priceDen)   -- integer, always toward the MM
ALL_OR_NOTHING  out(x) = outAmountRaw, and x must equal maxInRaw
```

`x * priceNum` is evaluated in arbitrary precision and only the final floor is cast to an integer, so
a large `priceNum` cannot overflow. Every quantity is a decimal **string** in the JSON body (the
convention in §1) and an integer base unit in the database — never a float, never a JSON number.

**What the router must never do, and what the schema now prevents it from doing.** The router may not
prorate an `ALL_OR_NOTHING` quote (the `CHECK` refuses a stored range), may not fill a
`PARTIAL_LINEAR` quote outside `[minFillInRaw, maxInRaw]` (the `CHECK` and the router gate both
refuse), and may not mutate a selected quote's terms (the `quotes_terms_immutable` trigger refuses).
Negative controls N-26, N-27 and N-28 in `scripts/validate-schema.negtest.mjs` prove each of those
refusals is load-bearing rather than decorative.

**Still open, and not claimed as solved:** `minOutFloorRaw` is the MM's own floor and is enforced by
the router, **not** by any on-chain program — an MM-only settlement has no program-enforced minimum
(`ADR-0004` §6.4). That is a disclosed weaker guarantee, not a missing check.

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

**Revision 3 — the tests that this document's corrections require, and that do not exist:**

| #   | Test                                        | Asserts                                                                                                                                                                                           |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `mm-rfq-view-discloses-exactly-the-minimum` | The §4 payload contains market, direction and `inAmountRaw`, and **no** wallet/floor/other-quote/intent id. Test 15 in `08` §9                                                                    |
| 2   | `commitment-salt-endpoint-owner-only`       | §3.14 returns 404 (not 403) for a non-owner, and emits `commitment_salt.read` on success                                                                                                          |
| 3   | `commitment-salt-never-in-receipt-or-memo`  | §3.12 body and the memo payload contain no salt. Test 18                                                                                                                                          |
| 4   | `receipt-verification-appends`              | Two `/verify` calls produce `seq` 1 then 2; the receipt row is byte-identical between them                                                                                                        |
| 5   | `baseline-is-an-outcome-not-an-assumption`  | §3.4 returns `baseline.state` and never a bare `ammBaseline` object; with OQ-1 open it is `UNAVAILABLE`                                                                                           |
| 6   | `no-amm-share-field-anywhere`               | No response body contains `mmShareBps`/`ammShareBps`/`ammShare`; the deleted floor cannot reappear in the wire format                                                                             |
| 7   | `execute-fails-closed-without-baseline`     | §3.9 returns `AMM_BASELINE_REQUIRED` rather than an unsigned tx, while OQ-1 is open                                                                                                               |
| 8   | `error-code-set-matches-adr-0008`           | The §2 list and `ADR-0008` §8 are equal as sets — no code exists for a deleted policy, none is missing                                                                                            |
| 9   | `quote-terms-invalid-is-typed`              | §4 rejects `ALL_OR_NOTHING` with a range and `PARTIAL_LINEAR` with a mismatched rate as `422 QUOTE_TERMS_INVALID`, not `500` (**R4-09**)                                                          |
| 10  | `receipt-provenance-matches-adr-0006`       | Every field in §3.12's `provenance` map matches `ADR-0006` §3.7.2 exactly, and `baselineIndependentlyVerifiable` is `false` (**R4-07**)                                                           |
| 11  | `commitment-endpoint-is-a-verification-kit` | §3.14's body, fed to the canonical serialiser in `08` §4.3.2, reproduces `commitment` — proving the endpoint is sufficient to verify without trusting the server's `algorithm` string (**R4-02**) |

**None of these is written.** §8's blanket claim ("every endpoint has a test") was true of the
_design intent_ and is false of the repository: **no endpoint exists and no contract test exists.**
Stated here rather than left implicit, because a contract document that reads as if it is enforced
is the most misleading kind.
