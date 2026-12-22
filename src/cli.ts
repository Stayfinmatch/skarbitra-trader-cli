#!/usr/bin/env node
import {
  SKARBITRA_CONSTANTS,
  assertNoUnknownCliFlagsOrThrow,
  parseOptionalNonZeroEvmAddress,
  parseStrictEnumOrThrow,
  validateJitoTipLamportsOrThrow,
  validateSlippagePctOrThrow,
} from "./config.js";

function readFlag(args: string[], name: string, fallback = ""): string {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(name);
}

const GLOBAL_VALUE_FLAGS = ["--max-spend", "--max-spend-sol", "--max-spend-native"] as const;
const GLOBAL_BOOL_FLAGS = ["--broadcast"] as const;

async function main() {
  const argv = process.argv.slice(2);
  const cmd = (argv[0] || "help").trim();
  const cmdArgs = argv.slice(1);
  const broadcast = hasFlag(cmdArgs, "--broadcast");
  const maxSpendUsd = Number(readFlag(cmdArgs, "--max-spend", String(SKARBITRA_CONSTANTS.defaultMaxSpendUsd)));
  const maxSpendSol = Number(readFlag(cmdArgs, "--max-spend-sol", String(SKARBITRA_CONSTANTS.defaultMaxSpendSol)));
  const maxSpendNativeEvm = readFlag(cmdArgs, "--max-spend-native", SKARBITRA_CONSTANTS.defaultMaxSpendNativeEvm);

  if (!Number.isFinite(maxSpendUsd) || maxSpendUsd <= 0 || !Number.isFinite(maxSpendSol) || maxSpendSol <= 0) {
    throw new Error("Invalid --max-spend or --max-spend-sol value.");
  }

  if (cmd === "doctor") {
    assertNoUnknownCliFlagsOrThrow(cmdArgs, [...GLOBAL_VALUE_FLAGS, "--address", "--wallet"], [...GLOBAL_BOOL_FLAGS]);
    let addr = parseOptionalNonZeroEvmAddress(
      readFlag(cmdArgs, "--address") || readFlag(cmdArgs, "--wallet"),
      "--address"
    );
    let walletResolutionSource = "explicit_flag";
    if (!addr) {
      const { createLocalPolymarketClient } = await import("./polymarket.js");
      const resolved = await createLocalPolymarketClient();
      addr = resolved.client.account.wallet;
      walletResolutionSource = resolved.walletResolutionSource;
    }
    const r = await fetch(`${SKARBITRA_CONSTANTS.tradeApiOrigin}/v1/polymarket/v2-doctor?address=${addr}`);
    const payload = (await r.json()) as Record<string, unknown>;
    console.log(JSON.stringify({ walletResolutionSource, ...payload }, null, 2));
    return;
  }

  if (cmd === "poly-onboard") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [...GLOBAL_VALUE_FLAGS, "--wallet"],
      [...GLOBAL_BOOL_FLAGS, "--skip-negrisk-adapter"]
    );
    const { ensurePolymarketTradingApprovals } = await import("./polymarket.js");
    const explicitWallet = parseOptionalNonZeroEvmAddress(readFlag(cmdArgs, "--wallet"), "--wallet");
    const includeNegRiskAdapter = !hasFlag(cmdArgs, "--skip-negrisk-adapter");
    const res = await ensurePolymarketTradingApprovals({
      broadcast,
      includeNegRiskAdapter,
      ...(explicitWallet ? { explicitWallet } : {}),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "poly-wrap") {
    assertNoUnknownCliFlagsOrThrow(cmdArgs, [...GLOBAL_VALUE_FLAGS, "--amount-usdc", "--wallet"], [...GLOBAL_BOOL_FLAGS]);
    const { wrapUsdceToPusd } = await import("./polymarket.js");
    const amountUsdc = readFlag(cmdArgs, "--amount-usdc");
    if (!amountUsdc) throw new Error("Usage: skarbitra-trader poly-wrap --amount-usdc 10 [--broadcast]");
    const explicitWallet = parseOptionalNonZeroEvmAddress(readFlag(cmdArgs, "--wallet"), "--wallet");
    const res = await wrapUsdceToPusd({
      amountUsdc,
      broadcast,
      ...(explicitWallet ? { explicitWallet } : {}),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "poly-order") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [...GLOBAL_VALUE_FLAGS, "--asset-id", "--query", "--outcome", "--side", "--price", "--size", "--wallet"],
      [...GLOBAL_BOOL_FLAGS, "--market", "--post-only", "--fok"]
    );
    const { executePolymarketOrder } = await import("./polymarket.js");
    const side = parseStrictEnumOrThrow(readFlag(cmdArgs, "--side", "BUY"), ["BUY", "SELL"] as const, "--side", "upper");
    const mode = hasFlag(cmdArgs, "--market") || hasFlag(cmdArgs, "--fok") ? "MARKET" : "LIMIT";
    const outcome = parseStrictEnumOrThrow(
      readFlag(cmdArgs, "--outcome", "YES"),
      ["YES", "NO"] as const,
      "--outcome",
      "upper"
    );
    const explicitWallet = parseOptionalNonZeroEvmAddress(readFlag(cmdArgs, "--wallet"), "--wallet");
    const res = await executePolymarketOrder({
      assetId: readFlag(cmdArgs, "--asset-id") || undefined,
      query: readFlag(cmdArgs, "--query") || undefined,
      outcome,
      side,
      mode,
      price: readFlag(cmdArgs, "--price") || undefined,
      size: readFlag(cmdArgs, "--size") || undefined,
      maxSpendUsd,
      postOnly: hasFlag(cmdArgs, "--post-only"),
      fillOrKill: hasFlag(cmdArgs, "--fok"),
      broadcast,
      ...(explicitWallet ? { explicitWallet } : {}),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "auto-arb") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [
        ...GLOBAL_VALUE_FLAGS,
        "--interval-sec",
        "--min-edge-bps",
        "--basket-usd",
        "--max-daily-spend",
        "--cooldown-min",
        "--max-cycles",
        "--allowlist-events",
        "--wallet",
      ],
      [...GLOBAL_BOOL_FLAGS, "--ack-completeness-risk"]
    );
    const { runPolymarketAutoArbLoop } = await import("./autobot.js");
    const intervalSec = Number(readFlag(cmdArgs, "--interval-sec", "20"));
    const minEdgeBps = Number(readFlag(cmdArgs, "--min-edge-bps", "80"));
    const basketBudgetUsd = Number(readFlag(cmdArgs, "--basket-usd", "10"));
    const maxDailySpendUsd = Number(readFlag(cmdArgs, "--max-daily-spend", "50"));
    const cooldownMin = Number(readFlag(cmdArgs, "--cooldown-min", "60"));
    const maxCycles = Number(readFlag(cmdArgs, "--max-cycles", "0"));
    const rawAllow = readFlag(cmdArgs, "--allowlist-events");
    const allowlistEventSlugs = rawAllow
      ? rawAllow.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    const explicitWallet = parseOptionalNonZeroEvmAddress(readFlag(cmdArgs, "--wallet"), "--wallet");
    await runPolymarketAutoArbLoop({
      intervalSec,
      minEdgeBps,
      basketBudgetUsd,
      maxSpendPerBasketUsd: maxSpendUsd,
      maxDailySpendUsd,
      cooldownMin,
      maxCycles,
      allowlistEventSlugs,
      ackCompletenessRisk: hasFlag(cmdArgs, "--ack-completeness-risk"),
      broadcast,
      ...(explicitWallet ? { explicitWallet } : {}),
    });
    return;
  }

  if (cmd === "relay-bridge") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [...GLOBAL_VALUE_FLAGS, "--from-chain", "--to-chain", "--token-in", "--token-out", "--amount", "--recipient"],
      [...GLOBAL_BOOL_FLAGS, "--poly-deposit"]
    );
    const { executeVerifiedRelayBridge } = await import("./relay.js");
    const originChainId = Number(readFlag(cmdArgs, "--from-chain"));
    const destChainId = Number(readFlag(cmdArgs, "--to-chain", "137"));
    const originCurrency = readFlag(cmdArgs, "--token-in");
    const destCurrency = readFlag(cmdArgs, "--token-out", SKARBITRA_CONSTANTS.polygonContracts.bridgedUsdce);
    const amountAtomic = readFlag(cmdArgs, "--amount");
    const rawRecipient = readFlag(cmdArgs, "--recipient");
    const recipient = rawRecipient ? parseOptionalNonZeroEvmAddress(rawRecipient, "--recipient") : undefined;
    if (!originChainId || !destChainId || !originCurrency || !amountAtomic) {
      throw new Error(
        "Usage: skarbitra-trader relay-bridge --from-chain 8453 --to-chain 137 --token-in 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 --amount 10000000 [--poly-deposit] [--broadcast]"
      );
    }
    const res = await executeVerifiedRelayBridge({
      originChainId,
      destChainId,
      originCurrency,
      destCurrency,
      amountAtomic,
      recipient,
      isPolymarketCollateralDeposit: hasFlag(cmdArgs, "--poly-deposit"),
      maxSpendUsd,
      maxSpendNativeEvm,
      broadcast,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "pump-trade") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [...GLOBAL_VALUE_FLAGS, "--mint", "--side", "--amount", "--slippage", "--pool-address", "--jito-tip-lamports"],
      [...GLOBAL_BOOL_FLAGS]
    );
    const { executePumpFunTrade } = await import("./pumpfun.js");
    const mint = readFlag(cmdArgs, "--mint");
    const side = parseStrictEnumOrThrow(
      readFlag(cmdArgs, "--side", "buy"),
      ["buy", "sell"] as const,
      "--side",
      "lower"
    );
    const amount = readFlag(cmdArgs, "--amount");
    const slippagePct = validateSlippagePctOrThrow(Number(readFlag(cmdArgs, "--slippage", "2")));
    const jitoTipLamports = validateJitoTipLamportsOrThrow(readFlag(cmdArgs, "--jito-tip-lamports") || undefined);
    if (!mint || !amount) {
      throw new Error(
        "Usage: skarbitra-trader pump-trade --mint <Base58Mint> --side buy --amount 0.05 [--pool-address <PumpSwapPool>] [--slippage 2] [--jito-tip-lamports 10000] [--broadcast]"
      );
    }
    const res = await executePumpFunTrade({
      mint,
      side,
      amount,
      slippagePct,
      ammPoolAddress: readFlag(cmdArgs, "--pool-address") || undefined,
      maxSpendSol,
      jitoTipLamports,
      broadcast,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "jup-swap") {
    assertNoUnknownCliFlagsOrThrow(
      cmdArgs,
      [...GLOBAL_VALUE_FLAGS, "--input-mint", "--output-mint", "--amount", "--slippage-bps", "--jito-tip-lamports"],
      [...GLOBAL_BOOL_FLAGS, "--allow-token-to-token", "--allow-zero-fee-spl"]
    );
    const { executeJupiterSwap } = await import("./jupiter.js");
    const inputMint = readFlag(cmdArgs, "--input-mint", SKARBITRA_CONSTANTS.solanaKnownMints.wsol);
    const outputMint = readFlag(cmdArgs, "--output-mint");
    const amountAtomic = readFlag(cmdArgs, "--amount");
    const slippageBps = Number(readFlag(cmdArgs, "--slippage-bps", "100"));
    const jitoTipLamports = validateJitoTipLamportsOrThrow(readFlag(cmdArgs, "--jito-tip-lamports") || undefined);
    if (!inputMint || !outputMint || !amountAtomic) {
      throw new Error(
        "Usage: skarbitra-trader jup-swap --input-mint So11111111111111111111111111111111111111112 --output-mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --amount 50000000 [--slippage-bps 100] [--jito-tip-lamports 10000] [--broadcast]"
      );
    }
    const res = await executeJupiterSwap({
      inputMint,
      outputMint,
      amountAtomic,
      slippageBps,
      maxSpendSol,
      maxSpendUsd,
      jitoTipLamports,
      allowTokenToToken: hasFlag(cmdArgs, "--allow-token-to-token"),
      allowZeroFeeSpl: hasFlag(cmdArgs, "--allow-zero-fee-spl"),
      broadcast,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    console.log(SKARBITRA_CONSTANTS.version);
    return;
  }

  if (cmd !== "help" && cmd !== "--help" && cmd !== "-h") {
    throw new Error(`Unknown command '${cmd}'. Run 'skarbitra-trader help' to see supported commands.`);
  }

  console.log(`skarbitra-trader v1.1.3 — Non-Custodial Official-SDK Execution & 24/7 Auto-Arb CLI (dry-run by default; add --broadcast to send)
Out-of-the-Box Polymarket Wallet Discovery: automatically detects DepositWallet, Gnosis Safe, or ProxyWallet from your signer key (no --wallet flag required).

Commands:
  doctor       [--address 0x...] (auto-discovers your Polymarket wallet when --address is omitted)
  poly-onboard [--wallet 0x...] [--skip-negrisk-adapter] [--broadcast]
  poly-wrap    --amount-usdc 10 [--wallet 0x...] [--broadcast]
  poly-order   (--query <exact-slug> | --asset-id <id>) [--outcome YES|NO] --side BUY|SELL --size 10 [--price 0.50] [--market] [--fok] [--max-spend 25] [--broadcast]
  auto-arb     [--interval-sec 20] [--min-edge-bps 80] [--basket-usd 10] [--max-daily-spend 50] [--allowlist-events slug1,slug2] [--max-cycles 0] [--broadcast]
  relay-bridge --from-chain 8453 --to-chain 137 --token-in 0x... --amount 10000000 [--poly-deposit] [--max-spend 25] [--max-spend-native 0.01] [--broadcast]
  pump-trade   --mint <Mint> --side buy|sell --amount 0.05 [--pool-address <AmmPool>] [--slippage 2] [--jito-tip-lamports 10000] [--max-spend-sol 0.25] [--broadcast]
  jup-swap     --input-mint <Mint> --output-mint <Mint> --amount <AtomicInt> [--slippage-bps 100] [--jito-tip-lamports 10000] [--allow-zero-fee-spl] [--max-spend-sol 0.25] [--max-spend 25] [--broadcast]`);
}

main().catch((err) => {
  console.error("[skarbitra-trader ERROR]", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
