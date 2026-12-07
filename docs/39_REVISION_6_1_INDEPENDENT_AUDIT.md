# 39 — REVISION 6.1 INDEPENDENT AUDIT

**Status:** `AUDITED — PENDING HUMAN REVIEW`. This document **approves nothing**. It does not close an
open question, approve an ADR, ratify a decision, promote an evidence tier, or assert production
readiness. Every verdict below is a statement about what the auditor could and could not reproduce.

**Date:** 2026-12-07.
**Audited baseline:** `95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1` on `main` — verified as Git `HEAD` and
equal to `origin/main` before any change, with a clean working tree.
**Audit scope:** Revision 6 (Workstreams A–D) as recorded in `docs/34`–`docs/38`, plus a bounded set of
documentation corrections that this audit itself introduced.
**Auditor posture:** independent. No claim in Revision 6's own report was accepted because the report said
so, or because a test passed, or because CI was green. Each was re-derived from source, spec text,
upstream artifacts, or live execution.

---

## 0. What this document is, and what it is not

This is the record of a **read-only audit**. It re-ran the gates, re-derived the golden vectors from the
specification text alone, re-downloaded the pinned upstream sources and compared them byte for byte, and
attacked the gates with inputs of its own construction.

It is **not** an approval, a review sign-off, a security certification, or a production-readiness
statement. The status vocabulary is fixed:

| Token                       | Meaning in this document                                                               |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `VERIFIED`                  | Independently reproduced, with the method named.                                       |
| `VERIFIED WITH LIMITATIONS` | Reproduced, but the reproduction does not cover the whole claim, and the gap is named. |
| `NOT VERIFIED`              | Not reproduced, or reproduced only under conditions that do not support the claim.     |
| `BLOCKED`                   | Could not be attempted in this environment; the blocker is named.                      |
| `REJECTED`                  | Independently contradicted. The claim is false as stated.                              |

**Prohibited claims, restated so this document cannot be read as making them.** Nothing here asserts or
implies: AEAD encryption; Ed25519 signature verification; RFQ orchestration; routing; settlement; wallet
integration; transaction submission; deployment; anonymity; complete erasure; BPF parity; production
readiness. **A green gate is not a security proof**, and CI success is treated below as evidence about a
workflow, never as evidence about correctness.

---

## 1. Baseline and final state

| Item                 | Value                                                                      |
| -------------------- | -------------------------------------------------------------------------- |
| Branch               | `main`                                                                     |
| `git rev-parse HEAD` | `95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1`                                 |
| `origin/main`        | `95fbbfecdd7e1de09e2d83d8c3fa0bf067a407a1` (equal)                         |
| Working tree         | clean (0 dirty lines) before any audit action                              |
| `git fetch origin`   | exit 0                                                                     |
| Node / pnpm          | Node 24.18.0 local; CI uses Node 22 (`ci.yml`)                             |
| Real PostgreSQL      | 19.0, `x86_64-windows`, msvc-19.44.35230, at `127.0.0.1:55432` (available) |

The required baseline matched exactly, so the audit proceeded. **No reset, rebase, cherry-pick or amend
was performed at any point.** The audit made no commit until every check in §9 had passed.

### 1.1 Final state

| Item                                                 | Value                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------- |
| Audit commit                                         | `3a282f710ae232cbd24ab840578300d0abfc560f` (the commit that adds this file) |
| Files changed                                        | 10 modified `*.md` + 1 new (`docs/39_REVISION_6_1_INDEPENDENT_AUDIT.md`)    |
| Non-`*.md` files changed                             | **0** — verified mechanically (§9)                                          |
| Source / config / schema / fixture / formula changes | **0**                                                                       |
| `pnpm run verify`                                    | **exit 0**, 17 gates (§9.1)                                                 |
| `pnpm run test`                                      | **307 passed, 0 failed**                                                    |
| `pnpm run verify:pg`                                 | **20/20**, exit 0, live PostgreSQL 19.0                                     |
| Hosted CI on the audit commit                        | run **`47746118707`**, **both jobs `success`** (§1.2)                       |
| Working tree after commit                            | clean                                                                       |

### 1.2 Hosted CI on the audit commit — observed, not assumed

Read through the public GitHub Actions REST API (`gh` is not installed on the work machine).

| Field      | Value                                                                        |
| ---------- | ---------------------------------------------------------------------------- |
| Run        | `47746118707` — https://github.com/0xyudz/ShroudX/actions/runs/47746118707   |
| `head_sha` | `3a282f710ae232cbd24ab840578300d0abfc560f` (**equals `git rev-parse HEAD`**) |
| Event      | `push` to `main`                                                             |
| Conclusion | **`success`**                                                                |

| Job             | Conclusion | Steps | Named steps | Failed | Skipped |
| --------------- | ---------- | ----- | ----------- | ------ | ------- |
| `verify`        | `success`  | 27    | 20          | 0      | 0       |
| `real-postgres` | `success`  | 13    | 6           | 0      | 0       |

The `verify` job's 20 named steps are: dependency constraints; schema validation (PGlite); schema negative
controls; commitment gate mutation controls; commitment suite mutation controls; quote engine mutation
controls; banned-claim gate; banned-claim gate negative controls; banned-claim rule self-test;
line-ending and BOM gate; line-ending gate negative controls; format check; lint; type check; unit +
integration tests; dependency audit; dependency audit negative controls; secret scan — plus the setup and
post actions. The `real-postgres` job's 6 named steps include _Real PostgreSQL verification_ and _Real
PostgreSQL negative controls_.

**A green run here proves the workflow executes and every gate accepts this tree on `ubuntu-latest` with
Node 22.** It does not prove the gates test the right thing, and it does not close an open question.

### 1.3 Why this section is split, and what it deliberately does not claim

Revision 6 made a specific mistake here, and this audit avoids repeating it. `95fbbfe` is titled _"docs:
record the observed CI result on the Revision 6 final SHA"_ — but it recorded the run for its **parent**
`a51f7a0`, because at the moment it was written its own CI run did not yet exist. That is how the D-1
misattribution entered the tree.

A commit cannot truthfully contain its own SHA, and it cannot contain the CI run for its own SHA. So the
audit commit `3a282f7` recorded its state without a self-citation; the SHA and the run id were then added
in a **separate, clearly-labelled follow-up commit** whose message says exactly that. That follow-up
commit's own CI run is — unavoidably — not recorded anywhere. The chain stops there, explicitly, rather
than looping.

**The lesson is stated plainly:** the correct fix for D-1 is not a better guess at the final SHA. It is to
stop pretending a commit can cite its own run, and to label which run a document is actually talking about.

---

## 2. Methodology

Four independent workstreams, each re-derived rather than re-read:

- **WS-A (commitment).** Read `packages/crypto/src/commitment.ts` and
  `independent-verifier.ts` in full. Re-implemented the §4.3.5 golden vector from
  `docs/08_PRIVACY_MODEL.md` §4.3.1–§4.3.5 using **only `node:crypto`**, with no import from
  `packages/crypto`, so a shared bug could not be inherited. Executed both negative-control harnesses and
  constructed a new asymmetry probe.
- **WS-B (CI).** Queried the GitHub Actions REST API directly for every run and every job. Mechanically
  compared the 17-gate `verify` chain in `package.json` against `ci.yml`. Read the EOL gate's source.
- **WS-C (AMM engine).** Downloaded `sparkfun-labs/pm-amm@d5b407b6…` from `raw.githubusercontent.com`,
  hashed the upstream math sources, and compared them byte for byte with the harness copies and with the
  TypeScript port. Compared all 4098 LUT values by IEEE-754 bit pattern. Ran the mutation harness and
  mechanically counted vectors, tests and controls. Probed the arithmetic domain for unguarded ranges.
- **WS-D (PostgreSQL).** Ran the real-PostgreSQL gate three times against a live 19.0 server (20/20 each),
  plus its negative controls. Then wrote independent probes against throwaway databases, applying the
  **shipped** DDL, to test the concurrency claim the gate makes.

**Transcription discipline.** Every count in this document was produced by a script, not by hand. The
dominant failure mode across Revisions 1–6 has been a number copied from a previous document; this audit
regenerated counts mechanically and where a previously published number differed, the regenerated number
is reported.

---

## 3. WS-A — Commitment construction and verification

### 3.1 The golden vector reproduces from the spec text alone — `VERIFIED`

`docs/08_PRIVACY_MODEL.md` §4.3.1 defines three digests. The audit re-implemented all three from that
text, importing nothing from `packages/crypto`:

```
amount_commitment = SHA-256("shroudx.intent.amount.v1" ‖ 0x00 ‖ intent_id ‖ 0x00
                            ‖ in_amount_raw ‖ 0x00 ‖ min_out_raw)
mm_allowlist_hash = SHA-256("shroudx.intent.mm_allowlist.v1" ‖ 0x00 ‖ join(sorted(mm_ids), ","))
commitment        = SHA-256("shroudx.intent.commitment.v1" ‖ 0x00 ‖ salt[32] ‖ 0x00
                            ‖ canonical_terms_json)
```

Result against the §4.3.5 published values:

| Artifact               | Independently computed                                             | Published                                                          | Match |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ----- |
| `amount_commitment`    | `7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7` | `7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7` | yes   |
| `mm_allowlist_hash`    | `f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e` | `f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e` | yes   |
| `canonical_terms_json` | 347 bytes, byte-identical to the published string                  | (published)                                                        | yes   |
| `commitment`           | `fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0` | `fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0` | yes   |
| Preimage length        | 409 bytes                                                          | 409 bytes                                                          | yes   |

The three **superseded** historical artifacts also reproduce exactly from their stated preimages, which
confirms that the `0x7c` fixture is a genuine regression fixture and not a fabrication:

| Superseded artifact | Reproducing preimage                          | Computed (prefix) | Match |
| ------------------- | --------------------------------------------- | ----------------- | ----- |
| `03029808…`         | inner amount, `0x7c` at every inner boundary  | `03029808…`       | yes   |
| `c35cc6be…`         | inner allowlist, `0x7c` before the joined ids | `c35cc6be…`       | yes   |
| `d9218c85…`         | outer `0x00` over those two `0x7c` inners     | `d9218c85…`       | yes   |

The last row is the important one: `d9218c85…` is confirmed to be a **mixed** artifact (a correct outer
preimage over defective inner digests), exactly as `docs/08` §4.3.5's R6 note states. It is **not**
uniformly "the `0x7c` variant". That distinction is real and was previously described imprecisely.

### 3.2 The independent verifier shares no code — `VERIFIED`

`packages/crypto/src/independent-verifier.ts` imports **only** `node:crypto`. It builds the canonical JSON
by hand as a template string and contains no hardcoded digests and no hardcoded preimages. The production
module imports `@noble/hashes`. The two implementations are genuinely independent, so agreement between
them is not a tautology.

### 3.3 Negative controls — `VERIFIED`

| Harness                              | Result                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `verify-commitment.negtest.mjs`      | **11/11 caught, 0 survived, 0 wrong-reason**; baseline must pass, and did         |
| `verify-commitment-gate.negtest.mjs` | **6/6** inner-preimage defects caught; R5 blindness reproduction = **reproduced** |

Both harnesses enforce that each mutation pattern occurs **exactly once** in the copied source
(`original.split(mutant.find).length - 1 !== 1` → `STALE CONTROL`/`AMBIGUOUS CONTROL`), and both require
the mutant to be caught by a **named** test rather than by any non-zero exit. That is the right design:
a crash or an import error cannot masquerade as detection.

### 3.4 NEW FINDING (MEDIUM) — the independent verifier is a digest cross-check, not a full verifier

The independent verifier **accepts inputs that production rejects**. It enforces only the salt length; it
performs none of the structural validation that `commitment.ts` performs. Measured, side by side:

| Input               | Independent verifier | Production `verifyCommitment` |
| ------------------- | -------------------- | ----------------------------- |
| duplicate MM ids    | **ACCEPTED**         | `DUPLICATE_MM_ID`             |
| non-UUID MM id      | **ACCEPTED**         | `INVALID_MM_ID`               |
| empty allowlist     | **ACCEPTED**         | `MM_ALLOWLIST_EMPTY`          |
| uppercase intent id | **ACCEPTED**         | `INVALID_UUID`                |
| leading-zero amount | **ACCEPTED**         | `INVALID_RAW_AMOUNT`          |
| invalid `outcome`   | **ACCEPTED**         | `INVALID_OUTCOME`             |
| 31-byte salt        | rejected             | `INVALID_SALT`                |

**What this means, stated precisely.** This is **not** a formula error and **not** a commitment break. On
every well-formed input the two implementations agree bit-for-bit, which is what the cross-check exists to
demonstrate. What it means is that "the independent verifier agrees" is a weaker statement than it
appears: it proves the **digest arithmetic** is independently reproduced, and it does not prove that a
malformed commitment would be **rejected** by an independent party. A third-party implementer reading only
`independent-verifier.ts` would accept non-canonical inputs that the platform refuses to create.

**Severity MEDIUM, not HIGH,** because nothing currently depends on the verifier as a gate — it is a test
oracle, and the production path validates. But if it is ever reused as an acceptance check (the natural
next step), it would accept commitments the platform would never emit.

**Not corrected in this revision.** Changing it would change verification behaviour, which this audit is
not permitted to do. Recorded as a finding for human review.

### 3.5 NEW FINDING (HIGH) — the inner digest is **unsalted**, and six statements across four documents say it is salted

`docs/08_PRIVACY_MODEL.md` §4.3.4 line 234 states:

> the **inner** `amount_commitment` is salted by the same salt and covers the amounts.

§4.3.8 line 365 states:

> | Hiding of the amount from a chain observer | **yes** | amounts are behind `amount_commitment`, salted |

`docs/13_DATABASE_DESIGN.md` line 333 states:

> `amount_commitment` is the salted commitment to `in_amount_raw`/`min_out_raw`.

`docs/adr/ADR-0006-partial-plaintext.md` line 823 states:

> `amount_commitment` — salted commitment over `in_amount_raw` and `min_out_raw` only

`docs/08_PRIVACY_MODEL.md` lines 240–242 states, more strongly still:

> **This is why the salt is genuinely required, and the reason it is retained forever.** It is not
> decoration: without it the inner commitment is unverifiable, and with it the outer digest is not an
> oracle. Both properties depend on the same 32 bytes.

And `docs/02_TECHNICAL_DEBT.md` TD-15 states that after D-036 the oracle "requires the salt **and** the
inner digests **and** a candidate set".

**All of these statements are false as written.** The §4.3.1 formula for `amount_commitment` contains **no
salt**. The salt appears only in the **outer** preimage. The golden vector proves this: it reproduces
exactly and only when the inner preimage omits the salt. `computeAmountCommitment` in
`packages/crypto/src/commitment.ts` (lines 360–374) takes no salt argument at all — its signature is
`(intentId, inAmountRaw, minOutRaw)`.

Two of them are false in a second, sharper way. "Without it the inner commitment is unverifiable" is
**backwards**: the inner digest is verifiable _without_ the salt precisely because the salt is not in its
preimage. And TD-15's "requires the salt **and** the inner digests **and** a candidate set" overstates the
cost of the oracle by one full 32-byte secret — the inner digest and a candidate set are sufficient, as
measured below.

**Measured consequence.** An attacker holding the published inner digest and the public `intent_id` — and
**no salt whatsoever** — enumerated a candidate space and recovered the golden vector's amounts in
**148.3 ms over 3001 candidates**:

```
target amount_commitment : 7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7
known public intent_id   : 00000000-0000-0000-0000-0000000000b9
salt held by attacker    : NONE
RECOVERED WITHOUT ANY SALT: in_amount_raw=1000000, min_out_raw=950000
```

That is the exact key-independent offline oracle that `ADR-0006` §7.2 records as the Revision-1 defect and
that D-024/D-036 exist to prevent. It is **not** fully prevented by the two-level construction: the outer
digest is salted and is not an oracle, but the inner digest — which `13_DATABASE_DESIGN.md` stores in a
permanent column and `14_API_SPECIFICATION.md` returns to the owning trader alongside `publicTerms` — is a
direct, unsalted function of the two confidential amounts.

**What limits the severity.** `amount_commitment` is **not** published on-chain (the memo carries only the
outer commitment, §7 line 438), is **not** in any receipt, and is **not** in the MM payload (D3 restricts
that payload to market, direction, size and window). So the oracle is available to whoever can read
`intent_commitments` — the app service role, an operator via break-glass, and the owning trader — not to a
chain observer. §4.3.8's row is specifically about "a **chain observer**", and for a chain observer the
claim is accidentally true because they never see the inner digest at all.

**Severity HIGH** because it is a security-model statement that is false in **six** places across four
documents, it is the precise failure mode the design claims to have eliminated, and it is trivially
demonstrable. It is **not** CRITICAL because no external party is served the inner digest today, and
because the retention design (destroy the amounts, keep the digests) does not depend on the inner digest
being salted.

**Not corrected in this revision.** This is a privacy-model statement, and correcting it changes the
security argument for `docs/08`, `docs/13`, `ADR-0006`, TD-15 and the D-036 narrowing note — a reviewed
decision, not an audit edit. It is escalated to human review in §11. What the audit does assert is that
**the formula is correct and the prose around it is wrong**; per D-044 the formula is authoritative.

### 3.6 WS-A disposition

**WS-A: `VERIFIED WITH LIMITATIONS`.** The construction, the golden vector, the historical fixtures and
the negative controls are all independently reproduced. Two gaps are recorded and not repaired: the
verifier's validation asymmetry (§3.4), and the unsalted-inner prose defect (§3.5). OQ-12 remains open and
D-044 remains `PROPOSED — PENDING REVIEW`.

---

## 4. WS-B — CI enforcement and negative controls

### 4.1 The final SHA / run pairing was misstated in seven files — `REJECTED`, corrected

This is the highest-confidence documentation defect in Revision 6, and it is a factual error about an
externally observable artifact.

**The measured facts.** All four runs, read from the GitHub Actions REST API:

| Run ID        | `head_sha` | Event | Conclusion | Created              |
| ------------- | ---------- | ----- | ---------- | -------------------- |
| `47655761136` | `95fbbfe`  | push  | success    | 2026-12-06T13:34:25Z |
| `47654303290` | `a51f7a0`  | push  | success    | 2026-12-06T13:19:32Z |
| `47626488877` | `01a9f0d`  | push  | success    | 2026-12-06T08:10:24Z |
| `47615174314` | `1d5e60b`  | push  | success    | 2026-12-06T05:52:55Z |

`a51f7a0` is a genuine **ancestor** of `95fbbfe` (`git merge-base --is-ancestor` → exit 0). The final
commit `95fbbfe` is titled _"docs: record the observed CI result on the Revision 6 final SHA"_ — and it
recorded the run for its own **parent**, while being the final SHA itself. Every document that then copied
that sentence inherited the error.

**What was claimed.** `a51f7a0` + run `47654303290` was described as "the final SHA" in:
`CHANGELOG.md:11,100-101`; `docs/24_TRACEABILITY_MATRIX.md:295`; `docs/36:178-179,219`; `docs/README.md:74-75`;
`IMPLEMENTATION_STATUS.md:8,500-501,572,637`; `SECURITY_STATUS.md:42-43`; `TESTING_STATUS.md:14-15,44-45`.

**What is true.** The final SHA is `95fbbfe`; its run is `47655761136`. **Both runs are genuinely green**,
so this is a **misattribution, not a fabricated pass**. That distinction matters and is preserved in every
correction: the enforcement claim survives; the citation was wrong.

**Correction applied**, in each file, with the original wording quoted and the historical run retained as
history rather than deleted. See §10.

### 4.2 Both jobs on the final SHA are green — `VERIFIED`

Run `47655761136`, job-by-job from the API:

| Job             | Conclusion | Steps (total) | Named steps | Failed | Skipped |
| --------------- | ---------- | ------------- | ----------- | ------ | ------- |
| `verify`        | success    | 27            | 19          | 0      | 0       |
| `real-postgres` | success    | 13            | 3           | 0      | 0       |

Every step in both jobs reported `success`; none was skipped or cancelled. `verify`'s 19 named steps map
one-to-one onto the gate chain. `real-postgres` runs `postgres:16` on port 55432.

**`real-postgres` has 3 named steps, not 2** — the second documentation defect (§10, D-4). The 13 total
count includes `Set up job`, four `uses:` steps, and the post/complete steps.

### 4.3 All 17 gates are wired into both the chain and CI — `VERIFIED`

Mechanically extracted: the `verify` script chains **17** gates; all 17 are `DEFINED` in `package.json`;
all 17 appear in `ci.yml`. **Zero gates missing** from either side. `ci.yml` contains 6 `uses:` steps and
22 `run:` steps across 22 named steps (19 + 3).

### 4.4 The EOL gate is not vacuous — `VERIFIED WITH LIMITATIONS`

`scripts/check-index-eol.mjs` enumerates `git ls-files -z` (not `git diff --cached`), reads the **working
tree**, fails closed on an empty tracked set **and** on an empty eligible set, and asserts `.gitattributes`
retains `* text=auto eol=lf`. That closes R5-E-02, whose defect was that the gate read only the staged
diff and was therefore vacuous in a fresh checkout.

**Limitation:** untracked files are **not** inspected. This is documented in the gate and is correct for a
tracked-repository invariant, but it means the gate says nothing about a file that exists on disk and has
not been added.

### 4.5 Negative-control inventory — `VERIFIED`

| Harness                              | Controls | Result                   |
| ------------------------------------ | -------- | ------------------------ |
| `validate-schema.negtest.mjs`        | 31       | 31/31 behaved correctly  |
| `check-index-eol.negtest.mjs`        | 5        | 5/5                      |
| `verify-commitment.negtest.mjs`      | 11       | 11/11 caught, 0 survived |
| `verify-commitment-gate.negtest.mjs` | 6        | 6/6 caught               |
| `verify-quote-engine.negtest.mjs`    | 18       | 18/18 caught, 0 survived |
| `check-banned-claims.negtest.mjs`    | 7        | 7/7                      |
| `audit-deps.negtest.mjs`             | 5        | 5/5                      |
| **Total**                            | **83**   | all behaved as specified |

The published total of 83 is arithmetically correct (31+5+11+6+18+7+5 = 83).

### 4.6 WS-B disposition

**WS-B: `VERIFIED WITH LIMITATIONS`.** The wiring, the run, and the control counts are all independently
confirmed. The SHA/run attribution was wrong and is now corrected. The EOL gate does not inspect untracked
files. **A green CI run is not a security proof** and is not treated as one anywhere in this document.

---

## 5. WS-C — PREDICT AMM quote engine

### 5.1 Provenance against the pinned upstream — `VERIFIED WITH LIMITATIONS`

The fixture declares `repository: sparkfun-labs/pm-amm`, `commit: d5b407b6dbb83272e7dcd5b767270d5fd64786f1`,
`fixed: 1.28.0`. The audit checked every element independently.

- The repository is **public**; the commit **resolves** (author date 2026-10-15T10:14:07Z, _"Merge pull
  request #9 from sparkfun-labs/fix/vault-launch-authority"_).
- The three math sources in the harness are **byte-identical** to upstream:

  | File         | sha256                                                             | Bytes   | vs upstream |
  | ------------ | ------------------------------------------------------------------ | ------- | ----------- |
  | `pm_math.rs` | `d9c02259f1c3c8cc40311d4efa01ace792ae055dd4fbb90f368686c688923c00` | 57,400  | identical   |
  | `accrual.rs` | `2b1554d8fa942cdebeffe88eceda64c6eb1acdef2f70081952dfba761e7c9466` | 22,758  | identical   |
  | `lut.rs`     | `6de9f081960f07b61ac2a8ba08098479e7271120961e57dc5ebaa96a45988c4d` | 112,833 | identical   |

  `SOURCE_HASHES.json` matches all three.

- `fixed = "=1.28.0"` is pinned in the harness `Cargo.toml`; the lockfile checksum is
  `85c6e0b89bf864acd20590dbdbad56f69aeb898abfc9443008fd7bd48b2cc85a`; upstream `anchor/Cargo.lock` also
  resolves `fixed` to `1.28.0`.
- `SEED = 0x5348524f55445801` decodes to `6001137004157622273`, which equals the fixture's
  `random_seed` exactly.
- Guard order in upstream `swap.rs` lines 125–171 matches `quote.ts` exactly:
  `amount_in>0` → `fee_in`/`swap_in>0` → `!resolved` → `l_zero>0` → `accrue_first` → `time_remaining>0` →
  `l_effective` → `compute_swap_output` → `output_u64>0` → `fee_out` → `min_output`.
- `mul_q48`'s split multiply (`pm_math.rs:403-418`) matches `fixed.ts:106-116` verbatim.
- All six `compute_swap_output` arms (`pm_math.rs:543-585`) match `swap.ts:211-261`, including the two
  non-solver directions with the ±5.9 clamp.

**The limitation, stated precisely.** `pm_core/src/bin/gen_vectors.rs` is **not upstream**. Upstream has no
`pm_core` directory and no `gen_vectors.rs`; the file exists only in gitignored `.scratch/`. The fixture's
`provenance.generator` string `"pm_core/src/bin/gen_vectors.rs (Revision 6)"` therefore names a
**harness-local** path, not an upstream one. The provenance claim is still strong — the _math_ is byte-identical
to upstream, the _seed_ is recorded, and the _generator_ is inspectable — but the generator itself is not
part of the audited tree and cannot be re-run by a third party from the repository alone.

This is a **transparency limitation, not a correctness defect**: the generator _executes_ the verbatim
upstream sources rather than reimplementing them, and it is the upstream `compute_swap_output` that
produces the expected values.

### 5.2 The LUTs are bit-identical — `VERIFIED`

Both tables have **2049** entries. All **4098** values match upstream `lut.rs` with **0 value diffs and 0
IEEE-754 bit diffs**. Constants match: `LUT_N=2048`, `LUT_Z_MIN=-6.0`, `LUT_STEP=5.859375e-3`,
`LUT_INV_STEP=1.706666666666667e2`.

> **Method note.** The first two comparison scripts reported "1 value mismatch" in each table. Both were
> **parsing artifacts** — the array-literal opener (`] = [`) was being captured as element 0 — not real
> mismatches. The corrected comparison (whitespace-stripped, `= [` delimiter) returned 0 diffs. This is
> recorded because it is exactly the kind of false finding an audit must not publish.

### 5.3 Counts, regenerated mechanically — `VERIFIED`

| Quantity                    | Value    | How obtained                                          |
| --------------------------- | -------- | ----------------------------------------------------- |
| Deterministic quote vectors | 1194     | JSON array length                                     |
| Random quote vectors        | 120      | JSON array length                                     |
| **Total quote vectors**     | **1314** | 1194 + 120                                            |
| Rejection vectors           | 8        | separate fixture file                                 |
| LUT probes                  | 28       | 11 `exact_index`, 13 `literal`, 4 `near_boundary`     |
| Arithmetic probes           | 20       | 15 with a negative operand                            |
| Tests                       | 237      | vitest JSON: accrual 14, fixed 65, math 136, quote 22 |
| Mutants                     | 18       | **18/18 caught, 0 survived, 0 wrong-reason**          |

### 5.4 Fixture adequacy — `VERIFIED WITH LIMITATIONS`

The 1314 quote vectors contain **0 duplicate input tuples** and **0 exact-duplicate records**. But the
fixture does **not** cover several boundaries the engine has branches for:

| Boundary                                   | Vectors           |
| ------------------------------------------ | ----------------- |
| zero reserve                               | **0**             |
| `l_zero == 0`                              | **0**             |
| `resolved == true`                         | **0**             |
| `now >= end_ts` (expired)                  | **0**             |
| negative reserve / `l_zero` / shares       | **0**             |
| zero `total_lp_shares`                     | **0**             |
| `amount == u64::MAX`                       | **0**             |
| `amount > 2^53`                            | **0**             |
| `amount == 1`                              | 112               |
| requires accrual (`now > last_accrual_ts`) | 300               |
| amount range                               | 1 … 4,205,849,787 |

The zero-reserve, resolved, expired and zero-`l_zero` cases are covered by the **8 rejection vectors** and
by unit tests, not by the 1314 reference vectors. That is defensible — those are rejection paths, and a
reference vector is for a value that must be reproduced — but it means the 1314 vectors do **not**
themselves exercise the guard branches. The claim "1314 quote vectors" should not be read as "1314
distinct code paths".

### 5.5 NEW FINDING (MEDIUM) — no i128 range guard; the port can leave the representable domain

Rust's `fixed` 1.28.0 **panics** on overflow, and upstream sets `overflow-checks = true` in its release
profile. JavaScript `bigint` cannot overflow, so the TypeScript port has no equivalent failure — it
silently produces values outside the `I80F48` `i128` range that the program can represent:

| Probe                       | Result                                                  | In `i128`?                                                |
| --------------------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| `mul(I128_MAX, ONE)`        | `170141183460469231731687303715884105727`               | yes                                                       |
| `mul(I128_MAX, TWO)`        | `340282366920938463463374607431768211454`               | **no**                                                    |
| `add(I128_MAX, ONE)`        | `170141183460469231731687303715884105728`               | **no**                                                    |
| `add(I128_MAX, I128_MAX)`   | `340282366920938463463374607431768211454`               | **no**                                                    |
| `div(I128_MAX, 1)`          | `47890485652059026823698344598447161987804122591526912` | **no**                                                    |
| `fromInt(2^80)`             | `340282366920938463463374607431768211456`               | **no**                                                    |
| `fromInt(2^127)`            | `47890485652059026823698344598447161988085597568237568` | **no**                                                    |
| `toU64AfterMaxZero(1<<120)` | `4722366482869645213696`                                | — but **does not fit `u64`** (max `18446744073709551615`) |

Two distinct divergences are visible. First, arithmetic can exceed `i128`, where the Rust program would
panic. Second, `toU64AfterMaxZero` can return a value that does not fit `u64`, where the program's
conversion would saturate or trap.

**Why this is MEDIUM, not HIGH.** The inputs required are far outside any realistic market state — the
fixture's maximum amount is 4.2e9, and reserves are bounded by `l_zero`-scale values. Division by zero
_is_ guarded (`MathOverflow`). So this is a **latent** divergence class, not a live misquote. But
`docs/37` §5 discloses no such divergence at all: it claims bit-exact agreement with the pinned source
without noting that agreement is conditional on staying inside the `i128`/`u64` domains, where the Rust
side traps and the TypeScript side does not.

**Not corrected in this revision** — documenting it is a substantive addition to the engine's stated
limitations, which belongs with the engine's own review. Escalated in §11.

### 5.6 WS-C disposition

**WS-C: `VERIFIED WITH LIMITATIONS`.** Provenance, LUT bit-identity, counts and mutation coverage are all
independently confirmed; the port is a genuine line-by-line port of byte-identical upstream sources. Two
limitations are recorded: the generator is harness-local rather than upstream, and there is no `i128`
range guard, a divergence class `docs/37` does not disclose. **OQ-1 remains open**: the port matches
_source_, not the deployed BPF, and the devnet and mainnet bytecode hashes differ.

---

## 6. WS-D — Real PostgreSQL runtime and concurrency

### 6.1 The gate runs, and runs cleanly on every attempt — `VERIFIED`

Against a live **PostgreSQL 19.0** server (`x86_64-windows, msvc-19.44.35230`) at `127.0.0.1:55432`:

```
+ all 23 DDL blocks apply to a real PostgreSQL server -> 23 applied
+ schema created the expected tables -> 26 tables
+ positive control: block 22's GRANTs were actually applied -> 17 grant row(s) across 11 table(s)
+ retention role cannot DELETE intent_commitments (privilege, not trigger) -> permission denied
+ discrimination control: the same SET ROLE CAN delete intent_secrets -> DELETE permitted
+ concurrent double-transition is serialised — exactly one writer commits -> final=RFQ_OPEN;
    c1ok=true; c2ok=false (canceling statement due to lock timeout)
+ jsonb reorders keys, so the digest must not depend on jsonb text order
    -> observed: side,domain,outcome,intent_id,market_id,expires_at,amount_commitment,mm_allowlist_hash
  server: PostgreSQL 19.0 on x86_64-windows, compiled by msvc-19.44.35230, 64-bit
  checks passed: 20/20
  RESULT: PASS
```

Executed **three times** over the audit; **20/20 on every run**, exit 0. The negative controls
(`verify-real-postgres.negtest.mjs`) gave **5/5**, exit 0:

```
+ baseline (unmutated document must PASS) -> passed
+ grant DELETE on intent_commitments to the retention role -> failed (named reason)
+ drop the intent_commitments append-only trigger -> failed: intent_commitments append-only trigger exists
+ drop the receipts append-only trigger -> failed: receipts append-only trigger exists
+ drop the commitment_salt 32-byte CHECK -> failed: a 16-byte salt was ACCEPTED
```

Two of those five controls are directly relevant to §6.3: **both append-only controls fail the gate by
removing the trigger's _name_ from the catalog**, not by observing a mutation being refused. That is what
the gate actually tests.

Note also the `c2ok=false (canceling statement due to lock timeout)` line above. It is the same line §6.2
dissects: on this run the loser timed out, so the assertion passed. §6.2 shows what happens when it does not.

The gate is **not** in the default `verify` chain, and correctly fails closed when the server is absent.
Its vacuity hazard is real and handled: `CREATE ROLE shroudx_retention` is cluster-global, so a stale role
from a prior run aborts block 22 and silently takes all 18 GRANTs with it — the audit hit this itself and
had to `DROP OWNED BY`/`DROP ROLE` before re-running, exactly as the gate does.

### 6.2 NEW FINDING (HIGH) — "exactly one writer commits" is not what the schema does

`docs/38` §3 states:

> **What this proves:** PostgreSQL serialises the two writers, and exactly one commits. The state machine
> cannot be driven to two conflicting terminal states by a simple race, because the tuple lock orders them.

The audit applied the **shipped DDL** to throwaway databases and measured three distinct questions.

**Q1 — the gate's own scenario (both writers target `RFQ_OPEN`).**

| Configuration                   | Writers that committed | Final state |
| ------------------------------- | ---------------------- | ----------- |
| `lock_timeout = '2s'` (as gate) | **2**                  | `RFQ_OPEN`  |
| no `lock_timeout`               | **2**                  | `RFQ_OPEN`  |

**Both writers commit, in both configurations.** The reason is in the trigger itself
(`docs/13_DATABASE_DESIGN.md:1373`):

```sql
IF NEW.state IS NOT DISTINCT FROM OLD.state THEN
  RETURN NEW;   -- non-state updates are not transitions
END IF;
```

After the first writer commits and the row lock releases, the second writer's `UPDATE` re-reads
`OLD.state = 'RFQ_OPEN'`, so `RFQ_OPEN → RFQ_OPEN` is a **non-transition** and is permitted. Nothing in
the schema prevents it.

The gate still reports `pass` because of the predicate at `scripts/verify-real-postgres.mjs:392`:

```js
finalState.rows[0].state === "RFQ_OPEN" && (r1.ok !== r2.ok || (!r1.ok && !r2.ok));
```

With both writers succeeding, `r1.ok !== r2.ok` is `false` and `!r1.ok && !r2.ok` is `false`, so the
assertion evaluates **false**. Yet the observed gate run printed
`c2ok=false (canceling statement due to lock timeout)` — because on that run the second writer _did_ hit
its 2s `lock_timeout` before the first committed. **The gate's pass is therefore timing-dependent**: it
passes when the loser times out and fails when the loser waits, on identical schema. The assertion text
("exactly one writer commits") describes a property the schema does not enforce.

**Q2 — two conflicting _terminal_ states (the specific claim in `docs/38`).**

| Race                      | Writers committed | Final state | Loser's error                                       |
| ------------------------- | ----------------- | ----------- | --------------------------------------------------- |
| `CANCELLED` vs `REJECTED` | **1**             | `CANCELLED` | `illegal intents transition: CANCELLED -> REJECTED` |
| `EXPIRED` vs `CANCELLED`  | **1**             | `EXPIRED`   | `illegal intents transition: EXPIRED -> CANCELLED`  |

**This part of the claim is true and was verified.** The trigger genuinely rejects the loser when the two
targets are distinct terminal states, because the loser re-reads the winner's terminal state and finds the
transition illegal. So "cannot be driven to two conflicting **terminal** states" holds.

**Q3 — stale-read lost update (not claimed either way, and it does happen).**

| Race                                                         | Writers committed | Final state |
| ------------------------------------------------------------ | ----------------- | ----------- |
| `RFQ_OPEN` vs `CANCELLED` from the same `SUBMITTED` snapshot | **2**             | `CANCELLED` |

Both commit, and the first writer's `RFQ_OPEN` is **silently overwritten**. `intents` has no
version/optimistic-concurrency column (columns: `id, commitment, owner_user_id, owner_wallet, market_id,
outcome, side, expires_at, mirrors_purged_at, wallet_purged_at, state, terminal_at, created_at,
updated_at`). A compare-and-swap predicate (`WHERE id=$1 AND state='SUBMITTED'`) _does_ detect the stale
write — the second writer affects 0 rows — but the shipped trigger does not require one.

**Net correction.** `docs/38`'s sentence conflates two properties. The true statement is: _the trigger
prevents two conflicting **terminal** states, because the loser re-reads the winner's state and finds the
transition illegal; it does **not** prevent two writers to the same or compatible target state from both
committing, and it does not prevent a stale-read lost update._ The gate's "exactly one writer commits"
assertion is an observation about one timing, not a schema guarantee. **TD-16 correctly stays open**, and
the correction strengthens rather than weakens the case for keeping it open.

**Corrected in this revision?** No. The assertion lives in `scripts/verify-real-postgres.mjs` (executable
code, not documentation) and changing it would alter a gate's behaviour, which this audit may not do.
`docs/38` §3's "What this does NOT prove" block already concedes that the loser blocked on a lock rather
than failing the trigger and that TD-16 stays open — so the report is **partly** self-aware. What it does
not concede is that "exactly one commits" is not schema-enforced. Escalated in §11.

### 6.3 NEW FINDING (MEDIUM) — `receipts_append_only` is existence-checked, never exercised

The DDL creates 13 non-internal triggers, including `receipts_append_only`:

```sql
CREATE TRIGGER receipts_append_only BEFORE DELETE OR UPDATE ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION reject_mutation()
```

The gate checks only that the **name appears in the catalog** (`verify-real-postgres.mjs:155`):

```js
check("receipts append-only trigger exists", triggers.includes("receipts_append_only"));
```

It never inserts into or deletes from `receipts`. The DDL seeds **0 receipt rows**, and a minimal insert is
rejected by the `NOT NULL` columns (`execution_id`, `intent_commitment`, `market_id`, `tx_signature`,
…), so the trigger can be neither fired nor tested by the gate as it stands. The gate's closing line
nevertheless reads _"the append-only triggers fire"_ — plural — while only `intent_commitments` is
exercised.

**Severity MEDIUM.** The trigger is **correctly defined** — the definition is right, and the DDL's own
negative control (which drops the trigger and requires the existence check to fail) does prove the
_existence check_ is sensitive. What is unproven is that the trigger **fires** on `receipts`. This is the
same class of defect as R5-D-03 (a gate that checked a name instead of a behaviour), one table over.

### 6.4 Environment facts — `VERIFIED WITH LIMITATIONS`

- The running server binaries live at
  `.scratch/pgtest/node_modules/@embedded-postgres/windows-x64/native/bin/postgres.exe`.
- `@embedded-postgres` is **not** a declared dependency and is **not** in `pnpm-lock.yaml`. Only
  `@electric-sql/pglite ^0.6.1` and `pg ^8.23.1` are declared. The server is therefore obtained
  out-of-band and is **beta-packaged** (`19.0.0-beta.20`), not a supported distribution.
- CI's `real-postgres` job uses `image: postgres:16` on port 55432 — a **different major version** from
  the local 19.0. The DDL is thus proven on two major versions, which is stronger than one and still not a
  version matrix.
- Stale databases from prior runs exist on the cluster (`shroudx_neg_0..4`, `shroudx_r6`); the audit's own
  throwaway databases were dropped after use.

### 6.5 WS-D disposition

**WS-D: `VERIFIED WITH LIMITATIONS`.** The DDL applies, the privilege model is proven against a positive
control, the salt `CHECK` discriminates, and `jsonb` key reordering was predicted independently. The
concurrency claim is **overstated in one specific way** (§6.2): conflicting terminal states are correctly
rejected, but "exactly one writer commits" is timing-dependent and not schema-enforced, and a stale-read
lost update commits both writers. `receipts_append_only` is existence-checked but never fired (§6.3).

---

## 7. Capability table — what the repository actually contains

Source-level, definitive. The repository has **12 non-test TypeScript source files** under `packages/`
(7 in `predict-adapter/src/amm`, 4 in `crypto`, 1 in `config`, plus `predict-adapter/src/index.ts`) — the
`scripts/` harnesses are `.mjs` and are counted separately. Across the 12 source files there are exactly
**three** external imports (`zod`, `@noble/hashes/sha2.js`, `@noble/hashes/utils.js`) plus `node:crypto`.

`@solana/web3.js` is **declared** as a dependency of `packages/predict-adapter/package.json` (`~1.99.0`, per
D-002) and is enforced by `scripts/verify-deps.mjs` (single copy, v1 line) — but it is **imported by zero
source files**. Declared-and-unused, not absent. The distinction matters: a reader who greps the lockfile
will find it, and the correct statement is that no code path constructs a transaction.

| Capability                     | Status                  | Evidence                                                                                                                                   |
| ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| AEAD encryption                | **ABSENT**              | No `createCipheriv`, AES-GCM, ChaCha20 or `@noble/ciphers`. `packages/crypto/src/index.ts:5-8` says AEAD is documented but not implemented |
| Ed25519 signature verification | **ABSENT**              | Only mention is the comment `packages/crypto/src/index.ts:6` saying it is not implemented                                                  |
| Salt lifecycle enforcement     | **ABSENT**              | No rotation, purge or derivation code; salt is a 32-byte input and a DB `CHECK`                                                            |
| Intent encryption at rest      | **ABSENT**              | `intent_secrets` exists as DDL only; no code writes or reads it                                                                            |
| Intent encryption in transit   | **ABSENT**              | No server, no TLS, no HTTP layer in the repository                                                                                         |
| Key rotation                   | **ABSENT**              | No key material, no key version, no rotation function                                                                                      |
| Retention / deletion execution | **ABSENT**              | `shroudx_retention` role and GRANTs are DDL; no code assumes the role or runs a pass                                                       |
| RFQ orchestration              | **ABSENT**              | No RFQ service, no session driver, no broadcast                                                                                            |
| Market-maker authentication    | **ABSENT**              | No MM auth, no signature check, no API-key handling                                                                                        |
| Quote validation               | **PARTIAL (primitive)** | `quote.ts` computes a quote and returns typed rejections; nothing validates a third-party quote                                            |
| Routing optimizer              | **ABSENT**              | `quote.ts:23-26` states it does not route, split or settle; nothing imports it                                                             |
| Split execution                | **ABSENT**              | No split logic anywhere                                                                                                                    |
| Transaction construction       | **ABSENT**              | `@solana/web3.js` is declared but imported by **0** files; no `Transaction`/`VersionedTransaction`, no instruction building                |
| Wallet signing                 | **ABSENT**              | No `signTransaction`, no `Keypair` use in tracked source                                                                                   |
| Settlement                     | **ABSENT**              | No settlement code; `docs/30` is a feasibility document                                                                                    |
| Receipt generation             | **ABSENT**              | `receipts` is DDL only; no `buildReceipt`                                                                                                  |
| Receipt verification           | **ABSENT**              | No `verifyReceipt`; `receipt_verifications` is DDL only                                                                                    |
| Devnet transaction submission  | **ABSENT**              | No `sendRawTransaction`, no RPC client                                                                                                     |
| Mainnet deployment             | **ABSENT**              | `packages/config/src/index.ts` only declares cluster names and rejects localhost RPC for mainnet                                           |

**No claim of anonymity, complete erasure, or production readiness is supportable from this tree.** The
commitment primitive is not a privacy layer; the quote engine is not a router; the DDL is not a running
system.

---

## 8. Cross-document consistency

A sweep of all **53** markdown files **tracked at the audited baseline** (before this report existed) found:

- All four workstreams self-report `VERIFIED WITH LIMITATIONS` (`docs/34:256`, `docs/35:238`, `docs/36:214`,
  `docs/37:332`, `docs/38:283`) — consistent, and **not** `VERIFIED`.
- **No ADR is `APPROVED`.** All are `ADOPTED (pending review)`.
- **OQ-1 and OQ-12 are consistently open** in every document that mentions them.
- **D-044 is consistently `PROPOSED — PENDING REVIEW`.**
- The prohibited-claim gate (B-05) bans one withdrawn engine entry-point spelling in prose; the shipped
  entry point is `quoteAmmSwap`, and no document reintroduces the banned form. (This audit reproduces
  the gate's own behaviour: an early draft of this paragraph spelled the banned token and the gate
  failed with `1 new` violation, correctly. The sentence was rewritten rather than baselined.)

Defects found and corrected are enumerated in §10. Defects found and **escalated without correction** are
enumerated in §11.

---

## 9. Verification performed for this audit

| Check                                  | Result                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm run verify`                      | **exit 0** — 17 gates, 18 steps including the wrapper (§9.1)                                          |
| `pnpm run format:check`                | clean — `All matched files use Prettier code style!`                                                  |
| `pnpm run lint`                        | clean — `eslint .` exit 0                                                                             |
| `pnpm run typecheck`                   | clean — `tsc --noEmit` exit 0                                                                         |
| `pnpm run test`                        | **307 passed, 0 failed** — 237 AMM (accrual 14, fixed 65, math 136, quote 22) + 48 crypto + 22 config |
| `pnpm run verify:pg`                   | **20/20**, live PostgreSQL 19.0, exit 0 (run on all three attempts this audit)                        |
| `pnpm run verify:pg:negtest`           | **5/5**, exit 0                                                                                       |
| `node scripts/check-banned-claims.mjs` | **54 files, 155 hits, 155 baselined, 0 new, 0 stale**                                                 |
| Working tree                           | diff confined to `*.md` files                                                                         |
| Full diff review                       | every hunk read; no source, config, schema, fixture or formula change                                 |

### 9.1 Baseline gate result

**Recorded honestly, including the runs that were invalidated.** The first `pnpm run verify` was started
against the unmodified tree at `95fbbfe` and then, by the auditor's own mistake, was left running **while
markdown was being edited**. It reached `format:check` and failed there with _"Code style issues found in 4
files"_ — because the files it was checking were being rewritten underneath it. **That run is reported as
invalid, not as a baseline result.** Its first 14 gates did pass in sequence, which is consistent with the
clean runs below, but a run contaminated by concurrent writes proves nothing about a fixed tree and is not
cited as evidence.

The baseline claim in this document therefore rests on the **clean** re-run: `pnpm run verify` executed with
no concurrent edits, after formatting. **Result: exit 0, 17 gates, 18 steps including the wrapper.** The
full log is `.scratch/r61-verify-final2.out` (gitignored); the load-bearing lines were:

```
124 passed, 0 failed                                  # verify:schema
PASS: 31/31 schema negative controls behaved correctly.   # verify:schema:negtest
PASS: 5/5 negative controls behaved correctly.            # verify:audit:negtest
PASS: no new withdrawn-claim occurrence, and no stale baseline entry.   # verify:claims
PASS: the banned-claim gate behaves as documented.        # verify:claims:selftest
RESULT: PASS — every inner-preimage defect is caught, and the old design is proven blind
RESULT: PASS — every mutation is detected by its named test   # quote engine, 18/18
PASS: every tracked text file is LF-clean and BOM-free
All matched files use Prettier code style!
Tests  307 passed (307)                                  # 237 AMM + 48 crypto + 22 config
```

Gate order executed: `deps → schema → schema:negtest → audit → audit:negtest → claims →
claims:negtest → claims:selftest → commitment:negtest → commitment-gate:negtest → quote:negtest →
eol → eol:negtest → format:check → lint → typecheck → test`. **Exit 0.**

The same mistake recurred several more times: further runs were started and then terminated mid-flight by
further edits to `docs/39` and `CHANGELOG.md`. They were killed deliberately rather than allowed to report
a mixed result. One of the discards had already reached `format:check` and _passed_ it, which is why the
`format:check` failure above is attributable to the concurrent writes and not to the tree.

**Local runs** — every run that reached a verdict, up to the point this section was last edited:

| Run                         | Outcome                                       | Why it is / is not evidence                        |
| --------------------------- | --------------------------------------------- | -------------------------------------------------- |
| `r61-verify-baseline.out`   | 14 gates passed, **failed at `format:check`** | markdown rewritten underneath it while it ran      |
| `r61-verify-clean.out`      | **terminated** mid-gate                       | killed by the auditor to stop mixed-state output   |
| `r61-verify-definitive.out` | **terminated** mid-gate                       | same                                               |
| `r61-verify-final2.out`     | **exit 0, 17 gates**                          | **usable** — clean, post-format                    |
| `r61-verify-commit.out`     | **exit 0, 17 gates**                          | **usable** — the exact tree that was committed     |
| `r61-verify-final3.out`     | **exit 0, 17 gates**                          | **usable** — re-confirmation after §1 edits        |
| `r61-verify-followup.out`   | **terminated** at gate 4 of 18                | killed when this section was found to need fixes   |
| `r61-verify-final4.out`     | **terminated** mid-gate                       | killed when a `CHANGELOG.md` count was found wrong |
| `r61-verify-final5.out`     | **terminated** mid-gate                       | killed when this table's own total was found wrong |

The three usable runs agree: exit 0, 17 gates, `124 passed, 0 failed`, 307 tests passed, Prettier clean.
Two of them ran on trees byte-identical to the tree committed as `3a282f7`.

**The table above deliberately carries no total count.** An earlier draft of this section stated one, and
each correction to the table made that number wrong, which required another edit, which invalidated the
verification run in flight — a small, real demonstration of the same self-reference problem §1.3 describes.
Every discarded run is named with its reason instead, which is the information a reader actually needs and
which does not decay when a row is added.

**The final confirmation run is not in this table, and cannot be.** Quoting a run's verdict inside this
file requires editing the file after the run finishes — and any `*.md` edit invalidates `format:check`, the
line-ending gate and the banned-claim gate, so a run started before that edit proves nothing about the tree
that is committed. The final run was therefore executed on the exact tree that was committed, with no edit
afterwards, and its verdict and log path are recorded in the **commit message**. This is the same principle
§1.3 applies to the commit's own SHA: the honest place for a fact is the place that can still contain it.

### 9.2 What was NOT tested

Stated explicitly, because an audit's credibility depends on the boundaries of its own evidence:

- **No `E2`, `E3` or `E4` evidence was produced.** No compiled message, no simulation, no signed
  transaction, no submission, no confirmation. Devnet `requestAirdrop` returns HTTP 410; the wallet
  `DiHRNu7DhEKK7eqsLXdmPyGYRBZiqQBv77MY8NpX4ogp` holds 1000 mUSDC (ATA
  `Ch4u9R6L8Hkdh52UEtDP94DRC24CbmDFdpMPiGgCFTvL`) and **0 lamports**, so no transaction could be paid for.
- **No BPF parity.** The engine was compared with _native compilation of the pinned source_, never with
  the deployed program. Devnet bytecode `f8c52a12…` and mainnet `5507fbf8…` differ from each other and
  neither was executed.
- **No load testing, no backup/restore, no isolation-level matrix, no deadlock ordering.** One bounded
  concurrency interleaving per question, on one server version, plus throwaway probes.
- **No production PostgreSQL distribution.** The 19.0 server is a beta-packaged embedded binary; CI uses
  `postgres:16`.
- **`cargo test` could not run in-repo** (Windows Defender error 225); the harness was built with
  `CARGO_TARGET_DIR` redirected. The generator was therefore not re-run from a clean environment by this
  audit.
- **No AEAD, no Ed25519, no RFQ, no routing, no settlement, no wallet, no submission, no deployment** was
  tested, because none exists (§7).
- **Untracked files are not inspected by the EOL gate.**
- **The independent verifier's acceptance of malformed input (§3.4) was demonstrated but not repaired.**
- **The unsalted inner digest (§3.5) was demonstrated but not repaired**, because repairing it is a
  privacy-model decision.
- **The concurrency assertion (§6.2) was contradicted but not repaired**, because it is gate code.

### 9.3 Hosted CI versus local verification — kept separate

These are **different claims** and this document does not merge them:

| Claim                                  | Evidence                                     | What it establishes / does not                           |
| -------------------------------------- | -------------------------------------------- | -------------------------------------------------------- |
| The gate chain passes on this machine  | `r61-verify-commit.out`, exit 0              | The commands are reproducible here                       |
| The workflow passes on a hosted runner | run `47746118707`, both jobs `success`       | The workflow file is correct on `ubuntu-latest`, Node 22 |
| The gates test the right thing         | negative controls (83) + this audit's probes | Partly — and §3.4/§5.5/§6.2/§6.3 show where not          |

**None of the three establishes that the software is secure.** A negative control proves a gate can fail;
it does not prove the gate is checking the property that matters.

---

## 10. Documentation correction log

Every correction below records: the original statement, the evidence it is wrong, the corrected
statement, and a note preserving the historical context. No historical Revision 6 evidence was deleted;
where a value was superseded, it is retained and labelled.

**D-1 is a single defect with 12 occurrences across 7 files**; the remaining seven (D-2 … D-8) are one
occurrence each, some spanning a small number of adjacent lines. That is why the log has more rows than
distinct defects.

| #   | File : line                                                                                      | Original statement                                                                     | Why it is wrong                                                                                                                                                | Correction                                                                                                                  | History preserved                                            |
| --- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| D-1 | `CHANGELOG.md:11`                                                                                | "CI passed on the final SHA (`a51f7a0`, run 47654303290)"                              | `a51f7a0` is an **ancestor** of the final SHA. Final SHA is `95fbbfe`; its run is `47655761136`. Both runs green                                               | cites `95fbbfe` / `47655761136`, with a dated correction note                                                               | yes — the old SHA/run is quoted in the note                  |
| D-1 | `CHANGELOG.md:100-101`                                                                           | same misattribution                                                                    | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `docs/README.md:74-75`                                                                           | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `SECURITY_STATUS.md:42-43`                                                                       | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `TESTING_STATUS.md:14-15`                                                                        | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `docs/24_TRACEABILITY_MATRIX.md:295`                                                             | same                                                                                   | same                                                                                                                                                           | same, with an inline correction marker                                                                                      | yes                                                          |
| D-1 | `docs/36:178-179`                                                                                | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `docs/36:219`                                                                                    | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `IMPLEMENTATION_STATUS.md:8`                                                                     | same                                                                                   | same                                                                                                                                                           | same                                                                                                                        | yes                                                          |
| D-1 | `IMPLEMENTATION_STATUS.md:500-501`                                                               | same                                                                                   | same                                                                                                                                                           | same, with a block correction note                                                                                          | yes                                                          |
| D-1 | `IMPLEMENTATION_STATUS.md:572`                                                                   | "run 47654303290, both jobs success" as the final R6 SHA                               | same                                                                                                                                                           | cites `47655761136`                                                                                                         | yes                                                          |
| D-1 | `IMPLEMENTATION_STATUS.md:637`                                                                   | same                                                                                   | same                                                                                                                                                           | cites `95fbbfe` / `47655761136`                                                                                             | yes                                                          |
| D-2 | `docs/34_COMMITMENT_CANONICALIZATION_REPAIR.md:235`                                              | "It does not implement AEAD or Ed25519; those remain **TD-20**"                        | TD-20 is the missing-migration debt; AEAD/Ed25519 is **TD-24** (`docs/02:80`)                                                                                  | "those remain **TD-24**"                                                                                                    | n/a (pure typo)                                              |
| D-3 | `docs/02_TECHNICAL_DEBT.md:76`                                                                   | TD-20 title: "the DDL has only ever run against PGlite"                                | False since R6: `verify-real-postgres.mjs` applied all 23 blocks to real PostgreSQL 19.0; CI runs `postgres:16`                                                | Title now: "has run against a real PostgreSQL server but has never been shipped as a migration"; the debt itself stays open | yes — the old title is quoted in the row                     |
| D-4 | `docs/36:180`, `TESTING_STATUS.md:45-46`, `IMPLEMENTATION_STATUS.md:502`                         | `real-postgres` has "(2 steps)"                                                        | Run `47655761136` shows **3 named steps** (13 including setup/post)                                                                                            | "3 named steps"                                                                                                             | yes — the "2 steps" wording is quoted in the correction note |
| D-5 | `docs/26_DECISION_LOG.md:259`                                                                    | "P2 on a real PostgreSQL server — **BLOCKED** — no server exists; PGlite results only" | R6 obtained a real server and ran 20/20 assertions; TD-16/TD-22 stay open but "no server exists" is false                                                      | "**RUN, STILL UNPROVEN UNDER CONCURRENCY**", with the R6 evidence cited                                                     | yes — the old text is quoted                                 |
| D-6 | `docs/26_DECISION_LOG.md:260`                                                                    | "Production AMM quote port — **NOT WRITTEN** — OQ-1 open"                              | The port exists at `packages/predict-adapter/src/amm/`; OQ-1 is still open for a different reason (source ≠ deployed BPF)                                      | "**WRITTEN; OQ-1 STILL OPEN**"                                                                                              | yes                                                          |
| D-7 | `docs/26_DECISION_LOG.md:245`                                                                    | "**Revision 5** has not changed any approval state"                                    | §5 is labelled "Current approval state" but had not been advanced past Revision 5                                                                              | "**Revision 6** …", plus a note recording that D-5/D-6 were stale R5 content                                                | yes                                                          |
| D-8 | `TESTING_STATUS.md:11`, `IMPLEMENTATION_STATUS.md:196,204`, `docs/24_TRACEABILITY_MATRIX.md:610` | Banned-claim gate reports "**53 files**, 155 hits, 155 baselined"                      | The gate scans `*.md`; adding `docs/39` makes the same command print **54 files**. Counts regenerated by running the gate, hits/baselines unchanged at 155/155 | "54 files" in all four places, each with a note that the count moves when a document is added                               | yes — the old figure is quoted in the note                   |

**Deliberately NOT corrected.** `IMPLEMENTATION_STATUS.md:40-46` contains a workstream table headed
"**Revision 5 changes (independent validation)**". It is a historical statement about Revision 5, where
"no production port" and "PostgreSQL `BLOCKED`" were **true**. Correcting it would falsify history, so it
was left untouched. The current-state table at `IMPLEMENTATION_STATUS.md:18-23` already states the
Revision 6 position correctly.

---

## 11. Escalated to human review — NOT corrected by this audit

These are substantive. Each requires a decision that this audit is not authorised to make, because each
changes a security argument, a gate's behaviour, or a formula's surrounding prose.

### 11.1 The unsalted inner digest (HIGH) — §3.5

Six statements across four documents say the inner `amount_commitment` is salted, and two of them claim the
salt is _necessary_ for the inner digest to be verifiable. It is not, and the omission is exactly the
key-independent offline oracle the design claims to have removed. The audit demonstrated recovery of the
golden vector's amounts in **148 ms with no salt**.

**Decision required:** either (a) the prose is wrong and should be corrected in `docs/08` §4.3.4/§4.3.8
(including the "without it the inner commitment is unverifiable" sentence at lines 240–242),
`docs/13:333`, `ADR-0006:823` and TD-15 — accepting that the inner digest is an oracle for anyone who can
read `intent_commitments`; or (b) the **formula** is wrong and the inner preimage should include the salt —
which is a formula change, breaks the golden vector and D-044, and is explicitly out of scope here.

**This audit's reading:** the formula is authoritative (D-044) and the prose is wrong. The exposure is
bounded because the inner digest is never published on-chain, never in a receipt, and never in the MM
payload. But it is available to the app service role and to operators, so §4.3.8's "hiding from a chain
observer" row is accidentally true for the wrong reason.

### 11.2 The concurrency assertion (HIGH) — §6.2

`docs/38` §3 and `verify-real-postgres.mjs:392` claim "exactly one writer commits". Measured: two writers
to `RFQ_OPEN` both commit; the gate passes only when the loser times out. Conflicting **terminal** states
_are_ correctly rejected, so `docs/38`'s narrower claim survives. The wider claim, and the assertion's
wording, do not.

**Decision required:** rewrite the assertion to test what the schema actually guarantees (terminal-state
conflict rejection, and compare-and-swap detection of stale writes), and correct `docs/38` §3's "What this
proves" paragraph. TD-16 correctly stays open either way.

### 11.3 `receipts_append_only` is never fired (MEDIUM) — §6.3

Existence is checked; behaviour is not. The trigger is correctly defined. **Decision required:** add a
receipt insert/delete exercise, or state in `docs/38` that only `intent_commitments` is behaviourally
exercised.

### 11.4 No i128 range guard (MEDIUM) — §5.5

The port silently leaves the `i128`/`u64` domain where Rust `fixed` 1.28.0 traps. **Decision required:**
add range guards, or document the divergence class in `docs/37` §5 as a known limitation of the port.

### 11.5 Independent-verifier validation asymmetry (MEDIUM) — §3.4

The verifier accepts malformed inputs production rejects. **Decision required:** add the structural checks
to the verifier, or state that it is a _digest_ cross-check only and must never be used as an acceptance
gate.

### 11.6 D-044 / OQ-12 — human-review package

**D-044 remains `PROPOSED — PENDING REVIEW`. OQ-12 remains open.** Neither was closed, approved or
modified by this audit. The package a reviewer needs:

**Formula (authoritative, per D-044), all boundaries `0x00`:**

```
amount_commitment = SHA-256("shroudx.intent.amount.v1" 0x00 intent_id 0x00 in_amount_raw 0x00 min_out_raw)
mm_allowlist_hash = SHA-256("shroudx.intent.mm_allowlist.v1" 0x00 join(sorted(mm_ids), ","))
commitment        = SHA-256("shroudx.intent.commitment.v1" 0x00 salt[32] 0x00 canonical_terms_json)
```

**Inputs (`docs/08` §4.3.5):** `intent_id = 00000000-0000-0000-0000-0000000000b9`;
`market_id = 1`; `outcome = yes`; `side = buy`; `expires_at = 2027-01-01T00:00:00Z`;
`in_amount_raw = 1000000`; `min_out_raw = 950000`;
`mm_allowlist = [00000000-0000-0000-0000-0000000000a1]`;
`commitment_salt = 000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`.

**Independently recomputed values (this audit, `node:crypto` only, no `packages/crypto` import):**

| Artifact                   | Value                                                              |
| -------------------------- | ------------------------------------------------------------------ |
| `amount_commitment`        | `7d2e74d9b5d89d65460f8e513666626525ff2831d4e02fdd9a13e603ff8b00f7` |
| `mm_allowlist_hash`        | `f0cb2e7040964b2338612ab089194dca3271600b8eab5a1abd6bf25264f8df1e` |
| `canonical_terms_json`     | 347 bytes (exact string in `docs/08` §4.3.5)                       |
| `commitment`               | `fc40892aed0bf932806cdd9f0d7f3f893e2e622ed6ba3d69c4567ba12b4d1ba0` |
| Commitment preimage length | **409 bytes**                                                      |

**Superseded artifacts (retained as labelled historical fixtures, all independently reproduced):**

| Artifact    | Reproducing preimage                          | Computed                                                           |
| ----------- | --------------------------------------------- | ------------------------------------------------------------------ |
| `03029808…` | inner amount, `0x7c` at every inner boundary  | `03029808a0668680ff4e850afc5f892de59f165597cf4e46ed98cb03f4bdae93` |
| `c35cc6be…` | inner allowlist, `0x7c` before the joined ids | `c35cc6bebd731e7cbfac38ab472738a0717c23a84a171c12d7c9e409e195f984` |
| `d9218c85…` | **outer `0x00` over those two `0x7c` inners** | `d9218c851affbd345e981c5a7c8eca885f38e336ca9b330c14827c139db3d8f5` |

`d9218c85…` is confirmed a **mixed** artifact — not uniformly "the `0x7c` variant". A caller obtains it by
fixing the outer rule and forgetting the inner ones. The repaired gate must reject it.

**What a reviewer must decide:** whether the formula-as-written is the intended commitment. If yes, D-044
moves toward ratification and OQ-12 can be considered for closure. If no, the formula changes and every
fixture, seed row and validator constant changes with it. **This audit takes no position beyond confirming
that the formula, the golden vector and the historical fixtures are all internally consistent and
independently reproducible.**

### 11.7 OQ-1 — evidence gap

**OQ-1 remains open.** The gap, enumerated:

1. **The port matches _source_, not the deployed program.** The 1314 vectors come from native compilation
   of `sparkfun-labs/pm-amm@d5b407b6…`, never from the deployed BPF.
2. **Devnet and mainnet run different bytecode** (`f8c52a12…` vs `5507fbf8…`), and neither was executed.
3. **No simulation, no transaction, no signature.** No `E2`/`E3`/`E4` evidence exists.
4. **No funded wallet.** Devnet `requestAirdrop` returns HTTP 410; the burner holds 0 lamports.
5. **The engine is not wired into routing**; `quote.ts` explicitly does not route, split or settle.
6. **The AMM baseline (C1) cannot reach `AVAILABLE`** from executed output, so `baseline_state` is not
   `AVAILABLE` and the split optimizer stays blocked.

**What would close it:** an `E3`/`E4` comparison against the deployed program on ≥100 random vectors,
cluster-pinned and naming the bytecode hash.

---

## 12. Remaining technical debt

| ID    | Debt                                                                   | Status after this audit                                                  |
| ----- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| TD-1  | PGlite is not PostgreSQL                                               | Open — mitigated by WS-D, not closed                                     |
| TD-15 | Commitment salt is a mitigation, not a proof of non-enumerability      | Open — **and now known to be narrower than stated** (§3.5)               |
| TD-16 | State-transition enforcement untested under real concurrency           | **Open — correctly**, and the reason is stronger than R6 recorded (§6.2) |
| TD-20 | No production migration file                                           | Open — title corrected (D-3); the debt itself is unchanged               |
| TD-21 | AMM port never compared with the deployed program                      | Open — OQ-1's blocker (§11.7)                                            |
| TD-22 | PostgreSQL executed once; concurrency unproven                         | Open — one bounded observation per question                              |
| TD-23 | R5 evidence not in CI                                                  | Narrowed — wiring and a green run now both observed (§4.2)               |
| TD-24 | `@shroudx/crypto` implements the commitment only — no AEAD, no Ed25519 | Open — confirmed ABSENT at source level (§7)                             |

New debt implied by this audit, not yet registered in `docs/02` (registration is a reviewed edit):

- **The inner `amount_commitment` is unsalted** and is a salt-free oracle over the amounts for anyone who
  can read `intent_commitments` (§3.5, §11.1).
- **The independent verifier accepts malformed input** and must not be used as an acceptance gate (§3.4).
- **No `i128`/`u64` range guard** in the AMM port; Rust traps, TypeScript does not (§5.5).
- **`receipts_append_only` is never behaviourally exercised** (§6.3).

---

## 13. Recommended next scope (Revision 7)

Ordered by risk, not by effort:

1. **Resolve the unsalted-inner question (§11.1).** It is a security-model statement that is false in six
   places across four documents. Either correct the prose or change the formula — but decide, and record it
   as a decision.
2. **Repair the concurrency gate and its prose (§11.2).** Test what the schema guarantees: conflicting
   terminal states are rejected, and a compare-and-swap predicate detects stale writes. Do not keep an
   assertion that passes on timing.
3. **Exercise `receipts_append_only` behaviourally (§11.3),** the way `intent_commitments` already is.
4. **Decide the `i128` range question (§11.4)** — guard or disclose.
5. **Harden or relabel the independent verifier (§11.5).**
6. **Only then** consider `E3`/`E4` work for OQ-1, which requires a funded wallet and a cluster-pinned
   program comparison — neither of which exists.

**What Revision 7 must not do:** approve any ADR, close OQ-1 or OQ-12 without a recorded review, claim
BPF parity from source agreement, describe the commitment primitive as a privacy layer, or report a green
gate as a security proof.

---

## 14. Final status

**`AUDITED — PENDING HUMAN REVIEW`.**

Revision 6's central technical claims survive independent re-derivation: the commitment golden vector
reproduces from the spec text alone, the three historical fixtures reproduce from their stated preimages,
the AMM math sources are byte-identical to the pinned upstream, all 4098 LUT values are bit-identical, the
237 tests and 18 mutants behave as reported, the real-PostgreSQL gate passes **20/20 on every one of three
runs** with 5/5 controls, and both CI jobs are genuinely green on the final SHA.

Five findings were raised that Revision 6 did not report, and eight documentation defects (D-1 … D-8) were
corrected — of which D-1, the CI SHA/run misattribution, was inherited from Revision 6 and propagated
across seven files, while D-2 … D-8 were found by this audit. None of them is a fabricated result. The most
serious is a security-model statement that is false in six places across four documents (§3.5) and a
concurrency guarantee that is not enforced by the schema (§6.2). Both are escalated, not repaired, because
repairing either is a reviewed decision.

**Nothing in this audit is an approval. No ADR was approved, no open question was closed, no evidence tier
was promoted, and no claim of production readiness, anonymity, complete erasure or BPF parity is made or
implied.**
