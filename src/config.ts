import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Address, Hex } from "viem";

export const SKARBITRA_CONSTANTS = {
  version: "1.1.3",
  tradeApiOrigin: "https://trade.skdatalabs.com",
  gammaApiOrigin: "https://gamma-api.polymarket.com",
  relayApiOrigin: "https://api.relay.link",
  jupiterApiOrigin: "https://api.jup.ag",
  jupiterLandingRpcOrigin: "https://solana.mainnet.jup.ag",
  polymarketBuilderCode: "0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d" as Hex,
  relayPinnedSolverSigner: "0xf70da97812CB96acDF810712Aa562db8dfA3dbEF" as Address,
  evmFeeWallet: "0xFDdE13D4E1503aB8b559681509F9Ab3Cf5F1cF6A" as Address,
  solanaFeeWallet: "4GhPjVaGdArELrHXrVRFNAHSJUiNc4ATM7bhb2gA1Z1p",
  solanaDirectFeeBps: 15, // 0.15% atomic fee on Pump.fun, PumpSwap AMM & Jupiter /swap/v2/build
  relayCrossChainFeeBps: "12", // 0.12% Relay appFee (0 bps on Polygon pUSD/USDC.e deposits)
  defaultMaxSpendUsd: 25,
  defaultMaxSpendSol: 0.25,
  defaultMaxSpendNativeEvm: "0.01",
  solanaNetworkAndAtaReserveLamports: 3_000_000n, // 0.003 SOL reserve covering ATA rent (~0.00204 SOL) + base/priority gas
  maxJitoTipLamports: 10_000_000n, // Hard 0.01 SOL ceiling on optional Jito validator tips
  minJitoTipLamports: 1_000n, // Jito mainnet minimum bundle/tx tip floor (1,000 lamports)
  solanaKnownMints: {
    wsol: "So11111111111111111111111111111111111111112",
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    usdt: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    pyusd: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo",
    usdg: "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH",
  },
  jitoMainnetTipAccounts: [
    "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
    "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
    "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
    "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
    "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
    "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
    "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
    "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
  ],
  polygonContracts: {
    pUsd: "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB" as Address,
    bridgedUsdce: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174" as Address,
    nativeUsdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359" as Address,
    collateralOnramp: "0x93070a847efEf7F70739046A929D47a521F5B8ee" as Address,
    conditionalTokensCtf: "0x4D97DCd97eC945f40cF65F87097ACe5EA0476045" as Address,
    ctfExchangeV2: "0xE111180000d2663C0091e4f400237545B87B996B" as Address,
    negRiskCtfExchangeV2: "0xe2222d279d744050d28e00520010520000310F59" as Address,
    negRiskAdapter: "0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296" as Address,
    ctfCollateralAdapter: "0xAdA100Db00Ca00073811820692005400218FcE1f" as Address,
    negRiskCtfCollateralAdapter: "0xadA2005600Dec949baf300f4C6120000bDB6eAab" as Address,
    protocolV2ExchangeV3: "0xe3333700cA9d93003F00f0F71f8515005F6c00Aa" as Address,
    safeProxyFactory: "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b" as Address,
  },
  defaultEvmRpcs: {
    1: "https://ethereum-rpc.publicnode.com",
    10: "https://optimism-rpc.publicnode.com",
    56: "https://bsc-rpc.publicnode.com",
    137: "https://polygon-bor-rpc.publicnode.com",
    8453: "https://base-rpc.publicnode.com",
    42161: "https://arbitrum-one-rpc.publicnode.com",
    43114: "https://avalanche-c-chain-rpc.publicnode.com",
  } as Record<number, string>,
  defaultSolanaRpc: "https://solana-rpc.publicnode.com",
} as const;

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBytesToBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }
  let num = 0n;
  for (let i = leadingZeros; i < bytes.length; i++) {
    num = (num << 8n) + BigInt(bytes[i]);
  }
  let encoded = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num = num / 58n;
    encoded = BASE58_ALPHABET[rem] + encoded;
  }
  return "1".repeat(leadingZeros) + encoded;
}

export function parseStrictEnumOrThrow<T extends string>(
  raw: string,
  allowedUpperOrExact: readonly T[],
  flagName: string,
  normalizeCase: "upper" | "lower"
): T {
  const norm = (normalizeCase === "upper" ? raw.trim().toUpperCase() : raw.trim().toLowerCase()) as T;
  if (!allowedUpperOrExact.includes(norm)) {
    throw new Error(`Invalid ${flagName} '${raw}' (expected one of: ${allowedUpperOrExact.join(" | ")}).`);
  }
  return norm;
}

export function validateJitoTipLamportsOrThrow(raw: string | undefined): bigint {
  if (raw === undefined || raw.trim() === "" || raw.trim() === "0") return 0n;
  const s = raw.trim();
  if (!/^[1-9][0-9]*$/.test(s)) {
    throw new Error(`Invalid --jito-tip-lamports '${raw}' (expected 0 or positive integer lamports).`);
  }
  const val = BigInt(s);
  if (val < SKARBITRA_CONSTANTS.minJitoTipLamports) {
    throw new Error(
      `--jito-tip-lamports ${val.toString()} is below Jito's 1,000-lamport minimum (pass 0 to disable or >= 1000).`
    );
  }
  if (val > SKARBITRA_CONSTANTS.maxJitoTipLamports) {
    throw new Error(
      `--jito-tip-lamports ${val.toString()} exceeds hard safety cap ${SKARBITRA_CONSTANTS.maxJitoTipLamports.toString()} (0.01 SOL).`
    );
  }
  return val;
}

export function pickJitoTipAccount(): string {
  const list = SKARBITRA_CONSTANTS.jitoMainnetTipAccounts;
  return list[Math.floor(Math.random() * list.length)];
}

export function parseOptionalNonZeroEvmAddress(raw: string | undefined, label: string): Address | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const s = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s) || s.toLowerCase() === "0x0000000000000000000000000000000000000000") {
    throw new Error(`Invalid non-zero EVM address for ${label}: '${raw}'.`);
  }
  return s as Address;
}

export function validateSlippagePctOrThrow(rawSlippage: number): number {
  if (!Number.isFinite(rawSlippage) || rawSlippage <= 0 || rawSlippage > 25) {
    throw new Error(`Invalid --slippage '${String(rawSlippage)}' (must be a finite number in (0, 25]).`);
  }
  return Math.max(1, Math.min(25, Math.round(rawSlippage)));
}

export function computeMaxSolBuySpendLamports(
  lamportsIn: bigint,
  slippageIntPct: number,
  feeBps: number = SKARBITRA_CONSTANTS.solanaDirectFeeBps,
  jitoTipLamports: bigint = 0n,
  networkAndAtaReserveLamports: bigint = SKARBITRA_CONSTANTS.solanaNetworkAndAtaReserveLamports
): {
  maxTradeWithSlippageLamports: bigint;
  feeLamports: bigint;
  jitoTipLamports: bigint;
  networkAndAtaReserveLamports: bigint;
  totalWorstCaseLamports: bigint;
} {
  if (lamportsIn <= 0n) throw new Error("lamportsIn must be > 0.");
  const slipPermille = BigInt(Math.floor(slippageIntPct * 10));
  const maxTradeWithSlippageLamports = lamportsIn + (lamportsIn * slipPermille + 999n) / 1000n;
  const feeLamports = (lamportsIn * BigInt(feeBps)) / 10_000n;
  return {
    maxTradeWithSlippageLamports,
    feeLamports,
    jitoTipLamports,
    networkAndAtaReserveLamports,
    totalWorstCaseLamports:
      maxTradeWithSlippageLamports + feeLamports + jitoTipLamports + networkAndAtaReserveLamports,
  };
}

export function assertNoUnknownCliFlagsOrThrow(
  argvAfterCmd: string[],
  allowedValueFlags: readonly string[],
  allowedBooleanFlags: readonly string[]
): void {
  const valSet = new Set(allowedValueFlags);
  const boolSet = new Set(allowedBooleanFlags);
  for (let i = 0; i < argvAfterCmd.length; i++) {
    const tok = argvAfterCmd[i];
    if (!tok.startsWith("-")) {
      throw new Error(`Unexpected positional argument '${tok}'. Pass all parameters via named --flags.`);
    }
    if (boolSet.has(tok)) {
      continue;
    }
    if (valSet.has(tok)) {
      if (i + 1 >= argvAfterCmd.length || argvAfterCmd[i + 1].startsWith("--")) {
        throw new Error(`Flag '${tok}' requires a value.`);
      }
      i += 1;
      continue;
    }
    throw new Error(
      `Unknown CLI flag '${tok}'. Allowed flags: ${[...allowedValueFlags, ...allowedBooleanFlags].join(", ")}`
    );
  }
}

/**
 * Reads a KEY=VALUE secret from a local credentials file ONLY if its POSIX permissions are strictly owner-only (0600 / 0400).
 * Fails closed immediately if group or world permission bits (`0o077`) are set!
 */
export function readSecretFromStrict0600File(filePath: string, envVar: string): string | undefined {
  if (!existsSync(filePath)) return undefined;
  if (process.platform !== "win32") {
    const mode = statSync(filePath).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new Error(
        `Refusing to read credentials file '${filePath}' with insecure permissions 0${mode.toString(8)} (must be owner-only 0600). Run: chmod 600 ${filePath}`
      );
    }
  }
  const raw = readFileSync(filePath, "utf-8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const clean = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eq = clean.indexOf("=");
    if (eq <= 0) continue;
    const k = clean.slice(0, eq).trim();
    if (k !== envVar) continue;
    let v = clean.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1).trim();
    }
    if (v) return v;
  }
  return undefined;
}

/**
 * Reads a secret strictly locally from:
 *  1) `process.env[envVar]`
 *  2) macOS Keychain (`security find-generic-password -s skarbitra-trader -a <account> -w`)
 *  3) Linux/VPS owner-only `0600` file (`~/.config/skarbitra-trader/credentials`)
 * Secrets are NEVER accepted on CLI argv flags and NEVER transmitted to SKArbitra APIs.
 */
export function loadLocalSecret(envVar: string, keychainAccount?: string): string {
  const fromEnv = (process.env[envVar] || "").trim();
  if (fromEnv) return fromEnv;

  if (process.platform === "darwin" && keychainAccount) {
    try {
      const out = execFileSync(
        "security",
        ["find-generic-password", "-s", "skarbitra-trader", "-a", keychainAccount, "-w"],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      if (out) return out;
    } catch {
      // Fall through to 0600 credentials file check
    }
  }

  const credPath = (process.env.SKARBITRA_CREDENTIALS_FILE || "").trim() || join(homedir(), ".config", "skarbitra-trader", "credentials");
  const fromFile = readSecretFromStrict0600File(credPath, envVar);
  if (fromFile) return fromFile;

  throw new Error(
    `Missing local secret ${envVar}. Store it securely in macOS Keychain (` +
      `security add-generic-password -U -s skarbitra-trader -a ${keychainAccount || envVar.toLowerCase()} -w), ` +
      `in a chmod 600 file at ~/.config/skarbitra-trader/credentials, or export ${envVar} in your local environment.`
  );
}

export function normalizeEvmPrivateKey(raw: string): Hex {
  const trimmed = raw.trim();
  const withPrefix = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(withPrefix)) {
    throw new Error("Invalid EVM private key format (expected 32-byte hex string).");
  }
  return withPrefix as Hex;
}
