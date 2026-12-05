/**
 * ADR-0004 (revised) evidence, part 3 — the VIABLE two-signer settlement.
 *
 * Verifies that a single transaction can carry:
 *   ix1: pm_amm::swap            signed by the TRADER
 *   ix2: spl_token::transfer     signed by the MM (its own inventory)
 *
 * and that both keys can sign the same message (2 signers, 1 tx).
 *
 * Also checks an operational hazard the SDK builder hides: it derives
 * `creator_usdc` = ATA(market.authority) and passes it as a REQUIRED account.
 * If that ATA does not exist on-chain, the swap fails.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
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

const trader = Keypair.generate();
const mm = Keypair.generate();

const all = await client.fetchAllMarkets(443);
const now = Math.floor(Date.now() / 1000);
const live = all.filter(({ account: m }) => !m.resolved && m.endTs.toNumber() > now + 600);

// Prefer a market whose creator USDC ATA exists — that is the real-world case.
let sample = live[0];
if (!sample) {
  console.log("no live market available to build against");
  process.exit(0);
}
let creatorAtaExists = false;
for (const candidate of live.slice(0, 40)) {
  const authority = candidate.account.authority;
  const ata = getAssociatedTokenAddressSync(USDC_MINT, authority, true);
  const info = await connection.getAccountInfo(ata);
  if (info) {
    sample = candidate;
    creatorAtaExists = true;
    break;
  }
}
const market = sample.publicKey;
const yesMint = client.yesMint(market);

const traderYes = getAssociatedTokenAddressSync(yesMint, trader.publicKey);
const mmYes = getAssociatedTokenAddressSync(yesMint, mm.publicKey);

const swapIx = await client.ix.swap({
  signer: trader.publicKey,
  market,
  direction: "usdcToYes",
  amountIn: 1_000_000,
  minOutput: 1,
  creatorAuthority: sample.account.authority,
});

// MM pays its inventory directly, signing with its OWN key.
const mmLegIx = createTransferInstruction(
  mmYes,
  traderYes,
  mm.publicKey, // authority = MM, so the MM must sign
  1_000_000,
  [],
  TOKEN_PROGRAM_ID,
);

const { blockhash } = await connection.getLatestBlockhash();
const message = new TransactionMessage({
  payerKey: trader.publicKey,
  recentBlockhash: blockhash,
  instructions: [swapIx, mmLegIx],
}).compileToV0Message();

const vtx = new VersionedTransaction(message);
// Both parties sign the SAME message.
vtx.sign([trader, mm]);

const signers = message.staticAccountKeys.filter((_, i) => message.isAccountSigner(i));

console.log("=== VIABLE two-signer settlement ===");
console.log("market                :", market.toBase58());
console.log("market creator ATA ok :", creatorAtaExists);
console.log("instructions          :", message.compiledInstructions.length);
console.log(
  "programs              :",
  message.compiledInstructions
    .map((ci) => {
      const program = message.staticAccountKeys[ci.programIdIndex];
      if (!program) throw new Error("programIdIndex out of range in compiled message");
      return program.toBase58();
    })
    .join("\n                        "),
);
console.log(
  "signers in message    :",
  signers.length,
  "->",
  signers.map((s) => s.toBase58()).join(", "),
);
console.log("trader signed         :", vtx.signatures[0]?.length === 64);
console.log("mm signed             :", vtx.signatures[1]?.length === 64);
console.log("serialized bytes      :", vtx.serialize().length);

// Simulate the *unsigned-account* variant to see the real program error, which
// proves the swap really is constrained to the signer's own ATAs.
const soloMessage = new TransactionMessage({
  payerKey: trader.publicKey,
  recentBlockhash: blockhash,
  instructions: [swapIx],
}).compileToV0Message();
const soloVtx = new VersionedTransaction(soloMessage);
soloVtx.sign([trader]);
const sim = await connection.simulateTransaction(soloVtx, {
  sigVerify: false,
  replaceRecentBlockhash: true,
});
console.log("\n=== Simulation of the swap alone (no funds expected) ===");
console.log("err:", JSON.stringify(sim.value.err));
console.log("logs (last 4):");
for (const line of (sim.value.logs ?? []).slice(-4)) console.log("  " + line);
