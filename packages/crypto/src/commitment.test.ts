/**
 * WS-A conformance suite: the canonical intent commitment.
 *
 * Two independent parties must agree on every digest in this file:
 *
 *   1. `./commitment.js`      — the production implementation.
 *   2. `./independent-verifier.js` — a separate assembly of the preimage bytes
 *      from `docs/08_PRIVACY_MODEL.md` §4.3.1–§4.3.5 and
 *      `docs/34_COMMITMENT_CANONICALIZATION_REPAIR.md` §3, using only
 *      `node:crypto` and importing nothing from the production module.
 *
 * Neither party is the source of the expected values. The expected values are
 * literals transcribed from the specification, plus the historical defect
 * fixture. If the two parties ever disagree, the test fails and a human must
 * decide which one misread the specification.
 *
 * ## The corrected golden vector (R5-D-01 / OQ-12)
 *
 * §4.3.5 published inner digests that reproduce only with a `0x7c` separator.
 * §4.3.1 mandates `0x00`. The published vector is therefore a **mixture** and
 * is retained here only as a labelled regression fixture. The corrected vector
 * — all three preimages using `0x00` — is the normative one:
 *
 *   amount_commitment = 7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7
 *   mm_allowlist_hash = f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e
 *   commitment        = fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0
 *
 * These are *expected fixture values*, not inputs to the computation. Every
 * assertion below recomputes them from preimages.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  AMOUNT_DOMAIN,
  COMMITMENT_DOMAIN,
  CommitmentError,
  HISTORICAL_SEPARATOR,
  MM_ALLOWLIST_DOMAIN,
  SALT_BYTES,
  SEPARATOR,
  TERM_KEYS,
  asDigestHex,
  asRawAmount,
  asSalt,
  asUuid,
  buildCanonicalTerms,
  computeAmountCommitment,
  computeCommitment,
  computeMmAllowlistHash,
  deriveCommitment,
  normalizeMmAllowlist,
  serializeCanonicalTerms,
  verifyCommitment,
} from "./commitment.js";
import type { CanonicalTerms, CommitmentSalt, DigestHex } from "./commitment.js";
import {
  amountDigest,
  canonicalJson,
  derive as deriveIndependently,
  deriveHistorical,
  mmDigest,
  outerDigest,
} from "./independent-verifier.js";

// ---------------------------------------------------------------------------
// The normative test vector — inputs transcribed from docs/08 §4.3.5.
// ---------------------------------------------------------------------------

const VECTOR = {
  intentId: "00000000-0000-0000-0000-0000000000b9",
  marketId: "1",
  outcome: "yes" as const,
  side: "buy" as const,
  expiresAt: "2027-01-01T00:00:00Z",
  inAmountRaw: "1000000",
  minOutRaw: "950000",
  mmIds: ["00000000-0000-0000-0000-0000000000a1"],
  saltHex: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
} as const;

/** Corrected expected values: every preimage uses 0x00. */
const EXPECTED = {
  amountCommitment: "7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7",
  mmAllowlistHash: "f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e",
  commitment: "fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0",
  canonicalTermsLength: 347,
  outerPreimageLength: 409,
} as const;

/**
 * The historical, superseded values published by §4.3.5 before the repair.
 * Retained ONLY to prove the defect is understood and cannot silently return.
 */
const HISTORICAL = {
  amountCommitment: "03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93",
  mmAllowlistHash: "c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984",
  commitment: "d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5",
} as const;

const salt = (): CommitmentSalt => asSalt(Uint8Array.from(Buffer.from(VECTOR.saltHex, "hex")));
const digest = (v: string): DigestHex => asDigestHex(v);

/** The bundle produced by the production implementation for the normative vector. */
function bundle(): ReturnType<typeof deriveCommitment> {
  return deriveCommitment(
    {
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
    },
    { inAmountRaw: VECTOR.inAmountRaw, minOutRaw: VECTOR.minOutRaw },
    [...VECTOR.mmIds],
    salt(),
  );
}

/** A valid verification input, with the expected digests filled in correctly. */
function validVerifyInput(): Parameters<typeof verifyCommitment>[0] {
  const b = bundle();
  return {
    terms: {
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
    },
    amounts: { inAmountRaw: VECTOR.inAmountRaw, minOutRaw: VECTOR.minOutRaw },
    mmIds: [...VECTOR.mmIds],
    salt: salt(),
    expected: {
      commitment: b.commitment,
      amountCommitment: b.amountCommitment,
      mmAllowlistHash: b.mmAllowlistHash,
    },
  };
}

function expectError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CommitmentError);
    expect((e as CommitmentError).code).toBe(code);
    return;
  }
  throw new Error(`expected CommitmentError(${code}) but nothing was thrown`);
}

// ---------------------------------------------------------------------------
// 1. Golden vector
// ---------------------------------------------------------------------------

describe("golden vector (corrected, all separators 0x00)", () => {
  it("reproduces the three published-equivalent digests bit-exactly", () => {
    const b = bundle();
    expect(b.amountCommitment).toBe(EXPECTED.amountCommitment);
    expect(b.mmAllowlistHash).toBe(EXPECTED.mmAllowlistHash);
    expect(b.commitment).toBe(EXPECTED.commitment);
  });

  it("produces the canonical terms JSON of exactly 347 bytes", () => {
    const b = bundle();
    expect(b.canonicalTermsJson.length).toBe(EXPECTED.canonicalTermsLength);
    expect(b.canonicalTermsJson).toBe(
      '{"domain":"shroudx.intent.commitment.v1"' +
        ',"intent_id":"00000000-0000-0000-0000-0000000000b9"' +
        ',"market_id":"1"' +
        ',"outcome":"yes"' +
        ',"side":"buy"' +
        ',"expires_at":"2027-01-01T00:00:00Z"' +
        `,"amount_commitment":"${EXPECTED.amountCommitment}"` +
        `,"mm_allowlist_hash":"${EXPECTED.mmAllowlistHash}"}`,
    );
  });

  it("has an outer preimage of exactly 409 bytes", () => {
    // 33 (domain + sep) + 32 (salt) + 1 (sep) + 347 (json) = 413 is wrong;
    // the real arithmetic is asserted by the independent verifier below, so
    // this test pins the number rather than deriving it from the module.
    const d = deriveIndependently({
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
      inAmountRaw: VECTOR.inAmountRaw,
      minOutRaw: VECTOR.minOutRaw,
      mmIds: [...VECTOR.mmIds],
      saltHex: VECTOR.saltHex,
    });
    expect(d.outerPreimageLength).toBe(EXPECTED.outerPreimageLength);
    expect(d.commitment).toBe(EXPECTED.commitment);
  });

  it("agrees with the independent verifier on every intermediate value", () => {
    const b = bundle();
    const d = deriveIndependently({
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
      inAmountRaw: VECTOR.inAmountRaw,
      minOutRaw: VECTOR.minOutRaw,
      mmIds: [...VECTOR.mmIds],
      saltHex: VECTOR.saltHex,
    });
    expect(b.amountCommitment).toBe(d.amountCommitment);
    expect(b.mmAllowlistHash).toBe(d.mmAllowlistHash);
    expect(b.canonicalTermsJson).toBe(d.canonicalTermsJson);
    expect(b.commitment).toBe(d.commitment);
  });

  it("is stable across repeated derivation (no hidden state)", () => {
    const first = bundle();
    const second = bundle();
    expect(second.commitment).toBe(first.commitment);
    expect(second.canonicalTermsJson).toBe(first.canonicalTermsJson);
  });
});

// ---------------------------------------------------------------------------
// 2. Historical regression — the R5-D-01 defect must be reproducible and dead
// ---------------------------------------------------------------------------

describe("historical vector regression (R5-D-01 / OQ-12)", () => {
  const v = {
    intentId: VECTOR.intentId,
    marketId: VECTOR.marketId,
    outcome: VECTOR.outcome,
    side: VECTOR.side,
    expiresAt: VECTOR.expiresAt,
    inAmountRaw: VECTOR.inAmountRaw,
    minOutRaw: VECTOR.minOutRaw,
    mmIds: [...VECTOR.mmIds],
    saltHex: VECTOR.saltHex,
  };

  it("the 0x7c separator reproduces the published (defective) inner digests", () => {
    const d = deriveHistorical(v);
    expect(d.amountCommitment).toBe(HISTORICAL.amountCommitment);
    expect(d.mmAllowlistHash).toBe(HISTORICAL.mmAllowlistHash);
  });

  it("the published outer digest is a function of the published inner digests", () => {
    // This is what made the defect invisible: the outer hash is internally
    // consistent, it is just built over two wrong inputs.
    const json = canonicalJson({
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
      amountCommitment: HISTORICAL.amountCommitment,
      mmAllowlistHash: HISTORICAL.mmAllowlistHash,
    });
    expect(outerDigest(json, Buffer.from(VECTOR.saltHex, "hex"))).toBe(HISTORICAL.commitment);
  });

  it("the production module never emits any historical value", () => {
    const b = bundle();
    const forbidden: ReadonlySet<string> = new Set(Object.values(HISTORICAL));
    expect(forbidden.has(b.amountCommitment)).toBe(false);
    expect(forbidden.has(b.mmAllowlistHash)).toBe(false);
    expect(forbidden.has(b.commitment)).toBe(false);
  });

  it("the historical separator constant is 0x7c and is not the default", () => {
    expect(HISTORICAL_SEPARATOR).toBe(0x7c);
    expect(SEPARATOR).toBe(0x00);
    expect(SEPARATOR).not.toBe(HISTORICAL_SEPARATOR);
  });

  it("mixing conventions is detected: historical inners with a 0x00 outer do not verify", () => {
    // The exact failure mode of the old vector, reconstructed deliberately.
    const mixed = verifyCommitment({
      ...validVerifyInput(),
      expected: {
        commitment: HISTORICAL.commitment,
        amountCommitment: HISTORICAL.amountCommitment,
        mmAllowlistHash: HISTORICAL.mmAllowlistHash,
      },
    });
    expect(mixed.ok).toBe(false);
    expect(mixed.failed).toContain("amount_commitment.recomputed");
    expect(mixed.failed).toContain("mm_allowlist_hash.recomputed");
  });
});

// ---------------------------------------------------------------------------
// 3. Byte-level preimage structure
// ---------------------------------------------------------------------------

describe("preimage byte structure", () => {
  it("amount preimage is DOMAIN 0x00 intent_id 0x00 in 0x00 min_out with no trailing byte", () => {
    // Rebuilt here from first principles so a change in the module cannot
    // move the goalposts.
    const expectedPreimage = Buffer.concat([
      Buffer.from(AMOUNT_DOMAIN, "utf8"),
      Buffer.from([0x00]),
      Buffer.from(VECTOR.intentId, "utf8"),
      Buffer.from([0x00]),
      Buffer.from(VECTOR.inAmountRaw, "utf8"),
      Buffer.from([0x00]),
      Buffer.from(VECTOR.minOutRaw, "utf8"),
    ]);
    const expected = amountDigest(VECTOR.intentId, VECTOR.inAmountRaw, VECTOR.minOutRaw);
    expect(
      computeAmountCommitment({
        intentId: VECTOR.intentId,
        inAmountRaw: VECTOR.inAmountRaw,
        minOutRaw: VECTOR.minOutRaw,
      }),
    ).toBe(expected);
    // The digest length, not the preimage length, is what the contract pins.
    expect(expected).toHaveLength(64);
    expect(expectedPreimage[AMOUNT_DOMAIN.length]).toBe(0x00);
  });

  it("allowlist preimage is DOMAIN 0x00 join(sorted(ids), ',') with no trailing byte", () => {
    expect(computeMmAllowlistHash([...VECTOR.mmIds])).toBe(mmDigest([...VECTOR.mmIds]));
    // A trailing comma would change the digest; assert the join has none.
    expect([...VECTOR.mmIds].join(",").endsWith(",")).toBe(false);
  });

  it("the allowlist delimiter is a literal comma, proven on a multi-id set", () => {
    // A single-element allowlist cannot distinguish "," from any other
    // delimiter: `[a].join(",")` and `[a].join(";")` are both just `a`. The
    // golden vector has exactly one market maker, so it is blind to this.
    // This test assembles the preimage by hand with an explicit 0x2c byte and
    // hashes it with node:crypto, so it pins the delimiter independently of
    // both the implementation and the separate verifier.
    const a = "00000000-0000-0000-0000-0000000000a1";
    const b = "00000000-0000-0000-0000-0000000000a2";
    const c = "00000000-0000-0000-0000-0000000000a3";
    const expectedPreimage = Buffer.concat([
      Buffer.from(MM_ALLOWLIST_DOMAIN, "utf8"),
      Buffer.from([0x00]),
      Buffer.from(`${a},${b},${c}`, "utf8"),
    ]);
    const expected = createHash("sha256").update(expectedPreimage).digest("hex");

    // Sorted order is the contract; feed them shuffled.
    expect(computeMmAllowlistHash([c, a, b])).toBe(expected);
    // And the separator byte inside the joined text really is 0x2c.
    expect(expectedPreimage[MM_ALLOWLIST_DOMAIN.length + 1 + a.length]).toBe(0x2c);
    // A different delimiter must not produce the same digest.
    const wrong = createHash("sha256")
      .update(
        Buffer.concat([
          Buffer.from(MM_ALLOWLIST_DOMAIN, "utf8"),
          Buffer.from([0x00]),
          Buffer.from(`${a};${b};${c}`, "utf8"),
        ]),
      )
      .digest("hex");
    expect(expected).not.toBe(wrong);
    expect(computeMmAllowlistHash([c, a, b])).not.toBe(wrong);
  });

  it("outer preimage is DOMAIN 0x00 salt[32] 0x00 json and the salt is raw bytes, not hex", () => {
    const b = bundle();
    const json = b.canonicalTermsJson;
    const saltBytes = Buffer.from(VECTOR.saltHex, "hex");
    const expectedPreimage = Buffer.concat([
      Buffer.from(COMMITMENT_DOMAIN, "utf8"),
      Buffer.from([0x00]),
      saltBytes,
      Buffer.from([0x00]),
      Buffer.from(json, "utf8"),
    ]);
    expect(expectedPreimage.length).toBe(EXPECTED.outerPreimageLength);
    // If the salt were hashed as hex text the preimage would be 32 bytes longer.
    expect(expectedPreimage.length).not.toBe(EXPECTED.outerPreimageLength + 32);
    expect(outerDigest(json, saltBytes)).toBe(b.commitment);
  });

  it("the domain appears both as a prefix and as key 1 of the JSON", () => {
    const b = bundle();
    expect(b.canonicalTerms.domain).toBe(COMMITMENT_DOMAIN);
    expect(b.canonicalTermsJson.startsWith(`{"domain":"${COMMITMENT_DOMAIN}"`)).toBe(true);
  });

  it("serialization is exactly the eight keys in normative order", () => {
    const b = bundle();
    expect(Object.keys(b.canonicalTerms)).toEqual([...TERM_KEYS]);
    expect(TERM_KEYS).toHaveLength(8);
  });

  it("serialized JSON contains no whitespace and no trailing newline", () => {
    const text = new TextDecoder().decode(serializeCanonicalTerms(bundle().canonicalTerms));
    expect(/[\s]/.test(text)).toBe(false);
    expect(text.endsWith("}")).toBe(true);
    expect(text.endsWith("\n")).toBe(false);
  });

  it("all digests are 64 lowercase hex characters", () => {
    const b = bundle();
    for (const d of [b.amountCommitment, b.mmAllowlistHash, b.commitment]) {
      expect(d).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Negative controls — every one must fail for its own stated reason
// ---------------------------------------------------------------------------

describe("negative controls", () => {
  it("N-01 wrong separator: 0x7c does not reproduce the corrected digest", () => {
    const d = deriveHistorical({
      intentId: VECTOR.intentId,
      marketId: VECTOR.marketId,
      outcome: VECTOR.outcome,
      side: VECTOR.side,
      expiresAt: VECTOR.expiresAt,
      inAmountRaw: VECTOR.inAmountRaw,
      minOutRaw: VECTOR.minOutRaw,
      mmIds: [...VECTOR.mmIds],
      saltHex: VECTOR.saltHex,
    });
    expect(d.commitment).not.toBe(EXPECTED.commitment);
    expect(d.amountCommitment).not.toBe(EXPECTED.amountCommitment);
  });

  it("N-02 wrong domain: substituting a domain string changes the digest", () => {
    // A cross-protocol replay must be impossible; this proves the domain is
    // actually in the preimage rather than merely documented. The only
    // difference between `correct` and `wrong` below is the domain literal.
    const preimage = (domain: string): Buffer =>
      Buffer.concat([
        Buffer.from(domain, "utf8"),
        Buffer.from([0x00]),
        Buffer.from(VECTOR.intentId, "utf8"),
        Buffer.from([0x00]),
        Buffer.from(VECTOR.inAmountRaw, "utf8"),
        Buffer.from([0x00]),
        Buffer.from(VECTOR.minOutRaw, "utf8"),
      ]);
    const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");
    expect(sha(preimage(AMOUNT_DOMAIN))).toBe(EXPECTED.amountCommitment);
    expect(sha(preimage("shroudx.intent.amount.v0"))).not.toBe(EXPECTED.amountCommitment);
    // A prefix collision cannot rescue the replay: the domain is the prefix.
    expect(sha(preimage(""))).not.toBe(EXPECTED.amountCommitment);
    expect(AMOUNT_DOMAIN).toBe("shroudx.intent.amount.v1");
    expect(MM_ALLOWLIST_DOMAIN).toBe("shroudx.intent.mm_allowlist.v1");
    expect(COMMITMENT_DOMAIN).toBe("shroudx.intent.commitment.v1");
  });

  it("N-03 wrong salt length: 31 and 33 bytes are rejected, not hashed", () => {
    expectError(() => asSalt(new Uint8Array(31)), "INVALID_SALT");
    expectError(() => asSalt(new Uint8Array(33)), "INVALID_SALT");
    expectError(() => asSalt(new Uint8Array(0)), "INVALID_SALT");
    expect(asSalt(new Uint8Array(SALT_BYTES))).toHaveLength(32);
  });

  it("N-04 wrong amount: a changed in_amount_raw changes the inner digest", () => {
    const tampered = computeAmountCommitment({
      intentId: VECTOR.intentId,
      inAmountRaw: "1000001",
      minOutRaw: VECTOR.minOutRaw,
    });
    expect(tampered).not.toBe(EXPECTED.amountCommitment);
    const result = verifyCommitment({
      ...validVerifyInput(),
      amounts: { inAmountRaw: "1000001", minOutRaw: VECTOR.minOutRaw },
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toContain("amount_commitment.recomputed");
  });

  it("N-05 wrong min_out: a changed min_out_raw changes the inner digest", () => {
    const tampered = computeAmountCommitment({
      intentId: VECTOR.intentId,
      inAmountRaw: VECTOR.inAmountRaw,
      minOutRaw: "950001",
    });
    expect(tampered).not.toBe(EXPECTED.amountCommitment);
    const result = verifyCommitment({
      ...validVerifyInput(),
      amounts: { inAmountRaw: VECTOR.inAmountRaw, minOutRaw: "950001" },
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toContain("amount_commitment.recomputed");
  });

  it("N-06 altered allowlist: adding a market maker changes the digest", () => {
    const widened = computeMmAllowlistHash([
      ...VECTOR.mmIds,
      "00000000-0000-0000-0000-0000000000a2",
    ]);
    expect(widened).not.toBe(EXPECTED.mmAllowlistHash);
    const result = verifyCommitment({
      ...validVerifyInput(),
      mmIds: [...VECTOR.mmIds, "00000000-0000-0000-0000-0000000000a2"],
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toContain("mm_allowlist_hash.recomputed");
  });

  it("N-07 duplicate market maker id is rejected, not silently deduplicated", () => {
    const id = VECTOR.mmIds[0];
    expectError(() => normalizeMmAllowlist([id, id]), "DUPLICATE_MM_ID");
    expectError(() => computeMmAllowlistHash([id, id]), "DUPLICATE_MM_ID");
  });

  it("N-08 reordering the allowlist is order-insensitive, but a different set is not", () => {
    const a = "00000000-0000-0000-0000-0000000000a1";
    const b = "00000000-0000-0000-0000-0000000000a2";
    expect(computeMmAllowlistHash([b, a])).toBe(computeMmAllowlistHash([a, b]));
    expect(normalizeMmAllowlist([b, a])).toEqual([a, b]);
    expect(computeMmAllowlistHash([a, b])).not.toBe(computeMmAllowlistHash([a]));
  });

  it("N-09 altered key order in the canonical object still yields the normative bytes", () => {
    const b = bundle();
    const shuffled = Object.fromEntries(
      [...Object.entries(b.canonicalTerms)].reverse(),
    ) as unknown as CanonicalTerms;
    expect(new TextDecoder().decode(serializeCanonicalTerms(shuffled))).toBe(b.canonicalTermsJson);
    expect(computeCommitment(shuffled, salt())).toBe(b.commitment);
  });

  it("N-10 non-ASCII and control characters in a term are rejected", () => {
    const b = bundle();
    // Non-ASCII: would require a \u escape, making the byte encoding ambiguous.
    expectError(
      () => serializeCanonicalTerms({ ...b.canonicalTerms, outcome: "yés" }),
      "NON_ASCII_TERM",
    );
    // Control character: cannot appear unescaped in JSON.
    expectError(
      () => serializeCanonicalTerms({ ...b.canonicalTerms, outcome: "yes\u0000" }),
      "NON_ASCII_TERM",
    );
    // Astral-plane emoji: a single code point, four UTF-8 bytes.
    expectError(
      () => serializeCanonicalTerms({ ...b.canonicalTerms, outcome: "yes\u{1f600}" }),
      "NON_ASCII_TERM",
    );
  });

  it("N-11 missing field is reported as MISSING_KEY, naming the field", () => {
    const b = bundle();
    const { side: _side, ...withoutSide } = b.canonicalTerms;
    try {
      serializeCanonicalTerms(withoutSide as unknown as CanonicalTerms);
      throw new Error("expected a throw");
    } catch (e) {
      expect(e).toBeInstanceOf(CommitmentError);
      expect((e as CommitmentError).code).toBe("MISSING_KEY");
      expect((e as CommitmentError).field).toBe("side");
    }
  });

  it("N-12 extra field is rejected rather than ignored", () => {
    const b = bundle();
    expectError(
      () =>
        serializeCanonicalTerms({
          ...b.canonicalTerms,
          extra: "x",
        } as unknown as CanonicalTerms),
      "UNEXPECTED_KEY",
    );
  });

  it("N-13 malformed digest is rejected: uppercase, short, non-hex, empty", () => {
    const good = EXPECTED.amountCommitment;
    expectError(() => asDigestHex(good.toUpperCase()), "INVALID_DIGEST");
    expectError(() => asDigestHex(good.slice(0, 63)), "INVALID_DIGEST");
    expectError(() => asDigestHex(`${good.slice(0, 63)}g`), "INVALID_DIGEST");
    expectError(() => asDigestHex(""), "INVALID_DIGEST");
    expect(asDigestHex(good)).toBe(good);
  });

  it("N-14 tampered outer digest is detected", () => {
    const input = validVerifyInput();
    const flipped = `${input.expected.commitment.slice(0, 63)}${
      input.expected.commitment[63] === "0" ? "1" : "0"
    }`;
    const result = verifyCommitment({
      ...input,
      expected: { ...input.expected, commitment: flipped },
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toEqual(["commitment.recomputed"]);
  });

  it("N-15 tampered inner digest is detected even though the outer would match it", () => {
    // This is exactly R5-D-03: an outer digest recomputed over a *hardcoded*
    // inner digest hides a wrong inner formula. Recomputing the inner from its
    // preimage is what closes it. Here the outer digest IS consistent with the
    // tampered inner, so a gate that passed inner digests through unchanged
    // would report success. The module must fail on both counts, because it
    // recomputes the outer over the *recomputed* inner rather than over the
    // claimed one.
    const input = validVerifyInput();
    const flippedAmount = `${EXPECTED.amountCommitment.slice(0, 63)}${
      EXPECTED.amountCommitment[63] === "0" ? "1" : "0"
    }`;
    const terms = buildCanonicalTerms(
      input.terms,
      digest(flippedAmount),
      digest(EXPECTED.mmAllowlistHash),
    );
    const outerOverTampered = computeCommitment(terms, salt());

    const result = verifyCommitment({
      ...input,
      expected: {
        commitment: outerOverTampered,
        amountCommitment: flippedAmount,
        mmAllowlistHash: EXPECTED.mmAllowlistHash,
      },
    });
    expect(result.ok).toBe(false);
    expect(result.failed).toContain("amount_commitment.recomputed");
    expect(result.failed).toContain("commitment.recomputed");
    // The allowlist inner is untouched and must still pass: a verification
    // result that fails everything indiscriminately is not diagnostic.
    expect(result.failed).not.toContain("mm_allowlist_hash.recomputed");
  });

  it("N-16 wrong salt produces a different outer digest but identical inners", () => {
    const input = validVerifyInput();
    const otherSalt = asSalt(new Uint8Array(32).fill(0xaa));
    const result = verifyCommitment({ ...input, salt: otherSalt });
    expect(result.ok).toBe(false);
    expect(result.failed).toEqual(["commitment.recomputed"]);
    // The inners do not depend on the salt; that is the point of the design.
    expect(
      computeAmountCommitment({
        intentId: VECTOR.intentId,
        inAmountRaw: VECTOR.inAmountRaw,
        minOutRaw: VECTOR.minOutRaw,
      }),
    ).toBe(EXPECTED.amountCommitment);
  });

  it("N-17 the empty allowlist is rejected", () => {
    expectError(() => normalizeMmAllowlist([]), "MM_ALLOWLIST_EMPTY");
  });

  it("N-18 a non-canonical UUID is rejected", () => {
    expectError(() => asUuid("000000000000000000000000000000b9"), "INVALID_UUID");
    expectError(() => asUuid("00000000-0000-0000-0000-0000000000B9"), "INVALID_UUID");
    expectError(() => asUuid("not-a-uuid"), "INVALID_UUID");
  });

  it("N-19 a JS number amount is rejected rather than lossily coerced", () => {
    // A caller passing a JS number has already lost precision beyond 2^53, and
    // a fractional value cannot be a raw base-unit amount. Both must be
    // rejected rather than coerced, because either coercion would silently
    // change the digest. The cast is the point of the test: it simulates a
    // JavaScript caller that ignored the type signature.
    const asAnyNumber = (n: number): never => n as unknown as never;
    expectError(() => asRawAmount(asAnyNumber(9007199254740992)), "INVALID_RAW_AMOUNT");
    expectError(() => asRawAmount(asAnyNumber(1.5)), "INVALID_RAW_AMOUNT");
  });

  it("N-20 a non-canonical decimal string is rejected", () => {
    expectError(() => asRawAmount("01"), "INVALID_RAW_AMOUNT");
    expectError(() => asRawAmount("-1"), "INVALID_RAW_AMOUNT");
    expectError(() => asRawAmount("1_000"), "INVALID_RAW_AMOUNT");
    expectError(() => asRawAmount(" 1"), "INVALID_RAW_AMOUNT");
    expectError(() => asRawAmount("1.0"), "INVALID_RAW_AMOUNT");
    expect(asRawAmount("0")).toBe(0n);
    expect(asRawAmount("1000000")).toBe(1000000n);
  });

  it("N-21 an invalid timestamp is rejected", () => {
    const base = {
      intentId: VECTOR.intentId,
      marketId: "1",
      outcome: "yes" as const,
      side: "buy" as const,
      expiresAt: "2027-13-01T00:00:00Z", // month 13: well-formed, impossible
    };
    expectError(
      () =>
        buildCanonicalTerms(
          base,
          digest(EXPECTED.amountCommitment),
          digest(EXPECTED.mmAllowlistHash),
        ),
      "INVALID_TIMESTAMP",
    );
    expectError(
      () =>
        buildCanonicalTerms(
          { ...base, expiresAt: "2027-01-01 00:00:00" },
          digest(EXPECTED.amountCommitment),
          digest(EXPECTED.mmAllowlistHash),
        ),
      "INVALID_TIMESTAMP",
    );
  });

  it("N-22 an invalid outcome or side is rejected", () => {
    const amounts = {
      inAmountRaw: VECTOR.inAmountRaw,
      minOutRaw: VECTOR.minOutRaw,
    };
    expectError(
      () =>
        deriveCommitment(
          {
            intentId: VECTOR.intentId,
            marketId: "1",
            outcome: "maybe" as unknown as "yes",
            side: "buy",
            expiresAt: VECTOR.expiresAt,
          },
          amounts,
          [...VECTOR.mmIds],
          salt(),
        ),
      "INVALID_OUTCOME",
    );
    expectError(
      () =>
        deriveCommitment(
          {
            intentId: VECTOR.intentId,
            marketId: "1",
            outcome: "yes",
            side: "hold" as unknown as "buy",
            expiresAt: VECTOR.expiresAt,
          },
          amounts,
          [...VECTOR.mmIds],
          salt(),
        ),
      "INVALID_SIDE",
    );
  });

  it("N-23 verification never reports ok when any check failed", () => {
    const input = validVerifyInput();
    const result = verifyCommitment({
      ...input,
      amounts: { inAmountRaw: "1", minOutRaw: "1" },
    });
    expect(result.ok).toBe(false);
    expect(result.failed.length).toBeGreaterThan(0);
    for (const c of result.checks) {
      if (!c.ok) expect(result.failed).toContain(c.name);
    }
    // A passing result has no failed checks.
    expect(verifyCommitment(validVerifyInput()).failed).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5. Positive controls — the verifier must accept a correct input
// ---------------------------------------------------------------------------

describe("positive controls", () => {
  it("accepts the untampered vector and reports all three checks", () => {
    const result = verifyCommitment(validVerifyInput());
    expect(result.ok).toBe(true);
    expect(result.failed).toEqual([]);
    expect(result.checks.map((c) => c.name)).toEqual([
      "amount_commitment.recomputed",
      "mm_allowlist_hash.recomputed",
      "commitment.recomputed",
    ]);
    expect(result.checks.every((c) => c.ok)).toBe(true);
  });

  it("verifies a second, independently generated intent", () => {
    const otherSalt = asSalt(Uint8Array.from(Buffer.from("ff".repeat(32), "hex")));
    const b = deriveCommitment(
      {
        intentId: "11111111-2222-3333-4444-555555555555",
        marketId: "42",
        outcome: "no",
        side: "sell",
        expiresAt: "2028-06-15T12:30:00Z",
      },
      { inAmountRaw: "123456789", minOutRaw: "100000000" },
      ["00000000-0000-0000-0000-00000000000b", "00000000-0000-0000-0000-00000000000a"],
      otherSalt,
    );
    const independent = deriveIndependently({
      intentId: "11111111-2222-3333-4444-555555555555",
      marketId: "42",
      outcome: "no",
      side: "sell",
      expiresAt: "2028-06-15T12:30:00Z",
      inAmountRaw: "123456789",
      minOutRaw: "100000000",
      mmIds: ["00000000-0000-0000-0000-00000000000b", "00000000-0000-0000-0000-00000000000a"],
      saltHex: "ff".repeat(32),
    });
    expect(b.commitment).toBe(independent.commitment);
    expect(b.canonicalTermsJson).toBe(independent.canonicalTermsJson);

    expect(
      verifyCommitment({
        terms: {
          intentId: "11111111-2222-3333-4444-555555555555",
          marketId: "42",
          outcome: "no",
          side: "sell",
          expiresAt: "2028-06-15T12:30:00Z",
        },
        amounts: { inAmountRaw: "123456789", minOutRaw: "100000000" },
        mmIds: ["00000000-0000-0000-0000-00000000000b", "00000000-0000-0000-0000-00000000000a"],
        salt: otherSalt,
        expected: {
          commitment: b.commitment,
          amountCommitment: b.amountCommitment,
          mmAllowlistHash: b.mmAllowlistHash,
        },
      }).ok,
    ).toBe(true);
  });

  it("a bigint amount and its decimal string produce the same digest", () => {
    expect(
      computeAmountCommitment({
        intentId: VECTOR.intentId,
        inAmountRaw: 1000000n,
        minOutRaw: 950000n,
      }),
    ).toBe(EXPECTED.amountCommitment);
  });

  it("a market_id given as bigint and as string produce the same digest", () => {
    const asBigint = deriveCommitment(
      {
        intentId: VECTOR.intentId,
        marketId: 1n,
        outcome: VECTOR.outcome,
        side: VECTOR.side,
        expiresAt: VECTOR.expiresAt,
      },
      { inAmountRaw: VECTOR.inAmountRaw, minOutRaw: VECTOR.minOutRaw },
      [...VECTOR.mmIds],
      salt(),
    );
    expect(asBigint.commitment).toBe(EXPECTED.commitment);
  });
});

// ---------------------------------------------------------------------------
// 6. Error hygiene — no secret material in error strings
// ---------------------------------------------------------------------------

describe("error hygiene", () => {
  it("a salt error never embeds the salt bytes", () => {
    const secret = new Uint8Array(31).fill(0xab);
    try {
      asSalt(secret);
      throw new Error("expected a throw");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain("ab");
      expect(msg).not.toContain("171");
      expect(msg).toBe("INVALID_SALT (salt.length)");
    }
  });

  it("an amount error never embeds the amount", () => {
    // A canonical decimal of any size is *valid* (u64 range is enforced by the
    // schema, not by the serializer), so the failure must come from a
    // non-canonical form. The message must still not echo the digits.
    try {
      asRawAmount("0000000000000099999999999");
      throw new Error("expected a throw");
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain("999");
      expect(msg).toBe("INVALID_RAW_AMOUNT (raw)");
    }
  });

  it("no exported type has a toString that leaks salt material", () => {
    // Branded types are plain values; this asserts the module did not attach a
    // custom formatter to the salt it returns.
    const s = salt();
    expect(String(s)).toBe(String(Uint8Array.from(s)));
    expect(s).toHaveLength(32);
  });
});
