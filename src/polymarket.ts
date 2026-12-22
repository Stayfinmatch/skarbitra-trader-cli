import {
  createSecureClient,
  OrderSide,
  OrderType,
  relayerApiKey,
} from "@polymarket/client";
import { prepareGaslessTransaction } from "@polymarket/client/actions";
import { builderApiKey } from "@polymarket/client/node";
import { privateKey } from "@polymarket/client/viem";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  maxUint256,
  parseAbi,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";
import {
  SKARBITRA_CONSTANTS,
  loadLocalSecret,
  normalizeEvmPrivateKey,
  parseOptionalNonZeroEvmAddress,
} from "./config.js";

const ONRAMP_ABI = parseAbi([
  "function paused(address asset) view returns (bool)",
  "function wrap(address asset, address to, uint256 amount)",
]);

const CTF_APPROVAL_ABI = parseAbi([
  "function isApprovedForAll(address account, address operator) view returns (bool)",
]);

const SAFE_PROXY_FACTORY_ABI = parseAbi([
  "function computeProxyAddress(address user) view returns (address)",
]);

export type WalletResolutionSource =
  | "explicit_flag"
  | "env_var"
  | "auto_discovered_safe_proxy"
  | "auto_discovered_gamma_proxy"
  | "auto_discovered_eoa"
  | "default_deposit_wallet";

export interface WalletCandidateProbe {
  kind: "safe_proxy" | "gamma_proxy" | "eoa";
  address: Address;
  isDeployed: boolean;
  pUsdBalance: bigint;
  usdceBalance: bigint;
}

export interface ResolvedPolymarketAsset {
  marketVersion: "v1" | "v2";
  question: string;
  slug: string;
  outcomeIndex: 0 | 1;
  outcomeLabel: "YES" | "NO";
  assetId: string; // Decimal tokenId (CTF v1) or decimal positionId (Protocol V2 ExchangeV3)
  tickSize: string;
  negRisk: boolean;
  indicativePrice: string | null;
}

function hasDeployedBytecode(code: string | undefined): boolean {
  return typeof code === "string" && code.startsWith("0x") && code.length > 2;
}

/**
 * Pure deterministic selector for zero-config Polymarket wallet discovery when `--wallet` and
 * `POLYMARKET_WALLET_ADDRESS` are omitted:
 *  1) Any deployed/registered smart wallet (`safe_proxy` or `gamma_proxy`) holding `pUSD` or `USDC.e` wins by highest balance.
 *  2) Any deployed smart wallet on Polygon (`safe_proxy` or `gamma_proxy`, e.g. holding active shares with $0 idle cash) wins.
 *  3) Direct EOA holding `pUSD` or `USDC.e` (with zero deployed smart wallets) selects EOA (`walletType: 0`).
 *  4) Otherwise returns `null` -> delegates directly to `@polymarket/client`'s official post-May-4-2026 `DepositWallet` (`walletType: 3`)!
 */
export function selectBestDiscoveredPolymarketWallet(
  probes: WalletCandidateProbe[]
): { address: Address | null; source: WalletResolutionSource } {
  const totalUsd = (p: WalletCandidateProbe) => p.pUsdBalance + p.usdceBalance;
  const smartProbes = probes.filter((p) => p.kind !== "eoa");

  let richestSmart: WalletCandidateProbe | null = null;
  for (const sp of smartProbes) {
    if (totalUsd(sp) > 0n) {
      if (!richestSmart || totalUsd(sp) > totalUsd(richestSmart)) {
        richestSmart = sp;
      }
    }
  }
  if (richestSmart) {
    return {
      address: richestSmart.address,
      source:
        richestSmart.kind === "safe_proxy"
          ? "auto_discovered_safe_proxy"
          : "auto_discovered_gamma_proxy",
    };
  }

  const depSafe = smartProbes.find((p) => p.kind === "safe_proxy" && p.isDeployed);
  if (depSafe) {
    return { address: depSafe.address, source: "auto_discovered_safe_proxy" };
  }

  const depGamma = smartProbes.find((p) => p.kind === "gamma_proxy" && p.isDeployed);
  if (depGamma) {
    return { address: depGamma.address, source: "auto_discovered_gamma_proxy" };
  }

  const eoaProbe = probes.find((p) => p.kind === "eoa");
  if (eoaProbe && totalUsd(eoaProbe) > 0n) {
    return { address: eoaProbe.address, source: "auto_discovered_eoa" };
  }

  return { address: null, source: "default_deposit_wallet" };
}

const autoWalletCacheByEoa = new Map<string, { address: Address | null; source: WalletResolutionSource }>();

/**
 * Discovers the active Polymarket trading wallet on Polygon Mainnet from the signer's EOA address
 * without triggering unnecessary DepositWallet deployments for existing Safe / Proxy / EOA accounts.
 */
export async function discoverPolymarketTradingWallet(
  eoaAddress: Address,
  rpcUrl?: string
): Promise<{ address: Address | null; source: WalletResolutionSource }> {
  const cached = autoWalletCacheByEoa.get(eoaAddress.toLowerCase());
  if (cached) return cached;

  const c = SKARBITRA_CONSTANTS.polygonContracts;
  const pub = createPublicClient({
    chain: polygon,
    transport: http(rpcUrl || process.env.POLYGON_RPC_URL || SKARBITRA_CONSTANTS.defaultEvmRpcs[137]),
  });

  const [derivedSafe, gammaProfile] = await Promise.all([
    pub
      .readContract({
        address: c.safeProxyFactory,
        abi: SAFE_PROXY_FACTORY_ABI,
        functionName: "computeProxyAddress",
        args: [eoaAddress],
      })
      .catch(() => undefined),
    fetch(`${SKARBITRA_CONSTANTS.gammaApiOrigin}/public-profile?address=${encodeURIComponent(eoaAddress)}`, {
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{ proxyWallet?: unknown } | null>,
  ]);

  let gammaProxy: Address | undefined;
  if (gammaProfile && typeof gammaProfile.proxyWallet === "string") {
    try {
      gammaProxy = parseOptionalNonZeroEvmAddress(gammaProfile.proxyWallet, "gamma.proxyWallet");
    } catch {
      gammaProxy = undefined;
    }
  }

  const candidateDefs: Array<{ kind: WalletCandidateProbe["kind"]; address: Address }> = [];
  const seen = new Set<string>();

  if (derivedSafe && !seen.has(derivedSafe.toLowerCase())) {
    seen.add(derivedSafe.toLowerCase());
    candidateDefs.push({ kind: "safe_proxy", address: derivedSafe });
  }
  if (gammaProxy && !seen.has(gammaProxy.toLowerCase())) {
    seen.add(gammaProxy.toLowerCase());
    candidateDefs.push({ kind: "gamma_proxy", address: gammaProxy });
  }
  if (!seen.has(eoaAddress.toLowerCase())) {
    seen.add(eoaAddress.toLowerCase());
    candidateDefs.push({ kind: "eoa", address: eoaAddress });
  }

  const probes: WalletCandidateProbe[] = await Promise.all(
    candidateDefs.map(async (item) => {
      const [code, pUsdBalance, usdceBalance] = await Promise.all([
        item.kind === "eoa" ? Promise.resolve(undefined) : pub.getCode({ address: item.address }).catch(() => undefined),
        pub.readContract({ address: c.pUsd, abi: erc20Abi, functionName: "balanceOf", args: [item.address] }).catch(() => 0n),
        pub.readContract({ address: c.bridgedUsdce, abi: erc20Abi, functionName: "balanceOf", args: [item.address] }).catch(() => 0n),
      ]);
      return {
        kind: item.kind,
        address: item.address,
        isDeployed: hasDeployedBytecode(code),
        pUsdBalance,
        usdceBalance,
      };
    })
  );

  const selected = selectBestDiscoveredPolymarketWallet(probes);
  autoWalletCacheByEoa.set(eoaAddress.toLowerCase(), selected);
  return selected;
}

export async function createLocalPolymarketClient(explicitWallet?: string, rpcUrl?: string) {
  const pkHex = normalizeEvmPrivateKey(loadLocalSecret("POLYMARKET_PRIVATE_KEY", "polymarket_pk"));
  const signer = privateKey(pkHex);
  const eoaAddress = (await signer.getAddress()) as Address;

  // Never silently ignore a malformed --wallet or POLYMARKET_WALLET_ADDRESS!
  const validatedExplicit = parseOptionalNonZeroEvmAddress(explicitWallet, "--wallet");
  const validatedEnvWallet = parseOptionalNonZeroEvmAddress(
    process.env.POLYMARKET_WALLET_ADDRESS,
    "POLYMARKET_WALLET_ADDRESS"
  );

  let targetWallet: Address | undefined = validatedExplicit ?? validatedEnvWallet;
  let walletResolutionSource: WalletResolutionSource = validatedExplicit
    ? "explicit_flag"
    : validatedEnvWallet
      ? "env_var"
      : "default_deposit_wallet";

  if (!targetWallet) {
    const discovered = await discoverPolymarketTradingWallet(eoaAddress, rpcUrl);
    targetWallet = discovered.address ?? undefined;
    walletResolutionSource = discovered.source;
  }

  const relKey = (process.env.POLYMARKET_RELAYER_API_KEY || "").trim();
  const relAddrRaw = (process.env.POLYMARKET_RELAYER_ADDRESS || targetWallet || "").trim();
  const relAddr = relKey ? parseOptionalNonZeroEvmAddress(relAddrRaw, "POLYMARKET_RELAYER_ADDRESS") : undefined;

  const bKey = (process.env.POLY_BUILDER_API_KEY || "").trim();
  const bSec = (process.env.POLY_BUILDER_SECRET || "").trim();
  const bPass = (process.env.POLY_BUILDER_PASSPHRASE || "").trim();

  const apiKeyCfg =
    relKey && relAddr
      ? relayerApiKey({ key: relKey, address: relAddr })
      : bKey && bSec && bPass
        ? builderApiKey({ key: bKey, secret: bSec, passphrase: bPass })
        : undefined;

  const client = await createSecureClient({
    signer,
    ...(targetWallet ? { wallet: targetWallet } : {}),
    ...(apiKeyCfg ? { apiKey: apiKeyCfg } : {}),
  });

  return { client, signer, pkHex, eoaAddress, walletResolutionSource };
}

function parseStringArrayField(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x || "").trim()).filter(Boolean);
  if (typeof val === "string" && val.trim().startsWith("[")) {
    try {
      const arr = JSON.parse(val);
      if (Array.isArray(arr)) return arr.map((x) => String(x || "").trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Resolves BOTH CTF v1 (`clobTokenIds`) AND Protocol V2 (`positionIds` / `ExchangeV3`) markets from Gamma API.
 * On `requireExactForBroadcast === true`, substring search is REFUSED unless `--query` matches an exact market `slug`
 * (or `--asset-id` is passed), preventing accidental execution on the wrong market!
 */
export async function resolvePolymarketMarketAsset(params: {
  assetId?: string;
  query?: string;
  outcome?: "YES" | "NO";
  requireExactForBroadcast?: boolean;
}): Promise<ResolvedPolymarketAsset> {
  const outcomeIdx: 0 | 1 = (params.outcome || "YES").toUpperCase() === "NO" ? 1 : 0;
  const rawAssetId = (params.assetId || "").trim();
  const rawQuery = (params.query || "").trim();

  if (rawAssetId && !/^\d{1,80}$/.test(rawAssetId)) {
    throw new Error(`Invalid decimal assetId '${rawAssetId}' (expected 1-80 digits).`);
  }
  if (!rawAssetId && !rawQuery) {
    throw new Error("Pass either --asset-id <decimalId> or --query <exact_market_slug>.");
  }

  let picked: Record<string, unknown> | null = null;

  if (rawAssetId) {
    for (const paramName of ["clob_token_ids", "position_ids"]) {
      const r = await fetch(
        `${SKARBITRA_CONSTANTS.gammaApiOrigin}/markets?${paramName}=${encodeURIComponent(rawAssetId)}`,
        { headers: { Accept: "application/json" } }
      );
      if (r.ok) {
        const arr = (await r.json().catch(() => [])) as Record<string, unknown>[];
        if (Array.isArray(arr)) {
          picked =
            arr.find((m) => {
              const ids = [
                ...parseStringArrayField(m.clobTokenIds),
                ...parseStringArrayField(m.positionIds),
              ];
              return ids.includes(rawAssetId);
            }) || null;
          if (picked) break;
        }
      }
    }
  } else {
    const qLow = rawQuery.toLowerCase();
    const rSlug = await fetch(
      `${SKARBITRA_CONSTANTS.gammaApiOrigin}/markets?active=true&closed=false&slug=${encodeURIComponent(rawQuery)}&limit=10`,
      { headers: { Accept: "application/json" } }
    );
    const bySlug = rSlug.ok ? ((await rSlug.json().catch(() => [])) as Record<string, unknown>[]) : [];
    const exactSlugMatch = Array.isArray(bySlug)
      ? bySlug.find((m) => String(m.slug || "").toLowerCase() === qLow) || null
      : null;

    if (exactSlugMatch) {
      picked = exactSlugMatch;
    } else if (params.requireExactForBroadcast) {
      throw new Error(
        `Refusing fuzzy --query='${rawQuery}' with --broadcast! Pass exact market --query <exact-slug> or --asset-id <decimalId> (run without --broadcast first to inspect resolvedMarket.slug & assetId).`
      );
    } else {
      const matches = (m: Record<string, unknown>) =>
        String(m.slug || "").toLowerCase().includes(qLow) ||
        String(m.question || "").toLowerCase().includes(qLow) ||
        String(m.groupItemTitle || "").toLowerCase().includes(qLow);
      picked = Array.isArray(bySlug) ? bySlug.find(matches) || null : null;
      if (!picked) {
        const rTop = await fetch(
          `${SKARBITRA_CONSTANTS.gammaApiOrigin}/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=100`,
          { headers: { Accept: "application/json" } }
        );
        const topArr = rTop.ok ? ((await rTop.json().catch(() => [])) as Record<string, unknown>[]) : [];
        picked = Array.isArray(topArr) ? topArr.find(matches) || null : null;
      }
    }
  }

  if (!picked) {
    throw new Error(
      rawAssetId
        ? `No Polymarket CTF v1 or Protocol V2 market found for assetId=${rawAssetId}.`
        : `No active Polymarket market matched query='${rawQuery}'.`
    );
  }

  const ver = picked.version === "v2" ? "v2" : "v1";
  const ids =
    ver === "v2"
      ? parseStringArrayField(picked.positionIds).length > 0
        ? parseStringArrayField(picked.positionIds)
        : parseStringArrayField(picked.clobTokenIds)
      : parseStringArrayField(picked.clobTokenIds);

  const resolvedId = rawAssetId || ids[outcomeIdx] || "";
  if (!/^\d{1,80}$/.test(resolvedId)) {
    throw new Error(`Resolved market '${String(picked.slug)}' is missing a valid decimal assetId.`);
  }
  const actualIdx: 0 | 1 = ids[1] === resolvedId ? 1 : 0;
  const prices = parseStringArrayField(picked.outcomePrices);

  return {
    marketVersion: ver,
    question: String(picked.question || picked.slug || ""),
    slug: String(picked.slug || ""),
    outcomeIndex: actualIdx,
    outcomeLabel: actualIdx === 1 ? "NO" : "YES",
    assetId: resolvedId,
    tickSize: String(picked.orderPriceMinTickSize || "0.01"),
    negRisk: Boolean(picked.negRisk),
    indicativePrice: prices[actualIdx] || null,
  };
}

export async function ensurePolymarketTradingApprovals(opts: {
  broadcast: boolean;
  includeNegRiskAdapter: boolean;
  rpcUrl?: string;
  explicitWallet?: string;
}) {
  const { client, eoaAddress, walletResolutionSource } = await createLocalPolymarketClient(
    opts.explicitWallet,
    opts.rpcUrl
  );
  const walletAddr = client.account.wallet as Address;
  const c = SKARBITRA_CONSTANTS.polygonContracts;
  const pub = createPublicClient({
    chain: polygon,
    transport: http(opts.rpcUrl || process.env.POLYGON_RPC_URL || SKARBITRA_CONSTANTS.defaultEvmRpcs[137]),
  });

  const [pusdBal, usdceBal, stdAllow, negAllow, negAdapterAllow, stdCtf, negCtf, negAdapterCtf] =
    await Promise.all([
      pub.readContract({ address: c.pUsd, abi: erc20Abi, functionName: "balanceOf", args: [walletAddr] }),
      pub.readContract({ address: c.bridgedUsdce, abi: erc20Abi, functionName: "balanceOf", args: [walletAddr] }),
      pub.readContract({ address: c.pUsd, abi: erc20Abi, functionName: "allowance", args: [walletAddr, c.ctfExchangeV2] }),
      pub.readContract({ address: c.pUsd, abi: erc20Abi, functionName: "allowance", args: [walletAddr, c.negRiskCtfExchangeV2] }),
      pub.readContract({ address: c.pUsd, abi: erc20Abi, functionName: "allowance", args: [walletAddr, c.negRiskAdapter] }),
      pub.readContract({ address: c.conditionalTokensCtf, abi: CTF_APPROVAL_ABI, functionName: "isApprovedForAll", args: [walletAddr, c.ctfExchangeV2] }),
      pub.readContract({ address: c.conditionalTokensCtf, abi: CTF_APPROVAL_ABI, functionName: "isApprovedForAll", args: [walletAddr, c.negRiskCtfExchangeV2] }),
      pub.readContract({ address: c.conditionalTokensCtf, abi: CTF_APPROVAL_ABI, functionName: "isApprovedForAll", args: [walletAddr, c.negRiskAdapter] }),
    ]);

  const status = {
    signerEoa: eoaAddress,
    wallet: walletAddr,
    walletType: client.account.walletType,
    walletResolutionSource,
    pUsdBalanceBase6: pusdBal.toString(),
    bridgedUsdceBalanceBase6: usdceBal.toString(),
    ctfExchangeMaxPusd: stdAllow === maxUint256,
    negRiskExchangeMaxPusd: negAllow === maxUint256,
    negRiskAdapterMaxPusd: negAdapterAllow === maxUint256,
    ctfExchangeOperator: stdCtf,
    negRiskExchangeOperator: negCtf,
    negRiskAdapterOperator: negAdapterCtf,
  };

  if (!opts.broadcast) {
    return { mode: "DRY_RUN_NO_TX_SENT", status };
  }

  await client.setupTradingApprovals();

  if (opts.includeNegRiskAdapter) {
    if (negAdapterAllow !== maxUint256) {
      const h1 = await client.approveErc20({
        tokenAddress: c.pUsd,
        spenderAddress: c.negRiskAdapter,
        amount: "max",
      });
      await h1.wait();
    }
    if (!negAdapterCtf) {
      const h2 = await client.approveErc1155ForAll({
        tokenAddress: c.conditionalTokensCtf,
        operatorAddress: c.negRiskAdapter,
        approved: true,
      });
      await h2.wait();
    }
  }

  return { mode: "BROADCAST_CONFIRMED", statusBefore: status };
}

/**
 * Wraps Polygon USDC.e (`0x2791...4174`) 1:1 into pUSD (`0xC011...2DFB`) via `CollateralOnramp.wrap(USDC.e, to, amount)`.
 */
export async function wrapUsdceToPusd(opts: {
  amountUsdc: string;
  broadcast: boolean;
  rpcUrl?: string;
  explicitWallet?: string;
}) {
  if (!/^\d+(\.\d{1,6})?$/.test(opts.amountUsdc.trim())) {
    throw new Error(`Invalid USDC.e amount '${opts.amountUsdc}' (max 6 decimals).`);
  }
  const [whole, frac = ""] = opts.amountUsdc.trim().split(".");
  const amountBase6 = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
  if (amountBase6 <= 0n) throw new Error("Wrap amount must be > 0.");

  const { client, signer, pkHex, walletResolutionSource } = await createLocalPolymarketClient(
    opts.explicitWallet,
    opts.rpcUrl
  );
  const account = privateKeyToAccount(pkHex);
  const tradingWallet = client.account.wallet as Address;
  const c = SKARBITRA_CONSTANTS.polygonContracts;
  const rpc = opts.rpcUrl || process.env.POLYGON_RPC_URL || SKARBITRA_CONSTANTS.defaultEvmRpcs[137];
  const pub = createPublicClient({ chain: polygon, transport: http(rpc) });

  const [isPaused, eoaUsdce, tradingWalletUsdce, eoaAllow] = await Promise.all([
    pub.readContract({ address: c.collateralOnramp, abi: ONRAMP_ABI, functionName: "paused", args: [c.bridgedUsdce] }),
    pub.readContract({ address: c.bridgedUsdce, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
    pub.readContract({ address: c.bridgedUsdce, abi: erc20Abi, functionName: "balanceOf", args: [tradingWallet] }),
    pub.readContract({ address: c.bridgedUsdce, abi: erc20Abi, functionName: "allowance", args: [account.address, c.collateralOnramp] }),
  ]);

  if (isPaused) {
    throw new Error("CollateralOnramp.paused(USDC.e) is true on Polygon — aborting wrap.");
  }

  if (eoaUsdce >= amountBase6) {
    if (!opts.broadcast) {
      return {
        mode: "DRY_RUN_EOA_WRAP_TO_TRADING_WALLET",
        sourceUsdceHolder: account.address,
        recipientPusdWallet: tradingWallet,
        walletResolutionSource,
        amountBase6: amountBase6.toString(),
        needsApproveFirst: eoaAllow < amountBase6,
      };
    }
    const wal = createWalletClient({ account, chain: polygon, transport: http(rpc) });
    if (eoaAllow < amountBase6) {
      const { request: appReq } = await pub.simulateContract({
        account,
        address: c.bridgedUsdce,
        abi: erc20Abi,
        functionName: "approve",
        args: [c.collateralOnramp, amountBase6],
      });
      const appHash = await wal.writeContract(appReq);
      await pub.waitForTransactionReceipt({ hash: appHash });
    }
    const { request: wrapReq } = await pub.simulateContract({
      account,
      address: c.collateralOnramp,
      abi: ONRAMP_ABI,
      functionName: "wrap",
      args: [c.bridgedUsdce, tradingWallet, amountBase6],
    });
    const wrapHash = await wal.writeContract(wrapReq);
    const receipt = await pub.waitForTransactionReceipt({ hash: wrapHash });
    return {
      mode: "BROADCAST_EOA_WRAP_CONFIRMED",
      txHash: wrapHash,
      status: receipt.status,
      recipientPusdWallet: tradingWallet,
      walletResolutionSource,
    };
  }

  if (tradingWallet.toLowerCase() !== account.address.toLowerCase() && tradingWalletUsdce >= amountBase6) {
    const wrapCalldata = encodeFunctionData({
      abi: ONRAMP_ABI,
      functionName: "wrap",
      args: [c.bridgedUsdce, tradingWallet, amountBase6],
    });
    if (!opts.broadcast) {
      return {
        mode: "DRY_RUN_DEPOSIT_WALLET_GASLESS_WRAP",
        depositWallet: tradingWallet,
        walletResolutionSource,
        amountBase6: amountBase6.toString(),
        wrapTarget: c.collateralOnramp,
        wrapCalldata,
      };
    }
    const hAllow = await client.approveErc20({
      tokenAddress: c.bridgedUsdce,
      spenderAddress: c.collateralOnramp,
      amount: amountBase6,
    });
    await hAllow.wait();

    const workflow = await prepareGaslessTransaction(client, {
      calls: [{ to: c.collateralOnramp, data: wrapCalldata, value: 0n }],
      metadata: "SKArbitra pUSD CollateralOnramp wrap",
    });

    let step = await workflow.next();
    while (!step.done) {
      const req = step.value as { type?: string; payload?: unknown };
      if (req.type === "requestAddress") {
        step = await workflow.next((await signer.getAddress()) as never);
      } else if (req.type === "signGaslessTypedData") {
        step = await workflow.next((await signer.signTypedData(req.payload as never)) as never);
      } else if (req.type === "signGaslessMessage") {
        step = await workflow.next((await signer.signMessage(req.payload as never)) as never);
      } else {
        throw new Error(`Unsupported GaslessWorkflow step '${String(req.type)}'.`);
      }
    }
    const handle = step.value as { wait?: () => Promise<unknown> } | undefined;
    const txReceipt = handle && typeof handle.wait === "function" ? await handle.wait() : handle;
    return {
      mode: "BROADCAST_GASLESS_WRAP_CONFIRMED",
      depositWallet: tradingWallet,
      walletResolutionSource,
      txReceipt,
    };
  }

  throw new Error(
    `Insufficient Polygon USDC.e (${c.bridgedUsdce}) balance: EOA=${eoaUsdce.toString()}, tradingWallet=${tradingWalletUsdce.toString()}, required=${amountBase6.toString()}.`
  );
}

export async function executePolymarketOrder(opts: {
  assetId?: string;
  query?: string;
  outcome?: "YES" | "NO";
  side: "BUY" | "SELL";
  mode: "LIMIT" | "MARKET";
  price?: string;
  size?: string; // shares for LIMIT or MARKET SELL; pUSD notional for MARKET BUY
  maxSpendUsd: number;
  postOnly?: boolean;
  fillOrKill?: boolean;
  broadcast: boolean;
  explicitWallet?: string;
}) {
  const resolved = await resolvePolymarketMarketAsset({
    assetId: opts.assetId,
    query: opts.query,
    outcome: opts.outcome,
    requireExactForBroadcast: opts.broadcast,
  });

  const orderSide = opts.side === "SELL" ? OrderSide.SELL : OrderSide.BUY;
  const builderCode = SKARBITRA_CONSTANTS.polymarketBuilderCode;
  const { client, walletResolutionSource } = await createLocalPolymarketClient(opts.explicitWallet);

  if (opts.mode === "LIMIT") {
    const priceStr = (opts.price || "").trim();
    if (!priceStr) {
      throw new Error(
        `LIMIT order requires explicit --price <0..1> (market tickSize=${resolved.tickSize}, indicative=${String(resolved.indicativePrice)}).`
      );
    }
    const sizeStr = (opts.size || "").trim();
    const pNum = Number(priceStr);
    const sNum = Number(sizeStr);
    const tickNum = Number(resolved.tickSize);
    if (!Number.isFinite(pNum) || pNum < tickNum - 1e-9 || pNum > 1 - tickNum + 1e-9) {
      throw new Error(`Invalid limit price '${priceStr}' for tickSize=${resolved.tickSize}.`);
    }
    const ticks = pNum / tickNum;
    if (Math.abs(Math.round(ticks) - ticks) > 1e-6) {
      throw new Error(`Price '${priceStr}' is not aligned to market tickSize=${resolved.tickSize}.`);
    }
    if (!sizeStr || !Number.isFinite(sNum) || sNum <= 0) {
      throw new Error(`Invalid limit share size '${sizeStr}'.`);
    }
    const notionalUsd = pNum * sNum;
    if (orderSide === OrderSide.BUY && notionalUsd > opts.maxSpendUsd + 1e-9) {
      throw new Error(
        `Order notional $${notionalUsd.toFixed(2)} exceeds --max-spend $${opts.maxSpendUsd.toFixed(2)} safety cap.`
      );
    }

    if (!opts.broadcast) {
      const signed = await client.createLimitOrder({
        assetId: resolved.assetId,
        side: orderSide,
        price: priceStr,
        size: sizeStr,
        builderCode,
        ...(opts.postOnly ? { postOnly: true } : {}),
      });
      return {
        mode: "DRY_RUN_SIGNED_LOCALLY_NOT_POSTED",
        resolvedMarket: resolved,
        wallet: client.account.wallet,
        walletType: client.account.walletType,
        walletResolutionSource,
        builderCodeEmbedded: builderCode,
        notionalUsd: Number(notionalUsd.toFixed(4)),
        signedOrderPreview: signed,
      };
    }

    const resp = await client.placeLimitOrder({
      assetId: resolved.assetId,
      side: orderSide,
      price: priceStr,
      size: sizeStr,
      builderCode,
      ...(opts.postOnly ? { postOnly: true } : {}),
    });
    const settlement = resp && resp.ok && resp.status === "matched" ? await client.waitForOrderFillSettlement(resp) : null;
    return {
      mode: "BROADCAST_POSTED_TO_CLOB",
      resolvedMarket: resolved,
      wallet: client.account.wallet,
      walletResolutionSource,
      builderCodeEmbedded: builderCode,
      orderResponse: resp,
      settlement,
    };
  }

  const rawAmt = (opts.size || "").trim();
  const amtNum = Number(rawAmt);
  if (!rawAmt || !Number.isFinite(amtNum) || amtNum <= 0) {
    throw new Error(`Invalid market ${orderSide === OrderSide.BUY ? "pUSD amount" : "share count"} '${rawAmt}'.`);
  }

  if (orderSide === OrderSide.BUY) {
    if (amtNum > opts.maxSpendUsd + 1e-9) {
      throw new Error(`Market BUY amount $${amtNum.toFixed(2)} exceeds --max-spend $${opts.maxSpendUsd.toFixed(2)} cap.`);
    }
    const buyParams: Parameters<typeof client.createMarketOrder>[0] = {
      assetId: resolved.assetId,
      side: OrderSide.BUY,
      amount: rawAmt,
      maxSpend: rawAmt,
      ...(opts.price ? { maxPrice: opts.price.trim() } : {}),
      builderCode,
      orderType: opts.fillOrKill ? OrderType.FOK : OrderType.FAK,
    };
    if (!opts.broadcast) {
      const signed = await client.createMarketOrder(buyParams);
      return {
        mode: "DRY_RUN_MARKET_BUY_SIGNED_NOT_POSTED",
        resolvedMarket: resolved,
        wallet: client.account.wallet,
        walletResolutionSource,
        signedOrderPreview: signed,
      };
    }
    const resp = await client.placeMarketOrder(buyParams);
    const settlement = resp && resp.ok && resp.status === "matched" ? await client.waitForOrderFillSettlement(resp) : null;
    return {
      mode: "BROADCAST_MARKET_BUY_POSTED",
      resolvedMarket: resolved,
      wallet: client.account.wallet,
      walletResolutionSource,
      orderResponse: resp,
      settlement,
    };
  }

  const minPriceStr = (opts.price || "").trim();
  if (opts.broadcast && !minPriceStr) {
    throw new Error("Market SELL with --broadcast requires --price <minPrice> slippage floor protection.");
  }
  const sellParams: Parameters<typeof client.createMarketOrder>[0] = {
    assetId: resolved.assetId,
    side: OrderSide.SELL,
    shares: rawAmt,
    ...(minPriceStr ? { minPrice: minPriceStr } : {}),
    builderCode,
    orderType: opts.fillOrKill ? OrderType.FOK : OrderType.FAK,
  };
  if (!opts.broadcast) {
    const signed = await client.createMarketOrder(sellParams);
    return {
      mode: "DRY_RUN_MARKET_SELL_SIGNED_NOT_POSTED",
      resolvedMarket: resolved,
      wallet: client.account.wallet,
      walletResolutionSource,
      signedOrderPreview: signed,
    };
  }
  const resp = await client.placeMarketOrder(sellParams);
  const settlement = resp && resp.ok && resp.status === "matched" ? await client.waitForOrderFillSettlement(resp) : null;
  return {
    mode: "BROADCAST_MARKET_SELL_POSTED",
    resolvedMarket: resolved,
    wallet: client.account.wallet,
    walletResolutionSource,
    orderResponse: resp,
    settlement,
  };
}
