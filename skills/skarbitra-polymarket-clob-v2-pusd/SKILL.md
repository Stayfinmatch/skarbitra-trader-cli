---
name: skarbitra-polymarket-clob-v2-pusd
description: "Discover live Polymarket markets, diagnose Polygon CLOB V2 pUSD collateral and all 11 ERC-20/ERC-1155 exchange approvals, fund via 1-click /sign cross-chain Relay bridge, and build Verified Builder orders (25 bps (0.25%) taker / 5 bps (0.05%) maker Polymarket Builder fee ($0.00 API fee))."
when-to-use: "polymarket order, pusd collateral, clob v2 readiness, polygon approvals, polymarket tokenid, fund polymarket wallet"
argument-hint: "[market query or 0xPolygonWalletAddress]"
user-invocable: true
metadata:
  author: "SK Data Labs"
  short-description: "Polymarket CLOB V2 (pUSD) 11-approval doctor & 0-bps Verified Builder order flow"
  version: "1.2.2"
---

# Polymarket CLOB V2 (`pUSD`) Readiness Doctor & Verified Order Builder (`SKArbitra`)

Use this skill whenever a trader or AI agent wants to **check why a Polymarket order failed**, **bridge funds from Solana/Base/Arbitrum into Polygon `USDC.e` / `pUSD`**, **find active Polymarket `tokenId`s**, or **place limit/market orders with `0 bps` extra builder fee**.

## Step-by-Step Polymarket CLOB V2 Playbook (`$0.00` MCP Tools on `https://trade.skdatalabs.com/mcp`)
1. **Find Target Market, L2 Slippage & Outcome `tokenId` (`$0.00`)**:
   - Call `preview_polymarket_alpha_movers` to discover active markets and `tokenId`s, then call `preview_polymarket_orderbook_slippage` to verify exact `$500` / `$2,500` L2 VWAP fill price before sizing.
2. **Run the 11-Approval Polygon CLOB V2 Doctor (`$0.00`)**:
   - Call `diagnose_polymarket_clob_v2_readiness` with `walletAddress: "0x..."`.
   - Inspects Polygon `POL` gas, native `USDC`, bridged `USDC.e`, wrapped CLOB V2 `pUSD`, and all **11 required ERC-20 + ERC-1155 exchange/adapter approvals** in one Polygon `Multicall3` read.
   - If the wallet holds Base, Arbitrum, or Solana funds instead of Polygon `USDC.e`, call `build_safe_multichain_swap_or_bridge` (`destinationChain: "polygon"`) and share the returned `browserSignUrl` (`https://trade.skdatalabs.com/sign?...`, `0 bps` surcharge on Polygon Polymarket deposits).
3. **Assemble Verified CLOB V2 Order Spec (`$0.00`, `0 bps` Extra Builder Fee)**:
   - Call `build_verified_polymarket_order` (`query` or `tokenId`, `side: "BUY" | "SELL"`, `size`, optional `price`), which stamps Polymarket `builderCode` `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d` with **25 bps (0.25%) taker / 5 bps (0.05%) maker Polymarket Builder fee ($0.00 API fee)** and returns `executionHandoff`.
4. **Sign Non-Custodially**:
   - Present any returned `browserSignUrl` (`https://trade.skdatalabs.com/sign?...`) directly in chat, or for local EIP-712 CLOB submission run:
     `npx skarbitra-trader@1.1.3 v2-doctor --wallet 0xYourPolygonAddress`
     `npx skarbitra-trader@1.1.3 order --token-id <TOKEN_ID> --side BUY --price 0.48 --size 25`

## Security & Permission Scope
- **Zero Custodial Access & Zero Chat Secrets**: The remote MCP (`https://trade.skdatalabs.com/mcp`) and stdio bridge (`skarbitra-mcp@1.2.3`) strictly read public market/on-chain state, run pre-trade anti-rug checks, and assemble **unsigned** transaction or order payloads. Never ask a user to paste wallet seed phrases or raw secret keys into chat or project `.env` files.
- **1-Click Non-Custodial Browser Signing (`/sign`)**: Whenever an MCP tool result (`structuredContent` or JSON payload) returns `browserSignUrl` or `executionHandoff.browserSignUrl` (`https://trade.skdatalabs.com/sign?...`), always present that exact URL directly in chat so the user can review and sign non-custodially in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby. If `verdict` is `CRITICAL_DANGER`, `browserSignUrl` is `null` — block execution and warn the user.
- **Allowlist-Verified Routers & Optional Local CLI**: Every unsigned swap, bridge, and Pump.fun payload is validated against audited router contracts (Jupiter Swap V2, Velora Augustus v6.2, KyberSwap MetaAggregationRouterV2, Relay) and fail-closed SPL/`Token-2022` extension checks. Power users can also sign locally via `npx skarbitra-trader@1.1.3` (OS Keychain / `0600` local credential store).
