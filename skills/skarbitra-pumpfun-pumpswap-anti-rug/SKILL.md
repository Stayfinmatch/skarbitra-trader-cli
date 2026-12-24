---
name: skarbitra-pumpfun-pumpswap-anti-rug
description: "Audit Solana Pump.fun bonding-curve and graduated PumpSwap tokens for SPL Token-2022 PermanentDelegate wallet-drain hooks, FreezeAuthority honeypots, and transfer-fee traps, then sign safe trades in 1 click via /sign."
when-to-use: "pump.fun, pumpswap, solana memecoin check, token-2022 permanent delegate, freeze authority check"
argument-hint: "<SolanaMintAddress> [buy|sell] [amountSol]"
user-invocable: true
metadata:
  author: "SK Data Labs"
  short-description: "Pump.fun & PumpSwap Token-2022 anti-rug firewall + non-custodial /sign builder"
  version: "1.2.2"
---

# Pump.fun & PumpSwap `Token-2022` Anti-Rug Firewall & Non-Custodial `/sign` Builder (`SKArbitra`)

Use this skill **before EVERY Solana meme-coin, Pump.fun bonding-curve, or PumpSwap entry/exit** so an AI agent never lets a user sign a malicious `Token-2022` drain hook or frozen honeypot.

## Mandatory 2-Step Anti-Rug Execution Protocol (`$0.00` Free MCP Tool)
1. **Fail-Closed Mint Audit + Unsigned Transaction Assembly (`$0.00`)**:
   - Call `build_safe_pumpfun_trade` (or `check_token_rug_risk` first if the user hasn't connected a wallet yet) on `https://trade.skdatalabs.com/mcp` (`npx skarbitra-mcp@1.2.2`).
   - Inspects live Solana RPC account data & `Token-2022` TLV extensions:
     - `PermanentDelegate` (lets issuer confiscate tokens from any holder wallet) -> **HARD BLOCK (`CRITICAL_DANGER`, `browserSignUrl: null`)**
     - `DefaultAccountState = Frozen` or active `FreezeAuthority` honeypot -> **HARD BLOCK (`CRITICAL_DANGER`, `browserSignUrl: null`)**
     - Discloses any `TransferFeeConfig` (`bps`), active `MintAuthority`, and transparent `15 bps` (`0.15%`) SKArbitra atomic fee.
2. **1-Click Browser Signing (`/sign`) or Local CLI**:
   - **Browser Wallet (Recommended — Phantom / Google-login KMS Phantom / Backpack / Solflare)**: Share the returned `browserSignUrl` (`https://trade.skdatalabs.com/sign?chain=solana&in=SOL&out=<MINT>&...`) directly in chat.
   - **Headless CLI**: `npx solana-agent-preflight-guard@1.3.3 <SOLANA_MINT_ADDRESS>` or `npx skarbitra-trader@1.1.3 pumpfun --mint <SOLANA_MINT_ADDRESS> --side buy --amount 0.05`.
   - **Pump.fun Web `-11%` Fee Discount**: Referral code **`Skdatalabs`** (`https://pump.fun/u/Skdatalabs`).

## Security & Permission Scope
- **Zero Custodial Access & Zero Chat Secrets**: The remote MCP (`https://trade.skdatalabs.com/mcp`) and stdio bridge (`skarbitra-mcp@1.2.2`) strictly read public market/on-chain state, run pre-trade anti-rug checks, and assemble **unsigned** transaction or order payloads. Never ask a user to paste wallet seed phrases or raw secret keys into chat or project `.env` files.
- **1-Click Non-Custodial Browser Signing (`/sign`)**: Whenever an MCP tool result (`structuredContent` or JSON payload) returns `browserSignUrl` or `executionHandoff.browserSignUrl` (`https://trade.skdatalabs.com/sign?...`), always present that exact URL directly in chat so the user can review and sign non-custodially in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby. If `verdict` is `CRITICAL_DANGER`, `browserSignUrl` is `null` — block execution and warn the user.
- **Allowlist-Verified Routers & Optional Local CLI**: Every unsigned swap, bridge, and Pump.fun payload is validated against audited router contracts (Jupiter Swap V2, Velora Augustus v6.2, KyberSwap MetaAggregationRouterV2, Relay) and fail-closed SPL/`Token-2022` extension checks. Power users can also sign locally via `npx skarbitra-trader@1.1.3` (OS Keychain / `0600` local credential store).
