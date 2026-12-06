/**
 * INDEPENDENT commitment verifier.
 *
 * This file deliberately does **not** import `@shroudx/crypto` — not its
 * serializer, not its hashing helper, not its constants. Everything here is
 * re-derived from `docs/08_PRIVACY_MODEL.md` §4.3.1–§4.3.5 and
 * `docs/34_COMMITMENT_CANONICALIZATION_REPAIR.md` §3 (the byte-level preimage
 * table), using only `node:crypto`.
 *
 * Why the duplication is the point: R5-D-03 found that the shipped gate
 * recomputed the outer digest over **hardcoded inner digests**, so a wrong
 * inner formula was invisible. A verifier that shares code with the
 * implementation inherits the same blind spot. The only way to detect a
 * formula error is for a second party to assemble the preimage from the
 * specification text and compare digests.
 *
 * The verifier computes every inner digest from its own preimage. It never
 * accepts an inner digest as an input it can pass through.
 */
import { createHash } from "node:crypto";

export const DOMAIN = {
  amount: "shroudx.intent.amount.v1",
  mm: "shroudx.intent.mm_allowlist.v1",
  commitment: "shroudx.intent.commitment.v1",
};

/** The single 0x00 separator, spelled out here rather than imported. */
const SEP = Buffer.from([0x00]);
const HIST_SEP = Buffer.from([0x7c]);

const sha256hex = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");
const u = (s: string): Buffer => Buffer.from(s, "utf8");

/**
 * Independently compute the inner amount digest.
 *
 * DOMAIN ‖ 0x00 ‖ UTF8(intent_id) ‖ 0x00 ‖ UTF8(in_amount_raw) ‖ 0x00 ‖ UTF8(min_out_raw)
 */
export function amountDigest(
  intentId: string,
  inAmountRaw: string,
  minOutRaw: string,
  sep: Buffer = SEP,
): string {
  return sha256hex(
    Buffer.concat([u(DOMAIN.amount), sep, u(intentId), sep, u(inAmountRaw), sep, u(minOutRaw)]),
  );
}

/**
 * Independently compute the MM allowlist digest.
 *
 * DOMAIN ‖ 0x00 ‖ UTF8(join(sorted(mm_ids), ","))
 */
export function mmDigest(mmIds: readonly string[], sep: Buffer = SEP): string {
  const sorted = [...mmIds].sort();
  return sha256hex(Buffer.concat([u(DOMAIN.mm), sep, u(sorted.join(","))]));
}

/**
 * Independently serialize the canonical terms.
 *
 * Built by hand as a template string in the documented key order. It does not
 * iterate a shared key array, because iterating a shared array would make this
 * verifier agree with the implementation even if that array were reordered.
 */
export function canonicalJson(t: {
  intentId: string;
  marketId: string;
  outcome: string;
  side: string;
  expiresAt: string;
  amountCommitment: string;
  mmAllowlistHash: string;
}): string {
  return (
    '{"domain":"' +
    DOMAIN.commitment +
    '","intent_id":"' +
    t.intentId +
    '","market_id":"' +
    t.marketId +
    '","outcome":"' +
    t.outcome +
    '","side":"' +
    t.side +
    '","expires_at":"' +
    t.expiresAt +
    '","amount_commitment":"' +
    t.amountCommitment +
    '","mm_allowlist_hash":"' +
    t.mmAllowlistHash +
    '"}'
  );
}

/** Independently compute the outer commitment digest. */
export function outerDigest(json: string, salt: Buffer, sep: Buffer = SEP): string {
  return sha256hex(Buffer.concat([u(DOMAIN.commitment), sep, salt, sep, u(json)]));
}

export interface Vector {
  readonly intentId: string;
  readonly marketId: string;
  readonly outcome: string;
  readonly side: string;
  readonly expiresAt: string;
  readonly inAmountRaw: string;
  readonly minOutRaw: string;
  readonly mmIds: readonly string[];
  readonly saltHex: string;
}

export interface Derived {
  readonly amountCommitment: string;
  readonly mmAllowlistHash: string;
  readonly canonicalTermsJson: string;
  readonly commitment: string;
  readonly outerPreimageLength: number;
  readonly canonicalTermsLength: number;
}

/** Derive every digest for a vector, from the spec text alone. */
export function derive(v: Vector, sep: Buffer = SEP): Derived {
  const salt = Buffer.from(v.saltHex, "hex");
  if (salt.length !== 32) throw new Error(`salt must be 32 bytes, got ${salt.length}`);
  const amountCommitment = amountDigest(v.intentId, v.inAmountRaw, v.minOutRaw, sep);
  const mmAllowlistHash = mmDigest(v.mmIds, sep);
  const json = canonicalJson({
    intentId: v.intentId,
    marketId: v.marketId,
    outcome: v.outcome,
    side: v.side,
    expiresAt: v.expiresAt,
    amountCommitment,
    mmAllowlistHash,
  });
  const preimage = Buffer.concat([u(DOMAIN.commitment), sep, salt, sep, u(json)]);
  return {
    amountCommitment,
    mmAllowlistHash,
    canonicalTermsJson: json,
    commitment: sha256hex(preimage),
    outerPreimageLength: preimage.length,
    canonicalTermsLength: json.length,
  };
}

/** Convenience: derive using the historical 0x7c separator, to reproduce R5-D-01. */
export function deriveHistorical(v: Vector): Derived {
  return derive(v, HIST_SEP);
}
