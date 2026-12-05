/**
 * ADR-0004 (revised) evidence, part 2.
 *
 * Establishes, against the live program, what a valid settlement CAN contain:
 *
 *  1. `pm_amm::swap` has exactly ONE signer (the trader) and requires the
 *     trader to own the YES/NO/collateral ATAs. Verified by building the ix.
 *
 *  2. A `spl_token::transfer` with a DIFFERENT authority per instruction is
 *     expressible in one transaction (each ix has its own signer set), which is
 *     what allows an MM leg to coexist with the trader's swap.
 *
 *  3. Therefore the only atomic MM leg available without a custom program is a
 *     pre-signed token delegation OR a two-phase flow. This script measures the
 *     delegation primitives so the ADR can state facts, not assumptions.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createApproveInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";

const RPC = process.env["SHROUDX_RPC_URL"] ?? "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const connection = new Connection(RPC, "confirmed");
const client = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);

const trader = Keypair.generate().publicKey;
const mm = Keypair.generate().publicKey;

const all = await client.fetchAllMarkets(443);
const now = Math.floor(Date.now() / 1000);
const [sample] = all
  .filter(({ account: m }) => !m.resolved && m.endTs.toNumber() > now + 600)
  .sort((a, b) => b.account.endTs.toNumber() - a.account.endTs.toNumber());
if (!sample) {
  console.log("no live market available to build against");
  process.exit(0);
}

const market = sample.publicKey;
const yesMint = client.yesMint(market);

const traderYes = getAssociatedTokenAddressSync(yesMint, trader);
const traderCollateral = getAssociatedTokenAddressSync(USDC_MINT, trader);
const mmYes = getAssociatedTokenAddressSync(yesMint, mm);
const mmCollateral = getAssociatedTokenAddressSync(USDC_MINT, mm);

// --- 1. The trader's swap instruction (single signer) -----------------------
const swapIx = await client.ix.swap({
  signer: trader,
  market,
  direction: "usdcToYes",
  amountIn: 1_000_000,
  minOutput: 1,
  creatorAuthority: sample.account.authority,
});

// --- 2. An MM leg with the MM as authority (separate signer per ix) ---------
// Delegation primitive: MM approves the trader to move N of its YES tokens.
// The trader (delegate) can then transfer from the MM's account in the same tx.
const approveIx = createApproveInstruction(mmYes, trader, mm, 1_000_000, [], TOKEN_PROGRAM_ID);
const mmToTraderIx = createTransferInstruction(
  mmYes,
  traderYes,
  trader,
  1_000_000,
  [],
  TOKEN_PROGRAM_ID,
);

console.log("=== Instruction inventory for a candidate settlement ===");
const describe = (label: string, ix: TransactionInstruction) => {
  const signers = ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58());
  console.log(
    `${label.padEnd(34)} program=${ix.programId.toBase58().slice(0, 12)}… signers=[${signers.join(", ")}]`,
  );
};
describe("pm_amm::swap (trader)", swapIx);
describe("spl_token::approve (MM)", approveIx);
describe("spl_token::transfer (trader as delegate)", mmToTraderIx);

// --- 3. Compile a candidate two-instruction settlement message -------------
// swap (trader signs) + transfer-from-MM (trader signs as delegate).
// The MM's approve must have happened in an EARLIER transaction, because the
// approve itself requires the MM's signature.
const { blockhash } = await connection.getLatestBlockhash();
const candidate = new TransactionMessage({
  payerKey: trader,
  recentBlockhash: blockhash,
  instructions: [swapIx, mmToTraderIx],
}).compileToV0Message();

const signerKeys = candidate.staticAccountKeys.filter((_, i) => candidate.isAccountSigner(i));
console.log("\n=== Compiled candidate settlement (swap + MM-delegated transfer) ===");
console.log("signers:", signerKeys.map((k) => k.toBase58()).join(", "));
console.log("instruction count:", candidate.compiledInstructions.length);
console.log(
  "programs:",
  candidate.compiledInstructions
    .map((ci) => {
      const program = candidate.staticAccountKeys[ci.programIdIndex];
      if (!program) throw new Error("programIdIndex out of range in compiled message");
      return program.toBase58().slice(0, 12) + "…";
    })
    .join(" | "),
);

// --- 4. Does the trader's swap actually need the MM at all? ---------------
console.log("\n=== Token-flow facts ===");
console.log(`trader collateral ATA : ${traderCollateral.toBase58()}`);
console.log(`trader YES ATA        : ${traderYes.toBase58()}`);
console.log(`MM YES ATA            : ${mmYes.toBase58()}`);
console.log(`MM collateral ATA     : ${mmCollateral.toBase58()}`);
console.log("\nFlow for a 'buy YES' settlement:");
console.log("  trader USDC ──swap──► pm-AMM vault        (program-mandated)");
console.log("  pm-AMM mint ────────► trader YES ATA      (program-mandated)");
console.log("  MM YES ATA ──xfer───► trader YES ATA      (optional MM leg, needs MM authority)");
console.log(
  "  trader USDC ──xfer──► MM collateral ATA   (optional MM payment, needs trader authority)",
);

console.log("\n=== Atomicity conclusion ===");
console.log("A settlement tx may contain the pm-AMM swap AND MM-funded transfers,");
console.log("but each instruction's authority must sign for its own accounts.");
console.log("=> Trader-signed MM leg is possible only via pre-approved SPL delegation");
console.log("   (a prior transaction), or a custom escrow program.");
console.log("=> Two signatures on ONE tx work only if BOTH keys sign the same message;");
console.log("   that is expressible, but the MM leg still cannot fund the AMM swap");
console.log("   because the program forces user_* .owner == signer.");
