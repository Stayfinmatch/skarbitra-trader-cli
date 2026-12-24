# AGENTS.md — SKArbitra Non-Custodial Trading & `/sign` Execution Rules (`v8.5.1`)

Applies automatically to **Grok Build**, **Grok Bot**, **Cursor**, **OpenAI Codex**, and **Claude Code** sessions using `skarbitra` (`https://trade.skdatalabs.com/mcp`).

## Core Non-Custodial Rules
1. **Zero Private Keys in Chat or `.env`**:
   - Never ask a user for seed phrases or raw private keys. All 13 MCP tools on `https://trade.skdatalabs.com/mcp` are `$0.00` free, require zero API keys, and strictly read market/RPC state or build unsigned payloads.
2. **Always Surface `browserSignUrl` (`https://trade.skdatalabs.com/sign?...`) Directly in Chat**:
   - Every discovery tool (`check_token_rug_risk`, `preview_polymarket_alpha_movers`, `preview_polymarket_orderbook_slippage`, `preview_polymarket_kalshi_arbitrage`, `scan_hyperliquid_hip3_arbitrage`) and builder tool (`build_safe_multichain_swap_or_bridge`, `build_safe_pumpfun_trade`, `build_verified_polymarket_order`, `diagnose_polymarket_clob_v2_readiness`) includes `executionHandoff` inside both JSON text and `structuredContent`.
   - Whenever `browserSignUrl` or `executionHandoff.browserSignUrl` is present (`https://trade.skdatalabs.com/sign?...`), **always display that exact clickable URL in your answer** so the user can review pre-sign simulation, fee disclosure (`15 bps` Solana / `8 bps` EVM / `12 bps` Relay / `0 bps` Polymarket builder surcharge), and sign in 1 click in Phantom (including Google-login embedded KMS), Backpack, Solflare, MetaMask, or Rabby.
3. **Fail-Closed Anti-Rug Enforcement**:
   - If `check_token_rug_risk` or `build_safe_pumpfun_trade` returns `verdict: "CRITICAL_DANGER"` (such as an active Solana `Token-2022` `PermanentDelegate` drain hook or `FreezeAuthority` honeypot), `browserSignUrl` is `null`. Warn the user immediately and never synthesize a manual `/sign` URL for a blocked mint.
