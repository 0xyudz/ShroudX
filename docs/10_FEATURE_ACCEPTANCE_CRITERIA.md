# FEATURE_ACCEPTANCE_CRITERIA.md — Phase 1

Status: **COMPLETE**
Rule: a criterion is only "met" with **evidence** (a test name, a command output, or a
screenshot of real data). "It looks right" is not evidence. Anything not met is listed in
`IMPLEMENTATION_STATUS.md` as incomplete — never marked done.

---

## A — Market discovery

| ID  | Criterion                                                                     | Evidence required                                                      |
| --- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| A1  | Markets are read from the pm-AMM program, batched                             | Integration test asserts one RPC call for N markets via `fetchMarkets` |
| A2  | Search/filter by name and status works on real data                           | Test against ≥ 20 devnet markets                                       |
| A3  | Price is computed from **rescaled** reserves                                  | Golden test: quote helper output vs `simulateTransaction` within 0.01% |
| A4  | Indexed data is labelled with a freshness timestamp; stale data shows a badge | UI test with a forced-stale fixture                                    |
| A5  | Trading blocked when market resolved/expired/insufficient liquidity           | Unit tests per condition, each returning a distinct typed reason       |
| A6  | RPC failure shows an explicit error state, never cached data as live          | Test asserts no data render on failure                                 |

## B — Private trading intent

| ID  | Criterion                                                        | Evidence                                                  |
| --- | ---------------------------------------------------------------- | --------------------------------------------------------- |
| B1  | Intent creation persists only ciphertext for confidential fields | DB assertion: no plaintext column contains the amount     |
| B2  | All 10 states implemented; invalid transitions throw             | Exhaustive state-machine test (all legal + illegal pairs) |
| B3  | Cancel works only before `QUOTE_SELECTED`                        | Test asserts rejection afterwards                         |
| B4  | Expiry enforced server-side on read and write                    | Test with clock injection                                 |
| B5  | Intent history is owner-scoped                                   | Test: user B gets 404/403 for user A's intent             |
| B6  | Owner can recover their intent terms via wallet signature        | Round-trip test: create → recover → identical terms       |

## C — Privacy & cryptography

| ID  | Criterion                                                      | Evidence                                                                                           |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| C1  | Ciphertext is AAD-bound to intent id                           | Transplant test fails authentication                                                               |
| C2  | Commitment is deterministic and stable                         | Fixed-vector test                                                                                  |
| C3  | Every signed message carries domain + nonce + expiry + cluster | Unit test per message type                                                                         |
| C4  | Replay of any signed message is rejected                       | Replay test per message type                                                                       |
| C5  | No confidential field in logs / URLs / analytics               | Automated leak tests (§`08_PRIVACY_MODEL.md` §9)                                                   |
| C6  | Key rotation keeps old ciphertext decryptable                  | Rotation test                                                                                      |
| C7  | **The privacy claim in `08` §8 is the only claim in UI copy**  | Copy review checklist in CI (grep for banned words: "anonymous", "untraceable", "ZK", "trustless") |

## D — RFQ engine

| ID  | Criterion                                                  | Evidence                                    |
| --- | ---------------------------------------------------------- | ------------------------------------------- |
| D1  | RFQ payload contains no wallet, no min-output, no slippage | Payload snapshot test                       |
| D2  | Only registered, healthy, non-suspended MMs receive RFQs   | Test with mixed MM fixtures                 |
| D3  | Unsigned / badly signed quotes rejected                    | Test per tampered field                     |
| D4  | Expired quotes rejected at submit **and** at selection     | Two tests                                   |
| D5  | Duplicate quote from same MM is versioned, not duplicated  | DB constraint test                          |
| D6  | Ranking is deterministic                                   | Property test: shuffled input → same winner |
| D7  | No-response and partial-response handled                   | Test: 0, 1, N quotes                        |
| D8  | RFQ auto-expires                                           | Clock-injection test                        |

## E — Market-maker network

| ID  | Criterion                                           | Evidence                                              |
| --- | --------------------------------------------------- | ----------------------------------------------------- |
| E1  | API key shown once, stored hashed                   | DB assertion                                          |
| E2  | Metrics derived only from recorded events           | Test: no metrics without events (no zero-filled fake) |
| E3  | MM cannot read another MM's data                    | 403 test                                              |
| E4  | Rate limit enforced per MM                          | Test: N+1 requests → 429 with `Retry-After`           |
| E5  | Operator can suspend; suspended MM receives no RFQs | Test                                                  |

## F — Quote selection & price improvement

| ID  | Criterion                                                      | Evidence                                |
| --- | -------------------------------------------------------------- | --------------------------------------- |
| F1  | Best **valid** quote selected, deterministically               | Unit tests incl. tie-break              |
| F2  | Selection explains each candidate's score and rejection reason | Snapshot test of the explanation object |
| F3  | Price improvement computed vs AMM baseline                     | Numeric test                            |
| F4  | Validated quote is immutable                                   | Update attempt → error                  |
| F5  | If no MM beats baseline, AMM-only route is used and labelled   | Test                                    |

## G — pm-AMM execution (the critical module)

| ID  | Criterion                                                | Evidence                                                                   |
| --- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| G1  | Settlement tx contains a real `pm_amm::swap` instruction | Decoded tx assertion: program id + instruction name + args                 |
| G2  | Both YES and NO ATAs created idempotently                | Decoded tx contains 2 idempotent ATA ixs                                   |
| G3  | Memo contains the intent commitment                      | Decoded memo equals recomputed commitment                                  |
| G4  | Two-signer: MM signs, then trader signs, then send       | Test asserts partial-sign flow                                             |
| G5  | Never reports success before confirmation                | Test with a never-confirming signature → state stays `EXECUTING`/`UNKNOWN` |
| G6  | Duplicate submit returns the same execution (idempotent) | Concurrent-submit test → exactly one tx                                    |
| G7  | pm-AMM error codes mapped to typed reasons               | Test with injected `SlippageExceeded`                                      |
| G8  | **Devnet proof**: real swap executed and confirmed       | Recorded signature in `TESTING_STATUS.md`                                  |

## H — Receipts & verification

| ID  | Criterion                                                                               | Evidence                                       |
| --- | --------------------------------------------------------------------------------------- | ---------------------------------------------- |
| H1  | Receipt generated only after confirmation                                               | Test                                           |
| H2  | Verification endpoint re-reads the chain and checks: program id, memo, amounts, signers | Test with a forged DB row → verification fails |
| H3  | Downloadable JSON receipt with stable schema                                            | Schema test                                    |
| H4  | Corrections are append-only                                                             | Test: no UPDATE path on receipts               |

## I–L — Dashboards, admin, notifications

| ID  | Criterion                                                            | Evidence                |
| --- | -------------------------------------------------------------------- | ----------------------- |
| I1  | Dashboard shows only real values; explicit loading/empty/error/stale | UI tests                |
| J1  | MM dashboard scoped to the authenticated MM                          | 403 test                |
| K1  | Every admin route returns 403 for non-admin                          | Parametrised route test |
| K2  | Every admin action writes an audit event                             | Test                    |
| L1  | Notifications carry no confidential fields                           | Payload snapshot test   |

## Cross-cutting delivery gates

| Gate           | Command                         | Must pass                    |
| -------------- | ------------------------------- | ---------------------------- |
| Types          | `pnpm typecheck`                | 0 errors, no `any` in domain |
| Lint           | `pnpm lint`                     | 0 errors                     |
| Format         | `pnpm format:check`             | clean                        |
| Unit           | `pnpm test:unit`                | all green                    |
| Integration    | `pnpm test:integration`         | all green                    |
| Security       | `pnpm test:security`            | all green                    |
| Build          | `pnpm build`                    | succeeds                     |
| Deps           | `pnpm audit --audit-level=high` | no high/critical             |
| Single web3.js | `pnpm why @solana/web3.js`      | exactly one version          |

## Definition of done for any module

1. Domain logic has no I/O and is unit-tested.
2. API contract documented in `13_API_SPECIFICATION.md`.
3. Error paths return typed codes, not strings.
4. No confidential data in logs (leak test).
5. `IMPLEMENTATION_STATUS.md` updated with evidence links.
6. `CHANGELOG.md` entry.
