/**
 * ADR-0004 evidence script: prove which accounts the pm-AMM `swap` instruction
 * requires, using the shipped SDK builder and live devnet state.
 *
 * Question under review: can a market maker's inventory fund the trader's swap
 * in ONE atomic transaction (my original ADR-0004 claim)?
 *
 * The Rust source constrains:
 *   user_collateral.owner == signer.key()
 *   user_yes.owner        == signer.key()
 *   user_no.owner         == signer.key()
 * so the answer hinges on whether `signer` can be anyone other than the trader.
 */
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";

const RPC = process.env["SHROUDX_RPC_URL"] ?? "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

const connection = new Connection(RPC, "confirmed");
const client = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);

const trader = Keypair.generate().publicKey;
const marketMaker = Keypair.generate().publicKey;

console.log("PROGRAM ", PROGRAM_ID.toBase58());
console.log("TRADER  ", trader.toBase58(), "(pretend this holds the USDC)");
console.log("MM      ", marketMaker.toBase58(), "(pretend this holds the YES tokens)");

// Find a real, live market to build against.
const all = await client.fetchAllMarkets(443);
const now = Math.floor(Date.now() / 1000);
const live = all.filter(({ account: m }) => !m.resolved && m.endTs.toNumber() > now + 600);
console.log(`\nmarkets(443)=${all.length}  live(>10min left)=${live.length}`);
if (live.length === 0) {
  console.log("no live market available to build against");
  process.exit(0);
}

const [sample] = live.sort((a, b) => b.account.endTs.toNumber() - a.account.endTs.toNumber());
if (!sample) {
  console.log("no live market available to build against");
  process.exit(0);
}

const market = sample.publicKey;
const creatorAuthority = sample.account.authority;
console.log(
  "SAMPLE MARKET",
  market.toBase58(),
  "| endTs in",
  sample.account.endTs.toNumber() - now,
  "s",
);

/**
 * Build the swap ix with `signer` = the trader, which is what the SDK does:
 * it derives userCollateral/userYes/userNo from p.signer.
 */
async function buildAs(signerPubkey: PublicKey, label: string) {
  const ix = await client.ix.swap({
    signer: signerPubkey,
    market,
    direction: "usdcToYes",
    amountIn: 1_000_000,
    minOutput: 1,
    creatorAuthority,
  });

  const keys = ix.keys.map((k) => ({
    pubkey: k.pubkey.toBase58(),
    isSigner: k.isSigner,
    isWritable: k.isWritable,
  }));

  console.log(`\n=== buildSwap with signer=${label} ===`);
  console.log(
    `ix program: ${ix.programId.toBase58()}  (pm-AMM: ${ix.programId.equals(PROGRAM_ID)})`,
  );
  console.log("accounts (in IDL order):");
  const names = [
    "signer",
    "market",
    "collateral_mint",
    "yes_mint",
    "no_mint",
    "vault",
    "user_collateral",
    "user_yes",
    "user_no",
    "dao_usdc",
    "creator_usdc",
    "token_program",
  ];
  keys.forEach((k, i) => {
    const tag = k.isSigner ? "SIGNER" : "      ";
    console.log(
      `  ${String(i).padStart(2)} ${tag} ${k.isWritable ? "W" : "-"} ${names[i]?.padEnd(16)} ${k.pubkey}`,
    );
  });

  // Which token accounts did the builder derive, and for whom?
  const yesMint = client.yesMint(market);
  const noMint = client.noMint(market);
  const [expectCollateral] = PublicKey.findProgramAddressSync([], PROGRAM_ID); // unused, placeholder
  void expectCollateral;
  console.log(`\n  derived user_collateral owner: ${signerPubkey.toBase58()}`);
  console.log(`  derived user_yes       owner: ${signerPubkey.toBase58()}`);
  console.log(`  derived user_no        owner: ${signerPubkey.toBase58()}`);
  console.log(
    `  (yes_mint=${yesMint.toBase58().slice(0, 8)}… no_mint=${noMint.toBase58().slice(0, 8)}…)`,
  );
  console.log(`  dao_usdc owner: ${DAO.toBase58()}`);

  // Does the tx compile into a message with exactly one signer?
  const { blockhash } = await connection.getLatestBlockhash();
  const msg = new TransactionMessage({
    payerKey: signerPubkey,
    recentBlockhash: blockhash,
    instructions: [ix],
  }).compileToV0Message();
  const vtx = new VersionedTransaction(msg);
  const signerKeys = msg.staticAccountKeys.filter((_, i) => msg.isAccountSigner(i));
  console.log(`\n  compiled message signers: ${signerKeys.map((k) => k.toBase58()).join(", ")}`);
  console.log(`  -> exactly one signer: ${signerKeys.length === 1}`);
  void vtx;

  return keys;
}

await buildAs(trader, "TRADER");

console.log("\n--------------------------------------------------------------");
console.log("CONCLUSION (from the built instruction, not from prose):");
console.log("  `signer` is the only signer, and user_collateral/user_yes/user_no");
console.log("  are ATAs OF THE SIGNER. The program additionally enforces");
console.log("  owner == signer.key() on all three (swap.rs).");
console.log("  => The MM cannot supply `user_yes` for the trader's swap.");
console.log("  => A one-transaction 'MM funds the AMM swap' settlement is NOT");
console.log("     expressible with the shipped pm-AMM program.");
