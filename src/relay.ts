import {
  getOrderId,
  getOrderV2Id,
  getVmTypeNativeCurrency,
  type VmType,
} from "@relay-protocol/settlement-sdk";
import {
  createPublicClient,
  createWalletClient,
  decodeFunctionData,
  erc20Abi,
  hexToBytes,
  http,
  parseAbi,
  parseEther,
  recoverMessageAddress,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum, avalanche, base, bsc, mainnet, optimism, polygon } from "viem/chains";
import { SKARBITRA_CONSTANTS, loadLocalSecret, normalizeEvmPrivateKey } from "./config.js";

const RELAY_DEPOSITORY_ABI = parseAbi([
  "function depositNative(address depositor, bytes32 id)",
  "function depositErc20(address depositor, address token, uint256 amount, bytes32 id)",
]);

const VIEM_CHAINS_BY_ID: Record<number, Chain> = {
  1: mainnet,
  10: optimism,
  56: bsc,
  137: polygon,
  8453: base,
  42161: arbitrum,
  43114: avalanche,
};

const RELAY_VM_ALIAS: Record<string, VmType> = {
  atlasvm: "atlas-vm",
  "atlas-vm": "atlas-vm",
  bvm: "bitcoin-vm",
  "bitcoin-vm": "bitcoin-vm",
  evm: "ethereum-vm",
  "ethereum-vm": "ethereum-vm",
  gvm: "gateway-vm",
  "gateway-vm": "gateway-vm",
  hvm: "hedera-vm",
  "hedera-vm": "hedera-vm",
  hypevm: "hyperliquid-vm",
  "hyperliquid-vm": "hyperliquid-vm",
  lvm: "lighter-vm",
  "lighter-vm": "lighter-vm",
  svm: "solana-vm",
  "solana-vm": "solana-vm",
  tonvm: "ton-vm",
  "ton-vm": "ton-vm",
  tvm: "tron-vm",
  "tron-vm": "tron-vm",
  xrpvm: "xrp-vm",
  "xrp-vm": "xrp-vm",
};

export interface RelayChainsDirectory {
  chainsConfig: Record<string, VmType>;
  depositoriesByProtocolChainId: Record<string, string>;
  protocolChainIdByNumericId: Record<number, string>;
}

export async function fetchRelayChainsDirectory(): Promise<RelayChainsDirectory> {
  const r = await fetch(`${SKARBITRA_CONSTANTS.relayApiOrigin}/chains`, {
    headers: { Accept: "application/json" },
  });
  if (!r.ok) {
    throw new Error(`Failed to fetch Relay /chains directory: HTTP ${r.status}`);
  }
  const data = (await r.json()) as {
    chains?: Array<{
      id?: number;
      vmType?: string;
      protocol?: { v2?: { chainId?: string; depository?: string } };
    }>;
  };

  const chainsConfig: Record<string, VmType> = {};
  const depositoriesByProtocolChainId: Record<string, string> = {};
  const protocolChainIdByNumericId: Record<number, string> = {};

  for (const c of data.chains || []) {
    const protoId = c.protocol?.v2?.chainId;
    const mappedVm = c.vmType ? RELAY_VM_ALIAS[c.vmType.toLowerCase()] : undefined;
    if (!protoId || !mappedVm) continue;
    chainsConfig[protoId] = mappedVm;
    if (typeof c.id === "number") {
      protocolChainIdByNumericId[c.id] = protoId;
    }
    if (c.protocol?.v2?.depository) {
      depositoriesByProtocolChainId[protoId] =
        mappedVm === "ethereum-vm" ? c.protocol.v2.depository.toLowerCase() : c.protocol.v2.depository;
    }
  }
  return { chainsConfig, depositoriesByProtocolChainId, protocolChainIdByNumericId };
}

function normAddrByVm(addr: string, vm: VmType): string {
  const s = addr.trim();
  if (vm !== "ethereum-vm") return s;
  const low = s.toLowerCase();
  return low === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
    ? "0x0000000000000000000000000000000000000000"
    : low;
}

export interface ValidatedRelayEvmTransactions {
  computedOrderId: Hex;
  depositoryAddress: Address;
  guaranteedMinimumOutAtomic: string;
  recoveredSolverSigner: Address | null;
  transactions: Array<{ to: Address; data: Hex; value: bigint; purpose: "erc20_approve" | "depository_deposit" }>;
}

/**
 * Enforces fail-closed USD & Native EVM spend ceilings on Relay quotes (never passing silently if `amountUsd` is missing!).
 */
export function enforceRelaySpendCapsOrThrow(params: {
  quote: Record<string, unknown>;
  isNativeOrigin: boolean;
  amountInAtomic: bigint;
  maxSpendUsd: number;
  maxSpendNativeEvm: string;
}): number {
  const rawUsd = (params.quote.details as { currencyIn?: { amountUsd?: unknown } } | undefined)?.currencyIn?.amountUsd;
  const hasUsd =
    (typeof rawUsd === "number" && Number.isFinite(rawUsd)) ||
    (typeof rawUsd === "string" && rawUsd.trim() !== "");
  const usdIn = hasUsd ? Number(rawUsd) : NaN;
  if (!Number.isFinite(usdIn) || usdIn <= 0) {
    throw new Error(
      "Relay quote omitted positive details.currencyIn.amountUsd — refusing to bypass --max-spend USD safety ceiling."
    );
  }
  if (usdIn > params.maxSpendUsd + 1e-6) {
    throw new Error(`Quoted input $${usdIn.toFixed(2)} exceeds --max-spend $${params.maxSpendUsd.toFixed(2)} safety cap.`);
  }
  if (params.isNativeOrigin) {
    const maxNativeWei = parseEther(params.maxSpendNativeEvm);
    if (params.amountInAtomic > maxNativeWei) {
      throw new Error(
        `Native EVM input ${params.amountInAtomic.toString()} wei exceeds --max-spend-native ${params.maxSpendNativeEvm} (${maxNativeWei.toString()} wei) cap.`
      );
    }
  }
  return usdIn;
}

/**
 * Performs Relay's official cryptographic Input Validation before signing ANY EVM deposit transaction.
 */
export async function validateRelayEvmQuoteOrThrow(params: {
  quote: Record<string, unknown>;
  directory: RelayChainsDirectory;
  originNumericChainId: number;
  destNumericChainId: number;
  expectedDepositor: Address;
  expectedRecipient: string;
  expectedOriginCurrency: string;
  expectedDestCurrency: string;
  expectedAmountInAtomic: bigint;
  minAcceptableOutAtomic?: bigint;
}): Promise<ValidatedRelayEvmTransactions> {
  const originProtoId = params.directory.protocolChainIdByNumericId[params.originNumericChainId];
  const destProtoId = params.directory.protocolChainIdByNumericId[params.destNumericChainId];
  if (!originProtoId || !destProtoId) {
    throw new Error(`Missing Relay protocol.v2.chainId mapping for ${params.originNumericChainId} -> ${params.destNumericChainId}.`);
  }

  const originVm = params.directory.chainsConfig[originProtoId];
  const destVm = params.directory.chainsConfig[destProtoId];
  if (originVm !== "ethereum-vm" || !destVm) {
    throw new Error(`validateRelayEvmQuoteOrThrow requires EVM origin chain (got ${String(originVm)}).`);
  }

  const depositoryFromChains = params.directory.depositoriesByProtocolChainId[originProtoId];
  if (!depositoryFromChains || !/^0x[0-9a-f]{40}$/.test(depositoryFromChains)) {
    throw new Error(`Missing canonical EVM depository in /chains for ${originProtoId}.`);
  }

  const protoV2 = (
    params.quote.protocol as
      | { v2?: { orderId?: string; orderSignature?: string; orderData?: Record<string, unknown> } }
      | undefined
  )?.v2;
  if (!protoV2 || typeof protoV2.orderId !== "string" || !protoV2.orderData || typeof protoV2.orderData !== "object") {
    throw new Error("Relay quote missing protocol.v2.{orderId, orderData} (ensure includeProtocolData: true).");
  }

  const orderData = protoV2.orderData;
  const computedOrderId = (
    orderData.version === "v2"
      ? getOrderV2Id(orderData as never, params.directory.chainsConfig)
      : getOrderId(orderData as never, params.directory.chainsConfig)
  ) as Hex;

  if (computedOrderId.toLowerCase() !== protoV2.orderId.toLowerCase()) {
    throw new Error(`Relay orderId mismatch: computed ${computedOrderId} !== quoted ${protoV2.orderId}`);
  }

  let recoveredSolverSigner: Address | null = null;
  if (typeof protoV2.orderSignature === "string" && protoV2.orderSignature.startsWith("0x") && protoV2.orderSignature.length >= 130) {
    recoveredSolverSigner = await recoverMessageAddress({
      message: { raw: hexToBytes(computedOrderId) },
      signature: protoV2.orderSignature as Hex,
    });
    const pinnedSolver = SKARBITRA_CONSTANTS.relayPinnedSolverSigner.toLowerCase();
    if (recoveredSolverSigner.toLowerCase() !== pinnedSolver) {
      throw new Error(`Relay orderSignature signer ${recoveredSolverSigner} !== pinned solver ${pinnedSolver}.`);
    }
  }

  const inputs = orderData.inputs as Array<{ payment?: { chainId?: string; currency?: string; amount?: string } }> | undefined;
  if (!Array.isArray(inputs) || inputs.length !== 1 || !inputs[0]?.payment) {
    throw new Error("Relay orderData.inputs must contain exactly 1 input payment.");
  }
  const inPay = inputs[0].payment;
  const nativeOriginAddr = getVmTypeNativeCurrency(originVm).toLowerCase();
  const normExpectedOriginCurr = normAddrByVm(params.expectedOriginCurrency, originVm);
  if (inPay.chainId !== originProtoId) {
    throw new Error(`orderData input chainId '${String(inPay.chainId)}' !== '${originProtoId}'`);
  }
  if (normAddrByVm(String(inPay.currency || ""), originVm) !== normExpectedOriginCurr) {
    throw new Error(`orderData input currency '${String(inPay.currency)}' !== '${normExpectedOriginCurr}'`);
  }
  const inPayAmount = BigInt(String(inPay.amount || "0"));
  if (inPayAmount !== params.expectedAmountInAtomic) {
    throw new Error(`orderData input amount ${inPayAmount.toString()} !== requested ${params.expectedAmountInAtomic.toString()}`);
  }

  const output = orderData.output as {
    chainId?: string;
    deadline?: number | string;
    payments?: Array<{ recipient?: string; currency?: string; minimumAmount?: string }>;
  } | undefined;
  if (!output || output.chainId !== destProtoId) {
    throw new Error(`orderData output chainId '${String(output?.chainId)}' !== '${destProtoId}'`);
  }
  const deadlineSec = Number(output.deadline || 0);
  if (!Number.isFinite(deadlineSec) || deadlineSec <= Math.floor(Date.now() / 1000) + 15) {
    throw new Error(`Relay orderData.output.deadline (${String(output.deadline)}) is expired or <15s away.`);
  }
  if (!Array.isArray(output.payments) || output.payments.length === 0) {
    throw new Error("Relay orderData.output.payments is empty.");
  }
  const matchedOutPay = output.payments.find(
    (p) =>
      normAddrByVm(String(p.recipient || ""), destVm) === normAddrByVm(params.expectedRecipient, destVm) &&
      normAddrByVm(String(p.currency || ""), destVm) === normAddrByVm(params.expectedDestCurrency, destVm)
  );
  if (!matchedOutPay) {
    throw new Error("Relay orderData.output.payments contains no payment matching expectedRecipient & expectedDestCurrency.");
  }
  const minOutBig = BigInt(String(matchedOutPay.minimumAmount || "0"));
  if (minOutBig <= 0n || (params.minAcceptableOutAtomic !== undefined && minOutBig < params.minAcceptableOutAtomic)) {
    throw new Error(`Relay orderData minimumAmount (${minOutBig.toString()}) violates minimum output floor.`);
  }

  const wantsNative = normExpectedOriginCurr === nativeOriginAddr;
  const rawSteps = params.quote.steps as Array<{
    kind?: string;
    items?: Array<{ data?: { chainId?: number; to?: string; data?: string; value?: string } }>;
  }> | undefined;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error("Relay quote contains 0 steps.");
  }

  const verifiedTxs: ValidatedRelayEvmTransactions["transactions"] = [];
  let depositTxCount = 0;

  for (let sIdx = 0; sIdx < rawSteps.length; sIdx++) {
    const step = rawSteps[sIdx];
    const items = Array.isArray(step?.items) ? step.items : [];
    if (items.length === 0) continue;
    if (String(step.kind || "").toLowerCase() !== "transaction") {
      throw new Error(`Refusing non-transaction Relay step[${sIdx}] kind='${String(step.kind)}' in depository flow.`);
    }

    for (let iIdx = 0; iIdx < items.length; iIdx++) {
      const tx = items[iIdx]?.data;
      if (!tx || typeof tx.to !== "string" || typeof tx.data !== "string") {
        throw new Error(`Missing tx.to or tx.data in Relay step[${sIdx}].items[${iIdx}].`);
      }
      if (Number(tx.chainId) !== params.originNumericChainId) {
        throw new Error(`Relay tx chainId ${String(tx.chainId)} !== ${params.originNumericChainId}.`);
      }
      const lowTo = tx.to.toLowerCase();
      const txVal = BigInt(tx.value || "0");

      if (!wantsNative && lowTo === normExpectedOriginCurr) {
        const decApprove = decodeFunctionData({ abi: erc20Abi, data: tx.data as Hex });
        if (decApprove.functionName !== "approve") {
          throw new Error(`Unexpected ERC-20 call '${decApprove.functionName}' on input token.`);
        }
        const [spender, approveAmt] = decApprove.args;
        if (spender.toLowerCase() !== depositoryFromChains) {
          throw new Error(`Approve spender ${spender} !== canonical depository ${depositoryFromChains}.`);
        }
        if (approveAmt !== inPayAmount || txVal !== 0n) {
          throw new Error(`Approve amount/value mismatch (${approveAmt.toString()}, value=${txVal.toString()}).`);
        }
        verifiedTxs.push({ to: tx.to as Address, data: tx.data as Hex, value: 0n, purpose: "erc20_approve" });
        continue;
      }

      if (lowTo === depositoryFromChains) {
        const decDep = decodeFunctionData({ abi: RELAY_DEPOSITORY_ABI, data: tx.data as Hex });
        if (wantsNative) {
          if (decDep.functionName !== "depositNative") {
            throw new Error(`Expected depositNative for native input, got ${decDep.functionName}.`);
          }
          const [depositor, orderIdArg] = decDep.args;
          if (depositor.toLowerCase() !== params.expectedDepositor.toLowerCase()) {
            throw new Error(`depositNative depositor ${depositor} !== ${params.expectedDepositor}.`);
          }
          if (orderIdArg.toLowerCase() !== computedOrderId.toLowerCase()) {
            throw new Error(`depositNative id ${orderIdArg} !== computed orderId ${computedOrderId}.`);
          }
          if (txVal !== inPayAmount) {
            throw new Error(`depositNative tx.value ${txVal.toString()} !== ${inPayAmount.toString()}.`);
          }
        } else {
          if (decDep.functionName !== "depositErc20") {
            throw new Error(`Expected depositErc20 for ERC-20 input, got ${decDep.functionName}.`);
          }
          const [depositor, tokAddr, depAmt, orderIdArg] = decDep.args;
          if (depositor.toLowerCase() !== params.expectedDepositor.toLowerCase()) {
            throw new Error(`depositErc20 depositor ${depositor} !== ${params.expectedDepositor}.`);
          }
          if (tokAddr.toLowerCase() !== normExpectedOriginCurr) {
            throw new Error(`depositErc20 token ${tokAddr} !== ${normExpectedOriginCurr}.`);
          }
          if (depAmt !== inPayAmount || txVal !== 0n) {
            throw new Error(`depositErc20 amount/value mismatch (${depAmt.toString()}, value=${txVal.toString()}).`);
          }
          if (orderIdArg.toLowerCase() !== computedOrderId.toLowerCase()) {
            throw new Error(`depositErc20 id ${orderIdArg} !== computed orderId ${computedOrderId}.`);
          }
        }
        depositTxCount += 1;
        verifiedTxs.push({ to: tx.to as Address, data: tx.data as Hex, value: txVal, purpose: "depository_deposit" });
        continue;
      }

      throw new Error(`Unlisted Relay transaction target ${tx.to} in step[${sIdx}].items[${iIdx}].`);
    }
  }

  if (depositTxCount !== 1) {
    throw new Error(`Expected exactly 1 Relay depository deposit transaction, found ${depositTxCount}.`);
  }

  return {
    computedOrderId,
    depositoryAddress: depositoryFromChains as Address,
    guaranteedMinimumOutAtomic: minOutBig.toString(),
    recoveredSolverSigner,
    transactions: verifiedTxs,
  };
}

export async function executeVerifiedRelayBridge(opts: {
  originChainId: number;
  destChainId: number;
  originCurrency: string;
  destCurrency: string;
  amountAtomic: string;
  recipient?: string;
  isPolymarketCollateralDeposit?: boolean;
  maxSpendUsd: number;
  maxSpendNativeEvm?: string;
  broadcast: boolean;
}) {
  const chainObj = VIEM_CHAINS_BY_ID[opts.originChainId];
  if (!chainObj) throw new Error(`Unsupported EVM originChainId ${opts.originChainId}.`);

  const pkHex = normalizeEvmPrivateKey(loadLocalSecret("EVM_PRIVATE_KEY", "evm_pk"));
  const account = privateKeyToAccount(pkHex);
  const recipient = (opts.recipient || account.address).trim();
  const amountBig = BigInt(opts.amountAtomic);
  if (amountBig <= 0n) throw new Error("amountAtomic must be > 0.");

  const directory = await fetchRelayChainsDirectory();
  const relayKey = (process.env.RELAY_API_KEY || "").trim();
  if (!relayKey) {
    console.error(
      "[skarbitra-trader NOTICE] RELAY_API_KEY is not set: falling back to Relay /quote/v2 (throttles 2027-01-09, sunsets 2027-02-23). Export RELAY_API_KEY to use /quote/v3."
    );
  }
  const quoteEndpoint = relayKey ? "quote/v3" : "quote/v2";
  const isZeroFeePoly =
    Boolean(opts.isPolymarketCollateralDeposit) &&
    opts.destChainId === 137 &&
    [
      SKARBITRA_CONSTANTS.polygonContracts.bridgedUsdce.toLowerCase(),
      SKARBITRA_CONSTANTS.polygonContracts.pUsd.toLowerCase(),
      SKARBITRA_CONSTANTS.polygonContracts.nativeUsdc.toLowerCase(),
    ].includes(opts.destCurrency.toLowerCase());

  const reqBody = {
    user: account.address,
    recipient,
    originChainId: opts.originChainId,
    destinationChainId: opts.destChainId,
    originCurrency: opts.originCurrency,
    destinationCurrency: opts.destCurrency,
    amount: amountBig.toString(),
    tradeType: "EXACT_INPUT",
    explicitDeposit: true,
    includeProtocolData: true,
    ...(!isZeroFeePoly
      ? { appFees: [{ recipient: SKARBITRA_CONSTANTS.evmFeeWallet, fee: SKARBITRA_CONSTANTS.relayCrossChainFeeBps }] }
      : {}),
  };

  const qResp = await fetch(`${SKARBITRA_CONSTANTS.relayApiOrigin}/${quoteEndpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(relayKey ? { "x-api-key": relayKey } : {}),
    },
    body: JSON.stringify(reqBody),
  });
  const quoteJson = (await qResp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!qResp.ok) {
    throw new Error(`Relay ${quoteEndpoint} failed (HTTP ${qResp.status}): ${JSON.stringify(quoteJson).slice(0, 320)}`);
  }

  const normOriginLow = opts.originCurrency.trim().toLowerCase();
  const isNativeOrigin =
    normOriginLow === "0x0000000000000000000000000000000000000000" ||
    normOriginLow === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

  const verifiedUsdIn = enforceRelaySpendCapsOrThrow({
    quote: quoteJson,
    isNativeOrigin,
    amountInAtomic: amountBig,
    maxSpendUsd: opts.maxSpendUsd,
    maxSpendNativeEvm: opts.maxSpendNativeEvm || SKARBITRA_CONSTANTS.defaultMaxSpendNativeEvm,
  });

  const validated = await validateRelayEvmQuoteOrThrow({
    quote: quoteJson,
    directory,
    originNumericChainId: opts.originChainId,
    destNumericChainId: opts.destChainId,
    expectedDepositor: account.address,
    expectedRecipient: recipient,
    expectedOriginCurrency: opts.originCurrency,
    expectedDestCurrency: opts.destCurrency,
    expectedAmountInAtomic: amountBig,
  });

  const rpcUrl = process.env[`EVM_RPC_${opts.originChainId}`] || SKARBITRA_CONSTANTS.defaultEvmRpcs[opts.originChainId];
  const pub = createPublicClient({ chain: chainObj, transport: http(rpcUrl) });

  const firstTx = validated.transactions[0];
  await pub.call({
    account: account.address,
    to: firstTx.to,
    data: firstTx.data,
    value: firstTx.value,
  });

  if (!opts.broadcast) {
    return {
      mode: "DRY_RUN_ORDER_ID_AND_CALLDATA_VERIFIED_ETH_CALL_OK",
      quoteEndpointUsed: quoteEndpoint,
      verifiedInputUsd: verifiedUsdIn,
      computedOrderId: validated.computedOrderId,
      recoveredSolverSigner: validated.recoveredSolverSigner,
      depositoryAddress: validated.depositoryAddress,
      guaranteedMinimumOutAtomic: validated.guaranteedMinimumOutAtomic,
      stepsToExecute: validated.transactions.map((t) => ({
        purpose: t.purpose,
        to: t.to,
        value: t.value.toString(),
        selector: t.data.slice(0, 10),
      })),
    };
  }

  const wal = createWalletClient({ account, chain: chainObj, transport: http(rpcUrl) });
  const txHashes: Hex[] = [];
  for (const stepTx of validated.transactions) {
    await pub.call({
      account: account.address,
      to: stepTx.to,
      data: stepTx.data,
      value: stepTx.value,
    });
    const h = await wal.sendTransaction({
      account,
      chain: chainObj,
      to: stepTx.to,
      data: stepTx.data,
      value: stepTx.value,
    });
    await pub.waitForTransactionReceipt({ hash: h });
    txHashes.push(h);
  }

  return {
    mode: "BROADCAST_CONFIRMED",
    computedOrderId: validated.computedOrderId,
    guaranteedMinimumOutAtomic: validated.guaranteedMinimumOutAtomic,
    txHashes,
  };
}
