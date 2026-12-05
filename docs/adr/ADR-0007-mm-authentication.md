# ADR-0007 — Market-maker authentication: hashed API key + per-request Ed25519 signature

**Status:** **ADOPTED (pending review) — NOT APPROVED.** Specified only — no MM authentication code
exists yet; awaiting review.
**Date:** 2026-12-05

## Context

Market makers need (a) an authenticated channel to submit quotes and co-sign settlements and
(b) cryptographic proof that a quote came from them, verifiable later by third parties.

## Decision

Two layers, both required:

1. **Transport identity** — `Authorization: MmKey <prefix>.<secret>` where `secret` is 32
   random bytes shown once and stored as **SHA-256** (`mm_api_keys.key_hash`).
   Rationale: the key is high-entropy random, so a slow KDF (argon2/bcrypt) adds nothing but
   latency. This is the same reasoning used for API tokens generally, and it is documented
   here so a reviewer does not mistake it for an oversight. **User passwords are not used
   anywhere in this system**, so no password hashing decision exists.
2. **Message authenticity** — every quote is signed with the MM's registered **Ed25519** key
   over a canonical payload including `domain`, `rfqId`, `intentCommitment`, `nonce`,
   `expiresAt`, and `cluster`. Signatures are stored and re-verifiable by anyone holding the
   MM's public key — which is what makes a receipt's MM attribution meaningful.

## Why Ed25519 and not HMAC

An HMAC proves the message came from someone who shares a secret with SHROUDX — it proves
nothing to a third party. Ed25519 lets a receipt be verified independently, and it matches
Solana's native signature scheme, so the same code path verifies trader and MM signatures.

## Consequences

- Rotating an API key does not invalidate historical quote signatures (separate keys).
- An MM that loses its signing key must re-register; old signatures remain verifiable.
- Suspension is enforced server-side on every request, not by key revocation alone.
