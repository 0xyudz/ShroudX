# 34 — COMMITMENT CANONICALIZATION REPAIR

**Status:** engineering record, **unapproved**. The one decision this document makes is
**`PROPOSED — PENDING REVIEW`**. Nothing here is `APPROVED`, `RATIFIED`, or `PRODUCTION READY`.
**Date:** 2026-12-07.
**Baseline:** Revision 5 at `01a9f0dcf2fb6bd3884884e11b041f0ee9881d45`, verified as Git `HEAD` and
`origin/main` before any change.
**Scope:** WS-A of Revision 6 — repair the commitment specification and its implementation so the
digest is defined by an explicit byte layout rather than by prose, and prove the repair with tests and
mutation controls.

---

## 0. The question this document answers

Revision 5 found (**R5-D-01**) that the committed golden vectors did not match the formula the
documentation described. Two things disagreed:

1. **The formula.** `docs/08_PRIVACY_MODEL.md` §4.3.5 specified a preimage assembled with a `0x00`
   separator between fields.
2. **The published vectors.** The values recorded in the specification were produced with `0x7c`
   (`|`) as the separator.

Both cannot be the normative definition. Revision 5 reported the contradiction but did not resolve it,
and the verification gate in `scripts/validate-schema.mjs` recomputed only the **outer** digest over
**hardcoded inner digests**, so a wrong inner formula passed the gate silently (**R5-D-03**).

Revision 6 had to choose. The task forbade simply adopting whichever the existing code happened to do.
So this document performs an explicit canonicalization analysis and records the decision as
**`PROPOSED — PENDING REVIEW`**.

---

## 1. The ten-point analysis

Each point is a criterion a canonicalization rule must satisfy. The two candidates are:

- **Candidate A — formula wins.** Separator is `0x00` everywhere. Published vectors are withdrawn as
  normative and retained only as a labelled regression fixture.
- **Candidate B — vector wins.** Separator is `0x7c` everywhere. The documented formula is corrected
  to match the published digests.

| #   | Criterion                                 | Candidate A (`0x00`, formula wins)                          | Candidate B (`0x7c`, vector wins)                            |
| --- | ----------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | Self-consistency of the written spec      | Already written; only the vectors change                    | Requires editing the normative formula text in `docs/08`     |
| 2   | Ambiguity of the separator byte           | `0x00` cannot appear in a UTF-8 field, so it is unambiguous | `0x7c` (`\|`) CAN appear in a text field, so it is ambiguous |
| 3   | Delimiter-injection resistance            | Structural: a field cannot contain the separator            | Not structural; relies on the term validator rejecting `\|`  |
| 4   | Number of artifacts to change             | 3 published digests reclassified as historical              | 1 normative paragraph plus every consumer's expectations     |
| 5   | Evidence that either was ever deployed    | None — no on-chain commitment exists                        | None — no on-chain commitment exists                         |
| 6   | Which is independently reproducible today | Yes: the formula runs and produces the new digests          | Yes: the vectors are reproducible with `0x7c`                |
| 7   | Cost of being wrong later                 | Low: the historical fixture keeps the old values auditable  | High: the ambiguity of point 2 is permanent                  |
| 8   | Consistency with the rest of the design   | Matches `D-028`'s explicit-byte-layout principle            | Contradicts it                                               |
| 9   | Does it change a normative contract       | Yes — so it is `PROPOSED — PENDING REVIEW`                  | Yes — so it would also need review                           |
| 10  | Does it close OQ-12                       | No. It records a choice for review, it does not ratify it   | No                                                           |

**Decision: Candidate A.** The formula wins and the separator is `0x00` at every field boundary.

**Why A and not B.** Point 2 is decisive. A separator that can also occur inside a field is not a
separator; it is a convention that happens to work while a validator elsewhere rejects the byte. The
commitment layer must be safe by construction, not by the grace of a regex in a different module. Point
1 is secondary but points the same way: A leaves the written specification untouched, so there is one
fewer place for the two to drift apart again.

**What A does NOT claim.** Choosing `0x00` does not make the commitment hiding, unlinkable, or
anonymous. It makes the preimage unambiguous. See §6.

---

## 2. The byte layout, stated as bytes

This is the normative content. `SEP` is `0x00`; `‖` denotes concatenation. Every field is UTF-8 text
except the salt, which is 32 raw bytes.

### 2.1 Amount commitment

```
amount_preimage = utf8(AMOUNT_DOMAIN) ‖ SEP ‖ utf8(intent_id) ‖ SEP ‖ utf8(in_raw) ‖ SEP ‖ utf8(min_out_raw)
amount_commitment = SHA-256(amount_preimage)
```

`AMOUNT_DOMAIN = "shroudx.intent.amount.v1"`. The domain prefix is inside the preimage so an amount
commitment computed for one purpose cannot be replayed as another. `intent_id` is inside it so an amount
commitment cannot be replayed against a different intent.

### 2.2 Market-maker allowlist hash

```
allowlist_preimage = utf8(MM_ALLOWLIST_DOMAIN) ‖ SEP ‖ utf8(ids_sorted.join(","))
mm_allowlist_hash = SHA-256(allowlist_preimage)
```

`MM_ALLOWLIST_DOMAIN = "shroudx.intent.mm_allowlist.v1"`. `ids_sorted` is the allowlist sorted by UTF-8
byte value, ascending.

The join delimiter here is a **literal comma** (`0x2c`), not `SEP`. This is deliberate and is the one
place the two rules differ, so it is called out rather than left to a reader to infer. A single-id
vector cannot distinguish `,` from `;`, which is why the gate runs a multi-id set.

### 2.3 Outer commitment

```
outer_preimage = utf8(COMMITMENT_DOMAIN) ‖ SEP ‖ salt[32] ‖ SEP ‖ utf8(canonical_terms_json)
commitment = SHA-256(outer_preimage)
```

`canonical_terms_json` is the JSON serialization of the terms object with a fixed key order
(`TERM_KEYS`), no insignificant whitespace, and no locale-dependent number formatting. The key order is
**data**, not an artifact of object construction, so it is asserted directly.

### 2.4 Why the salt is raw bytes

The salt is 32 bytes and is hashed as raw bytes. Hashing its hex rendering instead would produce a
different digest for the same entropy and would double the preimage length for no benefit. The test
suite contains a mutant for exactly this substitution.

---

## 3. What the published vectors actually are

The three published values are **not** deleted. Deleting them would destroy the only record of what
Revision 4 believed, and would make it impossible to show that the repair changed what it claims to
change. They are reclassified, and each is labelled with the **exact** preimage that reproduces it.

This distinction matters, and getting it wrong is itself an instance of the R5-D-01 defect. The three
published values are **not** all "the `0x7c` variant". Only the two **inner** digests used `0x7c`. The
outer digest was always computed with `0x00`, so `d9218c85…` is a **mixed** artifact: a correct outer
preimage over defective inner ones.

| Artifact                      | Reproducing preimage                           | New status                                 |
| ----------------------------- | ---------------------------------------------- | ------------------------------------------ |
| `03029808…` amount commitment | inner amount, `0x7c` at every inner boundary   | **historical regression fixture**          |
| `c35cc6be…` allowlist hash    | inner allowlist, `0x7c` before the joined ids  | **historical regression fixture**          |
| `d9218c85…` outer commitment  | outer `0x00`, over the two `0x7c` inners above | **mixed artifact — must never be emitted** |

The first two are reproduced by passing `HISTORICAL_SEPARATOR = 0x7c` to the same production functions,
which proves the difference between the old and new inner definitions is the separator and nothing else.
The third is reproduced by taking the **default** outer path over those two historical inners, which is
exactly why it is dangerous: it is what a caller obtains by fixing the outer rule and forgetting the
inner ones.

All four outer combinations were computed to confirm this, rather than inferred:

| Outer sep | Inner sep | Outer digest | Meaning                                    |
| --------- | --------- | ------------ | ------------------------------------------ |
| `0x00`    | `0x00`    | `fc40892a…`  | **fully corrected** — the only valid value |
| `0x00`    | `0x7c`    | `d9218c85…`  | **mixed** — the published R5 value         |
| `0x7c`    | `0x00`    | `4398e8d0…`  | mixed, the other way round                 |
| `0x7c`    | `0x7c`    | `bfa33e77…`  | uniformly historical                       |

The corrected golden values are:

| Artifact                      | Value                      |
| ----------------------------- | -------------------------- |
| `G_AMOUNT`                    | `7d2e74d9…` (64 hex chars) |
| `G_MM`                        | `f0cb2e70…` (64 hex chars) |
| `G_COMMITMENT` (over derived) | `fc40892a…` (64 hex chars) |

A test asserts that the **default** path never emits any of the historical or mixed values. The repaired
gate asserts the fully-derived value, so the `0x00`/`0x7c` mixed state cannot pass — that is the specific
hole R5-D-03 left open.

---

## 4. The gate defect and its repair

### 4.1 What was wrong (R5-D-03)

`scripts/validate-schema.mjs` recomputed the outer digest from **hardcoded** inner digests. That means:

- A broken `computeAmountCommitment` was invisible, because the gate never called it.
- The gate could only ever confirm the outer concatenation, which was the part that was already right.
- The gate was executed, green, and cited as evidence. It was blind.

### 4.2 What the gate does now

The repaired gate **computes** every inner digest from the term values and compares against the
corrected golden constants. It also:

- asserts each digest is exactly 64 lowercase hex characters, so a truncated transcription cannot pass;
- asserts the allowlist uses a **literal comma** by running a multi-id set, because a single-id vector
  is blind to `,` versus `;`;
- carries the historical constants behind an explicit separator parameter so the old values are
  reproducible **and** distinguishable;
- computes **all four** outer/inner separator combinations and requires them to be pairwise distinct,
  pinning the mixed one (`0x00` outer over `0x7c` inners) to the published value. This is the assertion
  Revision 5 structurally could not make.

Result: **124 checks passed, 0 failed.** Schema negative controls: **31/31**.

### 4.3 The gate's own negative control

`scripts/verify-commitment-gate.negtest.mjs` injects six inner-preimage defects and requires each to be
caught. It also reproduces the **Revision 5 blindness**: the old gate design plus the wrong `0x7c` inner
formula **passes**. That reproduction is the point — it demonstrates the repair is what created the
detection, rather than assuming the old gate would have caught it. Result: **6/6 caught, R5 blindness
reproduced.**

---

## 5. The conformance suite and its mutation control

`packages/crypto/src/commitment.test.ts` — **48 tests**, covering:

- the corrected golden vector, recomputed rather than transcribed;
- the historical regression vector at `0x7c`, with an assertion that the default path never emits it;
- byte-structure assertions on the preimage (field order, separator placement, salt length);
- **N-01 … N-23**, the negative controls: non-ASCII terms, control characters, duplicate MM ids,
  non-UUID ids, non-canonical decimals, JS-number amounts, empty allowlist, and so on;
- error hygiene: `CommitmentError` codes never embed the offending value, so a thrown error cannot leak
  a term into a log;
- a dedicated multi-id delimiter test, because the single-id golden vector is blind to `,` versus `;`.

`scripts/verify-commitment.negtest.mjs` mutates the implementation eleven ways and requires **each** to
be caught by a **named** test. Result: **11/11 caught, 0 survived.** Requiring a named test (rather than
merely a non-zero exit) is what distinguishes "the suite failed" from "the suite detected this".

---

## 6. What this repair does NOT establish

Stated plainly, because the banned-claim gate exists precisely because this kind of overreach happened
before:

- **Not privacy.** Hashing a preimage does not hide the terms from anyone who can guess them. The
  terms are low-entropy (an amount, a side, a timestamp). A commitment is **binding**, not
  **hiding**. `docs/08` continues to describe the privacy model as partial plaintext.
- **Not anonymity.** Nothing here unlinks a commitment from its author.
- **Not unlinkability.** The salt is stored in `intent_commitments` (`D-028`), so anyone with database
  access can recompute the commitment. Salt deletion is a lifecycle question, addressed in `docs/35`.
- **Not on-chain.** No commitment exists on any cluster. This is `T1`/`T2` evidence (`D-027`), not
  `E2`, `E3`, or `E4`.
- **Not a closed OQ.** OQ-12 (formula vs published vector authoritative) is **not closed**. This
  document records a `PROPOSED — PENDING REVIEW` decision. Closing it requires review.
- **Not complete.** `packages/crypto` implements commitment serialization, hashing, and verification.
  It does **not** implement AEAD or Ed25519; those remain **TD-24**.

---

## 7. Files changed

| File                                          | Change                                                          |
| --------------------------------------------- | --------------------------------------------------------------- |
| `packages/crypto/src/commitment.ts`           | New. Explicit byte assembly, branded types, typed errors        |
| `packages/crypto/src/independent-verifier.ts` | New. Imports only `node:crypto`; shares no code with production |
| `packages/crypto/src/commitment.test.ts`      | New. 48 tests                                                   |
| `packages/crypto/src/index.ts`                | New. Barrel; documents what is **not** implemented (TD-20)      |
| `scripts/validate-schema.mjs`                 | Repaired R4-02 block: computes inners, corrected goldens        |
| `scripts/verify-commitment.negtest.mjs`       | New. 11 mutants                                                 |
| `scripts/verify-commitment-gate.negtest.mjs`  | New. 6 mutants + R5 blindness reproduction                      |
| `docs/08_PRIVACY_MODEL.md` §4.3.5             | Erratum marked resolved-pending-review                          |

---

## 8. Disposition

**WS-A: `VERIFIED WITH LIMITATIONS`.**

Verified: the byte layout is explicit; the implementation matches it bit-exactly; the gate computes
rather than trusts; 11/11 and 6/6 mutants are caught; the historical values are preserved and
distinguishable; the corrected and historical vectors both reproduce.

Limited because: the canonicalization decision is `PROPOSED — PENDING REVIEW` and OQ-12 remains open;
no on-chain commitment exists, so there is no `E2`/`E3`/`E4` evidence; and AEAD/Ed25519 are unimplemented
(`TD-20`), so the package is a commitment primitive, not a privacy layer.
