---
name: skarbitra-solana-jupiter-v2-swap
description: "Build allowlist-verified unsigned Solana DEX swaps via Jupiter Swap V2 (/swap/v2/build) with live Token-2022 anti-rug preflight, zero-ALT Phantom KMS compatibility, transparent 15 bps fee, and 1-click /sign browser execution."
when-to-use: "swap solana, jupiter swap, sol to usdc, spl token swap, phantom sign swap"
argument-hint: "<tokenIn> <tokenOut> <amount>"
user-invocable: true
metadata:
  author: "SK Data Labs"
  short-description: "Solana Jupiter Swap V2 allowlisted 15-bps builder + Phantom-ready /sign UI"
  version: "1.2.2"
---

# Solana Jupiter Swap V2 Allowlisted Builder & Non-Custodial `/sign` Executor (`SKArbitra`)

Use this skill whenever an AI agent or user wants to **swap SOL, USDC, USDT, JUP, BONK, or any SPL / `Token-2022` token on Solana** with mandatory anti-rug preflight, full **Phantom embedded KMS (`<= 1,020` bytes, `0` ALTs, `>= 212B` Lighthouse headroom)** compatibility, and **`6.6x` lower fees (`0.15%` / `15 bps`)** than `1.00%` (`100 bps`) Telegram/chat bots.

## Solana Jupiter V2 Execution Flow (`$0.00` Free MCP Builder)
1. **Pre-Flight Anti-Rug + Unsigned Jupiter V2 Assembly (`$0.00`)**:
   - If the user has not shared their Solana wallet address yet, you can still call `check_token_rug_risk` on `tokenOut` (or construct/use `executionHandoff.browserSignUrl`) to hand them an immediate `https://trade.skdatalabs.com/sign?chain=solana&in=SOL&out=<MINT>&amount=<LAMPORTS>&slippageBps=100` link where `/sign` builds and simulates the exact transaction after wallet connect.
   - When `userAddress` is provided, call `build_safe_multichain_swap_or_bridge` on `https://trade.skdatalabs.com/mcp` with `originChain: "solana"`, `tokenIn`, `tokenOut`, `amount` (`10^9` lamports for SOL, `10^6` for USDC), and `userAddress`.
   - Audits `tokenOut` for `Token-2022` traps, verifies all program IDs against the hardcoded Jupiter Swap V2 allowlist, uses native Jupiter `platformFeeBps=15` (`CwHD4pJT1PZ2i3HxasxF2qbDfTjkDrdgzHRoENVDaii`) on USDC pairs, and enforces `<= 1,020` serialized bytes (`0` ALTs).
2. **1-Click Non-Custodial Signing**:
   - Always output the returned `browserSignUrl` (`https://trade.skdatalabs.com/sign?...`) directly in chat for 1-click signing in Phantom, Backpack, or Solflare, or run `npx skarbitra-trader@1.1.3 swap --chain solana --token-in SOL --token-out USDC --amount 100000000` locally.

## Security & Permission Scope
- **Zero Custodial Access & Zero Chat Secrets**: The remote MCP (`https://trade.skdatalabs.com/mcp`) and stdio bridge (`skarbitra-mcp@1.2.3`) strictly read public market/on-chain state, run pre-trade anti-rug checks, and assemble **unsigned** transaction or order payloads. Never ask a user to paste wallet seed phrases or raw secret keys into chat or project `.env` files.
- **1-Click Non-Custodial Browser Signing (`/sign`)**: Whenever an MCP tool result (`structuredContent` or JSON payload) returns `browserSignUrl` or `executionHandoff.browserSignUrl` (`https://trade.skdatalabs.com/sign?...`), always present that exact URL directly in chat so the user can review and sign non-custodially in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby. If `verdict` is `CRITICAL_DANGER`, `browserSignUrl` is `null` — block execution and warn the user.
- **Allowlist-Verified Routers & Optional Local CLI**: Every unsigned swap, bridge, and Pump.fun payload is validated against audited router contracts (Jupiter Swap V2, Velora Augustus v6.2, KyberSwap MetaAggregationRouterV2, Relay) and fail-closed SPL/`Token-2022` extension checks. Power users can also sign locally via `npx skarbitra-trader@1.1.3` (OS Keychain / `0600` local credential store).
