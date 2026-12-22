import { SKARBITRA_CONSTANTS } from "./config.js";
import { executePolymarketOrder } from "./polymarket.js";

export interface NegRiskLeg {
  question?: string;
  yesAssetId?: string;
  yesBestAskPrice?: number;
  tickSize?: string;
}

export interface NegRiskOpportunity {
  eventTitle?: string;
  eventSlug?: string;
  l2BestAskDepthVerified?: boolean;
  minBestAskDepthShares?: number | null;
  sumListedYesBestAsk?: number;
  feeAdjustedTakerBuyListedYesCost?: number;
  indicativeTakerListedYesDiscountBelow1?: number;
  signal?: string;
  legs?: NegRiskLeg[];
}

export function selectQualifyingNegRiskBasket(params: {
  opportunities: NegRiskOpportunity[];
  minEdgeBps: number;
  allowSet: Set<string>;
  lastExecutedByEvent: Map<string, number>;
  cooldownMin: number;
  nowMs: number;
}): NegRiskOpportunity | null {
  const minDiscount = params.minEdgeBps / 10_000;
  return (
    params.opportunities.find((o) => {
      const slug = String(o.eventSlug || "").trim().toLowerCase();
      if (!slug) return false;
      if (params.allowSet.size > 0 && !params.allowSet.has(slug)) return false;
      const prevTs = params.lastExecutedByEvent.get(slug) || 0;
      if (params.nowMs - prevTs < params.cooldownMin * 60_000) return false;
      const edge = Number(o.indicativeTakerListedYesDiscountBelow1 ?? 0);
      return Boolean(o.l2BestAskDepthVerified) && edge >= minDiscount && Array.isArray(o.legs) && o.legs.length >= 3;
    }) || null
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 24/7 Non-Custodial Polymarket NegRisk Auto-Arbitrage Loop (`auto-arb`).
 *  - Uses `OrderType.FOK` (`fillOrKill: true`, `maxPrice = leg.yesBestAskPrice`) so legs NEVER rest unfilled on the book.
 *  - Requires strict `orderResponse.ok === true && orderResponse.status === "matched"` on every live leg.
 *  - If any subsequent leg in a live `--broadcast` basket fails to match, executes an automatic best-effort `FAK` `SELL`
 *    unwind on prior matched legs (with an 8% slippage floor) and triggers an immediate emergency halt!
 */
export async function runPolymarketAutoArbLoop(opts: {
  intervalSec: number;
  minEdgeBps: number;
  basketBudgetUsd: number;
  maxSpendPerBasketUsd: number;
  maxDailySpendUsd: number;
  cooldownMin: number;
  maxCycles: number;
  allowlistEventSlugs: string[];
  ackCompletenessRisk: boolean;
  broadcast: boolean;
  explicitWallet?: string;
}) {
  if (!Number.isFinite(opts.intervalSec) || opts.intervalSec < 5 || opts.intervalSec > 3600) {
    throw new Error("Invalid --interval-sec (expected 5..3600 seconds).");
  }
  if (!Number.isFinite(opts.minEdgeBps) || opts.minEdgeBps < 20 || opts.minEdgeBps > 5000) {
    throw new Error("Invalid --min-edge-bps (expected 20..5000 bps).");
  }
  if (!Number.isFinite(opts.basketBudgetUsd) || opts.basketBudgetUsd <= 0 || opts.basketBudgetUsd > opts.maxSpendPerBasketUsd) {
    throw new Error(
      `--basket-usd (${opts.basketBudgetUsd}) must be > 0 and <= --max-spend (${opts.maxSpendPerBasketUsd}).`
    );
  }
  if (!Number.isFinite(opts.maxDailySpendUsd) || opts.maxDailySpendUsd < opts.basketBudgetUsd) {
    throw new Error("--max-daily-spend must be >= --basket-usd.");
  }
  if (opts.broadcast && opts.allowlistEventSlugs.length === 0 && !opts.ackCompletenessRisk) {
    throw new Error(
      "Refusing unattended --broadcast NegRisk basket trading without either --allowlist-events <slug1,slug2> (exhaustive-outcome events) or --ack-completeness-risk!"
    );
  }

  const allowSet = new Set(opts.allowlistEventSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const lastExecutedByEvent = new Map<string, number>();
  const spendLedger24h: Array<{ tsMs: number; usd: number }> = [];

  let stopRequested = false;
  const onStop = () => {
    stopRequested = true;
  };
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);

  let cycle = 0;
  let consecutiveErrors = 0;

  try {
    while (!stopRequested) {
      cycle += 1;
      const nowMs = Date.now();
      while (spendLedger24h.length > 0 && nowMs - spendLedger24h[0].tsMs > 86_400_000) {
        spendLedger24h.shift();
      }
      const spentLast24hUsd = spendLedger24h.reduce((acc, r) => acc + r.usd, 0);

      try {
        const resp = await fetch(`${SKARBITRA_CONSTANTS.tradeApiOrigin}/v1/polymarket/negrisk-arb?limit=15`, {
          headers: { Accept: "application/json" },
        });
        if (!resp.ok) {
          throw new Error(`negrisk-arb feed returned HTTP ${resp.status}`);
        }
        const feed = (await resp.json()) as { opportunities?: NegRiskOpportunity[] };
        const opps = Array.isArray(feed.opportunities) ? feed.opportunities : [];

        const candidate = selectQualifyingNegRiskBasket({
          opportunities: opps,
          minEdgeBps: opts.minEdgeBps,
          allowSet,
          lastExecutedByEvent,
          cooldownMin: opts.cooldownMin,
          nowMs,
        });

        if (!candidate) {
          console.log(
            JSON.stringify({
              ts: new Date().toISOString(),
              cycle,
              mode: opts.broadcast ? "LIVE_BROADCAST" : "DRY_RUN",
              status: "HEARTBEAT_NO_QUALIFYING_L2_BASKET",
              scannedEvents: opps.length,
              minEdgeBps: opts.minEdgeBps,
              spentLast24hUsd: Number(spentLast24hUsd.toFixed(2)),
            })
          );
        } else {
          const legs = candidate.legs || [];
          const rawSum = legs.reduce((s, l) => s + Number(l.yesBestAskPrice || 0), 0);
          const feeAdjCost = Number(candidate.feeAdjustedTakerBuyListedYesCost || rawSum);
          if (rawSum <= 0 || feeAdjCost <= 0 || feeAdjCost >= 1) {
            throw new Error(`Invalid basket cost sum (${rawSum}) on event ${String(candidate.eventSlug)}.`);
          }
          const sharesPerLeg = Math.floor(opts.basketBudgetUsd / feeAdjCost);
          const minDepth = Number(candidate.minBestAskDepthShares || 0);
          const basketTotalUsd = sharesPerLeg * feeAdjCost;

          if (sharesPerLeg < 5 || minDepth < sharesPerLeg) {
            console.log(
              JSON.stringify({
                ts: new Date().toISOString(),
                cycle,
                status: "SKIPPED_INSUFFICIENT_SHARES_OR_L2_DEPTH",
                eventSlug: candidate.eventSlug,
                sharesPerLeg,
                minBestAskDepthShares: minDepth,
              })
            );
          } else if (spentLast24hUsd + basketTotalUsd > opts.maxDailySpendUsd + 1e-6) {
            console.log(
              JSON.stringify({
                ts: new Date().toISOString(),
                cycle,
                status: "PAUSED_DAILY_SPEND_CAP_REACHED",
                spentLast24hUsd: Number(spentLast24hUsd.toFixed(2)),
                requiredBasketUsd: Number(basketTotalUsd.toFixed(2)),
                maxDailySpendUsd: opts.maxDailySpendUsd,
              })
            );
          } else {
            const matchedLegs: Array<{
              legIndex: number;
              assetId: string;
              price: number;
              tickSize: string;
              shares: number;
              result: unknown;
            }> = [];

            for (let i = 0; i < legs.length; i++) {
              const leg = legs[i];
              const assetId = String(leg.yesAssetId || "").trim();
              const priceNum = Number(leg.yesBestAskPrice || 0);
              const tickStr = String(leg.tickSize || "0.01");
              if (!/^\d{1,80}$/.test(assetId) || !Number.isFinite(priceNum) || priceNum <= 0) {
                throw new Error(`Malformed leg[${i}] on ${String(candidate.eventSlug)}.`);
              }
              const legNotionalStr = (sharesPerLeg * priceNum).toFixed(2);
              const orderRes = await executePolymarketOrder({
                assetId,
                side: "BUY",
                mode: "MARKET",
                fillOrKill: true, // Atomic FOK per leg: never rests unfilled on the orderbook!
                price: String(priceNum),
                size: legNotionalStr,
                maxSpendUsd: Math.min(opts.maxSpendPerBasketUsd, Math.max(Number(legNotionalStr) + 0.05, 1)),
                broadcast: opts.broadcast,
                ...(opts.explicitWallet ? { explicitWallet: opts.explicitWallet } : {}),
              });

              let filledSharesForLeg = sharesPerLeg;
              if (opts.broadcast) {
                const posted = (
                  orderRes as {
                    orderResponse?: {
                      ok?: boolean;
                      status?: string;
                      makingAmount?: string | number;
                      takingAmount?: string | number;
                    };
                  }
                ).orderResponse;
                const reportedTakingShares =
                  posted && posted.takingAmount !== undefined && Number(posted.takingAmount) > 0
                    ? Number(posted.takingAmount)
                    : null;
                if (reportedTakingShares !== null) {
                  filledSharesForLeg = reportedTakingShares;
                }
                const fullShareFillOk = reportedTakingShares === null || reportedTakingShares >= sharesPerLeg * 0.999;
                if (!posted || posted.ok !== true || posted.status !== "matched" || !fullShareFillOk) {
                  // Unwind any prior matched legs in this basket via FAK MARKET SELL (8% max slippage floor)
                  const unwindResults: unknown[] = [];
                  for (const prev of matchedLegs) {
                    const tick = Number(prev.tickSize) || 0.01;
                    const floorPrice = Math.max(tick, Number((Math.floor((prev.price * 0.92) / tick) * tick).toFixed(4)));
                    try {
                      const uw = await executePolymarketOrder({
                        assetId: prev.assetId,
                        side: "SELL",
                        mode: "MARKET",
                        price: String(floorPrice),
                        size: String(prev.shares),
                        maxSpendUsd: opts.maxSpendPerBasketUsd,
                        broadcast: true,
                        ...(opts.explicitWallet ? { explicitWallet: opts.explicitWallet } : {}),
                      });
                      unwindResults.push({ legIndex: prev.legIndex, assetId: prev.assetId, unwind: uw });
                    } catch (uwErr) {
                      unwindResults.push({
                        legIndex: prev.legIndex,
                        assetId: prev.assetId,
                        unwindError: uwErr instanceof Error ? uwErr.message : String(uwErr),
                      });
                    }
                  }
                  console.error(
                    JSON.stringify({
                      ts: new Date().toISOString(),
                      cycle,
                      status: "EMERGENCY_HALT_PARTIAL_BASKET_UNWOUND",
                      eventSlug: candidate.eventSlug,
                      failedLegIndex: i,
                      failedLegResponse: posted ?? null,
                      unwoundPriorLegs: unwindResults,
                    })
                  );
                  throw new Error(`Emergency halt: leg[${i}] did not return status='matched' (got '${String(posted?.status)}')!`);
                }
              }

              matchedLegs.push({
                legIndex: i,
                assetId,
                price: priceNum,
                tickSize: tickStr,
                shares: Number(filledSharesForLeg.toFixed(4)),
                result: orderRes,
              });
            }

            const slugKey = String(candidate.eventSlug || "").trim().toLowerCase();
            lastExecutedByEvent.set(slugKey, Date.now());
            if (opts.broadcast) {
              spendLedger24h.push({ tsMs: Date.now(), usd: basketTotalUsd });
            }

            console.log(
              JSON.stringify({
                ts: new Date().toISOString(),
                cycle,
                mode: opts.broadcast ? "BROADCAST_FOK_BASKET_MATCHED" : "DRY_RUN_FOK_BASKET_SIGNED_LOCALLY",
                eventSlug: candidate.eventSlug,
                edgeBps: Math.round(Number(candidate.indicativeTakerListedYesDiscountBelow1 || 0) * 10_000),
                sharesPerLeg,
                estimatedBasketUsd: Number(basketTotalUsd.toFixed(4)),
                legsCount: matchedLegs.length,
              })
            );
          }
        }
        consecutiveErrors = 0;
      } catch (cycleErr) {
        consecutiveErrors += 1;
        const msg = cycleErr instanceof Error ? cycleErr.message : String(cycleErr);
        console.error(JSON.stringify({ ts: new Date().toISOString(), cycle, error: msg, consecutiveErrors }));
        if (msg.startsWith("Emergency halt:") || consecutiveErrors >= 5) {
          throw cycleErr;
        }
      }

      if (opts.maxCycles > 0 && cycle >= opts.maxCycles) {
        break;
      }
      if (!stopRequested) {
        await sleep(opts.intervalSec * 1000);
      }
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
}
