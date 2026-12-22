import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, erc20Abi, parseAbi } from "viem";
import { getOrderId } from "@relay-protocol/settlement-sdk";
import {
  SKARBITRA_CONSTANTS,
  assertNoUnknownCliFlagsOrThrow,
  computeMaxSolBuySpendLamports,
  encodeBytesToBase58,
  parseOptionalNonZeroEvmAddress,
  parseStrictEnumOrThrow,
  readSecretFromStrict0600File,
  validateJitoTipLamportsOrThrow,
  validateSlippagePctOrThrow,
} from "./config.js";
import { selectBestDiscoveredPolymarketWallet } from "./polymarket.js";
import {
  enforceRelaySpendCapsOrThrow,
  validateRelayEvmQuoteOrThrow,
  type RelayChainsDirectory,
} from "./relay.js";

const DEPOSITORY = "0x4cd00e387622c35bddb9b4c962c136462338bc31";
const USER = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const SAFE_WALLET = "0xF84e0fcd5b4D95983f2d592a7fe67BDfB14288e2";
const GAMMA_PROXY = "0x1111111111111111111111111111111111111111";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const POLY_USDCE = "0x2791bca1f2de4661ed88a30c99a7a9449aa84174";
const DEPO_ABI = parseAbi([
  "function depositNative(address depositor, bytes32 id)",
  "function depositErc20(address depositor, address token, uint256 amount, bytes32 id)",
]);

const directory: RelayChainsDirectory = {
  chainsConfig: {
    base: "ethereum-vm",
    polygon: "ethereum-vm",
    solana: "solana-vm",
  },
  depositoriesByProtocolChainId: {
    base: DEPOSITORY,
    polygon: DEPOSITORY,
  },
  protocolChainIdByNumericId: {
    8453: "base",
    137: "polygon",
  },
};

const futureDeadline = Math.floor(Date.now() / 1000) + 600;
const validOrderData = {
  version: "v1",
  solverChainId: "base",
  solver: "0xf70da97812cb96acdf810712aa562db8dfa3dbef",
  salt: "12345",
  inputs: [
    {
      payment: {
        chainId: "base",
        currency: BASE_USDC,
        amount: "25000000",
        weight: "1",
      },
      refunds: [],
    },
  ],
  output: {
    chainId: "polygon",
    payments: [
      {
        recipient: USER,
        currency: POLY_USDCE,
        expectedAmount: "24950000",
        minimumAmount: "24800000",
      },
    ],
    calls: [],
    deadline: futureDeadline,
    extraData: "0x",
  },
  fees: [],
};

const realOrderId = getOrderId(validOrderData as never, directory.chainsConfig);

const approveData = encodeFunctionData({
  abi: erc20Abi,
  functionName: "approve",
  args: [DEPOSITORY as `0x${string}`, 25_000_000n],
});
const depositData = encodeFunctionData({
  abi: DEPO_ABI,
  functionName: "depositErc20",
  args: [USER as `0x${string}`, BASE_USDC as `0x${string}`, 25_000_000n, realOrderId],
});

const goodQuote = {
  details: { currencyIn: { amountUsd: "25.00" } },
  protocol: {
    v2: {
      orderId: realOrderId,
      orderData: validOrderData,
    },
  },
  steps: [
    {
      id: "approve",
      kind: "transaction",
      items: [{ data: { chainId: 8453, to: BASE_USDC, data: approveData, value: "0" } }],
    },
    {
      id: "deposit",
      kind: "transaction",
      items: [{ data: { chainId: 8453, to: DEPOSITORY, data: depositData, value: "0" } }],
    },
  ],
};

// 1. Valid Relay quote with cryptographically matching `orderId` & `depositErc20` calldata MUST pass!
const okRes = await validateRelayEvmQuoteOrThrow({
  quote: goodQuote,
  directory,
  originNumericChainId: 8453,
  destNumericChainId: 137,
  expectedDepositor: USER,
  expectedRecipient: USER,
  expectedOriginCurrency: BASE_USDC,
  expectedDestCurrency: POLY_USDCE,
  expectedAmountInAtomic: 25_000_000n,
});
assert.equal(okRes.computedOrderId.toLowerCase(), realOrderId.toLowerCase());
assert.equal(okRes.transactions.length, 2);

// 2. Spoofed `orderId` in `depositErc20` calldata MUST reject!
const badOrderId = ("0x" + "11".repeat(32)) as `0x${string}`;
const spoofedDepositData = encodeFunctionData({
  abi: DEPO_ABI,
  functionName: "depositErc20",
  args: [USER as `0x${string}`, BASE_USDC as `0x${string}`, 25_000_000n, badOrderId],
});
await assert.rejects(async () =>
  validateRelayEvmQuoteOrThrow({
    quote: {
      ...goodQuote,
      steps: [
        goodQuote.steps[0],
        { id: "deposit", kind: "transaction", items: [{ data: { chainId: 8453, to: DEPOSITORY, data: spoofedDepositData, value: "0" } }] },
      ],
    },
    directory,
    originNumericChainId: 8453,
    destNumericChainId: 137,
    expectedDepositor: USER,
    expectedRecipient: USER,
    expectedOriginCurrency: BASE_USDC,
    expectedDestCurrency: POLY_USDCE,
    expectedAmountInAtomic: 25_000_000n,
  })
);

// 3. Missing `details.currencyIn.amountUsd` or excessive native wei MUST fail closed!
assert.throws(() =>
  enforceRelaySpendCapsOrThrow({
    quote: { details: {} },
    isNativeOrigin: false,
    amountInAtomic: 1_000_000n,
    maxSpendUsd: 25,
    maxSpendNativeEvm: "0.01",
  })
);
assert.throws(() =>
  enforceRelaySpendCapsOrThrow({
    quote: { details: { currencyIn: { amountUsd: "10.00" } } },
    isNativeOrigin: true,
    amountInAtomic: 20_000_000_000_000_000n,
    maxSpendUsd: 25,
    maxSpendNativeEvm: "0.01",
  })
);

// 4. Invalid `--wallet`, invalid `--slippage NaN`, strict `--side`/`--outcome` enums, Jito tip bounds & Base58 encoder!
assert.throws(() => parseOptionalNonZeroEvmAddress("not-an-address", "--wallet"));
assert.throws(() => parseOptionalNonZeroEvmAddress("0x0000000000000000000000000000000000000000", "--wallet"));
assert.throws(() => validateSlippagePctOrThrow(Number("abc")));
assert.equal(parseStrictEnumOrThrow("buy", ["BUY", "SELL"] as const, "--side", "upper"), "BUY");
assert.throws(() => parseStrictEnumOrThrow("HOLD", ["BUY", "SELL"] as const, "--side", "upper"));
assert.throws(() => parseStrictEnumOrThrow("MAYBE", ["YES", "NO"] as const, "--outcome", "upper"));
assert.equal(validateJitoTipLamportsOrThrow(undefined), 0n);
assert.equal(validateJitoTipLamportsOrThrow("50000"), 50_000n);
assert.throws(() => validateJitoTipLamportsOrThrow("500"));
assert.throws(() => validateJitoTipLamportsOrThrow("50000000"));
assert.equal(encodeBytesToBase58(new Uint8Array(32).fill(0)), "11111111111111111111111111111111");

const solCapCheck = computeMaxSolBuySpendLamports(250_000_000n, 2, 15, 10_000n);
assert.equal(solCapCheck.totalWorstCaseLamports > 250_000_000n, true);

// 5. Verify CJS-bridged Solana/Pump.fun/Jupiter & SDK index modules import cleanly in Node ESM runtime!
const pumpMod = await import("./pumpfun.js");
const jupMod = await import("./jupiter.js");
const autoMod = await import("./autobot.js");
const idxMod = await import("./index.js");
assert.equal(typeof pumpMod.executePumpFunTrade, "function");
assert.equal(typeof jupMod.executeJupiterSwap, "function");
assert.equal(typeof autoMod.runPolymarketAutoArbLoop, "function");
assert.equal(typeof idxMod.discoverPolymarketTradingWallet, "function");

// 5b. Unknown CLI flag typos MUST throw immediately!
assert.doesNotThrow(() => assertNoUnknownCliFlagsOrThrow(["--address", USER, "--broadcast"], ["--address"], ["--broadcast"]));
assert.throws(() => assertNoUnknownCliFlagsOrThrow(["--address", USER, "--brodcast"], ["--address"], ["--broadcast"]));
assert.throws(() => assertNoUnknownCliFlagsOrThrow(["--address"], ["--address"], ["--broadcast"]));

// 5c. 0.003 SOL ATA/network reserve included in SOL ceiling + NegRisk feed schema selector verified!
assert.equal(solCapCheck.networkAndAtaReserveLamports, 3_000_000n);
const pickedBasket = autoMod.selectQualifyingNegRiskBasket({
  opportunities: [
    {
      eventSlug: "next-fed-chair-2027",
      l2BestAskDepthVerified: true,
      minBestAskDepthShares: 25,
      feeAdjustedTakerBuyListedYesCost: 0.985,
      indicativeTakerListedYesDiscountBelow1: 0.015,
      legs: [
        { yesAssetId: "101", yesBestAskPrice: 0.30, tickSize: "0.01" },
        { yesAssetId: "102", yesBestAskPrice: 0.33, tickSize: "0.01" },
        { yesAssetId: "103", yesBestAskPrice: 0.35, tickSize: "0.01" },
      ],
    },
  ],
  minEdgeBps: 80,
  allowSet: new Set(["next-fed-chair-2027"]),
  lastExecutedByEvent: new Map(),
  cooldownMin: 60,
  nowMs: Date.now(),
});
assert.equal(pickedBasket?.eventSlug, "next-fed-chair-2027");

// 6. Out-of-the-Box Polymarket Wallet Discovery Selector (`selectBestDiscoveredPolymarketWallet`) — all 5 cases!
// 6a) Funded Safe Proxy wins automatically
assert.deepEqual(
  selectBestDiscoveredPolymarketWallet([
    { kind: "safe_proxy", address: SAFE_WALLET, isDeployed: true, pUsdBalance: 8_963_414n, usdceBalance: 0n },
    { kind: "eoa", address: USER, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
  ]),
  { address: SAFE_WALLET, source: "auto_discovered_safe_proxy" }
);
// 6b) Deployed Safe Proxy with $0 idle cash (100% in positions) still wins over empty EOA / undeployed DepositWallet
assert.deepEqual(
  selectBestDiscoveredPolymarketWallet([
    { kind: "safe_proxy", address: SAFE_WALLET, isDeployed: true, pUsdBalance: 0n, usdceBalance: 0n },
    { kind: "eoa", address: USER, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
  ]),
  { address: SAFE_WALLET, source: "auto_discovered_safe_proxy" }
);
// 6c) Gamma Magic/Google Proxy wins when deployed or funded
assert.deepEqual(
  selectBestDiscoveredPolymarketWallet([
    { kind: "safe_proxy", address: SAFE_WALLET, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
    { kind: "gamma_proxy", address: GAMMA_PROXY, isDeployed: true, pUsdBalance: 5_000_000n, usdceBalance: 0n },
  ]),
  { address: GAMMA_PROXY, source: "auto_discovered_gamma_proxy" }
);
// 6d) Direct EOA trader with pUSD and no deployed smart wallets
assert.deepEqual(
  selectBestDiscoveredPolymarketWallet([
    { kind: "safe_proxy", address: SAFE_WALLET, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
    { kind: "eoa", address: USER, isDeployed: false, pUsdBalance: 12_000_000n, usdceBalance: 0n },
  ]),
  { address: USER, source: "auto_discovered_eoa" }
);
// 6e) Post-May-2026 DepositWallet / brand-new user delegates to SDK default DepositWallet (`address: null`)
assert.deepEqual(
  selectBestDiscoveredPolymarketWallet([
    { kind: "safe_proxy", address: SAFE_WALLET, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
    { kind: "eoa", address: USER, isDeployed: false, pUsdBalance: 0n, usdceBalance: 0n },
  ]),
  { address: null, source: "default_deposit_wallet" }
);

// 7. Strict 0600 Linux/VPS credentials file enforcement (`readSecretFromStrict0600File`)
if (process.platform !== "win32") {
  const tmpCredDir = mkdtempSync(join(tmpdir(), "skarb_cred_"));
  try {
    const credFp = join(tmpCredDir, "credentials");
    writeFileSync(credFp, 'POLYMARKET_PRIVATE_KEY="0x' + "ab".repeat(32) + '"\n', { mode: 0o644 });
    chmodSync(credFp, 0o644);
    assert.throws(() => readSecretFromStrict0600File(credFp, "POLYMARKET_PRIVATE_KEY"), /insecure permissions/);
    chmodSync(credFp, 0o600);
    assert.equal(readSecretFromStrict0600File(credFp, "POLYMARKET_PRIVATE_KEY"), "0x" + "ab".repeat(32));
  } finally {
    rmSync(tmpCredDir, { recursive: true, force: true });
  }
}

// 8. Canonical adapter & builder attribution constants verified
assert.equal(
  SKARBITRA_CONSTANTS.polygonContracts.ctfCollateralAdapter,
  "0xAdA100Db00Ca00073811820692005400218FcE1f"
);
assert.equal(
  SKARBITRA_CONSTANTS.polygonContracts.negRiskAdapter,
  "0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296"
);
assert.equal(
  SKARBITRA_CONSTANTS.polygonContracts.safeProxyFactory,
  "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b"
);

console.log("[PASS] skarbitra-trader v1.1.3 SDK typecheck + Auto-Wallet Discovery + 0600 Secret Store + Relay/Pump/Jupiter/AutoArb guards passed!");
