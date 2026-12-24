# SKArbitra Trader (`skarbitra-trader` v1.1.3)

[![npm version](https://img.shields.io/npm/v/skarbitra-trader?color=0ea5e9&label=npm)](https://www.npmjs.com/package/skarbitra-trader)
[![Companion Zero-Key MCP](https://img.shields.io/npm/v/skarbitra-mcp?color=10b981&label=skarbitra-mcp)](https://www.npmjs.com/package/skarbitra-mcp)
[![Glama MCP Grade A](https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template/badges/score.svg)](https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template)
[![Glama TDQS A 4.4](https://tdqs.dev/reports/q3hucz380o/badge.svg)](https://tdqs.dev/reports/q3hucz380o)
[![Official MCP Registry](https://img.shields.io/badge/Official_MCP_Registry-v1.2.2-8b5cf6)](https://registry.modelcontextprotocol.io/v0/servers?search=Stayfinmatch)
[![Base ERC-8004 #1234420](https://img.shields.io/badge/Base_ERC--8004-%231234420-10b981)](https://8004scan.io/agents/base/1234420)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**100% Non-Custodial Official-SDK Execution CLI, TypeScript SDK & 24/7 NegRisk Auto-Arb Engine**

`skarbitra-trader` is the local execution plane of **SKArbitra** (`https://trade.skdatalabs.com`, Base ERC-8004 Agent `#1234420`). Private keys **never** leave your machine, are **never** passed on CLI flags, and are **never** sent to SK Data Labs servers — every order and transaction is built, cryptographically verified, simulated, and signed locally via official protocol SDKs:

- **Polymarket CLOB V2 (`pUSD`) + Protocol V2 (`ExchangeV3`)**: Built on official `@polymarket/client@0.24.0` with **Out-of-the-Box Auto-Wallet Discovery** (automatically detects your Polymarket `DepositWallet`, `SafeProxyFactory` Gnosis Safe, Magic/Google `ProxyWallet`, or direct `EOA` on Polygon without requiring `--wallet`), `0 bps` extra trader surcharge (`builderCode` `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d`), `1:1` `CollateralOnramp` `USDC.e -> pUSD` wrapping, and a `24/7` `OrderType.FOK` NegRisk basket loop (`auto-arb`) with automatic `FAK SELL` partial-basket emergency unwind.
- **Solana DEX Aggregation (Jupiter Swap V2 Metis Router)**: Built on Jupiter's official December 2026 `GET https://api.jup.ag/swap/v2/build` (`0 bps` Jupiter protocol fee, `15 bps` SKArbitra integrator fee), pre-trade SPL / Token-2022 on-chain authority firewall (`PermanentDelegate`, `TransferHook`, `FreezeAuthority`, `>500 bps` tax), `1.2x` simulated Compute Unit sizing, `< 1232`-byte MTU verification, and optional Jito MEV validator tips (`--jito-tip-lamports`).
- **Pump.fun Bonding Curve & PumpSwap AMM**: Built on official `@pump-fun/pump-sdk@4.3.2` (`OnlinePumpSdk` + `OnlinePumpAmmSdk`) with on-chain Token-2022 honeypot blocking, pool mint cross-verification, `simulateTransaction(sigVerify: true)`, and optional Jito tips.
- **Relay Cross-Chain Bridges & `0 bps` Polygon Polymarket Deposits**: Built on official `@relay-protocol/settlement-sdk@0.0.165` (`getOrderId` / `getOrderV2Id` recomputation + pinned solver signature recovery `0xf70da97812CB96acDF810712Aa562db8dfA3dbEF` + `depositErc20`/`depositNative` calldata decoding + `eth_call` simulation).

<!-- SKDL_TDQS_CLAUDE_PLUGIN_START -->
<!-- SKDL_TDQS_PLUGIN_START -->
## Companion Zero-Key MCP Discovery & Grok / Claude Plugin (`skarbitra-mcp@1.2.2` + `/sign`)

Pair `skarbitra-trader` (local OS Keychain / `0600` official-SDK signer) or 1-click browser wallet signing (`https://trade.skdatalabs.com/sign`) with our `0`-dependency, `0`-key intelligence & unsigned-order MCP server (`https://trade.skdatalabs.com/mcp`, `TDQS A 4.4`):

```bash
grok mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp
claude mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp
```
Or install the full plugin in Grok Build / Claude Code:
```text
grok plugin install skarbitra --trust
/plugin marketplace add Stayfinmatch/polymarket-kalshi-arbitrage-bot-template
/plugin install skarbitra@skarbitra-marketplace
```
<!-- SKDL_TDQS_PLUGIN_END -->

## Companion Zero-Key MCP Discovery & Claude Code Plugin (`skarbitra-mcp@1.2.2`)

<p><a href="https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template"><img width="380" height="200" src="https://glama.ai/mcp/servers/Stayfinmatch/polymarket-kalshi-arbitrage-bot-template/badges/card.svg" alt="SKArbitra Companion MCP — Glama Grade A" /></a></p>

Pair `skarbitra-trader` (local OS Keychain / `0600` official-SDK signer) with our `0`-dependency, `0`-key intelligence & unsigned-order MCP server (`skarbitra-mcp@1.2.2` / `https://trade.skdatalabs.com/mcp`):

```bash
claude mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp
```
Or inside Claude Code:
```text
/plugin marketplace add Stayfinmatch/polymarket-kalshi-arbitrage-bot-template
/plugin install skarbitra@skarbitra-marketplace
```
<!-- SKDL_TDQS_CLAUDE_PLUGIN_END -->

## Two-Plane Non-Custodial Architecture (How Top Web3 Agents & Desks Operate)

| Plane | Package / Endpoint | Holds Keys? | Role |
| :--- | :--- | :--- | :--- |
| **1. Discovery & Quant Brain** | [`skarbitra-mcp`](https://www.npmjs.com/package/skarbitra-mcp) / `https://trade.skdatalabs.com` | **NEVER (`0` keys)** | Scans Polymarket NegRisk baskets, L2 orderbook depth, 5m/15m momentum, wallet V2 readiness, and router-allowlisted EVM calldata (`$0.00` free builders + `$0.05` `x402` signals). |
| **2. Local Official-SDK Execution** | `skarbitra-trader` (this package) | **Local OS Keychain / `0600` file only** | Auto-discovers your funded Polymarket wallet, enforces `--max-spend` / `--max-spend-sol` caps, simulates on-chain, signs locally, and broadcasts directly to Polymarket CLOB V2, Polygon, Solana, and Base. |

## Fee & Attribution Transparency

| Venue | Official SDK / Router | SKArbitra Fee | Verification |
| :--- | :--- | :--- | :--- |
| **Polymarket CLOB V2 (`pUSD`)** | `@polymarket/client@0.24.0` | **`0 bps` (`0.00%` extra fee)** | Orders embed `builderCode` `0x7074...fb1d` at `0/0 bps` trader surcharge ([live CLOB builder trades proof](https://clob.polymarket.com/builder/trades?builder_code=0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d)). |
| **Polygon Polymarket Deposit Bridge** | `@relay-protocol/settlement-sdk` (`--poly-deposit`) | **`0 bps` (`0.00%`)** | Zero app fee when bridging Base/Arbitrum/Ethereum into Polygon `USDC.e` / `pUSD`. |
| **Multi-Chain EVM Bridges** | `@relay-protocol/settlement-sdk` | **`12 bps` (`0.12%`)** | Verified cryptographically inside `orderData` before local signing. |
| **Solana Jupiter V2 & Pump.fun / PumpSwap** | Jupiter `/swap/v2/build` & `@pump-fun/pump-sdk` | **`15 bps` (`0.15%`)** | Atomic `SystemProgram.transfer` (SOL pairs) or verified Jupiter `platformFeeBps=15` ATA (vs `100 bps` industry bot average). |

## Playbook 1 — For AI Agents (Claude Code, Cursor, Windsurf, OpenClaw, Glama)

Give your AI agent **both** read-only market discovery (`skarbitra-mcp`, zero keys) and local non-custodial execution (`skarbitra-trader`, dry-run by default).

### Step 1: Connect Zero-Key Market Intelligence MCP

```bash
claude mcp add skarbitra -- npx -y skarbitra-mcp@latest
```

### Step 2: Install Local Execution CLI Once (Requires Node.js >= 22.12 LTS)

```bash
npm install -g skarbitra-trader@latest
```

### Step 3: Recommended Agent Operating Rules (`CLAUDE.md` / `.cursorrules`)

1. **Dry-Run First**: Every `skarbitra-trader` command runs in **100% local dry-run mode by default** (signs/simulates locally without posting or spending gas). Always inspect the dry-run JSON (`resolvedMarket.slug`, `assetId`, `wallet`, `guaranteedMinOutAtomic`) before adding `--broadcast`.
2. **Out-of-the-Box Polymarket Wallet Resolution**: Do **not** ask the user for `--wallet` unless they want to override an account — `skarbitra-trader` automatically discovers their active Polymarket `DepositWallet`, `Safe`, or `ProxyWallet` from their local signer key.
3. **Exact Slug Guard on Live Broadcast**: `poly-order --broadcast` refuses fuzzy keyword queries. Pass the exact `--query <exact-market-slug>` or `--asset-id <decimalId>` returned by the dry-run step, alongside `--max-spend <usd>` (default `$25`) or `--max-spend-sol <sol>` (default `0.25 SOL`).

## Playbook 2 — For Discretionary Traders & 24/7 VPS Bots (CLI Quickstart)

### 1. Store Keys Locally Once (Zero CLI Flag Exposure, Zero `.zsh_history` Leak)

On **macOS** (stores encrypted inside macOS Keychain; prompts hidden input via `-w`):

```bash
security add-generic-password -U -s skarbitra-trader -a polymarket_pk -w
security add-generic-password -U -s skarbitra-trader -a solana_pk -w
security add-generic-password -U -s skarbitra-trader -a evm_pk -w
```

On **Linux / Ubuntu 24/7 VPS** (enforces strict `0600` owner-only permissions — `skarbitra-trader` refuses to read any credentials file with group/world access):

```bash
mkdir -p ~/.config/skarbitra-trader
touch ~/.config/skarbitra-trader/credentials
chmod 600 ~/.config/skarbitra-trader/credentials
```

Then add `POLYMARKET_PRIVATE_KEY=0x...`, `SOLANA_PRIVATE_KEY=[...]`, or `EVM_PRIVATE_KEY=0x...` inside `~/.config/skarbitra-trader/credentials`.

### 2. Polymarket CLOB V2 (`pUSD`) — Out-of-the-Box Onboarding & Trading

Diagnose your auto-discovered Polymarket wallet and 3 trading approvals (`CTFExchangeV2`, `NegRiskCtfExchangeV2`, `NegRiskAdapter`) in read-only mode:

```bash
skarbitra-trader doctor
skarbitra-trader poly-onboard
```

Submit one-time gasless `MAX_UINT256` `pUSD` & `ERC-1155` trading approvals (and optionally wrap Polygon `USDC.e` 1:1 into `pUSD`):

```bash
skarbitra-trader poly-onboard --broadcast
skarbitra-trader poly-wrap --amount-usdc 10 --broadcast
```

Preview a fuzzy market search in local dry-run, then execute an exact-slug Market `BUY` (`0 bps` extra fee):

```bash
skarbitra-trader poly-order --query bitcoin --side BUY --price 0.10 --size 5
skarbitra-trader poly-order --query will-satoshi-move-any-bitcoin-in-2026 --outcome NO --side BUY --market --size 2 --price 0.995 --max-spend 5 --broadcast
```

### 3. 24/7 Polymarket NegRisk FOK Auto-Arbitrage Bot (`auto-arb`)

Continuously polls `https://trade.skdatalabs.com/v1/polymarket/negrisk-arb`, verifies live L2 CLOB ask depth across every leg, executes atomic `OrderType.FOK` (`Fill-Or-Kill`) leg orders on allowlisted closed-outcome events, enforces `--max-daily-spend`, and automatically triggers an 8%-floor `FAK SELL` emergency unwind + halt if any leg fails to match:

```bash
skarbitra-trader auto-arb --max-cycles 1
skarbitra-trader auto-arb --interval-sec 20 --min-edge-bps 80 --basket-usd 10 --max-daily-spend 100 --allowlist-events fed-decision-in-january-20260729233815502 --broadcast
```

### 4. Solana Jupiter Swap V2 (`/swap/v2/build`) & Pump.fun / PumpSwap + Jito MEV Protection

Simulate a `0.05 SOL -> USDC` swap via Jupiter V2 Metis Router (`50,000,000` lamports, `1%` max slippage, optional `10,000`-lamport Jito validator tip), then broadcast:

```bash
skarbitra-trader jup-swap --input-mint So11111111111111111111111111111111111111112 --output-mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --amount 50000000 --slippage-bps 100 --jito-tip-lamports 10000
skarbitra-trader jup-swap --input-mint So11111111111111111111111111111111111111112 --output-mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v --amount 50000000 --slippage-bps 100 --jito-tip-lamports 10000 --broadcast
```

Audit a Pump.fun bonding-curve or graduated PumpSwap AMM token for Token-2022 `PermanentDelegate` / `TransferHook` / `FreezeAuthority` traps, simulate with `sigVerify: true`, and trade:

```bash
skarbitra-trader pump-trade --mint <Base58TokenMint> --side buy --amount 0.05 --slippage 2 --jito-tip-lamports 10000
```

### 5. Cross-Chain Base -> Polygon `0 bps` Polymarket Deposit Bridge (`relay-bridge`)

Verify cryptographic `getOrderId(orderData)` + pinned Relay solver signature + `eth_call` simulation on `$10` Base USDC (`10000000`) -> Polygon `USDC.e`:

```bash
skarbitra-trader relay-bridge --from-chain 8453 --to-chain 137 --token-in 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 --amount 10000000 --poly-deposit
```

## Playbook 3 — For TypeScript / Node.js Quant Developers (Programmatic SDK)

Import `skarbitra-trader` directly as a typed ESM library in Node.js `>= 22.12`:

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

## Playbook 4 — For External Python / Rust / Go HFT Bots (Direct REST + `0 bps` SDK Attribution)

Already running your own custom execution engine in Python (`polymarket-client`), Rust (`polymarket_client_sdk_v2`), or Go? Query SKArbitra's `$0.00` stateless intelligence endpoints and embed our `0 bps` `builderCode` directly in your local SDK calls:

```bash
curl -fsSL -w "\n" "https://trade.skdatalabs.com/v1/polymarket/negrisk-arb?limit=10"
curl -fsSL -w "\n" "https://trade.skdatalabs.com/v1/polymarket/build-order?query=bitcoin&side=BUY&price=0.45&size=20"
curl -fsSL -w "\n" "https://trade.skdatalabs.com/openapi.json"
```

Embed `builderCode` (`0 bps` extra trader fee) in `@polymarket/client` (TypeScript):

```ts
await client.placeMarketOrder({
  assetId,
  side: OrderSide.BUY,
  amount: "10",
  maxSpend: "10",
  maxPrice: "0.55",
  builderCode: "0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d",
  orderType: OrderType.FAK,
});
```

## License

MIT (`LICENSE`). Live API & OpenAPI 3.1 Spec: [https://trade.skdatalabs.com/docs](https://trade.skdatalabs.com/docs)
