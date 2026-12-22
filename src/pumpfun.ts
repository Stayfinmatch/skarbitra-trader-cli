import { createRequire } from "node:module";
import type {
  Connection as SolConnection,
  Keypair as SolKeypair,
  PublicKey as SolPublicKey,
  TransactionInstruction,
} from "@solana/web3.js";
import BN from "bn.js";
import {
  SKARBITRA_CONSTANTS,
  computeMaxSolBuySpendLamports,
  loadLocalSecret,
  pickJitoTipAccount,
  validateSlippagePctOrThrow,
} from "./config.js";

// Load Solana & Pump.fun packages via Node's built-in CJS `createRequire` so `@pump-fun/agent-payments-sdk`
// resolves `@coral-xyz/anchor` cleanly via CommonJS (`dist/index.cjs`) without ESM `Named export 'BN'` errors!
const cjsRequire = createRequire(import.meta.url);

const {
  OnlinePumpSdk,
  PUMP_SDK,
  getBuyTokenAmountFromSolAmount,
  getSellSolAmountFromTokenAmount,
} = cjsRequire("@pump-fun/pump-sdk") as typeof import("@pump-fun/pump-sdk");

const {
  OnlinePumpAmmSdk,
  PUMP_AMM_SDK,
  isSolLikeQuoteMint,
  sellBaseInput,
  supportsTradeV2,
} = cjsRequire("@pump-fun/pump-sdk/swap") as typeof import("@pump-fun/pump-sdk/swap");

const {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getDefaultAccountState,
  getPermanentDelegate,
  getTransferFeeConfig,
  getTransferHook,
  unpackMint,
} = cjsRequire("@solana/spl-token") as typeof import("@solana/spl-token");

const {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} = cjsRequire("@solana/web3.js") as typeof import("@solana/web3.js");

export function decodeSolanaSecretKey(raw: string): SolKeypair {
  const s = raw.trim();
  if (s.startsWith("[")) {
    const arr = JSON.parse(s) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(arr));
  }
  if (/^[0-9a-fA-F]{128}$/.test(s)) {
    return Keypair.fromSecretKey(Uint8Array.from(Buffer.from(s, "hex")));
  }
  const b64Bytes = Buffer.from(s, "base64");
  if (b64Bytes.length === 64) {
    return Keypair.fromSecretKey(Uint8Array.from(b64Bytes));
  }
  throw new Error(
    "SOLANA_PRIVATE_KEY must be a JSON byte array ('[12,34,...]'), 128-char hex, or base64-encoded 64-byte Solana secretKey."
  );
}

export interface MintSafetyReport {
  mint: string;
  tokenProgram: SolPublicKey;
  decimals: number;
  hasFreezeAuthority: boolean;
  hasPermanentDelegate: boolean;
  hasTransferHook: boolean;
  transferFeeBps: number;
}

export async function verifySolanaMintOnChainOrThrow(
  connection: SolConnection,
  mintPk: SolPublicKey,
  allowFreezeAuthority = false
): Promise<MintSafetyReport> {
  const acct = await connection.getAccountInfo(mintPk, "confirmed");
  if (!acct) {
    throw new Error(`Mint account ${mintPk.toBase58()} does not exist on Solana mainnet.`);
  }
  const isSpl = acct.owner.equals(TOKEN_PROGRAM_ID);
  const is2022 = acct.owner.equals(TOKEN_2022_PROGRAM_ID);
  if (!isSpl && !is2022) {
    throw new Error(`Mint ${mintPk.toBase58()} is owned by unknown program ${acct.owner.toBase58()}.`);
  }
  const tokenProgram = is2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const parsed = unpackMint(mintPk, acct, tokenProgram);

  const hasFreeze = parsed.freezeAuthority !== null;
  if (hasFreeze && !allowFreezeAuthority) {
    throw new Error(`BLOCKED: Mint ${mintPk.toBase58()} has active FreezeAuthority (${parsed.freezeAuthority?.toBase58()}).`);
  }

  let hasPermDelegate = false;
  let hasHook = false;
  let feeBps = 0;

  if (is2022) {
    const perm = getPermanentDelegate(parsed);
    if (perm && perm.delegate) {
      hasPermDelegate = true;
      throw new Error(`BLOCKED: Token-2022 mint ${mintPk.toBase58()} has PermanentDelegate (${perm.delegate.toBase58()})!`);
    }
    const hook = getTransferHook(parsed);
    if (hook && hook.programId && !hook.programId.equals(PublicKey.default)) {
      hasHook = true;
      throw new Error(`BLOCKED: Token-2022 mint ${mintPk.toBase58()} carries custom TransferHook (${hook.programId.toBase58()})!`);
    }
    const defState = getDefaultAccountState(parsed);
    if (defState && defState.state === 2) {
      throw new Error(`BLOCKED: Token-2022 mint ${mintPk.toBase58()} initializes accounts in FROZEN state!`);
    }
    const tf = getTransferFeeConfig(parsed);
    if (tf) {
      feeBps = Number(tf.newerTransferFee.transferFeeBasisPoints || 0);
      if (feeBps > 500) {
        throw new Error(`BLOCKED: Token-2022 mint ${mintPk.toBase58()} has excessive transfer fee (${feeBps} bps > 500 bps)!`);
      }
    }
  }

  return {
    mint: mintPk.toBase58(),
    tokenProgram,
    decimals: parsed.decimals,
    hasFreezeAuthority: hasFreeze,
    hasPermanentDelegate: hasPermDelegate,
    hasTransferHook: hasHook,
    transferFeeBps: feeBps,
  };
}

export async function executePumpFunTrade(opts: {
  mint: string;
  side: "buy" | "sell";
  amount: string; // SOL amount on buy (e.g. "0.05"); token atomic units on sell
  slippagePct: number; // integer percent for pump-sdk (1..25)
  ammPoolAddress?: string;
  maxSpendSol: number;
  priorityMicroLamports?: number;
  jitoTipLamports?: bigint;
  broadcast: boolean;
  rpcUrl?: string;
}) {
  const slippageInt = validateSlippagePctOrThrow(opts.slippagePct);
  const jitoTip = opts.jitoTipLamports ?? 0n;
  if (!Number.isFinite(opts.maxSpendSol) || opts.maxSpendSol <= 0) {
    throw new Error("Invalid --max-spend-sol ceiling.");
  }
  const maxSpendCapLamports = BigInt(Math.round(opts.maxSpendSol * LAMPORTS_PER_SOL));
  if (jitoTip > maxSpendCapLamports) {
    throw new Error(`--jito-tip-lamports ${jitoTip.toString()} exceeds --max-spend-sol ceiling.`);
  }

  const connection = new Connection(
    opts.rpcUrl || process.env.SOLANA_RPC_URL || SKARBITRA_CONSTANTS.defaultSolanaRpc,
    "confirmed"
  );
  const keypair = decodeSolanaSecretKey(loadLocalSecret("SOLANA_PRIVATE_KEY", "solana_pk"));
  const userPk = keypair.publicKey;
  const mintPk = new PublicKey(opts.mint.trim());
  const feeTreasuryPk = new PublicKey(SKARBITRA_CONSTANTS.solanaFeeWallet);

  const mintSafety = await verifySolanaMintOnChainOrThrow(connection, mintPk);

  let tradeIxs: TransactionInstruction[] = [];
  let feeLamports = 0n;
  let venueUsed: "pump_bonding_curve" | "pumpswap_amm" = "pump_bonding_curve";
  let quotedAmountSummary: Record<string, string> = {};

  if (opts.ammPoolAddress) {
    venueUsed = "pumpswap_amm";
    const poolPk = new PublicKey(opts.ammPoolAddress.trim());
    const ammOnline = new OnlinePumpAmmSdk(connection);
    const swapState = await ammOnline.swapSolanaState(poolPk, userPk);

    if (!swapState.baseMint.equals(mintPk)) {
      throw new Error(
        `BLOCKED: AMM pool ${poolPk.toBase58()} baseMint (${swapState.baseMint.toBase58()}) does not match audited --mint (${mintPk.toBase58()})!`
      );
    }
    if (!isSolLikeQuoteMint(swapState.pool.quoteMint)) {
      throw new Error(
        `BLOCKED: AMM pool ${poolPk.toBase58()} quoteMint (${swapState.pool.quoteMint.toBase58()}) is not SOL/WSOL!`
      );
    }

    const tradeOpts = { v2: supportsTradeV2(swapState.pool) };

    if (opts.side === "buy") {
      const solNum = Number(opts.amount);
      if (!Number.isFinite(solNum) || solNum <= 0) {
        throw new Error(`Invalid SOL buy amount '${opts.amount}'.`);
      }
      const lamportsIn = BigInt(Math.round(solNum * LAMPORTS_PER_SOL));
      const spendCalc = computeMaxSolBuySpendLamports(lamportsIn, slippageInt, SKARBITRA_CONSTANTS.solanaDirectFeeBps, jitoTip);
      if (spendCalc.totalWorstCaseLamports > maxSpendCapLamports) {
        throw new Error(
          `Worst-case SOL debit (trade + ${slippageInt}% slippage + 15 bps fee + Jito tip = ${spendCalc.totalWorstCaseLamports.toString()} lamports) exceeds --max-spend-sol ${opts.maxSpendSol} (${maxSpendCapLamports.toString()} lamports).`
        );
      }
      feeLamports = spendCalc.feeLamports;
      tradeIxs = await PUMP_AMM_SDK.buyQuoteInput(swapState, new BN(lamportsIn.toString()), slippageInt, tradeOpts);
      quotedAmountSummary = {
        lamportsIn: lamportsIn.toString(),
        worstCaseLamportsWithSlippageFeeAndTip: spendCalc.totalWorstCaseLamports.toString(),
      };
    } else {
      if (!/^[1-9][0-9]*$/.test(opts.amount.trim())) {
        throw new Error("For --side sell, pass exact base token atomic amount (integer string).");
      }
      const tokenUnits = new BN(opts.amount.trim());
      const sellQuote = sellBaseInput({
        base: tokenUnits,
        slippage: slippageInt,
        baseReserve: swapState.poolBaseAmount,
        quoteReserve: swapState.poolQuoteAmount,
        globalConfig: swapState.globalConfig,
        baseMintAccount: swapState.baseMintAccount,
        baseMint: swapState.baseMint,
        creator: swapState.pool.creator,
        coinCreator: swapState.pool.coinCreator,
        feeConfig: swapState.feeConfig,
        feeBucketsTotal: swapState.pool.protocolFees.add(swapState.pool.creatorFees),
        quoteTransferFee: swapState.quoteTransferFee,
        quoteMint: swapState.pool.quoteMint,
        isMayhemMode: swapState.pool.isMayhemMode,
        virtualQuoteReserves: swapState.pool.virtualQuoteReserves,
        creatorFeeBps: swapState.pool.creatorFeeBps,
      });
      const minQuoteLamports = BigInt(sellQuote.minQuote.toString());
      feeLamports = (minQuoteLamports * BigInt(SKARBITRA_CONSTANTS.solanaDirectFeeBps)) / 10_000n;
      tradeIxs = await PUMP_AMM_SDK.sellBaseInput(swapState, tokenUnits, slippageInt, tradeOpts);
      quotedAmountSummary = {
        baseTokensInAtomic: tokenUnits.toString(),
        expectedQuoteLamportsOut: sellQuote.uiQuote.toString(),
        guaranteedMinQuoteLamportsOut: minQuoteLamports.toString(),
      };
    }
  } else {
    const online = new OnlinePumpSdk(connection);
    const [global, feeConfig] = await Promise.all([online.fetchGlobal(), online.fetchFeeConfig()]);

    if (opts.side === "buy") {
      const solNum = Number(opts.amount);
      if (!Number.isFinite(solNum) || solNum <= 0) {
        throw new Error(`Invalid SOL buy amount '${opts.amount}'.`);
      }
      const lamportsIn = BigInt(Math.round(solNum * LAMPORTS_PER_SOL));
      const spendCalc = computeMaxSolBuySpendLamports(lamportsIn, slippageInt, SKARBITRA_CONSTANTS.solanaDirectFeeBps, jitoTip);
      if (spendCalc.totalWorstCaseLamports > maxSpendCapLamports) {
        throw new Error(
          `Worst-case SOL debit (trade + ${slippageInt}% slippage + 15 bps fee + Jito tip = ${spendCalc.totalWorstCaseLamports.toString()} lamports) exceeds --max-spend-sol ${opts.maxSpendSol} (${maxSpendCapLamports.toString()} lamports).`
        );
      }
      feeLamports = spendCalc.feeLamports;
      const st = await online.fetchBuyState(mintPk, userPk, mintSafety.tokenProgram);
      if (st.bondingCurve.complete) {
        throw new Error(
          `Bonding curve for ${mintPk.toBase58()} is complete (graduated to PumpSwap AMM). Re-run with --pool-address <pumpswap_pool> or use 'jup-swap'.`
        );
      }
      const solAmountBN = new BN(lamportsIn.toString());
      const expectedTokensBN = getBuyTokenAmountFromSolAmount({
        global,
        feeConfig,
        mintSupply: st.bondingCurve.tokenTotalSupply,
        bondingCurve: st.bondingCurve,
        amount: solAmountBN,
        quoteMint: st.quoteMint,
        quoteTransferFee: st.quoteTransferFee,
      });
      tradeIxs = await PUMP_SDK.buyInstructions({
        global,
        bondingCurveAccountInfo: st.bondingCurveAccountInfo,
        bondingCurve: st.bondingCurve,
        associatedUserAccountInfo: st.associatedUserAccountInfo,
        mint: mintPk,
        user: userPk,
        amount: expectedTokensBN,
        solAmount: solAmountBN,
        slippage: slippageInt,
        tokenProgram: mintSafety.tokenProgram,
      });
      quotedAmountSummary = {
        lamportsIn: lamportsIn.toString(),
        worstCaseLamportsWithSlippageFeeAndTip: spendCalc.totalWorstCaseLamports.toString(),
        expectedTokensOutAtomic: expectedTokensBN.toString(),
      };
    } else {
      if (!/^[1-9][0-9]*$/.test(opts.amount.trim())) {
        throw new Error("For --side sell, pass exact token atomic amount (integer string).");
      }
      const tokenAmountBN = new BN(opts.amount.trim());
      const sst = await online.fetchSellState(mintPk, userPk, mintSafety.tokenProgram);
      if (sst.bondingCurve.complete) {
        throw new Error(
          `Bonding curve for ${mintPk.toBase58()} is complete (graduated to PumpSwap AMM). Re-run with --pool-address <pumpswap_pool> or use 'jup-swap'.`
        );
      }
      const expectedSolOutBN = getSellSolAmountFromTokenAmount({
        global,
        feeConfig,
        mintSupply: sst.bondingCurve.tokenTotalSupply,
        bondingCurve: sst.bondingCurve,
        amount: tokenAmountBN,
        quoteTransferFee: sst.quoteTransferFee,
      });
      const rawExpectedOut = BigInt(expectedSolOutBN.toString());
      const minSolOutAfterSlip = (rawExpectedOut * BigInt(1000 - Math.floor(slippageInt * 10))) / 1000n;
      feeLamports = (minSolOutAfterSlip * BigInt(SKARBITRA_CONSTANTS.solanaDirectFeeBps)) / 10_000n;
      tradeIxs = await PUMP_SDK.sellInstructions({
        global,
        bondingCurveAccountInfo: sst.bondingCurveAccountInfo,
        bondingCurve: sst.bondingCurve,
        mint: mintPk,
        user: userPk,
        amount: tokenAmountBN,
        solAmount: expectedSolOutBN,
        slippage: slippageInt,
        tokenProgram: mintSafety.tokenProgram,
        mayhemMode: sst.bondingCurve.isMayhemMode ?? false,
      });
      quotedAmountSummary = {
        tokensInAtomic: tokenAmountBN.toString(),
        expectedLamportsOut: expectedSolOutBN.toString(),
        minLamportsOutAfterSlippage: minSolOutAfterSlip.toString(),
      };
    }
  }

  const jitoTipAccountStr = jitoTip > 0n ? pickJitoTipAccount() : null;

  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: opts.priorityMicroLamports ?? 25_000 }),
    ...tradeIxs,
    ...(feeLamports > 0n
      ? [
          SystemProgram.transfer({
            fromPubkey: userPk,
            toPubkey: feeTreasuryPk,
            lamports: Number(feeLamports),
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

  const latestBh = await connection.getLatestBlockhash("confirmed");
  const msgV0 = new TransactionMessage({
    payerKey: userPk,
    recentBlockhash: latestBh.blockhash,
    instructions,
  }).compileToV0Message();
  const vtx = new VersionedTransaction(msgV0);
  vtx.sign([keypair]);

  const rawSize = vtx.serialize().length;
  if (rawSize > 1232) {
    throw new Error(`Serialized Solana VersionedTransaction (${rawSize} bytes) exceeds 1232-byte MTU.`);
  }

  const sim = await connection.simulateTransaction(vtx, {
    sigVerify: true,
    commitment: "confirmed",
  });
  if (sim.value.err) {
    throw new Error(
      `Solana simulateTransaction FAILED (0 SOL spent): ${JSON.stringify(sim.value.err)}\nLogs:\n${(sim.value.logs || []).join("\n")}`
    );
  }

  if (!opts.broadcast) {
    return {
      mode: "DRY_RUN_SIMULATED_OK_NOT_BROADCAST",
      venueUsed,
      mintSafety,
      wallet: userPk.toBase58(),
      quotedAmountSummary,
      atomicFeeLamports: feeLamports.toString(),
      atomicFeeReceiver: feeTreasuryPk.toBase58(),
      jitoTipLamports: jitoTip.toString(),
      jitoTipAccount: jitoTipAccountStr,
      serializedBytes: rawSize,
      computeUnitsConsumed: sim.value.unitsConsumed ?? null,
    };
  }

  const signature = await connection.sendRawTransaction(vtx.serialize(), {
    skipPreflight: false,
    maxRetries: 3,
  });
  await connection.confirmTransaction(
    {
      signature,
      blockhash: latestBh.blockhash,
      lastValidBlockHeight: latestBh.lastValidBlockHeight,
    },
    "confirmed"
  );

  return {
    mode: "BROADCAST_CONFIRMED",
    venueUsed,
    signature,
    atomicFeeLamports: feeLamports.toString(),
    atomicFeeReceiver: feeTreasuryPk.toBase58(),
    jitoTipLamports: jitoTip.toString(),
  };
}
