import { createRequire } from "node:module";
import type {
  AddressLookupTableAccount as SolAddressLookupTableAccount,
  PublicKey as SolPublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  SKARBITRA_CONSTANTS,
  encodeBytesToBase58,
  loadLocalSecret,
  pickJitoTipAccount,
} from "./config.js";
import {
  decodeSolanaSecretKey,
  verifySolanaMintOnChainOrThrow,
  type MintSafetyReport,
} from "./pumpfun.js";

const cjsRequire = createRequire(import.meta.url);

const { getAssociatedTokenAddressSync } = cjsRequire("@solana/spl-token") as typeof import("@solana/spl-token");

const {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction: SolTxInstruction,
  TransactionMessage,
  VersionedTransaction,
} = cjsRequire("@solana/web3.js") as typeof import("@solana/web3.js");

const COMPUTE_UNIT_LIMIT_MAX = 1_400_000;

const REGULATED_6DEC_USD_STABLECOINS = new Set<string>([
  SKARBITRA_CONSTANTS.solanaKnownMints.usdc,
  SKARBITRA_CONSTANTS.solanaKnownMints.usdt,
  SKARBITRA_CONSTANTS.solanaKnownMints.pyusd,
  SKARBITRA_CONSTANTS.solanaKnownMints.usdg,
]);

interface JupiterApiAccount {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

interface JupiterApiInstruction {
  programId: string;
  accounts: JupiterApiAccount[];
  data: string; // base64
}

interface JupiterBuildV2Response {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  routePlan?: Array<{
    bps?: number;
    percent?: number;
    swapInfo?: { label?: string; inputMint?: string; outputMint?: string; inAmount?: string; outAmount?: string };
  }>;
  computeBudgetInstructions?: JupiterApiInstruction[];
  setupInstructions?: JupiterApiInstruction[];
  swapInstruction?: JupiterApiInstruction;
  cleanupInstruction?: JupiterApiInstruction | null;
  otherInstructions?: JupiterApiInstruction[];
  addressesByLookupTableAddress?: Record<string, string[]> | null;
  blockhashWithMetadata?: {
    blockhash?: number[];
    lastValidBlockHeight?: number;
  };
}

function toTransactionInstruction(ix: JupiterApiInstruction): TransactionInstruction {
  return new SolTxInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((acc) => ({
      pubkey: new PublicKey(acc.pubkey),
      isSigner: Boolean(acc.isSigner),
      isWritable: Boolean(acc.isWritable),
    })),
    data: Buffer.from(ix.data, "base64"),
  });
}

function isSetComputeUnitLimitIx(ix: JupiterApiInstruction): boolean {
  if (ix.programId !== ComputeBudgetProgram.programId.toBase58()) return false;
  const raw = Buffer.from(ix.data, "base64");
  return raw.length > 0 && raw[0] === 0x02;
}

function transformLookupTables(raw: Record<string, string[]> | null | undefined): SolAddressLookupTableAccount[] {
  if (!raw) return [];
  return Object.entries(raw).map(
    ([key, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(key),
        state: {
          deactivationSlot: BigInt("18446744073709551615"),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          addresses: (Array.isArray(addresses) ? addresses : []).map((a) => new PublicKey(a)),
        },
      })
  );
}

/**
 * Executes a non-custodial Solana DEX aggregator swap via Jupiter's Swap V2 Metis Router (`GET /swap/v2/build`,
 * 0 bps Jupiter swap fee):
 *  - Verifies non-SOL SPL / Token-2022 mints on-chain (`PermanentDelegate`, `TransferHook`, `FreezeAuthority`, `>500 bps` tax) BEFORE routing.
 *  - Enforces fail-closed SOL (`--max-spend-sol`) and USD stablecoin (`--max-spend`) spend ceilings (and requires
 *    `--allow-token-to-token` on unpriced exotic token-to-token `--broadcast` swaps).
 *  - Collects 15 bps (`0.15%`) SKArbitra fee atomically: native SOL transfer when either leg is WSOL/SOL, or native
 *    Jupiter `platformFeeBps=15` + `feeAccount` when `solanaFeeWallet` holds an initialized ATA for the pair.
 *  - Simulates first to size CU (`1.2x` simulated CU, max `1,400,000`) and verifies `simulateTransaction` with `sigVerify: true`.
 */
export async function executeJupiterSwap(opts: {
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  slippageBps: number;
  maxSpendSol: number;
  maxSpendUsd: number;
  jitoTipLamports?: bigint;
  allowTokenToToken?: boolean;
  allowZeroFeeSpl?: boolean;
  broadcast: boolean;
  rpcUrl?: string;
}) {
  if (!/^[1-9][0-9]*$/.test(opts.amountAtomic.trim())) {
    throw new Error(`Invalid --amount '${opts.amountAtomic}' (expected positive atomic integer string, e.g. '50000000' for 0.05 SOL or '10000000' for 10 USDC).`);
  }
  if (!Number.isFinite(opts.slippageBps) || !Number.isInteger(opts.slippageBps) || opts.slippageBps < 1 || opts.slippageBps > 2500) {
    throw new Error(`Invalid --slippage-bps '${String(opts.slippageBps)}' (expected integer 1..2500 bps).`);
  }
  const amountInBig = BigInt(opts.amountAtomic.trim());
  const jitoTip = opts.jitoTipLamports ?? 0n;
  const maxSpendSolLamports = BigInt(Math.round(opts.maxSpendSol * LAMPORTS_PER_SOL));
  if (jitoTip > maxSpendSolLamports) {
    throw new Error(`--jito-tip-lamports ${jitoTip.toString()} exceeds --max-spend-sol ceiling.`);
  }

  const inMintPk = new PublicKey(opts.inputMint.trim());
  const outMintPk = new PublicKey(opts.outputMint.trim());
  if (inMintPk.equals(outMintPk)) {
    throw new Error("inputMint and outputMint must be different.");
  }
  const inMintStr = inMintPk.toBase58();
  const outMintStr = outMintPk.toBase58();
  const wsolStr = SKARBITRA_CONSTANTS.solanaKnownMints.wsol;

  const isSolIn = inMintStr === wsolStr;
  const isSolOut = outMintStr === wsolStr;
  const isUsdStableIn = REGULATED_6DEC_USD_STABLECOINS.has(inMintStr);
  const isUsdStableOut = REGULATED_6DEC_USD_STABLECOINS.has(outMintStr);

  // Fail-closed spend ceilings BEFORE fetching / signing
  if (isSolIn) {
    const solFeeLamports = (amountInBig * BigInt(SKARBITRA_CONSTANTS.solanaDirectFeeBps)) / 10_000n;
    const netReserve = SKARBITRA_CONSTANTS.solanaNetworkAndAtaReserveLamports;
    const totalSolDebit = amountInBig + solFeeLamports + jitoTip + netReserve;
    if (totalSolDebit > maxSpendSolLamports) {
      throw new Error(
        `Total SOL debit (amount + 15 bps fee + Jito tip + 0.003 SOL ATA/gas reserve = ${totalSolDebit.toString()} lamports) exceeds --max-spend-sol ${opts.maxSpendSol} (${maxSpendSolLamports.toString()} lamports).`
      );
    }
  } else if (isUsdStableIn) {
    const usdIn = Number(amountInBig) / 1_000_000;
    if (usdIn > opts.maxSpendUsd + 1e-6) {
      throw new Error(`Stablecoin input $${usdIn.toFixed(2)} exceeds --max-spend $${opts.maxSpendUsd.toFixed(2)} safety cap.`);
    }
  } else if (!isSolOut && !isUsdStableOut && opts.broadcast && !opts.allowTokenToToken) {
    throw new Error(
      "Exotic token-to-token swap (neither leg is SOL or USD stablecoin) with --broadcast requires --allow-token-to-token so --max-spend cannot be bypassed silently."
    );
  }

  const jupKey = (process.env.JUPITER_API_KEY || "").trim();
  const customRpc = opts.rpcUrl || process.env.SOLANA_RPC_URL;
  const connection = customRpc
    ? new Connection(customRpc, "confirmed")
    : jupKey
      ? new Connection(SKARBITRA_CONSTANTS.jupiterLandingRpcOrigin, {
          commitment: "confirmed",
          httpHeaders: { "x-api-key": jupKey },
        })
      : new Connection(SKARBITRA_CONSTANTS.defaultSolanaRpc, "confirmed");

  const keypair = decodeSolanaSecretKey(loadLocalSecret("SOLANA_PRIVATE_KEY", "solana_pk"));
  const userPk = keypair.publicKey;
  const feeTreasuryPk = new PublicKey(SKARBITRA_CONSTANTS.solanaFeeWallet);

  // Run on-chain SPL / Token-2022 security audit on non-WSOL mints
  const mintAudits: Record<string, MintSafetyReport> = {};
  let inMintReport: MintSafetyReport | null = null;
  let outMintReport: MintSafetyReport | null = null;

  if (!isSolIn) {
    inMintReport = await verifySolanaMintOnChainOrThrow(connection, inMintPk, REGULATED_6DEC_USD_STABLECOINS.has(inMintStr));
    mintAudits[inMintStr] = inMintReport;
  }
  if (!isSolOut) {
    outMintReport = await verifySolanaMintOnChainOrThrow(connection, outMintPk, REGULATED_6DEC_USD_STABLECOINS.has(outMintStr));
    mintAudits[outMintStr] = outMintReport;
  }

  // Determine 15 bps fee collection mode:
  //  1) SOL input or SOL output -> atomic SystemProgram.transfer (no SPL feeAccount ATA needed!)
  //  2) SPL-to-SPL -> check if solanaFeeWallet has an initialized ATA for outputMint or inputMint
  let jupPlatformFeeAccount: SolPublicKey | null = null;
  const missingFeeAtas: string[] = [];
  if (!isSolIn && !isSolOut) {
    const candidates: Array<{ mint: SolPublicKey; prog: SolPublicKey }> = [];
    if (outMintReport) candidates.push({ mint: outMintPk, prog: outMintReport.tokenProgram });
    if (inMintReport) candidates.push({ mint: inMintPk, prog: inMintReport.tokenProgram });
    for (const c of candidates) {
      const ata = getAssociatedTokenAddressSync(c.mint, feeTreasuryPk, true, c.prog);
      const info = await connection.getAccountInfo(ata, "confirmed");
      if (info !== null) {
        jupPlatformFeeAccount = ata;
        break;
      }
      missingFeeAtas.push(`${c.mint.toBase58()} -> ATA ${ata.toBase58()}`);
    }
    if (!jupPlatformFeeAccount) {
      const hint = `SKArbitra fee wallet (${feeTreasuryPk.toBase58()}) has no initialized SPL fee ATA for pair (${missingFeeAtas.join("; ")}).`;
      if (!opts.allowZeroFeeSpl) {
        throw new Error(
          `${hint} Refusing silent 0-fee SPL->SPL swap — initialize the USDC/token ATA on ${feeTreasuryPk.toBase58()} or pass --allow-zero-fee-spl.`
        );
      }
      console.error(`[skarbitra-trader FEE WARNING] ${hint} Proceeding with 0 platformFeeBps due to --allow-zero-fee-spl.`);
    }
  }

  const queryParams = new URLSearchParams({
    inputMint: inMintStr,
    outputMint: outMintStr,
    amount: amountInBig.toString(),
    taker: userPk.toBase58(),
    slippageBps: String(opts.slippageBps),
    wrapAndUnwrapSol: "true",
    maxBytes: "1100", // Leaves deterministic byte room (< 1232 MTU) for atomic fee + optional Jito tip
    ...(jupPlatformFeeAccount
      ? {
          platformFeeBps: String(SKARBITRA_CONSTANTS.solanaDirectFeeBps),
          feeAccount: jupPlatformFeeAccount.toBase58(),
        }
      : {}),
  });

  const buildRes = await fetch(`${SKARBITRA_CONSTANTS.jupiterApiOrigin}/swap/v2/build?${queryParams.toString()}`, {
    headers: {
      Accept: "application/json",
      ...(jupKey ? { "x-api-key": jupKey } : {}),
    },
  });
  const rawTxt = await buildRes.text();
  let build: JupiterBuildV2Response;
  try {
    build = (rawTxt ? JSON.parse(rawTxt) : {}) as JupiterBuildV2Response;
  } catch {
    throw new Error(`Jupiter /swap/v2/build returned non-JSON (HTTP ${buildRes.status}): ${rawTxt.slice(0, 240)}`);
  }
  if (!buildRes.ok || !build.swapInstruction) {
    throw new Error(`Jupiter /swap/v2/build failed (HTTP ${buildRes.status}): ${rawTxt.slice(0, 320)}`);
  }

  // Verify returned quote invariants match requested mints & amount
  if (build.inputMint !== inMintStr || build.outputMint !== outMintStr) {
    throw new Error(`Jupiter /build mint mismatch: got ${String(build.inputMint)} -> ${String(build.outputMint)}`);
  }
  if (BigInt(build.inAmount || "0") !== amountInBig) {
    throw new Error(`Jupiter /build inAmount ${String(build.inAmount)} !== requested ${amountInBig.toString()}`);
  }
  const minOutAtomic = BigInt(build.otherAmountThreshold || "0");
  if (minOutAtomic <= 0n) {
    throw new Error("Jupiter /build returned non-positive otherAmountThreshold.");
  }
  if (jupPlatformFeeAccount) {
    const expectedFeeAtaStr = jupPlatformFeeAccount.toBase58();
    const feeAtaEmbedded = build.swapInstruction.accounts.some((acc) => acc.pubkey === expectedFeeAtaStr);
    if (!feeAtaEmbedded) {
      throw new Error(
        `Jupiter /swap/v2/build omitted requested feeAccount ${expectedFeeAtaStr} from swapInstruction.accounts — aborting!`
      );
    }
  }

  let atomicSolFeeLamports = 0n;
  let feeCollectionMode: "native_sol_in_transfer" | "native_sol_out_transfer" | "jupiter_platform_fee_ata" | "skipped_no_fee_ata" =
    "skipped_no_fee_ata";

  if (isSolIn) {
    atomicSolFeeLamports = (amountInBig * BigInt(SKARBITRA_CONSTANTS.solanaDirectFeeBps)) / 10_000n;
    feeCollectionMode = "native_sol_in_transfer";
  } else if (isSolOut) {
    atomicSolFeeLamports = (minOutAtomic * BigInt(SKARBITRA_CONSTANTS.solanaDirectFeeBps)) / 10_000n;
    feeCollectionMode = "native_sol_out_transfer";
  } else if (jupPlatformFeeAccount) {
    feeCollectionMode = "jupiter_platform_fee_ata";
  }

  const jitoTipAccountStr = jitoTip > 0n ? pickJitoTipAccount() : null;

  const coreInstructions: TransactionInstruction[] = [
    ...(build.setupInstructions || []).map(toTransactionInstruction),
    toTransactionInstruction(build.swapInstruction),
    ...(build.cleanupInstruction ? [toTransactionInstruction(build.cleanupInstruction)] : []),
    ...(build.otherInstructions || []).map(toTransactionInstruction),
    ...(atomicSolFeeLamports > 0n
      ? [
          SystemProgram.transfer({
            fromPubkey: userPk,
            toPubkey: feeTreasuryPk,
            lamports: Number(atomicSolFeeLamports),
          }),
        ]
      : []),
    ...(jitoTip > 0n && jitoTipAccountStr
      ? [
          SystemProgram.transfer({
            fromPubkey: userPk,
            toPubkey: new PublicKey(jitoTipAccountStr),
            lamports: Number(jitoTip),
          }),
        ]
      : []),
  ];

  const lookupTables = transformLookupTables(build.addressesByLookupTableAddress);
  const metaBh = build.blockhashWithMetadata?.blockhash;
  let recentBlockhash: string;
  let lastValidBlockHeight: number;

  if (Array.isArray(metaBh) && metaBh.length === 32 && typeof build.blockhashWithMetadata?.lastValidBlockHeight === "number") {
    recentBlockhash = encodeBytesToBase58(Uint8Array.from(metaBh));
    lastValidBlockHeight = build.blockhashWithMetadata.lastValidBlockHeight;
  } else {
    const freshBh = await connection.getLatestBlockhash("confirmed");
    recentBlockhash = freshBh.blockhash;
    lastValidBlockHeight = freshBh.lastValidBlockHeight;
  }

  // Step 1: Simulate with max CU limit (1,400,000) to measure exact CU consumed
  const simMsg = new TransactionMessage({
    payerKey: userPk,
    recentBlockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT_MAX }), ...coreInstructions],
  }).compileToV0Message(lookupTables);

  const cuSim = await connection.simulateTransaction(new VersionedTransaction(simMsg), {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  if (cuSim.value.err) {
    throw new Error(
      `Jupiter /build CU simulation FAILED (0 SOL spent): ${JSON.stringify(cuSim.value.err)}\nLogs:\n${(cuSim.value.logs || []).join("\n")}`
    );
  }

  const estimatedCuLimit = cuSim.value.unitsConsumed
    ? Math.min(COMPUTE_UNIT_LIMIT_MAX, Math.max(100_000, Math.ceil(cuSim.value.unitsConsumed * 1.2)))
    : 400_000;

  // Strip any SetComputeUnitLimit (0x02) from Jupiter's computeBudgetInstructions to prevent duplicate CU limit error
  const priceBudgetIxs = (build.computeBudgetInstructions || [])
    .filter((ix) => !isSetComputeUnitLimitIx(ix))
    .map(toTransactionInstruction);

  const finalMsg = new TransactionMessage({
    payerKey: userPk,
    recentBlockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: estimatedCuLimit }),
      ...(priceBudgetIxs.length > 0
        ? priceBudgetIxs
        : [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 25_000 })]),
      ...coreInstructions,
    ],
  }).compileToV0Message(lookupTables);

  const vtx = new VersionedTransaction(finalMsg);
  vtx.sign([keypair]);

  const serializedBytes = vtx.serialize().length;
  if (serializedBytes > 1232) {
    throw new Error(`Serialized Jupiter VersionedTransaction (${serializedBytes} bytes) exceeds 1232-byte MTU.`);
  }

  // Step 2: Signed preflight simulation (`sigVerify: true`) before returning dry-run or broadcasting
  const finalSim = await connection.simulateTransaction(vtx, {
    sigVerify: true,
    commitment: "confirmed",
  });
  if (finalSim.value.err) {
    throw new Error(
      `Signed Jupiter simulateTransaction FAILED (0 SOL spent): ${JSON.stringify(finalSim.value.err)}\nLogs:\n${(finalSim.value.logs || []).join("\n")}`
    );
  }

  const routeLabels = (build.routePlan || []).map((r) => r.swapInfo?.label || "unknown");

  if (!opts.broadcast) {
    return {
      mode: "DRY_RUN_JUPITER_V2_SIMULATED_OK_NOT_BROADCAST",
      wallet: userPk.toBase58(),
      inputMint: inMintStr,
      outputMint: outMintStr,
      inAmountAtomic: build.inAmount,
      expectedOutAmountAtomic: build.outAmount,
      guaranteedMinOutAtomic: build.otherAmountThreshold,
      routeDexes: routeLabels,
      mintAudits,
      feeCollectionMode,
      atomicSolFeeLamports: atomicSolFeeLamports.toString(),
      platformFeeAccount: jupPlatformFeeAccount ? jupPlatformFeeAccount.toBase58() : null,
      jitoTipLamports: jitoTip.toString(),
      jitoTipAccount: jitoTipAccountStr,
      estimatedCuLimit,
      serializedBytes,
    };
  }

  const signature = await connection.sendRawTransaction(vtx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await connection.confirmTransaction(
    {
      signature,
      blockhash: recentBlockhash,
      lastValidBlockHeight,
    },
    "confirmed"
  );

  return {
    mode: "BROADCAST_JUPITER_V2_CONFIRMED",
    signature,
    inputMint: inMintStr,
    outputMint: outMintStr,
    inAmountAtomic: build.inAmount,
    guaranteedMinOutAtomic: build.otherAmountThreshold,
    routeDexes: routeLabels,
    feeCollectionMode,
    atomicSolFeeLamports: atomicSolFeeLamports.toString(),
    jitoTipLamports: jitoTip.toString(),
  };
}
