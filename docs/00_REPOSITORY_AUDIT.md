# REPOSITORY_AUDIT.md — Phase 0

Status: **COMPLETE**
Date of audit: 2026-12-05
Auditor: Principal Architect (automated + manual inspection)

---

## 1. Audit method

| Step                                 | Command / source                                                                        | Result                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| Directory enumeration (incl. hidden) | `Get-ChildItem -Force -Recurse`                                                         | **0 entries**                              |
| Git history                          | `git rev-parse`, `git log`, `git status`                                                | **Not a git repository**                   |
| Parent directory                     | `D:\Hackathon Project`                                                                  | contains only the (empty) `ShroudX` folder |
| Toolchain probe                      | `node/npm/pnpm/rustc/solana/anchor/git --version`                                       | see §3                                     |
| Local persistence probe              | `Get-Command psql,postgres,pg_ctl`; `Get-Service *postgres*`; listening ports 5432/6379 | **none present**                           |
| Container probe                      | `docker --version`                                                                      | **not installed**                          |

## 2. Finding: the repository is empty

`D:\Hackathon Project\ShroudX` contains no files, no `.git`, no manifests, no lockfile,
no source, no tests, no CI configuration, no documentation.

**Consequence for this audit:** the required Phase-0 artefacts
(`EXISTING_ARCHITECTURE.md`, `TECHNICAL_DEBT.md`, `SECURITY_FINDINGS.md`) cannot describe
existing _product_ code, because there is none. Rather than fabricate an audit of
non-existent code, those documents are written to cover:

1. the **adopted external platform** (PREDICT pm-AMM) — audited from source and live chain
   state, because it is the only pre-existing system this product depends on;
2. the **greenfield decisions already locked in** by the environment (toolchain, network
   reachability), which constrain every later phase.

This is stated explicitly so that no later document implies a codebase history that does
not exist.

## 3. Verified toolchain (local environment)

| Tool          | Version                                       | Note                                          |
| ------------- | --------------------------------------------- | --------------------------------------------- |
| Node.js       | v24.18.0                                      | ≥20 required by pm-AMM repo                   |
| npm           | 11.16.0                                       |                                               |
| pnpm          | 10.33.0                                       | matches pm-AMM `packageManager: pnpm@10.33.0` |
| yarn          | 1.22.22                                       | unused                                        |
| rustc / cargo | 1.97.0-nightly (2026-05-02)                   |                                               |
| solana-cli    | 2.0.15 (Agave)                                |                                               |
| anchor-cli    | 1.0.0                                         |                                               |
| git           | 2.55.0.windows.2                              |                                               |
| Python        | 3.15.0a3                                      |                                               |
| Docker        | **absent**                                    | no local Postgres container possible          |
| PostgreSQL    | **absent** (no server, no client, no service) |                                               |

## 4. Verified network environment

Node egress to Solana JSON-RPC **works but is intermittently slow/failing**; DNS
resolution in PowerShell intermittently fails. Evidence (retry probe, 20 s timeout):

```
https://solana.com/docs                         -> HTTP 429
https://api.devnet.solana.com                   -> HTTP 200
https://api.testnet.solana.com                  -> HTTP 200
https://api.mainnet-beta.solana.com             -> HTTP 200
https://pm-amm-devnet.vercel.app/api/faucet     -> HTTP 405 (method, as expected)
```

A separate run failed with `UND_ERR_CONNECT_TIMEOUT` / `EAI_AGAIN` on the same hosts.
**Classification: High** — see `04_SECURITY_FINDINGS.md` F-12 and
`09_TRUST_ASSUMPTIONS.md`. Public devnet RPC is documented as rate-limited; this
environment additionally has flaky egress. A configurable, authenticated RPC provider
(Helius/OrbitFlare, both offered to hackathon participants) is therefore a **hard
requirement**, not an optimisation.

## 5. Verified live platform state (the real "existing system")

Queried directly against both clusters on 2026-12-05.

| Property                         | Devnet                                                                                | Mainnet-beta                                          |
| -------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Program ID                       | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`                                        | same                                                  |
| Deployed / executable            | yes                                                                                   | yes                                                   |
| Loader                           | BPF Upgradeable                                                                       | BPF Upgradeable                                       |
| ProgramData account              | `4wBVEijk6s6F9NuYmTRxbMWPfAaFXRsNq54haAf88piF`                                        | (same derivation)                                     |
| **Upgrade authority**            | `ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y`                                        | `2TBg1fasPKnBczbtJpvD6LmEUxNnCoigTDQHB3VnUpv7`        |
| Last deployed slot               | 511,269,300                                                                           | 457,158,853                                           |
| `Market` accounts (dataSize 443) | **8,070**                                                                             | **18**                                                |
| Collateral mint                  | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (mUSDC, 6 dp, supply 5,602,455.000000) | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (USDC) |
| Cluster slot at audit            | 529,726,299 (epoch 1226)                                                              | —                                                     |

> **R5-DOC-01 correction (Revision 5, 2026-12-06).** The two upgrade authorities recorded in the
> previous edition were **not** chain reads. `7xBof5ADwU75DQU9MarHyRi4WEJ74on13SRUbNCM5ce` is the
> `W1` fixture constant in `scripts/validate-schema.mjs:203`; it was never the devnet authority. A
> direct `ProgramData` decode on 2026-12-06 returned the values above, corroborated by
> `solana account`-equivalent RPC reads on both clusters. The same wrong values are corrected in
> `04_SECURITY_FINDINGS.md` and `05_INTEGRATION_VERIFICATION_PM_AMM.md`.

### 5.1 Security-relevant conclusions from §5

- **F-01 (Critical):** The program is **upgradeable by a third party** on both clusters,
  and the two upgrade authorities **differ**. The same program ID does **not** imply
  identical bytecode across clusters. Any receipt, quote or price SHROUDX renders is only
  as trustworthy as that authority. This must be disclosed to users and monitored (alert
  on `ProgramData` change / authority change).
- **F-02 (High):** Mainnet has only **18** live markets. The "discover markets" product
  surface on mainnet is thin; the product must not assume a liquid mainnet market set.
- **F-03 (Medium):** Devnet holds **8,070** `Market` accounts, the large majority expired
  test markets. Listing must filter on `endTs`/`resolved` and page — never "fetch all".
- **F-04 (High):** The program emits exactly **one event type (`LZeroSuggestion`)**. There
  is **no `SwapExecuted`/`Trade` event**. Trade history cannot be indexed from program
  logs; it requires transaction parsing (`getSignaturesForAddress` + `getTransaction`, or a
  provider with enhanced transaction APIs). This drives the indexing architecture.

## 6. What does not exist (and must therefore be built)

No application code, no API, no database, no schema, no RFQ engine, no market-maker
network, no cryptography layer, no UI, no tests, no CI, no deployment configuration,
no operational tooling, no observability.

## 7. Findings summary

| ID   | Finding                                                                                  | Severity                   |
| ---- | ---------------------------------------------------------------------------------------- | -------------------------- |
| A-01 | Repository is completely empty; zero lines of product code                               | Informational (greenfield) |
| A-02 | No git repository initialised — no history, no review trail                              | Medium                     |
| A-03 | No Docker and no local PostgreSQL; local dev DB strategy must be chosen deliberately     | Medium                     |
| A-04 | No CI, no lint/format/type-check enforcement                                             | Medium                     |
| A-05 | Egress to public Solana RPC is flaky in this environment                                 | High                       |
| A-06 | Adopted platform program is upgradeable by a third party; authorities differ per cluster | Critical                   |
| A-07 | Mainnet market set is very small (18)                                                    | High                       |
| A-08 | No program events for swaps; trade indexing must parse transactions                      | High                       |
| A-09 | Official pm-AMM documentation is internally inconsistent (see `05_…`)                    | High                       |
| A-10 | No security audit of the pm-AMM program is published in the repository                   | High                       |
