# ADR-0002 — Adopt the documented PREDICT integration path (`@solana/web3.js` v1 + `@pm-amm/sdk`), not `@solana/kit`

**Status:** **ADOPTED (pending review) — NOT APPROVED.** The pinned dependency is in `package.json`
and enforced by `scripts/verify-deps.mjs`; awaiting review.
**Date:** 2026-12-05

## Context

Solana's current documentation recommends `@solana/kit` for new client integrations.
`@pm-amm/sdk@0.2.0` declares:

```json
"peerDependencies": {
  "@solana/web3.js": "^1.98.4",
  "@anchor-lang/core": "^1.0.1",
  "@solana/spl-token": "^0.4.14"
}
```

and builds on an Anchor `Program`. The brief mandates: _"Do not force an incompatible
migration… Prefer the documented PREDICT integration path unless a fully tested
compatibility layer proves another approach is safe."_

Verified facts:

- `@solana/web3.js` `latest` is **3.2.1** — installing without a range breaks the SDK.
- `@solana/wallet-adapter-react@0.15.40` peers `@solana/web3.js@^1.99.0`, which intersects
  the SDK's `^1.98.4` → **one copy of 1.99.0 satisfies everything**.

## Decision

Use `@solana/web3.js` **1.99.0 pinned (`~1.99.0`)** with `@anchor-lang/core` and
`@solana/spl-token`, exactly as PREDICT documents. CI asserts a single resolved copy.

## Alternatives rejected

| Alternative                                      | Why rejected                                                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `@solana/kit` + hand-written Anchor compat layer | Unverified, untested, high risk on the money path; no wallet-adapter support for the required flow |
| Both kit and web3.js                             | Two client stacks in one runtime is precisely the failure mode the docs warn about                 |
| Fork/patch the SDK to kit                        | Unmaintainable fork of the sponsor's source of truth                                               |

## Consequences

- We inherit the SDK's Node-ESM caveat (`@anchor-lang/core` is CJS) → mitigated by loading it
  through a CJS-safe adapter path, verified by a boot smoke test.
- We are pinned to the v1 line and must not let any dependency pull v3 in.
- Re-evaluate only if PREDICT publishes a kit-native SDK.
