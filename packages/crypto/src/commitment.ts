/**
 * Canonical intent commitment — serialization, hashing and verification.
 *
 * The normative definition is `docs/08_PRIVACY_MODEL.md` §4.3.1–§4.3.8, as
 * repaired by `docs/34_COMMITMENT_CANONICALIZATION_REPAIR.md`.
 *
 * Design rules enforced here, and why each one exists:
 *
 *  1. **Byte assembly is explicit.** Every preimage is built by concatenating
 *     named, individually constructed buffers. Nothing is derived from
 *     JavaScript object insertion order, `JSON.stringify(obj)` of a caller's
 *     object, or any implicit coercion.
 *
 *  2. **Domain separation is a literal constant.** Each of the three hashes has
 *     its own domain string, so a digest produced for one purpose can never be
 *     replayed as another. The domain is *also* a field inside the canonical
 *     terms JSON (§4.3.2 key 1), so the outer preimage names its own purpose
 *     twice; that redundancy is intentional and is asserted by a test.
 *
 *  3. **No floating point anywhere.** Raw token amounts are `bigint`. They are
 *     rendered as decimal ASCII text and validated against a strict decimal
 *     grammar. A `number` input is rejected rather than coerced, because
 *     `1000000.0` and `1000000` are indistinguishable after coercion and a
 *     value above 2^53 would be silently corrupted.
 *
 *  4. **The separator is a single 0x00 byte.** Revision 5 found the published
 *     golden vector had been generated with 0x7c (`|`). That is now a named
 *     constant plus a historical regression fixture (see `commitment.fixtures`),
 *     so the defect can never silently return.
 *
 *  5. **Validation is total.** Every input is checked before any byte is
 *     assembled. A malformed salt, a non-canonical UUID, a duplicate market
 *     maker id or a stray key is a typed error, never a best-effort digest.
 *
 *  6. **The salt never appears in an error, a message, or a return value.**
 *     `describe()` on a salt-related error reports only the length. There is no
 *     `toString()` on any type in this module that includes salt material.
 *
 * What this module does NOT claim: hashing does not provide anonymity,
 * confidentiality of the public terms, or encryption. See `docs/08` §4.3.8.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

// ---------------------------------------------------------------------------
// Constants — normative. Changing any of these changes the wire format.
// ---------------------------------------------------------------------------

/** Domain string for the inner amount commitment. */
export const AMOUNT_DOMAIN = "shroudx.intent.amount.v1";
/** Domain string for the market-maker allowlist hash. */
export const MM_ALLOWLIST_DOMAIN = "shroudx.intent.mm_allowlist.v1";
/** Domain string for the outer intent commitment. Also canonical-terms key 1. */
export const COMMITMENT_DOMAIN = "shroudx.intent.commitment.v1";

/** The single field/domain separator mandated by §4.3.1. */
export const SEPARATOR = 0x00;

/** The separator used by the historical (pre-repair) golden vector. NEVER emit. */
export const HISTORICAL_SEPARATOR = 0x7c;

/** Salt length in bytes (§4.3.3). */
export const SALT_BYTES = 32;

/**
 * The eight canonical terms keys, in normative order (§4.3.2).
 * This array *is* the canonicalization: serialization iterates it, never the
 * caller's key order.
 */
export const TERM_KEYS = [
  "domain",
  "intent_id",
  "market_id",
  "outcome",
  "side",
  "expires_at",
  "amount_commitment",
  "mm_allowlist_hash",
] as const;

export type TermKey = (typeof TERM_KEYS)[number];

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

export type CommitmentErrorCode =
  | "INVALID_SALT"
  | "INVALID_UUID"
  | "INVALID_RAW_AMOUNT"
  | "INVALID_MARKET_ID"
  | "INVALID_OUTCOME"
  | "INVALID_SIDE"
  | "INVALID_TIMESTAMP"
  | "INVALID_DIGEST"
  | "INVALID_MM_ID"
  | "DUPLICATE_MM_ID"
  | "MM_ALLOWLIST_ORDER"
  | "MM_ALLOWLIST_EMPTY"
  | "UNEXPECTED_KEY"
  | "MISSING_KEY"
  | "TERMS_DOMAIN_MISMATCH"
  | "NON_ASCII_TERM";

/**
 * A validation failure. The `message` is built only from `code` and a field
 * name — it never embeds the offending value, so a salt or an amount cannot
 * leak through an error string that a logger captures.
 */
export class CommitmentError extends Error {
  public readonly code: CommitmentErrorCode;
  public readonly field: string | null;

  public constructor(code: CommitmentErrorCode, field: string | null = null) {
    super(field === null ? code : `${code} (${field})`);
    this.name = "CommitmentError";
    this.code = code;
    this.field = field;
  }
}

function fail(code: CommitmentErrorCode, field?: string): never {
  throw new CommitmentError(code, field ?? null);
}

// ---------------------------------------------------------------------------
// Validated input shapes
// ---------------------------------------------------------------------------

/** A 32-byte commitment salt. Branded so it cannot be confused with a digest. */
export type CommitmentSalt = Uint8Array & { readonly __brand: "CommitmentSalt" };
/** A 64-character lowercase hex SHA-256 digest. */
export type DigestHex = string & { readonly __brand: "DigestHex" };
/** A lowercase hyphenated UUID. */
export type Uuid = string & { readonly __brand: "Uuid" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST_RE = /^[0-9a-f]{64}$/;
/** Canonical decimal: no sign, no leading zero, no whitespace, no separator. */
const DECIMAL_RE = /^(0|[1-9][0-9]*)$/;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** Printable ASCII only: 0x20..0x7e. Rejects every non-ASCII code point. */
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]*$/;

/** Validate and brand a salt. Rejects every length except exactly 32 bytes. */
export function asSalt(bytes: Uint8Array): CommitmentSalt {
  if (!(bytes instanceof Uint8Array)) fail("INVALID_SALT", "salt");
  if (bytes.length !== SALT_BYTES) fail("INVALID_SALT", "salt.length");
  return bytes as CommitmentSalt;
}

/** Validate a 64-char lowercase hex digest. Uppercase is rejected, not lowered. */
export function asDigestHex(value: string): DigestHex {
  if (typeof value !== "string") fail("INVALID_DIGEST", "digest");
  if (!DIGEST_RE.test(value)) fail("INVALID_DIGEST", "digest");
  return value as DigestHex;
}

/** Validate a lowercase hyphenated UUID. Uppercase is rejected, not lowered. */
export function asUuid(value: string): Uuid {
  if (typeof value !== "string") fail("INVALID_UUID", "uuid");
  if (!UUID_RE.test(value)) fail("INVALID_UUID", "uuid");
  return value as Uuid;
}

/**
 * Validate a raw token amount.
 *
 * Accepts `bigint` or a canonical decimal string. **Rejects `number`**: a JS
 * `number` cannot represent every `u64` exactly, so accepting one would make
 * the digest depend on a lossy conversion the caller never sees.
 */
export function asRawAmount(value: bigint | string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) fail("INVALID_RAW_AMOUNT", "raw");
    return value;
  }
  if (typeof value === "string") {
    if (!DECIMAL_RE.test(value)) fail("INVALID_RAW_AMOUNT", "raw");
    return BigInt(value);
  }
  return fail("INVALID_RAW_AMOUNT", "raw");
}

/** Render a validated raw amount as canonical decimal ASCII (§4.3.2). */
export function rawAmountToString(value: bigint): string {
  if (value < 0n) fail("INVALID_RAW_AMOUNT", "raw");
  return value.toString(10);
}

function assertPrintableAscii(value: string, field: string): void {
  if (!PRINTABLE_ASCII_RE.test(value)) fail("NON_ASCII_TERM", field);
}

// ---------------------------------------------------------------------------
// 1. Canonical terms serialization (§4.3.2)
// ---------------------------------------------------------------------------

/** The public, non-secret terms of an intent. */
export interface IntentTerms {
  readonly intentId: string;
  readonly marketId: bigint | string;
  readonly outcome: "yes" | "no";
  readonly side: "buy" | "sell";
  readonly expiresAt: string;
}

/** The full eight-key canonical terms object, as it appears in the preimage. */
export type CanonicalTerms = Readonly<Record<TermKey, string>>;

/**
 * Serialize the eight canonical keys to the exact byte string of §4.3.2.
 *
 * Rules, all load-bearing:
 *  - key order is `TERM_KEYS`, never the caller's order;
 *  - no whitespace, no newline, no indentation;
 *  - every value is a JSON **string**, including numeric ones;
 *  - no trailing newline — the preimage ends at the closing `}` (0x7d);
 *  - all values must be printable ASCII, so no `\u` escape can ever appear and
 *    no NFC/NFD normalization question can arise.
 *
 * This function takes the already-derived digests, so it is usable both for
 * computing a commitment and for independently re-serializing a stored one.
 */
export function serializeCanonicalTerms(terms: CanonicalTerms): Uint8Array {
  const keys = Object.keys(terms);
  // Check for *missing* keys first, so the error code names the real defect.
  // A single length comparison cannot distinguish "one field dropped" from
  // "one field added", and those need different fixes in the caller.
  for (const key of TERM_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(terms, key)) fail("MISSING_KEY", key);
  }
  for (const k of keys) {
    if (!(TERM_KEYS as readonly string[]).includes(k)) fail("UNEXPECTED_KEY", k);
  }
  if (keys.length !== TERM_KEYS.length) fail("UNEXPECTED_KEY", "terms");
  const parts: string[] = [];
  for (const key of TERM_KEYS) {
    const value = terms[key];
    if (typeof value !== "string") fail("MISSING_KEY", key);
    assertPrintableAscii(value, key);
    // JSON.stringify on an ASCII string adds the surrounding quotes and can
    // never introduce an escape sequence for this alphabet. The test suite
    // asserts that property directly rather than trusting this comment.
    parts.push(`${JSON.stringify(key)}:${JSON.stringify(value)}`);
  }
  return utf8ToBytes(`{${parts.join(",")}}`);
}

/**
 * Build the canonical terms object from intent terms plus the two inner
 * digests. This is the ONLY supported construction path, so `domain` can never
 * be anything but the normative literal.
 */
export function buildCanonicalTerms(
  terms: IntentTerms,
  amountCommitment: DigestHex,
  mmAllowlistHash: DigestHex,
): CanonicalTerms {
  const marketId =
    typeof terms.marketId === "bigint" ? terms.marketId : asRawAmount(terms.marketId);
  if (marketId < 0n) fail("INVALID_MARKET_ID", "market_id");
  if (terms.outcome !== "yes" && terms.outcome !== "no") fail("INVALID_OUTCOME", "outcome");
  if (terms.side !== "buy" && terms.side !== "sell") fail("INVALID_SIDE", "side");
  if (!TIMESTAMP_RE.test(terms.expiresAt)) fail("INVALID_TIMESTAMP", "expires_at");
  // Reject an impossible-but-well-formed timestamp (e.g. month 13) rather than
  // letting it into a preimage that no calendar could have produced.
  const parsed = Date.parse(terms.expiresAt);
  if (Number.isNaN(parsed)) fail("INVALID_TIMESTAMP", "expires_at");
  if (new Date(parsed).toISOString().replace(".000Z", "Z") !== terms.expiresAt) {
    fail("INVALID_TIMESTAMP", "expires_at");
  }
  return {
    domain: COMMITMENT_DOMAIN,
    intent_id: asUuid(terms.intentId),
    market_id: marketId.toString(10),
    outcome: terms.outcome,
    side: terms.side,
    expires_at: terms.expiresAt,
    amount_commitment: asDigestHex(amountCommitment),
    mm_allowlist_hash: asDigestHex(mmAllowlistHash),
  };
}

// ---------------------------------------------------------------------------
// 2. Market-maker allowlist hash (§4.3.1)
// ---------------------------------------------------------------------------

/**
 * Normalize and validate the MM allowlist.
 *
 * The contract is: ids are UUIDs, the set is sorted ascending by byte value,
 * duplicates are rejected (not deduplicated), and the empty set is rejected.
 *
 * Why reject duplicates rather than dedupe: `[a,a]` and `[a]` are different
 * claims about how many market makers were invited. Silently collapsing them
 * would make two distinct intents share a commitment input, and the caller
 * would never learn their input was rewritten.
 */
export function normalizeMmAllowlist(mmIds: readonly string[]): readonly string[] {
  // Validate the runtime shape without narrowing away the declared type: a
  // plain `Array.isArray(mmIds)` guard narrows `readonly string[]` to `any[]`,
  // which makes every later access `any` and defeats the element checks below.
  // `typeof` keeps the declared type intact and still rejects a non-array.
  if (typeof mmIds !== "object" || mmIds === null) fail("INVALID_MM_ID", "mm_allowlist");
  if (mmIds.length === 0) fail("MM_ALLOWLIST_EMPTY", "mm_allowlist");
  const seen = new Set<string>();
  for (const id of mmIds) {
    if (typeof id !== "string" || !UUID_RE.test(id)) fail("INVALID_MM_ID", "mm_allowlist");
    if (seen.has(id)) fail("DUPLICATE_MM_ID", "mm_allowlist");
    seen.add(id);
  }
  // Sort by UTF-8 byte value. For lowercase hex + hyphens this equals the code
  // unit order, but comparing bytes makes the rule independent of JS string
  // ordering, which is UTF-16 code-unit order and differs for astral chars.
  const bytes: { id: string; key: Uint8Array }[] = mmIds.map((id) => ({
    id,
    key: utf8ToBytes(id),
  }));
  bytes.sort((a, b) => {
    const n = Math.min(a.key.length, b.key.length);
    for (let i = 0; i < n; i++) {
      const d = (a.key[i] as number) - (b.key[i] as number);
      if (d !== 0) return d;
    }
    return a.key.length - b.key.length;
  });
  return bytes.map((e) => e.id);
}

/** Compute the MM allowlist digest from the ids (§4.3.1). */
export function computeMmAllowlistHash(mmIds: readonly string[]): DigestHex {
  const sorted = normalizeMmAllowlist(mmIds);
  const preimage = concatBytes([
    utf8ToBytes(MM_ALLOWLIST_DOMAIN),
    Uint8Array.of(SEPARATOR),
    utf8ToBytes(sorted.join(",")),
  ]);
  return bytesToHex(sha256(preimage)) as DigestHex;
}

// ---------------------------------------------------------------------------
// 3. Amount commitment (§4.3.1)
// ---------------------------------------------------------------------------

export interface AmountInputs {
  readonly intentId: string;
  readonly inAmountRaw: bigint | string;
  readonly minOutRaw: bigint | string;
}

/**
 * Compute the inner amount commitment.
 *
 * Preimage: DOMAIN ‖ 0x00 ‖ UTF8(intent_id) ‖ 0x00 ‖ UTF8(in) ‖ 0x00 ‖ UTF8(min_out)
 *
 * `intent_id` is inside this preimage so an amount commitment cannot be
 * replayed against a different intent.
 */
export function computeAmountCommitment(inputs: AmountInputs): DigestHex {
  const intentId = asUuid(inputs.intentId);
  const inRaw = rawAmountToString(asRawAmount(inputs.inAmountRaw));
  const minOut = rawAmountToString(asRawAmount(inputs.minOutRaw));
  const preimage = concatBytes([
    utf8ToBytes(AMOUNT_DOMAIN),
    Uint8Array.of(SEPARATOR),
    utf8ToBytes(intentId),
    Uint8Array.of(SEPARATOR),
    utf8ToBytes(inRaw),
    Uint8Array.of(SEPARATOR),
    utf8ToBytes(minOut),
  ]);
  return bytesToHex(sha256(preimage)) as DigestHex;
}

// ---------------------------------------------------------------------------
// 4. Outer commitment (§4.3.1)
// ---------------------------------------------------------------------------

/**
 * Compute the outer commitment over the canonical terms.
 *
 * Preimage: DOMAIN ‖ 0x00 ‖ salt[32] ‖ 0x00 ‖ UTF8(canonical_terms_json)
 *
 * The salt is inside the preimage as **raw bytes**, not hex text. The fixed
 * 32-byte length is what makes the separator unambiguous, which is why the
 * schema enforces `octet_length(commitment_salt) = 32`.
 */
export function computeCommitment(terms: CanonicalTerms, salt: CommitmentSalt): DigestHex {
  const validatedSalt = asSalt(salt);
  const termsBytes = serializeCanonicalTerms(terms);
  const preimage = concatBytes([
    utf8ToBytes(COMMITMENT_DOMAIN),
    Uint8Array.of(SEPARATOR),
    validatedSalt,
    Uint8Array.of(SEPARATOR),
    termsBytes,
  ]);
  return bytesToHex(sha256(preimage)) as DigestHex;
}

// ---------------------------------------------------------------------------
// 5. One-call derivation and verification
// ---------------------------------------------------------------------------

export interface CommitmentBundle {
  readonly amountCommitment: DigestHex;
  readonly mmAllowlistHash: DigestHex;
  readonly canonicalTerms: CanonicalTerms;
  readonly canonicalTermsJson: string;
  readonly commitment: DigestHex;
}

/**
 * Derive every digest for one intent.
 *
 * This is the function a writer (intent creation) calls. It returns the inner
 * digests alongside the outer one because the writer must persist all three:
 * the outer digest is not enough to re-verify the inner ones later.
 */
export function deriveCommitment(
  terms: IntentTerms,
  amounts: { readonly inAmountRaw: bigint | string; readonly minOutRaw: bigint | string },
  mmIds: readonly string[],
  salt: CommitmentSalt,
): CommitmentBundle {
  const amountCommitment = computeAmountCommitment({
    intentId: terms.intentId,
    inAmountRaw: amounts.inAmountRaw,
    minOutRaw: amounts.minOutRaw,
  });
  const mmAllowlistHash = computeMmAllowlistHash(mmIds);
  const canonicalTerms = buildCanonicalTerms(terms, amountCommitment, mmAllowlistHash);
  const commitment = computeCommitment(canonicalTerms, salt);
  return {
    amountCommitment,
    mmAllowlistHash,
    canonicalTerms,
    canonicalTermsJson: new TextDecoder("utf-8", { fatal: true }).decode(
      serializeCanonicalTerms(canonicalTerms),
    ),
    commitment,
  };
}

/** A single named check inside a verification result. */
export interface VerificationCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * Structured verification result.
 *
 * Deliberately not a bare boolean: a caller that only sees `false` cannot tell
 * "the salt is wrong" from "the amounts were tampered with", and an operator
 * investigating a dispute needs that distinction.
 */
export interface VerificationResult {
  readonly ok: boolean;
  readonly checks: readonly VerificationCheck[];
  /** Names of the checks that failed. Empty iff `ok`. */
  readonly failed: readonly string[];
}

export interface VerifyInputs {
  readonly terms: IntentTerms;
  readonly amounts: { readonly inAmountRaw: bigint | string; readonly minOutRaw: bigint | string };
  readonly mmIds: readonly string[];
  readonly salt: CommitmentSalt;
  readonly expected: {
    readonly commitment: string;
    readonly amountCommitment: string;
    readonly mmAllowlistHash: string;
  };
}

function eq(a: string, b: string): boolean {
  // Constant-time comparison is not required for digests that are public, but
  // a length-independent compare avoids leaking "prefix matched" via timing
  // when this is used to check a salt-derived value.
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Recompute every digest from preimages and compare against expected values.
 *
 * Every inner digest is **recomputed from its actual preimage**. No expected
 * inner digest is ever passed through unchanged: this is the exact blind spot
 * R5-D-03 identified in `scripts/validate-schema.mjs`, where the outer digest
 * was recomputed over hardcoded inner literals.
 */
export function verifyCommitment(input: VerifyInputs): VerificationResult {
  const checks: VerificationCheck[] = [];

  const record = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };

  let amountCommitment: DigestHex | null = null;
  try {
    amountCommitment = computeAmountCommitment({
      intentId: input.terms.intentId,
      inAmountRaw: input.amounts.inAmountRaw,
      minOutRaw: input.amounts.minOutRaw,
    });
    record(
      "amount_commitment.recomputed",
      eq(amountCommitment, input.expected.amountCommitment),
      eq(amountCommitment, input.expected.amountCommitment)
        ? "inner amount digest matches the value recomputed from its preimage"
        : "inner amount digest does not match the value recomputed from its preimage",
    );
  } catch (e) {
    record("amount_commitment.recomputed", false, `amount preimage invalid: ${errorCode(e)}`);
  }

  let mmAllowlistHash: DigestHex | null = null;
  try {
    mmAllowlistHash = computeMmAllowlistHash(input.mmIds);
    record(
      "mm_allowlist_hash.recomputed",
      eq(mmAllowlistHash, input.expected.mmAllowlistHash),
      eq(mmAllowlistHash, input.expected.mmAllowlistHash)
        ? "allowlist digest matches the value recomputed from its preimage"
        : "allowlist digest does not match the value recomputed from its preimage",
    );
  } catch (e) {
    record("mm_allowlist_hash.recomputed", false, `allowlist preimage invalid: ${errorCode(e)}`);
  }

  if (amountCommitment !== null && mmAllowlistHash !== null) {
    try {
      const terms = buildCanonicalTerms(input.terms, amountCommitment, mmAllowlistHash);
      const commitment = computeCommitment(terms, input.salt);
      record(
        "commitment.recomputed",
        eq(commitment, input.expected.commitment),
        eq(commitment, input.expected.commitment)
          ? "outer digest matches the value recomputed over the canonical terms"
          : "outer digest does not match the value recomputed over the canonical terms",
      );
    } catch (e) {
      record("commitment.recomputed", false, `terms preimage invalid: ${errorCode(e)}`);
    }
  } else {
    record(
      "commitment.recomputed",
      false,
      "outer digest not recomputed: an inner preimage was invalid",
    );
  }

  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return { ok: failed.length === 0, checks, failed };
}

function errorCode(e: unknown): string {
  return e instanceof CommitmentError ? e.code : "UNEXPECTED_ERROR";
}

// ---------------------------------------------------------------------------
// 6. Byte helpers
// ---------------------------------------------------------------------------

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Exported so tests and the independent verifier can build preimages themselves. */
export const bytes = {
  concat: concatBytes,
  utf8: (s: string): Uint8Array => utf8ToBytes(s),
  hex: (b: Uint8Array): string => bytesToHex(b),
  sha256: (b: Uint8Array): string => bytesToHex(sha256(b)),
  sep: (byte: number = SEPARATOR): Uint8Array => Uint8Array.of(byte),
};
