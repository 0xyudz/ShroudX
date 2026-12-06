# ADR-0005 — AEAD envelope encryption for intent terms (and why not ZK / TEE / threshold)

**Status:** **ADOPTED (pending review) - NOT APPROVED.** **NOT implemented.** `packages/crypto`
implements the _commitment_ only; the AEAD envelope specified here (XChaCha20-Poly1305) and the
Ed25519 signatures in §"Decision" do **not** exist (TD-24, revision 6). The design is adopted as a
requirement, not as built behaviour; awaiting review.
**Date:** 2026-12-05
**Revision 6 note (2026-12-07):** this ADR previously read "Implemented in `packages/crypto`", which was
false and is corrected here. Revision 6 created that package for the intent commitment
(`docs/34`, `docs/35`); `@noble/ciphers` and `@noble/curves` are pinned but unused. No code path writes
an `intent_secrets` row or verifies an MM signature yet, so **no claim that the envelope or the MM auth
path works may be made**. The privacy model's storage guarantees are unimplemented until TD-24 is repaid.

## Context

Intent terms (amount, min-output, slippage) are the exploitable information. They must be
confidential at rest and invisible to market makers. The server must read them to build the
settlement transaction.

## Decision

**XChaCha20-Poly1305** with a per-intent key derived by HKDF-SHA-256 from a versioned
platform master key; AAD binds ciphertext to the intent id and key version. Terms are
decrypted only inside a request scope and never persisted in plaintext.

## Why not the alternatives (each evaluated, not dismissed)

| Option               | Verdict                         | Reason                                                                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ZK proofs            | **Rejected**                    | The server must decrypt to build the transaction the trader signs. A ZK proof that "the router picked the best quote" is theatre while the router still sees plaintext. It would only be meaningful with encrypted matching that never decrypts server-side — a different architecture. |
| TEE                  | Rejected                        | No attestation infrastructure available; creates a false hardware-security claim                                                                                                                                                                                                        |
| Threshold encryption | Rejected                        | Requires a live committee; adds trust assumptions and liveness risk                                                                                                                                                                                                                     |
| Commit–reveal alone  | **Rejected as confidentiality** | Reveals to everyone at reveal time — no protection during the RFQ window, which is the only window that matters. Used only as the _binding_ commitment.                                                                                                                                 |
| FHE / MPC            | Rejected                        | Immature/too slow for the deadline                                                                                                                                                                                                                                                      |

## Honest consequence

The server is a trust anchor. This is stated plainly in `09_TRUST_ASSUMPTIONS.md` T-11 and in
the user-facing copy. The product must never claim to be trustless or anonymous.

## Test obligations

AAD-transplant failure, key rotation, no-plaintext-in-DB, no-plaintext-in-logs, no-plaintext-
in-URL. (See `08_PRIVACY_MODEL.md` §9.)
