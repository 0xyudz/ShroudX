/**
 * `@shroudx/crypto` — the only module permitted to import `@noble/*`
 * (docs/17_DEPENDENCY_POLICY.md §3, D-001).
 *
 * Scope in Revision 6 is the canonical intent commitment. AEAD envelope
 * encryption and Ed25519 signature verification are documented in
 * docs/08_PRIVACY_MODEL.md §4.1/§4.4 but are **not** implemented here; see
 * docs/35_SALT_LIFECYCLE_AND_ACCESS_CONTROL.md §6 and TD-24 in the technical
 * debt register. (TD-20 is a different item: the absence of a production
 * migration file.)
 */
export {
  AMOUNT_DOMAIN,
  COMMITMENT_DOMAIN,
  HISTORICAL_SEPARATOR,
  MM_ALLOWLIST_DOMAIN,
  SALT_BYTES,
  SEPARATOR,
  TERM_KEYS,
  CommitmentError,
  asDigestHex,
  asRawAmount,
  asSalt,
  asUuid,
  buildCanonicalTerms,
  bytes,
  computeAmountCommitment,
  computeCommitment,
  computeMmAllowlistHash,
  deriveCommitment,
  normalizeMmAllowlist,
  rawAmountToString,
  serializeCanonicalTerms,
  verifyCommitment,
} from "./commitment.js";

export type {
  AmountInputs,
  CanonicalTerms,
  CommitmentBundle,
  CommitmentErrorCode,
  CommitmentSalt,
  DigestHex,
  IntentTerms,
  TermKey,
  Uuid,
  VerificationCheck,
  VerificationResult,
  VerifyInputs,
} from "./commitment.js";
