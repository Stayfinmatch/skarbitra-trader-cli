---
name: skarbitra-zero-custody-trading
description: "Trade Polymarket CLOB V2 (pUSD), scan fee-adjusted NegRisk & 5m/15m crypto arbitrage, block Pump.fun Token-2022 rugs, and execute allowlisted Solana Jupiter V2 & 7-chain EVM swaps/bridges via non-custodial /sign with zero secret keys in chat."
when-to-use: "polymarket, kalshi arbitrage, negrisk dutch book, solana swap, jupiter v2, pumpfun anti-rug, token rug check, cross-chain bridge, non-custodial sign"
argument-hint: "[market query, wallet address, or token swap pair]"
user-invocable: true
metadata:
  author: "SK Data Labs"
  short-description: "Zero-custody Polymarket, Kalshi, Solana Jupiter V2 & 7-chain EVM trading via /sign"
  version: "1.2.2"
---

# SKArbitra — Two-Tier Zero-Custody Trading Engine (`TDQS A 4.4` · `13` Free Tools)

Use this umbrella skill when routing an AI agent across **Polymarket CLOB V2 (`pUSD`)**, **Polymarket vs. Kalshi & Hyperliquid HIP-3 quant scanners**, **Pump.fun / PumpSwap `Token-2022` anti-rug trading**, **Solana Jupiter Swap V2**, and **7-chain EVM DEX swaps & cross-chain Relay bridges**.

## Connect Tier 1 (`$0.00` Free Intelligence & Unsigned Builders — `https://trade.skdatalabs.com/mcp`)
- **Grok Build CLI:** `grok mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp`
- **Claude Code CLI:** `claude mcp add --transport http skarbitra https://trade.skdatalabs.com/mcp`
- **Pinned Local Stdio MCP (`0` dependencies, `0` secret env vars):** `npx skarbitra-mcp@1.2.2`
- **Glama TDQS Grade-A Audit (`4.4/5.0`, `0` errors/warnings/notes):** `https://tdqs.dev/reports/q3hucz380o`

## Mandatory `Discovery -> Execution` Handoff (`v8.5.1` Non-Custodial `/sign`)
1. **Surface `browserSignUrl` Directly in Chat**:
   - Every discovery scanner (`check_token_rug_risk`, `preview_polymarket_alpha_movers`, `preview_polymarket_orderbook_slippage`, `preview_polymarket_kalshi_arbitrage`, `scan_hyperliquid_hip3_arbitrage`) and transaction builder (`build_safe_multichain_swap_or_bridge`, `build_safe_pumpfun_trade`, `build_verified_polymarket_order`) returns `executionHandoff` (in both JSON and `structuredContent`).
   - Whenever `browserSignUrl` (`https://trade.skdatalabs.com/sign?...`) is non-null, **always include that clickable `https://trade.skdatalabs.com/sign?...` link in your reply** so the user signs in 1 click in Phantom (extension, mobile, or Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby.
   - When a Solana `Token-2022` or EVM contract fails anti-rug inspection (`verdict: "CRITICAL_DANGER"`, e.g., active `PermanentDelegate` or `FreezeAuthority`), `browserSignUrl` is `null` — block the trade and report the exact trap.
2. **Polymarket CLOB V2 (`pUSD`), NegRisk & 5m/15m Crypto Momentum (`$0.00`)**:
   - Discover & size: `preview_polymarket_alpha_movers`, `preview_polymarket_orderbook_slippage`, `scan_polymarket_negrisk_fee_adjusted_arb`, `scan_polymarket_5m_15m_updown_momentum`.
   - Wallet readiness: `diagnose_polymarket_clob_v2_readiness` (checks Polygon `POL`, `pUSD`, `USDC.e`, and all 11 ERC-20/ERC-1155 exchange approvals; provides Relay bridge `/sign` link if unfunded).
   - Verified Builder order (`0 bps` extra user surcharge, `builderCode`: `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d`): `build_verified_polymarket_order`.
3. **Solana Jupiter Swap V2 (`15 bps`), Pump.fun (`15 bps`) & 7-Chain EVM Swaps/Bridges (`8-12 bps`)**:
   - Solana / EVM swaps & Relay cross-chain bridges: `build_safe_multichain_swap_or_bridge`.
   - Pump.fun bonding-curve & PumpSwap graduated pools: `build_safe_pumpfun_trade`.
4. **Optional Tier 2 Headless CLI (`skarbitra-trader@1.1.3`)**:
   - For automated local loops (OS Keychain): `npx skarbitra-trader@1.1.3 setup` and `npx skarbitra-trader@1.1.3 negrisk-arb --dry-run`.

## Security & Permission Scope
- **Zero Custodial Access & Zero Chat Secrets**: The remote MCP (`https://trade.skdatalabs.com/mcp`) and stdio bridge (`skarbitra-mcp@1.2.2`) strictly read public market/on-chain state, run pre-trade anti-rug checks, and assemble **unsigned** transaction or order payloads. Never ask a user to paste wallet seed phrases or raw secret keys into chat or project `.env` files.
- **1-Click Non-Custodial Browser Signing (`/sign`)**: Whenever an MCP tool result (`structuredContent` or JSON payload) returns `browserSignUrl` or `executionHandoff.browserSignUrl` (`https://trade.skdatalabs.com/sign?...`), always present that exact URL directly in chat so the user can review and sign non-custodially in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby. If `verdict` is `CRITICAL_DANGER`, `browserSignUrl` is `null` — block execution and warn the user.
- **Allowlist-Verified Routers & Optional Local CLI**: Every unsigned swap, bridge, and Pump.fun payload is validated against audited router contracts (Jupiter Swap V2, Velora Augustus v6.2, KyberSwap MetaAggregationRouterV2, Relay) and fail-closed SPL/`Token-2022` extension checks. Power users can also sign locally via `npx skarbitra-trader@1.1.3` (OS Keychain / `0600` local credential store).
