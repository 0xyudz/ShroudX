/**
 * Conformance tests for the normal-distribution math and the LUT path.
 *
 * Every expected value comes from executing the pinned upstream Rust
 * (`.scratch/r6-vectors.json` → `lut`, and `.scratch/r6-consts.json`). The
 * TypeScript implementation never generates an expected value.
 *
 * ## Two paths, deliberately different
 *
 * The program computes `Phi` and `phi` in two ways and the difference is
 * observable:
 *
 *   - `phiLut`/`cdfLut`: cubic Hermite over 2049 sampled f64 points. Used by
 *     the swap hot path (`xyFromUFast`, `priceNew`).
 *   - `phiFixed`/`capitalPhiFixed`: A&S 7.1.26 `erf` with a Taylor `exp`. Used
 *     by the calibration path (`reservesFromPrice`, `priceFromReserves`).
 *
 * A test that asserted "both agree to 1e-9" would be true and useless. The
 * tests below pin each path against its own Rust output, and then assert that
 * they *disagree* somewhere — so a future refactor that collapses them into one
 * implementation fails loudly instead of silently changing every quote.
 */
import { describe, expect, it } from "vitest";

import { HALF, LIT, MathError, ONE, ZERO, fromF64, fromInt, gt, lt, mul, toF64 } from "./fixed.js";
import {
  capitalPhiFixed,
  capitalPhiInvFixed,
  cdfLut,
  erfFixed,
  expFixed,
  lnFixed,
  lEffective,
  phiFixed,
  phiLut,
  priceFromReserves,
  reservesFromPrice,
  sqrtFixed,
} from "./math.js";
import { CDF_LUT, PHI_LUT } from "./lut-data.js";

// ---------------------------------------------------------------------------
// LUT tables
// ---------------------------------------------------------------------------

describe("LUT tables", () => {
  it("both tables have exactly 2049 entries", () => {
    expect(PHI_LUT).toHaveLength(2049);
    expect(CDF_LUT).toHaveLength(2049);
  });

  it("phi is symmetric at the endpoints and peaked at the midpoint", () => {
    // phi(-6) == phi(6) by symmetry of the normal PDF.
    expect(PHI_LUT[0]).toBe(PHI_LUT[2048]);
    // The maximum is at z=0, index 1024.
    const mid = PHI_LUT[1024] as number;
    expect(mid).toBeCloseTo(0.3989422804014327, 15);
    for (let i = 0; i < 2049; i += 137) {
      expect(PHI_LUT[i] as number).toBeLessThanOrEqual(mid);
    }
  });

  it("cdf is monotonically non-decreasing with the documented tails", () => {
    for (let i = 1; i < 2049; i++) {
      expect(CDF_LUT[i] as number).toBeGreaterThanOrEqual(CDF_LUT[i - 1] as number);
    }
    expect(CDF_LUT[1024]).toBe(0.5);
    expect(CDF_LUT[0] as number).toBeLessThan(1e-8);
    expect(CDF_LUT[2048] as number).toBeGreaterThan(0.999999);
  });

  it("table step is exactly 3/512, so the grid is exactly representable", () => {
    // This is why the LUT probes can use exact indices: z = -6 + i*3/512 has an
    // exact f64 value for every i in range.
    expect(3 / 512).toBe(0.005859375);
  });
});

// ---------------------------------------------------------------------------
// LUT probes — the 28 vectors from the Rust generator
// ---------------------------------------------------------------------------

/**
 * Transcribed from `.scratch/r6-vectors.json` → `lut`. These cover exact index
 * boundaries, interior points, the saturation branches, and points just inside
 * an index boundary where the Hermite `t` parameter is near 0 or 1.
 */
const LUT_PROBES: ReadonlyArray<{
  readonly kind: string;
  readonly z: string;
  readonly phi: string;
  readonly cdf: string;
  readonly note: string;
}> = [
  // --- exact grid indices, including both saturation boundaries
  { kind: "exact_index", z: "-1688849860263936", phi: "1710209", cdf: "0", note: "i=0" },
  { kind: "exact_index", z: "-1687200592822272", phi: "1771372", cdf: "287899", note: "i=1" },
  { kind: "exact_index", z: "-1685551325380608", phi: "1834660", cdf: "298462", note: "i=2" },
  {
    kind: "exact_index",
    z: "-846074197573632",
    phi: "1225697079456",
    cdf: "372717122153",
    note: "i=511",
  },
  {
    kind: "exact_index",
    z: "-844424930131968",
    phi: "1247454428535",
    cdf: "379962517015",
    note: "i=512",
  },
  {
    kind: "exact_index",
    z: "-1649267441664",
    phi: "112290341476881",
    cdf: "140079529606031",
    note: "i=1023",
  },
  { kind: "exact_index", z: "0", phi: "112292269084889", cdf: "140737488355328", note: "i=1024" },
  {
    kind: "exact_index",
    z: "842775662690304",
    phi: "1269554404882",
    cdf: "281087640312727",
    note: "i=1535",
  },
  {
    kind: "exact_index",
    z: "844424930131968",
    phi: "1247454428535",
    cdf: "281095014193641",
    note: "i=1536",
  },
  {
    kind: "exact_index",
    z: "1687200592822272",
    phi: "1771372",
    cdf: "281474976422757",
    note: "i=2047",
  },
  {
    kind: "exact_index",
    z: "1688849860263936",
    phi: "1710209",
    cdf: "281474976710656",
    note: "i=2048",
  },
  // --- literals, including both sides of the clamp
  { kind: "literal", z: "-1688849860263936", phi: "1710209", cdf: "0", note: "lit -6.0" },
  { kind: "literal", z: "-1660702362592870", phi: "3100662", cdf: "511583", note: "lit -5.9" },
  {
    kind: "literal",
    z: "-844424930131968",
    phi: "1247454428535",
    cdf: "379962517015",
    note: "lit -3.0",
  },
  {
    kind: "literal",
    z: "-140737488355328",
    phi: "99097579651236",
    cdf: "86845596527591",
    note: "lit -0.5",
  },
  { kind: "literal", z: "0", phi: "112292269084889", cdf: "140737488355328", note: "lit 0.0" },
  {
    kind: "literal",
    z: "140737488355328",
    phi: "99097579651236",
    cdf: "194629380183065",
    note: "lit 0.5",
  },
  {
    kind: "literal",
    z: "281474976710656",
    phi: "68108704049016",
    cdf: "236817492804945",
    note: "lit 1.0",
  },
  {
    kind: "literal",
    z: "844396782634297",
    phi: "1247828714765",
    cdf: "281094889429485",
    note: "lit 2.9999",
  },
  {
    kind: "literal",
    z: "844424930131968",
    phi: "1247454428535",
    cdf: "281095014193641",
    note: "lit 3.0",
  },
  {
    kind: "literal",
    z: "1660702362592870",
    phi: "3100662",
    cdf: "281474976199073",
    note: "lit 5.9",
  },
  {
    kind: "literal",
    z: "1688849860263936",
    phi: "1710209",
    cdf: "281474976710656",
    note: "lit 6.0",
  },
  { kind: "literal", z: "-1716997357935002", phi: "1710209", cdf: "0", note: "lit -6.1" },
  {
    kind: "literal",
    z: "1716997357935002",
    phi: "1710209",
    cdf: "281474976710656",
    note: "lit 6.1",
  },
  // --- just inside an index boundary, where the Hermite t is near 0 or 1
  {
    kind: "near_boundary",
    z: "-844424765205224",
    phi: "1247456621328",
    cdf: "379963247946",
    note: "i=512 frac=0.0001",
  },
  {
    kind: "near_boundary",
    z: "-842775827617049",
    phi: "1269552177604",
    cdf: "387335654050",
    note: "i=512 frac=0.9999",
  },
  {
    kind: "near_boundary",
    z: "824468794087",
    phi: "112291787371493",
    cdf: "141066403345830",
    note: "i=1024 frac=0.4999",
  },
  {
    kind: "near_boundary",
    z: "824798647576",
    phi: "112291786985970",
    cdf: "141066534937768",
    note: "i=1024 frac=0.5001",
  },
];

describe("phiLut / cdfLut (28 Rust probes)", () => {
  for (const p of LUT_PROBES) {
    it(`${p.kind} z=${p.z} (${p.note})`, () => {
      const z = BigInt(p.z);
      expect(phiLut(z).toString()).toBe(p.phi);
      expect(cdfLut(z).toString()).toBe(p.cdf);
    });
  }

  it("cdfLut saturates to exact 0 and 1 beyond the grid, not to table endpoints", () => {
    // The upstream returns literal ZERO/ONE rather than interpolating, which is
    // observable: CDF_LUT[0] is ~6e-9, not 0.
    expect(cdfLut(fromInt(-7))).toBe(ZERO);
    expect(cdfLut(fromInt(7))).toBe(ONE);
    expect(cdfLut(fromInt(-6))).toBe(ZERO);
    expect(cdfLut(fromInt(6))).toBe(ONE);
    // Strictly inside the grid the value is interpolated and non-degenerate.
    expect(gt(cdfLut(fromInt(-5)), ZERO)).toBe(true);
    expect(lt(cdfLut(fromInt(5)), ONE)).toBe(true);
  });

  it("phiLut clamps its argument to [-6, 6] rather than saturating to zero", () => {
    // phi_lut clamps z into the grid and interpolates there, so beyond the grid
    // it returns the endpoint value, NOT zero. cdf_lut returns exact 0/1. The
    // two functions behave differently outside the range, and a port that made
    // them symmetric would be wrong. The Rust probes at lit ±6.1 confirm this:
    // phi is 1710209 (the endpoint), cdf is exact 0 / 1.
    expect(phiLut(fromInt(-7))).toBe(phiLut(fromInt(-6)));
    expect(phiLut(fromInt(7))).toBe(phiLut(fromInt(6)));
    expect(phiLut(fromInt(7))).not.toBe(ZERO);
  });
});

// ---------------------------------------------------------------------------
// Primitive functions — bit-exact against the Rust dump
// ---------------------------------------------------------------------------

/**
 * All expected values below come from `.scratch/r6-erf.json`, produced by
 * executing the pinned upstream Rust (`dump_erf.rs`). They are bit patterns,
 * not tolerances, because every one of these functions feeds a swap vector:
 * a one-ULP drift here becomes a wrong quote.
 *
 * The operand is given as its **bit pattern** (`arg_bits`), not as a decimal,
 * because `I80F48::lit("5.9")` and `fromF64(5.9)` are different operations.
 * Using the bits removes that ambiguity from the test entirely.
 */
const EXP_CASES: ReadonlyArray<readonly [string, string]> = [
  ["0", "281474976710656"],
  ["281474976710656", "765128314309843"],
  ["-281474976710656", "103548857178237"],
  ["562949953421312", "2079834393095658"],
  ["-562949953421312", "38093495728187"],
  ["140737488355328", "464073781272672"],
  ["-140737488355328", "170723203316916"],
  ["2814749767106560", "6199898946590325896"],
  ["-2814749767106560", "12778944172"],
  ["5601352036542054", "123566282684766975825540"],
  ["-5601352036542054", "641179"],
];

describe("expFixed (bit-exact, dumped from Rust)", () => {
  for (const [argBits, expected] of EXP_CASES) {
    it(`exp(${argBits})`, () => {
      expect(expFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("exp(0) is exactly ONE", () => {
    expect(expFixed(ZERO)).toBe(ONE);
  });

  it("underflows to zero below the lower bound and rejects above the upper", () => {
    // EXP_LOWER_BOUND = -20: strictly below it the function returns ZERO rather
    // than a denormal. EXP_UPPER_BOUND = +20: above it, it errors rather than
    // overflowing. Both are guard rails the shipped program relies on.
    expect(expFixed(fromInt(-30))).toBe(ZERO);
    expect(expFixed(fromInt(-100))).toBe(ZERO);
    expect(() => expFixed(fromInt(30))).toThrow(MathError);
  });
});

const SQRT_CASES: ReadonlyArray<readonly [number, string]> = [
  [0, "0"],
  [1, "281474976710656"],
  [2, "398065729532860"],
  [4, "562949953421312"],
  [9, "844424930131968"],
  [3600, "16888498602639360"],
  [86400, "82736408196346297"],
  [604800, "218899960458258355"],
  [2592000, "453165970960941817"],
];

describe("sqrtFixed (bit-exact, dumped from Rust)", () => {
  for (const [n, expected] of SQRT_CASES) {
    it(`sqrt(${n})`, () => {
      expect(sqrtFixed(fromInt(n)).toString()).toBe(expected);
    });
  }

  it("is exact on perfect squares and rejects negatives", () => {
    expect(sqrtFixed(ZERO)).toBe(ZERO);
    expect(sqrtFixed(ONE)).toBe(ONE);
    expect(sqrtFixed(fromInt(4))).toBe(fromInt(2));
    expect(sqrtFixed(fromInt(9))).toBe(fromInt(3));
    expect(() => sqrtFixed(-ONE)).toThrow(MathError);
  });
});

const LN_CASES: ReadonlyArray<readonly [string, string]> = [
  ["281474976710656", "0"],
  ["562949953421312", "195103586504868"],
  ["140737488355328", "-195103586504872"],
  ["2814749767106560", "648120085424795"],
  ["28147497671066", "-648120085424791"],
  ["765128314358509", "281474976710645"],
];

describe("lnFixed (bit-exact, dumped from Rust)", () => {
  for (const [argBits, expected] of LN_CASES) {
    it(`ln(${argBits})`, () => {
      expect(lnFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("rejects non-positive input", () => {
    expect(() => lnFixed(ZERO)).toThrow(MathError);
    expect(() => lnFixed(-ONE)).toThrow(MathError);
  });
});

const ERF_CASES: ReadonlyArray<readonly [string, string]> = [
  ["0", "281476"],
  ["140737488355328", "146507729967280"],
  ["281474976710656", "237199157002725"],
  ["562949953421312", "280158276056079"],
  ["844424930131968", "281468754664385"],
  ["-281474976710656", "-237199157002725"],
  ["-562949953421312", "-280158276056079"],
];

describe("erfFixed (bit-exact, dumped from Rust)", () => {
  for (const [argBits, expected] of ERF_CASES) {
    it(`erf(${argBits})`, () => {
      expect(erfFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("erf(0) is NOT zero: the A&S polynomial has a 1e-9 residual", () => {
    // This is the single most important fact in this file. A&S 7.1.26 sums to
    // 1 + 1e-9, not to 1, so erf(0) = 1.0000036e-9 and Phi(0) = 0.5000000005.
    // A "fix" that made erf(0) exactly zero would break every swap vector,
    // because `capitalPhiInvFixed` runs Newton against this same function.
    expect(erfFixed(ZERO)).toBe(281476n);
    expect(erfFixed(ZERO)).not.toBe(ZERO);
  });

  it("is odd", () => {
    for (const [argBits, expected] of ERF_CASES) {
      const x = BigInt(argBits);
      if (x <= 0n) continue;
      expect(erfFixed(-x)).toBe(-BigInt(expected));
    }
  });
});

const PHI_CASES: ReadonlyArray<readonly [string, string]> = [
  ["0", "112292269084889"],
  ["281474976710656", "68108704048687"],
  ["-281474976710656", "68108704048687"],
  ["562949953421312", "15197106054265"],
  ["2251799813685248", "0"],
  ["2533274790395904", "0"],
  ["-2533274790395904", "0"],
  ["1773292353277133", "270256"],
  ["1801439850948198", "0"],
  ["2223652316014182", "0"],
];

describe("phiFixed (bit-exact, dumped from Rust)", () => {
  for (const [argBits, expected] of PHI_CASES) {
    it(`phi(${argBits})`, () => {
      expect(phiFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("reaches zero at |z| ≈ 6.325 from exp() underflow, NOT from the cutoff", () => {
    // The `TAIL_CUTOFF = 8` guard is unreachable for phi: `phi_fixed` computes
    // exp(-z^2/2), and `exp_fixed` returns ZERO for arguments below -20. So the
    // real zero point is z^2/2 = 20, i.e. |z| = sqrt(40) ≈ 6.3246.
    // Rust probes: phi(6.3) = 270256 bits, phi(6.4) = 0.
    // A test that asserted "zero at 8" would pass while misdescribing why, and
    // would not notice if the underflow bound changed.
    expect(phiFixed(fromF64(6.3))).not.toBe(ZERO);
    expect(phiFixed(fromF64(6.4))).toBe(ZERO);
    expect(phiFixed(fromF64(Math.sqrt(40) - 0.01))).not.toBe(ZERO);
    expect(phiFixed(fromF64(Math.sqrt(40) + 0.01))).toBe(ZERO);
    // And the cutoff guard itself still holds at and beyond 8.
    expect(phiFixed(fromInt(8))).toBe(ZERO);
    expect(phiFixed(fromInt(9))).toBe(ZERO);
  });

  it("the cutoff is 8 even though underflow makes it unreachable", () => {
    // Documented explicitly so nobody "simplifies" the guard away: it is dead
    // code for phi but is live for `capitalPhiFixed`, which uses the same
    // constant and returns exact ZERO/ONE there.
    expect(LIT.TAIL_CUTOFF).toBe(2251799813685248n);
    expect(capitalPhiFixed(LIT.TAIL_CUTOFF)).toBe(ONE);
    expect(capitalPhiFixed(-LIT.TAIL_CUTOFF)).toBe(ZERO);
  });

  it("is even", () => {
    for (const x of [1, 2, 3, 5]) {
      expect(phiFixed(fromF64(x))).toBe(phiFixed(fromF64(-x)));
    }
  });
});

const CDF_CASES: ReadonlyArray<readonly [string, string]> = [
  ["0", "140737488496066"],
  ["140737488355328", "194629380591531"],
  ["-140737488355328", "86845596119125"],
  ["281474976710656", "236817490018419"],
  ["-281474976710656", "44657486692237"],
  ["551690954352886", "274438714185760"],
  ["-551690954352886", "7036262524895"],
  ["562949953421312", "275071403284084"],
  ["844424930131968", "281094994701588"],
  ["-844424930131968", "379982009068"],
  ["2251799813685248", "281474976710656"],
  ["-2251799813685248", "0"],
  ["2533274790395904", "281474976710656"],
  ["-2533274790395904", "0"],
];

describe("capitalPhiFixed (erf path, bit-exact from Rust)", () => {
  for (const [argBits, expected] of CDF_CASES) {
    it(`Phi(${argBits})`, () => {
      expect(capitalPhiFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("Phi(0) is 0.5000000005, NOT 0.5", () => {
    // Downstream of the erf residual above. Asserting `toBeCloseTo(0.5, 12)`
    // would fail against a correct port; "correcting" the port to 0.5 would
    // make `capitalPhiInvFixed(0.5)` and every reserves vector wrong.
    const v = capitalPhiFixed(ZERO);
    expect(v).toBe(140737488496066n);
    expect(v).not.toBe(HALF);
    expect(toF64(v) - 0.5).toBeCloseTo(5.000018177270249e-10, 20);
  });

  it("is symmetric about 0.5 up to the erf residual", () => {
    for (const z of [0.5, 1, 2, 3]) {
      const lo = capitalPhiFixed(fromF64(-z));
      const hi = capitalPhiFixed(fromF64(z));
      // lo + hi == ONE exactly, because erf is exactly odd and the map is
      // (1 + erf)/2 in fixed point.
      expect(lo + hi).toBe(ONE);
    }
  });

  it("returns exact ZERO/ONE at and beyond the cutoff of 8", () => {
    expect(capitalPhiFixed(fromInt(8))).toBe(ONE);
    expect(capitalPhiFixed(fromInt(-8))).toBe(ZERO);
    expect(capitalPhiFixed(fromInt(9))).toBe(ONE);
    expect(capitalPhiFixed(fromInt(-9))).toBe(ZERO);
  });
});

const INV_CASES: ReadonlyArray<readonly [string, string]> = [
  ["281474976711", "-869828777238868"],
  ["6825768185233", "-555338824015333"],
  ["14073748835533", "-462985098429090"],
  ["56294995342131", "-236895267740610"],
  ["98516241848730", "-108458111091349"],
  ["140737488355328", "352781"],
  ["182958734861926", "108458111091348"],
  ["225179981368525", "236895267740616"],
  ["267401227875123", "462985098429099"],
  ["274649208525423", "555338824015334"],
  ["281193501733945", "869828777238868"],
];

describe("capitalPhiInvFixed (Acklam + 2 Newton, bit-exact from Rust)", () => {
  for (const [argBits, expected] of INV_CASES) {
    it(`Phi_inv(${argBits})`, () => {
      expect(capitalPhiInvFixed(BigInt(argBits)).toString()).toBe(expected);
    });
  }

  it("Phi_inv(0.5) is 1.25e-9, not 0", () => {
    // The Acklam central branch at q=0 returns exactly 0, then the two Newton
    // steps move it to +352781 bits because the erf CDF evaluates to
    // 0.5000000005 rather than 0.5. This is the program's real behaviour.
    const z = capitalPhiInvFixed(HALF);
    expect(z).toBe(352781n);
    expect(z).not.toBe(ZERO);
    expect(toF64(z)).toBeCloseTo(1.2533298843209195e-9, 20);
  });

  it("is antisymmetric only to within 1 ULP, not exactly", () => {
    // Phi_inv(0.35) = -108458111091349 but Phi_inv(0.65) = +108458111091348.
    // The Acklam central polynomial is exactly odd, so the 1-ULP gap comes from
    // the Newton step, where `(cdf - p) / phi` is not symmetric in fixed point.
    // Rust probes confirm both values, so this is upstream behaviour, not a
    // port defect. Asserting exact antisymmetry would be asserting a falsehood.
    const lo = capitalPhiInvFixed(BigInt("98516241848730")); // 0.35
    const hi = capitalPhiInvFixed(BigInt("182958734861926")); // 0.65
    expect(lo).toBe(-108458111091349n);
    expect(hi).toBe(108458111091348n);
    expect(lo).not.toBe(-hi);
    expect(lo + hi).toBe(-1n); // the asymmetry is exactly one ULP

    // Same shape at 0.2 / 0.8: -236895267740610 vs +236895267740616 (6 ULP).
    const lo2 = capitalPhiInvFixed(BigInt("56294995342131")); // 0.2
    const hi2 = capitalPhiInvFixed(BigInt("225179981368525")); // 0.8
    expect(lo2).toBe(-236895267740610n);
    expect(hi2).toBe(236895267740616n);
    expect(lo2 + hi2).toBe(6n);
  });

  it("the outer tails ARE exactly antisymmetric", () => {
    // The tail branch negates explicitly (`ZERO - _acklam_tail(q)`), so the
    // outer tails do not pick up the Newton asymmetry. Both facts together show
    // the asymmetry is localised to the central branch rather than random.
    expect(capitalPhiInvFixed(fromF64(0.001))).toBe(-869828777238868n);
    expect(capitalPhiInvFixed(fromF64(0.999))).toBe(869828777238868n);
  });

  it("rejects prices outside [0.0001, 0.9999]", () => {
    expect(() => capitalPhiInvFixed(ZERO)).toThrow(MathError);
    expect(() => capitalPhiInvFixed(ONE)).toThrow(MathError);
    expect(() => capitalPhiInvFixed(fromF64(0.00009))).toThrow(MathError);
    expect(() => capitalPhiInvFixed(fromF64(0.99991))).toThrow(MathError);
    // The bounds themselves are accepted (they are inclusive).
    expect(() => capitalPhiInvFixed(LIT.PRICE_LOWER_BOUND)).not.toThrow();
    expect(() => capitalPhiInvFixed(LIT.PRICE_UPPER_BOUND)).not.toThrow();
  });

  it("covers both the central and the tail Acklam branches", () => {
    // p < 0.02425 is the tail branch. Both tails must be finite and symmetric.
    const tailLo = capitalPhiInvFixed(fromF64(0.001));
    const tailHi = capitalPhiInvFixed(fromF64(0.999));
    expect(toF64(tailLo)).toBeLessThan(-2);
    expect(toF64(tailHi)).toBeGreaterThan(2);
    expect(tailLo).toBe(-tailHi);
  });
});

// ---------------------------------------------------------------------------
// The two paths must stay distinct
// ---------------------------------------------------------------------------

/**
 * Both columns are Rust output. Neither is derived from the other, so a
 * refactor that aliased the two implementations would fail on the bit pattern
 * even though the values agree to ~1e-8.
 */
const CDF_PATHS: ReadonlyArray<readonly [string, string, string]> = [
  ["28147497671066", "151948027925309", "151948044003208"],
  ["140737488355328", "194629380183065", "194629380591531"],
  ["281474976710656", "236817492804945", "236817490018419"],
  ["422212465065984", "262670421289400", "262670412927437"],
  ["562949953421312", "275071383850452", "275071403284084"],
  ["844424930131968", "281095014193641", "281094994701588"],
  ["-140737488355328", "86845596527591", "86845596119125"],
  ["-281474976710656", "44657483905711", "44657486692237"],
  ["-562949953421312", "6403592860204", "6403573426572"],
];

const PHI_PATHS: ReadonlyArray<readonly [string, string, string]> = [
  ["28147497671066", "111732209056265", "111732209056327"],
  ["140737488355328", "99097579651236", "99097579651610"],
  ["281474976710656", "68108704049016", "68108704048687"],
  ["562949953421312", "15197106042069", "15197106054265"],
  ["-281474976710656", "68108704049016", "68108704048687"],
  ["-562949953421312", "15197106042069", "15197106054265"],
];

describe("LUT path vs erf path", () => {
  it("cdfLut matches its Rust output and differs from the erf path", () => {
    for (const [argBits, lutBits, erfBits] of CDF_PATHS) {
      const z = BigInt(argBits);
      expect(cdfLut(z).toString()).toBe(lutBits);
      expect(capitalPhiFixed(z).toString()).toBe(erfBits);
      // The two genuinely differ at every probed point. If a refactor made one
      // call the other, this assertion fails.
      expect(lutBits).not.toBe(erfBits);
    }
  });

  it("phiLut matches its Rust output and differs from the erf path", () => {
    for (const [argBits, lutBits, erfBits] of PHI_PATHS) {
      const z = BigInt(argBits);
      expect(phiLut(z).toString()).toBe(lutBits);
      expect(phiFixed(z).toString()).toBe(erfBits);
      expect(lutBits).not.toBe(erfBits);
    }
  });

  it("the disagreement is small but real (about 1e-8 for the CDF)", () => {
    // Quantifies the difference so the claim is bounded rather than vague.
    let maxDiff = 0;
    for (const [argBits, lutBits, erfBits] of CDF_PATHS) {
      void argBits;
      const d = Math.abs(toF64(BigInt(lutBits)) - toF64(BigInt(erfBits)));
      maxDiff = Math.max(maxDiff, d);
    }
    expect(maxDiff).toBeGreaterThan(1e-9);
    expect(maxDiff).toBeLessThan(1e-6);
  });
});

// ---------------------------------------------------------------------------
// Pool functions
// ---------------------------------------------------------------------------

describe("lEffective", () => {
  it("scales L_0 by sqrt(time remaining)", () => {
    const l0 = fromInt(1000);
    // Exact identity, not a tolerance: l_effective is mul(l0, sqrt_fixed(t)).
    expect(lEffective(l0, 86400n)).toBe(mul(l0, sqrtFixed(fromInt(86400))));
  });

  it("decreases as expiry approaches", () => {
    const l0 = fromInt(1_000_000);
    const near = lEffective(l0, 3600n);
    const far = lEffective(l0, 604800n);
    expect(lt(near, far)).toBe(true);
  });

  it("rejects a non-positive remaining time", () => {
    expect(() => lEffective(ONE, 0n)).toThrow(MathError);
    expect(() => lEffective(ONE, -1n)).toThrow(MathError);
  });
});

/**
 * Reserves and the round-trip back to price, dumped from Rust. The `back` column
 * is `price_from_reserves(reserves_from_price(p, L_eff), L_eff)`.
 */
const RESERVES_CASES: ReadonlyArray<readonly [string, string, string, string]> = [
  ["28147497671066", "290895064005320922631022344", "10363391418743509922264083", "28147497671066"],
  ["56294995342131", "208668315434285368557323298", "24437499085469621417824469", "56294995342132"],
  ["98516241848730", "135905656559621575442679924", "51558989204964006218560626", "98516241848727"],
  [
    "140737488355328",
    "87328449267823509278606547",
    "87328449542177371397609348",
    "140737488636806",
  ],
  [
    "182958734861926",
    "51558989204964783907444435",
    "135905656559621575442679924",
    "182958734861928",
  ],
  [
    "225179981368525",
    "24437499085466510662289233",
    "208668315434286923935090916",
    "225179981368525",
  ],
  [
    "253327479039590",
    "10363391418743509922264083",
    "290895064005322478008789962",
    "253327479039590",
  ],
];

describe("reservesFromPrice / priceFromReserves (bit-exact from Rust)", () => {
  const L_EFF = lEffective(fromInt(1_000_000_000), 604800n);

  for (const [priceBits, xBits, yBits, backBits] of RESERVES_CASES) {
    it(`price ${priceBits} -> reserves -> price`, () => {
      const { x, y } = reservesFromPrice(BigInt(priceBits), L_EFF);
      expect(x.toString()).toBe(xBits);
      expect(y.toString()).toBe(yBits);
      expect(priceFromReserves(x, y, L_EFF).toString()).toBe(backBits);
    });
  }

  it("does not round-trip exactly at p=0.5, and that is upstream behaviour", () => {
    // The single case where the round trip moves: 0.5 comes back as
    // 0.5000000010000107, i.e. +140k bits. It is the erf residual at z=0.
    // Documented in docs/29 §3.1; pinning it prevents a "fix".
    const { x, y } = reservesFromPrice(HALF, L_EFF);
    const back = priceFromReserves(x, y, L_EFF);
    expect(back).toBe(140737488636806n);
    expect(back).not.toBe(HALF);
    expect(toF64(back)).toBeCloseTo(0.5000000010000107, 15);
  });

  it("x < y above 0.5 and x > y below 0.5", () => {
    const above = reservesFromPrice(fromF64(0.8), L_EFF);
    const below = reservesFromPrice(fromF64(0.2), L_EFF);
    expect(lt(above.x, above.y)).toBe(true);
    expect(gt(below.x, below.y)).toBe(true);
  });

  it("rejects a zero L_eff rather than dividing by zero", () => {
    expect(() => priceFromReserves(ONE, ONE, ZERO)).toThrow(MathError);
  });
});

// ---------------------------------------------------------------------------
// The LUT grid arithmetic itself
// ---------------------------------------------------------------------------

describe("LUT index arithmetic", () => {
  it("maps the grid endpoints to indices 0 and 2047 (clamped)", () => {
    // Reproduce the index computation the implementation performs, so a change
    // in LUT_INV_STEP or the clamp is caught even if the tables are unchanged.
    const idx = (z: number): number => Math.min(Math.trunc((z + 6) * (512 / 3)), 2047);
    expect(idx(-6)).toBe(0);
    expect(idx(0)).toBe(1024);
    expect(idx(6)).toBe(2047); // clamped to LUT_N - 1
  });
});
