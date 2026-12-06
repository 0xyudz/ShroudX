/**
 * The pm-AMM quote engine.
 *
 * A bit-exact TypeScript port of the pinned PREDICT pm-AMM math
 * (`sparkfun-labs/pm-amm@d5b407b6dbb83272e7dcd5b767270d5fd64786f1`,
 * `fixed` 1.28.0), sufficient to quote all six swap directions including time
 * accrual and fees.
 *
 * ## Why this package owns it
 *
 * `packages/predict-adapter` already owns the PREDICT boundary: it is the only
 * package allowed to import `@solana/web3.js`, `@solana/spl-token`,
 * `@anchor-lang/core`, and it already declares `@pm-amm/sdk`. The quote engine
 * is PREDICT-specific math with no new dependency, so it belongs here rather
 * than in a new package. The existing boundary rules in `eslint.config.mjs`
 * continue to hold unchanged.
 *
 * ## Evidence status
 *
 * The engine is verified bit-exact against **1314 quote vectors plus 8 rejection
 * cases, 28 LUT probes and 20 arithmetic probes**, all produced by **native
 * execution of the pinned upstream Rust math**. That is T2/T3 evidence at the
 * source level (D-027). It is **not** BPF parity, not E3, and not E4:
 *
 *   - No BPF program was executed.
 *   - No simulation was performed.
 *   - No transaction was submitted.
 *
 * The deployed devnet program has a different bytecode hash from the pinned
 * source, so parity with the deployed program is explicitly not claimed. See
 * `docs/37_PREDICT_AMM_QUOTE_ENGINE_IMPLEMENTATION.md` §5.
 *
 * ## What is deliberately absent
 *
 * No RPC, no wallet, no transaction building, no routing, no splitting, no
 * settlement. Those are out of scope for this revision and are not stubbed —
 * there is no placeholder that could be mistaken for a working implementation.
 */
export * from "./fixed.js";
export * from "./math.js";
export * from "./swap.js";
export * from "./accrual.js";
export * from "./quote.js";
export { PHI_LUT, CDF_LUT } from "./lut-data.js";
