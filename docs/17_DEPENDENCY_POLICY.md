# DEPENDENCY_POLICY.md — Phase 3

Status: **COMPLETE**

---

## 1. Adding a dependency

A dependency may be added only if all of the following are recorded in the PR description
and in `18_SECURITY_DEPENDENCIES.md`:

1. **Need** — what it does that the platform or an existing dependency cannot.
2. **Version** — exact, verified against the registry (not memory).
3. **License** — must be permissive (MIT/ISC/Apache-2.0/BSD). Copyleft requires sign-off.
4. **Maintenance** — last publish date, open critical issues, single-maintainer risk.
5. **Peer compatibility** — especially `@solana/web3.js`: it must resolve to **one** copy.
6. **Install scripts** — any `postinstall` must be reviewed and allow-listed explicitly.
7. **Removal cost** — is it behind a port/adapter so it can be replaced?

If any answer is "unknown", the dependency is not added.

## 2. Hard rules

| #   | Rule                                                         | Enforcement                     |
| --- | ------------------------------------------------------------ | ------------------------------- |
| R1  | Lockfile committed; CI installs `--frozen-lockfile`          | CI                              |
| R2  | Exactly **one** `@solana/web3.js` version in the tree        | CI script fails otherwise       |
| R3  | `@solana/web3.js` pinned to `~1.99.0` (v1 line)              | `package.json` + CI assertion   |
| R4  | No `@solana/kit` alongside web3.js v1                        | CI forbidden-dependency check   |
| R5  | `pnpm audit --audit-level=high` must pass                    | CI                              |
| R6  | No dependency may be imported outside its designated adapter | ESLint `no-restricted-imports`  |
| R7  | No `postinstall` scripts except an explicit allow-list       | `pnpm.onlyBuiltDependencies`    |
| R8  | No dependency added "just in case"                           | Review                          |
| R9  | Unused dependencies removed                                  | `depcheck` in CI (warn → error) |
| R10 | No git/tarball/URL dependencies                              | Review + CI                     |

## 3. Allowed import matrix (lint-enforced)

| Package                                                     | Importable only from                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------- |
| `@pm-amm/sdk`, `@pm-amm/sdk/math`                           | `packages/predict-adapter/**`                                         |
| `@solana/web3.js`, `@anchor-lang/core`, `@solana/spl-token` | `packages/predict-adapter/**`, wallet provider setup in `apps/web/**` |
| `@noble/*`                                                  | `packages/crypto/**`                                                  |
| `drizzle-orm`, `pg`, `@electric-sql/pglite`                 | `packages/db/**`                                                      |
| `next/*`                                                    | `apps/web/**` only                                                    |
| `@solana/wallet-adapter-*`                                  | `apps/web/**` only                                                    |

This matrix is what makes "no direct blockchain calls scattered across frontend components"
mechanically true rather than aspirational.

## 4. Upgrading

1. Read the changelog; identify breaking changes.
2. Upgrade one package at a time.
3. Run type-check + full test suite + the devnet smoke test.
4. For `@pm-amm/sdk`: re-run `05_INTEGRATION_VERIFICATION_PM_AMM.md` §2 checks, because the
   docs and the shipped types have disagreed before (F-06).
5. Record in `CHANGELOG.md` with the reason.

## 5. Version ranges

| Kind                    | Range                                                                |
| ----------------------- | -------------------------------------------------------------------- |
| Solana/PREDICT stack    | **exact / tilde** (`~1.99.0`) — pin tightly, they are the money path |
| Framework (Next, React) | caret, lockfile-pinned                                               |
| Dev tooling             | caret                                                                |
| Crypto primitives       | tilde (behaviour must not drift silently)                            |

## 6. Vendor exceptions (documented)

`packages/predict-adapter/src/quote/pm-amm-helpers.ts` is **vendored** from
`https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts` (MIT, 154 lines) rather than imported,
because it is distributed as a copy-me file and is not on npm. It carries:

- the original header and attribution,
- a `VENDORED.md` note with source URL, date, and a hash of the source,
- a golden test that fails if upstream semantics change (quote vs `simulateTransaction`).

This is the only vendored code permitted, and it is the code path that computes every
`minOutput` — so it is the most-tested file in the repository.
