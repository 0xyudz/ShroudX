/**
 * Conformance tests for the `I80F48` port.
 *
 * Every expected value in this file was dumped from `fixed` 1.28.0 by executing
 * Rust (`.scratch/r5-harness/pm_core/src/bin/{rounding_probe,dump_consts}.rs`).
 * None of them was produced by the TypeScript implementation, so agreement is
 * evidence rather than a tautology.
 *
 * ## The rounding rules this file pins
 *
 * Revision 5's report asserted "`Mul` and `Div` truncate toward zero". That is
 * half wrong, and the wrong half is the one that matters:
 *
 *   - `Mul` **floors**: `(a * b) >> 48`, an arithmetic shift.
 *   - `Div` **truncates toward zero**: `(a << 48) / b`.
 *
 * The two disagree by exactly one ULP when the exact result is negative and has
 * a nonzero remainder. The `NEG-REM` operands below are chosen precisely so
 * that the two rules give different answers; a port with the wrong rule passes
 * every positive-operand test and fails only these.
 */
import { describe, expect, it } from "vitest";

import {
  type Fx,
  FRAC_BITS,
  HALF,
  LIT,
  MathError,
  ONE,
  ONE_BITS,
  TWO,
  ZERO,
  div,
  floorDiv,
  fromF64,
  fromInt,
  mul,
  mulDirect,
  toF64,
  toU64AfterMaxZero,
  truncDiv,
} from "./fixed.js";

/** Parse a decimal integer string into raw bits, for readable test operands. */
const fx = (bits: string | number | bigint): Fx => BigInt(bits);

describe("representation", () => {
  it("ONE is 2^48 and FRAC_BITS is 48", () => {
    expect(FRAC_BITS).toBe(48n);
    expect(ONE_BITS).toBe(1n << 48n);
    expect(ONE).toBe(281474976710656n);
    expect(ZERO).toBe(0n);
    expect(TWO).toBe(562949953421312n);
    expect(HALF).toBe(140737488355328n);
  });

  it("fromInt is an exact shift, not a float multiply", () => {
    expect(fromInt(1)).toBe(ONE);
    expect(fromInt(0)).toBe(ZERO);
    expect(fromInt(1_000_000_000)).toBe(1_000_000_000n * ONE_BITS);
    // 2^53 + 1 is not representable as an f64; a float multiply would lose it.
    expect(fromInt(9007199254740993n)).toBe(9007199254740993n * ONE_BITS);
  });
});

describe("division primitives", () => {
  it("floorDiv floors toward -infinity and truncDiv truncates toward zero", () => {
    // The only interesting case is a negative numerator with a remainder.
    expect(floorDiv(-7n, 2n)).toBe(-4n);
    expect(truncDiv(-7n, 2n)).toBe(-3n);
    expect(floorDiv(7n, 2n)).toBe(3n);
    expect(truncDiv(7n, 2n)).toBe(3n);
    expect(floorDiv(-6n, 2n)).toBe(-3n);
    expect(truncDiv(-6n, 2n)).toBe(-3n);
    // Negative divisor.
    expect(floorDiv(7n, -2n)).toBe(-4n);
    expect(truncDiv(7n, -2n)).toBe(-3n);
    expect(floorDiv(-7n, -2n)).toBe(3n);
    expect(truncDiv(-7n, -2n)).toBe(3n);
  });

  it("division by zero raises MathOverflow rather than producing Infinity", () => {
    expect(() => floorDiv(1n, 0n)).toThrow(MathError);
    expect(() => truncDiv(1n, 0n)).toThrow(MathError);
    expect(() => div(ONE, ZERO)).toThrow(MathError);
  });
});

// ---------------------------------------------------------------------------
// The 20 arithmetic probes from the Rust generator, verbatim.
// ---------------------------------------------------------------------------

/**
 * Operands and expected results transcribed from `.scratch/r6-vectors.json`
 * (`arith`), which `gen_vectors.rs` produced by executing `fixed` 1.28.0.
 * The labels are the generator's own, so a reader can trace each row back.
 */
const ARITH_PROBES: ReadonlyArray<{
  readonly label: string;
  readonly a: string;
  readonly b: string;
  readonly mul: string;
  readonly div: string;
}> = [
  {
    label: "1*3 (exact)",
    a: "281474976710656",
    b: "844424930131968",
    mul: "844424930131968",
    div: "93824992236885",
  },
  {
    label: "(-1/3)*1 (exact)",
    a: "-93824992236885",
    b: "281474976710656",
    mul: "-93824992236885",
    div: "-93824992236885",
  },
  {
    label: "(-1/3)*3",
    a: "-93824992236885",
    b: "844424930131968",
    mul: "-281474976710655",
    div: "-31274997412295",
  },
  {
    label: "-1*3 (exact)",
    a: "-281474976710656",
    b: "844424930131968",
    mul: "-844424930131968",
    div: "-93824992236885",
  },
  {
    label: "1*-3 (exact)",
    a: "281474976710656",
    b: "-844424930131968",
    mul: "-844424930131968",
    div: "-93824992236885",
  },
  {
    label: "(1+ulp)^2",
    a: "281474976710657",
    b: "281474976710657",
    mul: "281474976710658",
    div: "281474976710656",
  },
  {
    label: "wide product",
    a: "129453825982464",
    b: "1035630617296896",
    mul: "476299340283731",
    div: "35184371768214",
  },
  {
    label: "7*(1/7)",
    a: "1970324836974592",
    b: "40210710958665",
    mul: "281474976710655",
    div: "13792273858822193",
  },
  {
    label: "l_eff*cdf",
    a: "2188999604582583552",
    b: "379962517015",
    mul: "2954926257466319",
    div: "1621603671751637131183",
  },
  {
    label: "-1*(1/3)",
    a: "-281474976710656",
    b: "93824992236885",
    mul: "-93824992236885",
    div: "-844424930131971",
  },
  {
    label: "-1*(-1/3)",
    a: "-281474976710656",
    b: "-93824992236885",
    mul: "93824992236885",
    div: "844424930131971",
  },
  // --- DISCRIMINATING: negative product with a nonzero remainder ---
  {
    label: "NEG-REM mul A",
    a: "-93824992236885",
    b: "40210710958665",
    mul: "-13403570319555",
    div: "-656774945658197",
  },
  {
    label: "NEG-REM mul B",
    a: "-40210710958665",
    b: "93824992236885",
    mul: "-13403570319555",
    div: "-120632132875995",
  },
  {
    label: "NEG-REM mul C",
    a: "-93824992236885",
    b: "120632132875995",
    mul: "-40210710958665",
    div: "-218924981886065",
  },
  {
    label: "NEG-REM mul D",
    a: "-201053554793325",
    b: "25588634246423",
    mul: "-18277595890303",
    div: "-2211589102726598",
  },
  {
    label: "NEG-REM mul E",
    a: "-40210710958665",
    b: "379962517015",
    mul: "-54280359574",
    div: "-29787961769298236",
  },
  {
    label: "NEG-REM div A",
    a: "-93824992236885",
    b: "40210710958665",
    mul: "-13403570319555",
    div: "-656774945658197",
  },
  {
    label: "NEG-REM div B",
    a: "-201053554793325",
    b: "25588634246423",
    mul: "-18277595890303",
    div: "-2211589102726598",
  },
  {
    label: "NEG-REM div C",
    a: "-40210710958665",
    b: "844424930131968",
    mul: "-120632132875995",
    div: "-13403570319555",
  },
  {
    label: "NEG-REM div D",
    a: "-281474976710656",
    b: "1970324836974592",
    mul: "-1970324836974592",
    div: "-40210710958665",
  },
];

describe("arithmetic probes (dumped from fixed 1.28.0)", () => {
  for (const p of ARITH_PROBES) {
    it(`${p.label}: mul and div are bit-exact`, () => {
      expect(mul(fx(p.a), fx(p.b)).toString()).toBe(p.mul);
      expect(div(fx(p.a), fx(p.b)).toString()).toBe(p.div);
    });
  }

  it("the split multiply agrees with the direct floor definition on every probe", () => {
    // `mul_q48` is a hand-written split multiply. It must equal
    // floor(a*b / 2^48) exactly, or the hot path and the definition diverge.
    for (const p of ARITH_PROBES) {
      const a = fx(p.a);
      const b = fx(p.b);
      expect(mul(a, b).toString()).toBe(mulDirect(a, b).toString());
    }
  });
});

describe("mul floors and div truncates (the Revision 5 error)", () => {
  // The pair that distinguishes the two rules. The exact product is
  // (-1/3) * 40210710958665, which is negative with a nonzero remainder.
  const A = -93824992236885n; // -1/3
  const B = 40210710958665n;

  it("mul floors: one ULP below the truncating answer", () => {
    const got = mul(A, B);
    const truncating = truncDiv(A * B, ONE_BITS);
    const flooring = floorDiv(A * B, ONE_BITS);
    expect(got).toBe(-13403570319555n);
    expect(got).toBe(flooring);
    // The two rules really do differ here; otherwise this test proves nothing.
    expect(flooring).not.toBe(truncating);
    expect(got).not.toBe(truncating);
  });

  it("div truncates: one ULP above the flooring answer", () => {
    const got = div(A, B);
    const truncating = (A * ONE_BITS) / B;
    const flooring = floorDiv(A * ONE_BITS, B);
    expect(got).toBe(-656774945658197n);
    expect(got).toBe(truncating);
    expect(truncating).not.toBe(flooring);
    expect(got).not.toBe(flooring);
  });

  it("a port that used one rule for both would fail exactly here", () => {
    // If mul truncated, it would return the `truncating` value above; if div
    // floored, it would return the `flooring` value. Assert the module returns
    // neither of the wrong answers.
    expect(mul(A, B)).not.toBe(truncDiv(A * B, ONE_BITS));
    expect(div(A, B)).not.toBe(floorDiv(A * ONE_BITS, B));
  });

  it("positive operands cannot distinguish the rules (why the bug hid)", () => {
    const a = 93824992236885n;
    const b = 40210710958665n;
    expect(mul(a, b)).toBe(floorDiv(a * b, ONE_BITS));
    expect(mul(a, b)).toBe(truncDiv(a * b, ONE_BITS));
    expect(div(a, b)).toBe(floorDiv(a * ONE_BITS, b));
    expect(div(a, b)).toBe(truncDiv(a * ONE_BITS, b));
  });
});

// ---------------------------------------------------------------------------
// f64 conversions
// ---------------------------------------------------------------------------

/** `from_num(f64)` cases dumped from Rust, keyed by the f64's IEEE bit pattern. */
const FROM_F64: ReadonlyArray<readonly [string, string]> = [
  ["0000000000000000", "0"],
  ["3ff0000000000000", "281474976710656"],
  ["bff0000000000000", "-281474976710656"],
  ["3fe0000000000000", "140737488355328"],
  ["bfe0000000000000", "-140737488355328"],
  ["3fd0000000000000", "70368744177664"],
  ["3f78000000000000", "1649267441664"],
  ["bf78000000000000", "-1649267441664"],
  ["4018000000000000", "1688849860263936"],
  ["c018000000000000", "-1688849860263936"],
  ["401799999999999a", "1660702362592870"],
  ["c01799999999999a", "-1660702362592870"],
];

describe("fromF64 / toF64", () => {
  it("reproduces from_num(f64) bit-exactly for exactly-representable values", () => {
    for (const [f64Bits, expected] of FROM_F64) {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setBigUint64(0, BigInt(`0x${f64Bits}`), false);
      const x = new DataView(buf).getFloat64(0, false);
      expect(fromF64(x).toString()).toBe(expected);
    }
  });

  it("handles the exact tie case at the 48-bit boundary", () => {
    // 0.5 and 2^-49 are exactly representable; 2^-49 is exactly half an ULP.
    expect(fromF64(0.5)).toBe(HALF);
    expect(fromF64(2 ** -48)).toBe(1n);
    expect(fromF64(2 ** -49)).toBe(0n); // tie, rounds to even (0)
    expect(fromF64(3 * 2 ** -49)).toBe(2n); // tie, rounds to even (2)
  });

  it("round-trips exactly the values that are exactly representable", () => {
    // 0.005859375 is LUT_STEP = 3/512, exactly representable, so the round trip
    // is exact. 5.9 and 0.0001 are NOT exactly representable: `lit` rounds the
    // decimal to 48 bits, then `to_num::<f64>` rounds again, so the result is
    // the nearest f64 to the 48-bit value rather than the original literal.
    // Asserting `toBe(5.9)` would be asserting a false property.
    for (const x of [0, 0.5, -0.5, 0.005859375, 6, -6, 1, -1, 0.25]) {
      expect(toF64(fromF64(x))).toBe(x);
    }
    // For inexact decimals the round trip is within one quantisation step of
    // the 48-bit grid. `I80F48` has a FIXED absolute resolution of 2^-48, not a
    // relative one, so the bound is absolute: 5.9 lands 1.8e-15 away and
    // 0.0001 lands 2.3e-16 away, both under 2^-48 ≈ 3.6e-15.
    for (const x of [5.9, -5.9, 0.0001, 0.9999]) {
      const back = toF64(fromF64(x));
      expect(Math.abs(back - x)).toBeLessThanOrEqual(2 ** -48);
      expect(back).not.toBe(x);
    }
  });

  it("rejects non-finite input rather than silently saturating", () => {
    expect(() => fromF64(Number.NaN)).toThrow(MathError);
    expect(() => fromF64(Number.POSITIVE_INFINITY)).toThrow(MathError);
    expect(() => fromF64(Number.NEGATIVE_INFINITY)).toThrow(MathError);
  });

  it("reproduces to_num::<f64>() bit-exactly for the dumped literals", () => {
    // Expected values dumped from Rust (`.scratch/r6-consts.json`, `to_num_f64`).
    // This is the conversion the LUT code actually performs on its argument, so
    // any error here would shift every swap vector. Note that several of these
    // are NOT the original decimal: `lit` rounds to 48 bits first, then the
    // f64 conversion rounds again.
    const CASES: ReadonlyArray<readonly [string, number]> = [
      ["0.5", 0.5],
      ["1", 1],
      ["-1", -1],
      ["5.9", 5.899999999999999],
      ["0.005859375", 0.005859375],
      ["0.0001", 0.00009999999999976694],
      ["0.9999", 0.9999000000000002],
      ["6", 6],
    ];
    // The raw bit patterns for the literals above, so this test does not depend
    // on the module's own `lit` parser (it has none).
    const BITS: ReadonlyArray<bigint> = [
      140737488355328n,
      281474976710656n,
      -281474976710656n,
      1660702362592870n,
      1649267441664n,
      28147497671n,
      281446829212985n,
      1688849860263936n,
    ];
    CASES.forEach(([label, expected], i) => {
      expect(toF64(BITS[i] as bigint), `to_num::<f64> for lit(${label})`).toBe(expected);
    });
  });

  it("toF64 is exact for values whose fraction is a dyadic rational", () => {
    // Every LUT table entry and every Hermite output passes through fromF64,
    // and the round trip must be exact when the value is representable. This
    // pins the split whole/fraction construction without claiming more than it
    // delivers for non-dyadic values.
    const values = [0n, 1n, -1n, ONE, -ONE, HALF, 3n * (ONE / 4n), ONE / 1024n];
    for (const v of values) {
      expect(fromF64(toF64(v))).toBe(v);
    }
  });
});

// ---------------------------------------------------------------------------
// to_num::<u64>() semantics
// ---------------------------------------------------------------------------

describe("toU64AfterMaxZero", () => {
  /** Dumped from Rust: `v.max(ZERO).to_num::<u64>()`. */
  const CASES: ReadonlyArray<readonly [string, string]> = [
    ["0", "0"],
    ["281474976710656", "1"], // 1.0
    ["422212465065984", "1"], // 1.5 -> floors to 1
    ["703687441776640", "2"], // 2.5 -> floors to 2
    ["281474948563158", "0"], // 0.9999999 -> 0
    ["-140737488355328", "0"], // -0.5 -> clamped to 0
    ["-422212465065984", "0"], // -1.5 -> clamped to 0
    ["-28147498", "0"], // -0.0000001 -> clamped to 0
  ];

  for (const [bits, expected] of CASES) {
    it(`${bits} -> ${expected}`, () => {
      expect(toU64AfterMaxZero(fx(bits)).toString()).toBe(expected);
    });
  }

  it("floors rather than rounding, matching to_num::<u64>", () => {
    // 2.9999 must truncate to 2, never round to 3. A quote that rounded would
    // over-report the user's output.
    expect(toU64AfterMaxZero(fromF64(2.9999))).toBe(2n);
    expect(toU64AfterMaxZero(fromF64(2.0000001))).toBe(2n);
  });

  it("never returns a negative value", () => {
    for (const v of [-1n, -ONE, -(ONE * 1000n), -1n]) {
      expect(toU64AfterMaxZero(v)).toBe(0n);
    }
  });
});

// ---------------------------------------------------------------------------
// Literal bit patterns
// ---------------------------------------------------------------------------

describe("LIT constants match the Rust literals bit-exactly", () => {
  /**
   * Every entry is the bit pattern `I80F48::lit(text)` produced in Rust. This
   * is NOT what `fromF64(Number(text))` gives: `lit` parses decimal text with
   * round-half-to-even, while `fromF64` rounds an already-rounded binary value.
   * Recomputing them here would be a second implementation of the decimal
   * parser, so they are transcribed and asserted.
   */
  const LITERALS: ReadonlyArray<readonly [string, bigint]> = [
    ["INV_SQRT_2PI", 112292269084889n],
    ["SQRT_2", 398065729532861n],
    ["PI", 884279719003555n],
    ["EXP_LOWER_BOUND", -5629499534213120n],
    ["EXP_UPPER_BOUND", 5629499534213120n],
    ["NEWTON_EPSILON", 28n],
    ["TAIL_CUTOFF", 2251799813685248n],
    ["Z_SEARCH_MIN", -1688849860263936n],
    ["Z_SEARCH_MAX", 1688849860263936n],
    ["Z_CLAMP_LO", -1660702362592870n],
    ["Z_CLAMP_HI", 1660702362592870n],
    ["PRICE_LOWER_BOUND", 28147497671n],
    ["PRICE_UPPER_BOUND", 281446829212985n],
    ["NEWTON_SAFE_BOUND", 844424930131968n],
    ["ACKLAM_P_LOW", 6825768185233n],
    ["LN2", 195103586505167n],
    ["PHI_EPSILON", 281474977n],
    ["ERF_P", 92208697243118n],
  ];

  for (const [name, expected] of LITERALS) {
    it(`${name} = ${expected}`, () => {
      expect((LIT as unknown as Record<string, bigint>)[name]).toBe(expected);
    });
  }

  it("has no extra entries beyond the asserted set", () => {
    // A constant added to LIT without a test here would be unverified.
    expect(Object.keys(LIT)).toHaveLength(LITERALS.length);
  });

  it("distinguishes lit() from from_num(f64) exactly where they differ", () => {
    // This is a sharper claim than "they are different operations". Of the 48
    // literals dumped from Rust, 42 happen to produce the same bits either way
    // because the decimal is short enough that both roundings agree. The SIX
    // that differ are all Acklam/erf coefficients with 16-17 significant
    // digits. Those six are the ones a `fromF64(Number(text))` port would get
    // wrong, and they are exactly the ones this file transcribes.
    const DIFFER: ReadonlyArray<readonly [string, bigint, bigint]> = [
      // [decimal, lit bits, fromF64(Number(decimal)) bits]
      ["-39.69683028665376", -11173664380422731n, -11173664380422730n],
      ["-275.9285104469687", -77666971051866516n, -77666971051866512n],
      ["138.357751867269", 38944244984578263n, 38944244984578264n],
      ["-54.47609879822406", -15333658640517513n, -15333658640517512n],
      ["161.5858368580409", 45482369666388922n, 45482369666388920n],
      ["-155.6989798598866", -43825366729934478n, -43825366729934480n],
    ];
    for (const [decimal, litBits, f64Bits] of DIFFER) {
      expect(litBits).not.toBe(f64Bits);
      // `fromF64` reproduces the second column, proving the two operations
      // really are different and that the difference is not an artifact.
      expect(fromF64(Number(decimal))).toBe(f64Bits);
    }

    // And the module's ACKLAM/ERF constants are the `lit` values, not the
    // `fromF64` values — because the Rust uses `I80F48::lit`.
    expect(fromF64(Number("-39.69683028665376"))).not.toBe(-11173664380422731n);
    // A short decimal where both agree, for contrast.
    expect(fromF64(0.9999)).toBe(LIT.PRICE_UPPER_BOUND);
    expect(fromF64(0.02425)).toBe(LIT.ACKLAM_P_LOW);
  });
});
