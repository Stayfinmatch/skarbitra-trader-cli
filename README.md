# SKArbitra Trader (`skarbitra-trader` v1.1.3 — Local Official-SDK CLI & TypeScript SDK)

[![Glama Grade A](https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template/badges/score.svg)](https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template)
[![TDQS A 4.4](https://tdqs.dev/reports/q3hucz380o/badge.svg)](https://tdqs.dev/reports/q3hucz380o)
[![npm version](https://img.shields.io/npm/v/skarbitra-trader?color=0ea5e9&label=skarbitra-trader)](https://www.npmjs.com/package/skarbitra-trader)
[![Companion Zero-Key MCP](https://img.shields.io/npm/v/skarbitra-mcp?color=10b981&label=skarbitra-mcp%401.2.3)](https://www.npmjs.com/package/skarbitra-mcp)
[![Base ERC-8004 #1234420](https://img.shields.io/badge/Base_ERC--8004-%231234420-10b981)](https://8004scan.io/agents/base/1234420)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**100% Non-Custodial Local Official-SDK Execution CLI, TypeScript SDK & 24/7 NegRisk Auto-Arb Engine (Companion to `https://trade.skdatalabs.com/sign` v8.6.0)**

`skarbitra-trader` is the local automation plane of **SKArbitra** (`https://trade.skdatalabs.com`, Base ERC-8004 Agent `#1234420`). Private keys **never** leave your machine, are **never** passed on CLI flags, and are **never** exposed to MCP processes or SK Data Labs servers — every order and transaction is built, cryptographically verified, simulated on-chain, and signed locally via official protocol SDKs (`@polymarket/client@0.24.0`, `@solana/web3.js@1.98.4`, `@pump-fun/pump-sdk@4.3.2`, `@relay-protocol/settlement-sdk@0.0.165`, `viem@2.58.15`).

## Choose the Right Execution Surface for Your Workflow

| Client Persona | Recommended Surface | Key Custody | Setup Time |
| :--- | :--- | :--- | :--- |
| **1. AI Chat & Browser Discretionary Traders** | [`skarbitra-mcp@1.2.3`](https://www.npmjs.com/package/skarbitra-mcp) + **`https://trade.skdatalabs.com/sign`** | **Browser Wallet Extension** (Phantom, Solflare, MetaMask, Rabby) | **0 seconds** (click `browserSignUrl` in chat) |
| **2. 24/7 Automated Arb Bots & Headless VPS Desks** | **`skarbitra-trader@1.1.3`** (this CLI) | **macOS Keychain / Linux `chmod 0600` file** | **60 seconds** (`npm i -g skarbitra-trader`) |
| **3. TypeScript Quant Bots & Custom Agents** | `import { ... } from "skarbitra-trader"` | **Local Node.js `>= 22.12` process only** | **1 import** |
| **4. External Rust / Python / Go HFT Engines** | Stateless REST (`https://trade.skdatalabs.com/openapi.json`) | **Your own isolated KMS / enclave** | **0 dependencies** (`$0.00` free REST) |

## Transparent Fee & Attribution Schedule (`$0.00` API / MCP Cost)

Every SKArbitra MCP tool and REST endpoint is **`$0.00` free**. On-chain execution fees apply atomically only when a signed trade settles:

| Venue / Rail | Official SDK / Verified Contract | SKArbitra Fee | Verification & Protections |
| :--- | :--- | :--- | :--- |
| **Polymarket CLOB V2 (`pUSD`, Polygon `137`)** | `@polymarket/client@0.24.0` (`CTFExchangeV2` / `NegRiskCtfExchangeV2`) | **`25 bps` (`0.25%`) taker / `5 bps` (`0.05%`) maker** | Public `builderCode` `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d` ([live CLOB fee registry](https://clob.polymarket.com/fees/builder-fees/0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d)). Deducted automatically inside `negrisk-arb` and collateral sizing. |
| **Polygon Polymarket Deposit Bridge (`--poly-deposit`)** | `@relay-protocol/settlement-sdk` (`RelayDepository` `0x4cd00e387622c35bddb9b4c962c136462338bc31`) | **`0 bps` (`0.00%`) up to `$25,000`** (`12 bps` above `$25,000`) | Zero SKArbitra bridge fee up to `$25,000` into Polygon `USDC.e` + 1:1 `CollateralOnramp.wrap()` (`0x93070a847efEf7F70739046A929D47a521F5B8ee`) into `pUSD`. |
| **Multi-Chain EVM Bridges (7 Chains)** | `@relay-protocol/settlement-sdk` (Solver `0xf70da97812CB96acDF810712Aa562db8dfA3dbEF`) | **`12 bps` (`0.12%`)** | Recomputes EIP-712 `orderId`, verifies solver signature & depository calldata, and runs `eth_call` simulation before signing. |
| **Solana Jupiter Swap V2 & Pump.fun / PumpSwap** | Jupiter `/swap/v2/build` & `@pump-fun/pump-sdk@4.3.2` | **`15 bps` (`0.15%`)** | Blocks `Token-2022` `PermanentDelegate`, `TransferHook`, `FreezeAuthority` & `>500 bps` tax; enforces `< 1232B` MTU + optional Jito tips (`--jito-tip-lamports`). |

## Playbook 1 — AI Agents + Non-Custodial Browser `/sign` (Zero Key Setup)

If you trade interactively from Claude Desktop, Claude Code, Cursor, Windsurf, or Grok, you do **not** even need to configure local CLI keys — connect the zero-key MCP and sign via `browserSignUrl` (`https://trade.skdatalabs.com/sign`):

```bash
claude mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp
# Or zero-dependency stdio bridge:
claude mcp add skarbitra-stdio -- npx -y skarbitra-mcp@1.2.3
```

When you want your local coding agent (Claude Code / Cursor) to execute automated dry-runs and `--broadcast` trades via `skarbitra-trader`, install the CLI globally once (Node.js `>= 22.12` LTS):

```bash
npm install -g skarbitra-trader@1.1.3
```

**Recommended Agent Rules (`CLAUDE.md` / `.cursorrules`):**
1. **Default Dry-Run**: Every `skarbitra-trader` command runs in **local dry-run mode by default** (do NOT pass a `--dry-run` flag; omit `--broadcast` to simulate locally with zero gas/spend, then add `--broadcast` after verifying JSON output).
2. **Zero-Config Polymarket Funder Discovery**: Omit `--wallet` unless overriding — `skarbitra-trader` automatically discovers your funded Polymarket `Gnosis Safe`, `ProxyWallet`, `EOA`, or `DepositWallet` on Polygon.
3. **Exact Market Guard on Broadcast**: `poly-order --broadcast` requires an exact market `--query <exact-slug>` or `--asset-id <decimalId>` plus `--max-spend <usd>` (default `$25`).

## Playbook 2 — Discretionary CLI Traders & 24/7 VPS Bots (Step-by-Step)

### Step 1: Store Keys in Encrypted OS Keychain or `0600` File (Never on CLI Flags)

**macOS Keychain** (prompts hidden input via `-w`, zero `.zsh_history` exposure):

```bash
security add-generic-password -U -s skarbitra-trader -a polymarket_pk -w
security add-generic-password -U -s skarbitra-trader -a solana_pk -w
security add-generic-password -U -s skarbitra-trader -a evm_pk -w
```

**Linux / Ubuntu 24/7 VPS** (strict `0600` permission check enforced at startup):

```bash
mkdir -p ~/.config/skarbitra-trader
touch ~/.config/skarbitra-trader/credentials
chmod 600 ~/.config/skarbitra-trader/credentials
```

Populate `POLYMARKET_PRIVATE_KEY=0x...`, `SOLANA_PRIVATE_KEY=[...]`, or `EVM_PRIVATE_KEY=0x...` inside `~/.config/skarbitra-trader/credentials`.

### Step 2: Polymarket CLOB V2 (`pUSD`) Onboarding, Wrapping & Order Execution

Audit your local environment, auto-discovered Polygon funder wallet, `pUSD` balance, and all required `CTFExchangeV2` / `NegRiskCtfExchangeV2` / `NegRiskAdapter` approvals:

```bash
skarbitra-trader doctor
skarbitra-trader poly-onboard
```

Execute one-time `MAX_UINT256` `pUSD` & `ERC-1155` trading approvals (works for `Safe`, `Proxy`, `DepositWallet`, and `EOA`) and optionally wrap Polygon `USDC.e` 1:1 into `pUSD`:

```bash
skarbitra-trader poly-onboard --broadcast
skarbitra-trader poly-wrap --amount-usdc 25 --broadcast
```

Preview a market order in dry-run mode, then broadcast with an exact market slug (`25 bps` taker / `5 bps` maker builder fee):

```bash
skarbitra-trader poly-order --query bitcoin --side BUY --price 0.10 --size 5
skarbitra-trader poly-order --query will-satoshi-move-any-bitcoin-in-2026 --outcome NO --side BUY --market --size 2 --price 0.995 --max-spend 5 --broadcast
```

### Step 3: 24/7 Closed-Set Polymarket NegRisk Auto-Arbitrage (`auto-arb`)

Polls `https://trade.skdatalabs.com/v1/polymarket/negrisk-arb` (which deducts both category market fees and `25 bps` builder taker fees per leg), verifies L2 ask depth across all outcomes, submits `OrderType.FOK` leg orders, enforces `--max-daily-spend`, and triggers an automatic `FAK SELL` unwind + halt if any leg fails to fill:

```bash
skarbitra-trader auto-arb --max-cycles 1
skarbitra-trader auto-arb --interval-sec 20 --min-edge-bps 80 --basket-usd 10 --max-daily-spend 100 --allowlist-events fed-decision-in-january-20260729233815502 --broadcast
```

### Step 4: Solana Jupiter Swap V2 (`/swap/v2/build`) & Pump.fun / PumpSwap + Jito Tips

Simulate `0.05 SOL -> USDC` (`50,000,000` lamports, `1%` max slippage, `10,000`-lamport Jito MEV validator tip), then broadcast:

```bash
skarbitra-trader jup-swap --input-mint So11111111111111111111111111111111111111112 --output-mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --amount 50000000 --slippage-bps 100 --jito-tip-lamports 10000
skarbitra-trader jup-swap --input-mint So11111111111111111111111111111111111111112 --output-mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --amount 50000000 --slippage-bps 100 --jito-tip-lamports 10000 --broadcast
```

Audit a Pump.fun bonding-curve or graduated PumpSwap AMM mint for `Token-2022` `PermanentDelegate` / `FreezeAuthority` rug hooks, simulate with `sigVerify: true`, and execute:

```bash
skarbitra-trader pump-trade --mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --side buy --amount 0.05 --slippage 2 --jito-tip-lamports 10000
```

### Step 5: Cross-Chain Base -> Polygon Polymarket Deposit Bridge (`relay-bridge`)

Cryptographically verify `getOrderId(orderData)` + pinned Relay solver signature (`0xf70da97812CB96acDF810712Aa562db8dfA3dbEF`) + `eth_call` simulation (`0 bps` SKArbitra fee up to `$25,000` with `--poly-deposit`; always pass the canonical `0x` ERC-20 token address):

```bash
skarbitra-trader relay-bridge --from-chain 8453 --to-chain 137 --token-in 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 --amount 50000000 --poly-deposit
skarbitra-trader relay-bridge --from-chain 8453 --to-chain 137 --token-in 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 --amount 50000000 --poly-deposit --broadcast
```

## Playbook 3 — TypeScript / Node.js Quant SDK (`import from "skarbitra-trader"`)

```ts
import {
  createLocalPolymarketClient,
  executePolymarketOrder,
  executeJupiterSwap,
  SKARBITRA_CONSTANTS,
} from "skarbitra-trader";

const { client, walletResolutionSource } = await createLocalPolymarketClient();
console.log("Active Polymarket wallet:", client.account.wallet, walletResolutionSource);

const dryRunOrder = await executePolymarketOrder({
  query: "will-satoshi-move-any-bitcoin-in-2026",
  outcome: "NO",
  side: "BUY",
  mode: "MARKET",
  size: "2",
  price: "0.995",
  maxSpendUsd: 5,
  broadcast: false,
});
console.log(dryRunOrder);
```

## Playbook 4 — External Rust / Python / Go HFT Engines (`$0.00` REST + `builderCode`)

Query SKArbitra's `$0.00` intelligence endpoints and pass `builderCode` `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d` (`25 bps` taker / `5 bps` maker) in your own execution engine:

```bash
curl -fsSL "https://trade.skdatalabs.com/v1/polymarket/negrisk-arb?limit=10"
curl -fsSL "https://trade.skdatalabs.com/v1/polymarket/discover-wallet?eoa=0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"
curl -fsSL "https://trade.skdatalabs.com/v1/polymarket/build-order?query=bitcoin&side=BUY&price=0.45&size=20"
curl -fsSL "https://trade.skdatalabs.com/openapi.json"
```

## License

MIT (`LICENSE`). Interactive Browser Signer & API Docs: [https://trade.skdatalabs.com/sign](https://trade.skdatalabs.com/sign) · [https://trade.skdatalabs.com/docs](https://trade.skdatalabs.com/docs)
