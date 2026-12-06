# 31 — COMMITMENT AND PRIVACY VERIFICATION (Revision 5, Workstream D)

**Status:** review artifact, **unapproved**. This records defects; it does not fix them, close OQ-9, or
approve any privacy claim.
**Scope:** independently verify `docs/08_PRIVACY_MODEL.md` §4.3 (the canonical commitment) and the
privacy lifecycle claims around it, from the specification text alone.
**Date:** 2026-12-06.
**Baseline:** Revision 4 at `1d5e60ba4b74c21886502ef04f805f0799c868e5`.

---

## 0. Disposition

| Claim                                                                           | Disposition                   | Evidence                            |
| ------------------------------------------------------------------------------- | ----------------------------- | ----------------------------------- |
| §4.3.5's published golden vector is reproducible from §4.3.1's formulas         | **NOT VERIFIED**              | `T2` executed — it is not (R5-D-01) |
| The §4.3.1 formula is internally consistent                                     | **NOT VERIFIED**              | outer ≠ f(inner) (R5-D-01)          |
| §4.3.7's salt-reader matrix is enforced by a mechanism in the tree              | **NOT VERIFIED**              | `T1` prose only (R5-D-02)           |
| The R4-02 gate would detect a wrong inner-digest formula                        | **NOT VERIFIED**              | it cannot (R5-D-03)                 |
| The salt is load-bearing; the outer preimage hides the amounts; retention works | **VERIFIED WITH LIMITATIONS** | `T2` — see §4                       |
| Commitment is anonymous, erasure is complete, or the system is trust-minimised  | **REJECTED**                  | nothing here supports it            |

**Short version: the commitment spec as text behaves for most properties, but its own normative golden
vector is not reproducible from its own normative formula, and the schema gate that is supposed to
protect it is structurally unable to notice. This is a high-severity documentation/gate defect, not a
runtime exploit — there is no production commitment code yet.**

---

## 1. Method

An **independent verifier** (`.scratch/r5-workstream-d.mjs`) was written from §4.3 alone. It does not
import or call the production `canonicalTerms` / `recomputeCommitment`. Byte assembly is explicit
(`Buffer.concat` of individually constructed pieces), so key order is a property of the verifier, not of
JavaScript object semantics. The production functions are loaded **only at the end**, as a cross-check,
so any divergence is attributable.

Result: **21 passed, 5 failed, 3 findings.** Logs: `.scratch/r5-workstream-d.log`,
`.scratch/r5-workstream-d.json`.

Supporting diagnostic scripts: `.scratch/r5-golden-diagnose.mjs`, `.scratch/r5-separator-test.mjs`,
`.scratch/r5-commitment-verify.mjs`.

---

## 2. R5-D-01 (high) — the normative golden vector is not reproducible from the normative formula

### 2.1 What the spec says

`docs/08_PRIVACY_MODEL.md` §4.3.1 mandates a single `0x00` separator in all three hashes:

```
amount_commitment = SHA-256("shroudx.intent.amount.v1" ‖ 0x00
                            ‖ UTF8(intent_id) ‖ 0x00
                            ‖ UTF8(in_amount_raw) ‖ 0x00
                            ‖ UTF8(min_out_raw))
mm_allowlist_hash = SHA-256("shroudx.intent.mm_allowlist.v1" ‖ 0x00 ‖ UTF8(join(sorted(mm_ids), ",")))
commitment        = SHA-256("shroudx.intent.commitment.v1" ‖ 0x00 ‖ salt[32] ‖ 0x00 ‖ UTF8(canonical_terms_json))
```

§4.3.5 publishes these derived values for the vector `intent …b9`, `in=1000000`, `min_out=950000`,
MM `…a1`, salt `000102…1e1f`:

```
amount_commitment = 03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93
mm_allowlist_hash = c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984
commitment        = d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5
preimage length   = 409 bytes
```

### 2.2 What the formula actually produces

```
$ node .scratch/r5-workstream-d.mjs
amount_commitment formula   : 7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7
amount_commitment published : 03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93
mm_allowlist_hash formula   : f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e
mm_allowlist_hash published : c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984
```

With the **published** inner constants, the outer digest reproduces exactly:

```
outer over published inner : d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5  MATCH
preimage length            : 409 bytes                                                       MATCH
```

With the **formula-derived** inner constants, it does not:

```
outer over derived inner   : fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0
published                  : d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5  DIFF
```

### 2.3 Root cause: the two inner digests were generated with `|`, not `0x00`

`.scratch/r5-separator-test.mjs` tests each separator. With `0x7c` (`|`) **both** inner digests
reproduce the published values; the outer digest reproduces only with `0x00`:

```
sep 0x00 (spec §4.3.1)   amount=7d2e74d9…  mm=f0cb2e70…        (neither matches)
sep 0x7c '|'             amount=03029808…  mm=c35cc6be…        (BOTH match published)
outer with 0x00          d9218c85…  MATCH published
outer with 0x7c          bfa33e77…  no match
```

**The vector mixes two separator conventions:** the inner digests were generated with `|`, the outer
digest with `0x00`. §4.3.1 mandates `0x00` in all three.

### 2.4 Why this matters

- §4.3.5 calls these strings "**these exact strings must appear in every implementation's test suite**".
  An implementation that follows the formula produces `7d2e74d9…` and fails the published vector; an
  implementation that hardcodes the published strings passes the vector but does not implement §4.3.1.
- The outer commitment `d9218c85…` commits to the **wrong inners**. If the formula is authoritative,
  the outer digest for this intent is `fc40892a…`, not `d9218c85…`.
- This is a **normative** document (`D-036` cites it as the single authoritative definition), so a
  third-party implementation cannot tell which value is intended.

### 2.5 Not silently overwritten

A warning erratum was added to `docs/08_PRIVACY_MODEL.md` §4.3.5 pointing at this finding. The formula
and the published constants were **not** changed: choosing whether to fix the formula or the vector is
a reviewed decision that changes `D-036`, the validator fixtures and the database seed rows. Recording
the defect is the deliverable; resolving it is not.

---

## 3. R5-D-03 (high) — the R4-02 gate is structurally blind to the inner formula

`scripts/validate-schema.mjs` declares the two inner digests as **literals**:

```js
const G_AMOUNT = "03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93";
const G_MM = "c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984";
```

It inserts them into `public_terms` and then asserts only:

```js
gRecomputed === G_COMMITMENT && g.commitment === G_COMMITMENT;
```

where `gRecomputed = recomputeCommitment(public_terms, salt)` recomputes the **outer** digest over the
**already-hardcoded** inner constants. It never computes
`SHA-256("shroudx.intent.amount.v1" ‖ …)` or `SHA-256("shroudx.intent.mm_allowlist.v1" ‖ …)`.

Therefore:

- The gate reports `+ R4-02: golden vector reproduces — SHA-256(domain‖0x00‖salt‖0x00‖canonical_json)
matches the published digest` **while the inner digests are wrong**.
- **119/119 passing is not evidence that the §4.3.1 formula is correct.** It is evidence that the outer
  digest is a function of its inputs, which it trivially is.
- The independent verifier's own cross-check confirms the production `recomputeCommitment` agrees with
  the independent implementation (`d9218c85…` over published inners, `fc40892a…` over derived inners).
  So both implementations agree with each other and **disagree with the published vector's
  self-consistency**.

This is the same class as W-014/W-020: a claim ("the golden vector reproduces") that is true of the
narrow thing tested and false of the property a reader would assume.

**Not fixed in this revision.** Adding the inner recomputation to the gate would make `pnpm run verify`
fail immediately (because the published vector is wrong), which is the correct outcome but a visible
red gate. That decision belongs with the R5-D-01 resolution, not with this audit.

---

## 4. What does pass (spec-consistent checks)

These are the properties the spec claims that the independent verifier **confirms**:

| Check                                                          | Result |
| -------------------------------------------------------------- | ------ |
| Salt is load-bearing (different salt ⟹ different digest)       | PASS   |
| Identical terms + different salt ⟹ different commitment        | PASS   |
| Salt must be exactly 32 bytes                                  | PASS   |
| Raw `in_amount_raw` absent from the outer preimage             | PASS   |
| Raw `min_out_raw` absent from the outer preimage               | PASS   |
| `amount_commitment` binds `in_amount_raw`                      | PASS   |
| `amount_commitment` binds `min_out_raw`                        | PASS   |
| `amount_commitment` binds `intent_id` (no cross-intent replay) | PASS   |
| All eight canonical values are JSON **strings**                | PASS   |
| No whitespace in the canonical JSON                            | PASS   |
| Key order is the §4.3.2 table order                            | PASS   |
| No trailing newline                                            | PASS   |
| Pure printable ASCII (no `\u` escapes possible)                | PASS   |
| Re-serialising a re-ordered object yields the same digest      | PASS   |
| A single changed byte in any field changes the digest          | PASS   |
| Outer commitment verifies after the amounts are destroyed      | PASS   |
| Without the amounts the inner digest cannot be confirmed       | PASS   |
| Canonical JSON length 347 chars; outer preimage 409 bytes      | PASS   |

**The limitation these checks carry:** "outer commitment verifies after the amounts are destroyed"
is true because the outer digest covers the inner **digests**, not the amounts. It does not make the
inner digests correct (R5-D-01).

---

## 5. R5-D-02 (medium) — the salt-access matrix is documentation-only

`docs/08_PRIVACY_MODEL.md` §4.3.7 publishes a nine-row reader table and states that six reader classes
get no salt. Per `26_DECISION_LOG.md` process rule 9, a "never happens" claim must name a mechanism
present in the same tree; documentation-only enforcement is `T1` and is **not a control**.

What is actually in the tree:

```
packages/predict-adapter/src/index.ts : export {};
```

There is no route, no query, no policy code. So:

- "No market-maker route reads `intent_commitments`" is **vacuously true** — no route exists at all.
- The retention role's denial of `intent_commitments` **is** a real grant-level mechanism in the DDL
  (it is executed by the validator), but the MM-facing and public-API rows rest on prose alone.

**Disposition:** `T1`, recorded as a limitation. It becomes a control only when the API and its
authorization tests exist (application tests 15–22 in `08_PRIVACY_MODEL.md` §9, none written).

---

## 6. What this workstream does NOT claim

- It does **not** claim the commitment scheme is broken as a privacy mechanism. The formula's structural
  properties (salt, two-level indirection, binding) hold; the defect is the published vector and the
  gate.
- It does **not** claim anonymity or complete erasure. Neither is claimed anywhere, and `R5-D-02`
  reinforces that the salt policy is currently prose.
- It does **not** claim a production implementation exists. `packages/predict-adapter/src/index.ts` is
  `export {}`.

---

## 7. Reproduction

```powershell
node .scratch/r5-workstream-d.mjs         # 21 pass / 5 fail / 3 findings
node .scratch/r5-golden-diagnose.mjs      # inner vs outer, self-consistency
node .scratch/r5-separator-test.mjs       # proves 0x7c for inners, 0x00 for outer
node .scratch/r5-commitment-verify.mjs    # first independent verifier (formula only)
```

These are local, gitignored probes. `r5-workstream-d.mjs` depends only on `node:crypto` and the tracked
documents, so it is trivially reproducible; the others are equally self-contained.

---

## 8. Verdict

**`NOT VERIFIED`.** The commitment specification's normative golden vector contradicts its normative
formula (**R5-D-01**, high), the schema gate cannot detect it (**R5-D-03**, high), and the salt-reader
policy has no enforcement mechanism (**R5-D-02**, medium). The formula's structural properties are
otherwise sound. No privacy claim is strengthened by this workstream, and two are explicitly bounded.
