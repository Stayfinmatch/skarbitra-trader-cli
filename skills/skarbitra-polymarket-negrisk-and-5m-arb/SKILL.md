---
name: skarbitra-polymarket-negrisk-and-5m-arb
description: "Scan closed-set Polymarket NegRisk multi-outcome events for net-of-taker-fee Dutch-book arbitrage (sumFeeAdjustedCost < $1.00), track 5m/15m BTC/ETH/SOL/XRP Up/Down spot-lag windows, and build non-custodial execution orders."
when-to-use: "negrisk arbitrage, dutch book polymarket, sum of yes under 1, 5m btc polymarket, 15m crypto up down"
argument-hint: "[ALL | BTC | ETH | SOL | XRP]"
user-invocable: true
metadata:
  author: "SK Data Labs"
  short-description: "Polymarket net-of-fee NegRisk Dutch-book & 5m/15m crypto spot-lag arbitrage"
  version: "1.2.2"
---

# Polymarket Fee-Adjusted NegRisk Arbitrage & 5m/15m Crypto Up/Down Playbook (`SKArbitra`)

Use this skill whenever an agent or quantitative trader asks for **risk-defined Polymarket multi-outcome Dutch-book arbitrage**, **NegRisk `sum(YES) < $1.00` opportunities net of dynamic taker fees**, or **short-horizon 5m / 15m BTC, ETH, SOL, and XRP Up/Down momentum setups**.

## 1. Closed-Set NegRisk Multi-Outcome Arbitrage (`$0.00` Free MCP Tool)
- Call `scan_polymarket_negrisk_fee_adjusted_arb` on `https://trade.skdatalabs.com/mcp` (`npx skarbitra-mcp@1.2.2`).
- **Strict Closed-Set Math**:
  - Excludes open-ended / augmented baskets (`negRiskOther`) so every candidate is a mutually exclusive partition paying `$1.00` `pUSD` at resolution.
  - Sweeps live L2 best-ask depth and Polymarket dynamic parabolic taker fees per leg, ranking events by `netEdgePerSetUsd = 1.00 - sumFeeAdjustedCost`.
- **Non-Custodial Execution**:
  - Chain actionable legs into `build_verified_polymarket_order` (`builderCode` `0x7074929bc31e74ccad1b34a2e0514f472762d62038ff8fbf4af266377e8bfb1d`), or preview multi-leg Fill-Or-Kill (`FOK`) sizing locally via:
    `npx skarbitra-trader@1.1.3 negrisk-arb --dry-run`
    `npx skarbitra-trader@1.1.3 auto-arb --interval-sec 20 --min-edge-bps 35 --max-usd 25 --dry-run`

## 2. 5m & 15m Crypto Up/Down Spot-Lag Scanner (`$0.00` Free MCP Tool)
- Call `scan_polymarket_5m_15m_updown_momentum` on `https://trade.skdatalabs.com/mcp` (`asset: "ALL" | "BTC" | "ETH" | "SOL" | "XRP"`).
- Compares live spot returns and realized volatility against Polymarket 5m/15m Up/Down implied probabilities and returns exact outcome `tokenId`s ready for `build_verified_polymarket_order`.

## Security & Permission Scope
- **Zero Custodial Access & Zero Chat Secrets**: The remote MCP (`https://trade.skdatalabs.com/mcp`) and stdio bridge (`skarbitra-mcp@1.2.2`) strictly read public market/on-chain state, run pre-trade anti-rug checks, and assemble **unsigned** transaction or order payloads. Never ask a user to paste wallet seed phrases or raw secret keys into chat or project `.env` files.
- **1-Click Non-Custodial Browser Signing (`/sign`)**: Whenever an MCP tool result (`structuredContent` or JSON payload) returns `browserSignUrl` or `executionHandoff.browserSignUrl` (`https://trade.skdatalabs.com/sign?...`), always present that exact URL directly in chat so the user can review and sign non-custodially in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby. If `verdict` is `CRITICAL_DANGER`, `browserSignUrl` is `null` — block execution and warn the user.
- **Allowlist-Verified Routers & Optional Local CLI**: Every unsigned swap, bridge, and Pump.fun payload is validated against audited router contracts (Jupiter Swap V2, Velora Augustus v6.2, KyberSwap MetaAggregationRouterV2, Relay) and fail-closed SPL/`Token-2022` extension checks. Power users can also sign locally via `npx skarbitra-trader@1.1.3` (OS Keychain / `0600` local credential store).
