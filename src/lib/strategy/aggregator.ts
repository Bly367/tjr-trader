import type { Bar, AggregatedSignal } from "@/types/strategy";
import { identifySupplyDemandZones, findNearestDemandZone, findNearestSupplyZone, isPriceInZone } from "./supply-demand";
import { identifyOrderBlocks, findNearestBullishOB, findNearestBearishOB, isPriceAtOrderBlock } from "./order-blocks";
import { identifyFairValueGaps, findNearestBullishFVG, findNearestBearishFVG } from "./fair-value-gaps";
import { detectBreakOfStructure, isBOSAligned, getLatestBOS } from "./break-of-structure";
import { determineDailyBias } from "./daily-bias";
import { detectCandleConfirmation } from "./candle-patterns";
import { getMarketRegime } from "./regime-filter";
import { calculateATR } from "@/lib/alpaca/market-data";

/**
 * The Signal Aggregator is the brain of the TJR strategy engine.
 *
 * It combines all individual signals and scores setups based on confluence:
 * - Supply/Demand zones (25 points)
 * - Order blocks (20 points)
 * - Fair value gaps (15 points)
 * - Break of structure (15 points)
 * - Daily bias alignment (15 points)
 * - Candle confirmation (10 points)
 *
 * Tradeability thresholds:
 * - Trending strong: 70+
 * - Trending weak: 75+
 * - Ranging: 78+
 * Plus candle confirmation OR very high confluence (75+).
 */
export interface AnalysisResult {
  signal: AggregatedSignal | null;
  details: SignalDetail[];
  totalScore: number;
  tradeable: boolean;
}

export interface SignalDetail {
  name: string;
  found: boolean;
  score: number;
  maxScore: number;
  description: string;
}

export interface AnalyzeOptions {
  /** When false, skip human-readable detail strings (backtests / hot loops). Default true. */
  includeDetails?: boolean;
}

export function analyzeSymbol(
  intradayBars: Bar[],
  hourlyBars: Bar[],
  currentPrice: number,
  rrRatio: number = 3.0,
  fifteenMinBars?: Bar[],
  options?: AnalyzeOptions
): AnalysisResult {
  const includeDetails = options?.includeDetails !== false;
  const details: SignalDetail[] = [];
  let totalScore = 0;

  const pushDetail = (d: SignalDetail) => {
    if (includeDetails) details.push(d);
  };

  // 0. Market Regime filter - skip only volatile (trailing window inside getMarketRegime)
  const regimeResult = getMarketRegime(intradayBars);
  if (regimeResult.regime === "volatile") {
    pushDetail({
      name: "Market Regime",
      found: false,
      score: 0,
      maxScore: 0,
      description: `Skipped: ${regimeResult.regime} market (ADX ${regimeResult.adx}, ATR p${regimeResult.atrPercentile.toFixed(0)})`,
    });
    return {
      signal: null,
      details,
      totalScore: 0,
      tradeable: false,
    };
  }

  const confluenceThreshold =
    regimeResult.regime === "ranging" ? 78 : regimeResult.adx >= 25 ? 70 : 75;
  pushDetail({
    name: "Market Regime",
    found: true,
    score: 0,
    maxScore: 0,
    description:
      regimeResult.regime === "ranging"
        ? `Ranging (ADX ${regimeResult.adx}) - relaxed mode: require 78+ confluence`
        : `Trending (ADX ${regimeResult.adx})${regimeResult.adx < 25 ? " - weak, require 75+ confluence" : ""}`,
  });

  // 1. Supply & Demand Zones (25 points)
  const sdZones = identifySupplyDemandZones(intradayBars);
  const nearestDemand = findNearestDemandZone(sdZones, currentPrice);
  const nearestSupply = findNearestSupplyZone(sdZones, currentPrice);

  const atDemandZone = nearestDemand && isPriceInZone(currentPrice, nearestDemand);
  const atSupplyZone = nearestSupply && isPriceInZone(currentPrice, nearestSupply);
  const nearDemand = nearestDemand && !atDemandZone &&
    (currentPrice - nearestDemand.high) / currentPrice < 0.005;
  const nearSupply = nearestSupply && !atSupplyZone &&
    (nearestSupply.low - currentPrice) / currentPrice < 0.005;

  const sdFound = !!(atDemandZone || atSupplyZone || nearDemand || nearSupply);
  const sdScore = atDemandZone || atSupplyZone ? 25 : (nearDemand || nearSupply ? 15 : 0);
  totalScore += sdScore;

  pushDetail({
    name: "Supply/Demand Zone",
    found: sdFound,
    score: sdScore,
    maxScore: 25,
    description: atDemandZone
      ? `Price is IN demand zone ($${nearestDemand!.low.toFixed(2)} - $${nearestDemand!.high.toFixed(2)})`
      : atSupplyZone
        ? `Price is IN supply zone ($${nearestSupply!.low.toFixed(2)} - $${nearestSupply!.high.toFixed(2)})`
        : nearDemand
          ? `Price is NEAR demand zone ($${nearestDemand!.low.toFixed(2)} - $${nearestDemand!.high.toFixed(2)})`
          : nearSupply
            ? `Price is NEAR supply zone ($${nearestSupply!.low.toFixed(2)} - $${nearestSupply!.high.toFixed(2)})`
            : "No nearby supply/demand zone found",
  });

  // Max after SD: OB20 + FVG15 + BOS15 + bias15 + candle10 = 75
  if (totalScore + 75 < confluenceThreshold) {
    return { signal: null, details, totalScore, tradeable: false };
  }

  // 2. Order Blocks (20 points)
  const orderBlocks = identifyOrderBlocks(intradayBars);
  const nearestBullishOB = findNearestBullishOB(orderBlocks, currentPrice);
  const nearestBearishOB = findNearestBearishOB(orderBlocks, currentPrice);

  const atBullishOB = nearestBullishOB && isPriceAtOrderBlock(currentPrice, nearestBullishOB, 0.003);
  const atBearishOB = nearestBearishOB && isPriceAtOrderBlock(currentPrice, nearestBearishOB, 0.003);
  const obFound = !!(atBullishOB || atBearishOB || nearestBullishOB || nearestBearishOB);
  const obScore = (atBullishOB || atBearishOB) ? 20 : (obFound ? 10 : 0);
  totalScore += obScore;

  pushDetail({
    name: "Order Block",
    found: obFound,
    score: obScore,
    maxScore: 20,
    description: atBullishOB
      ? `Price at bullish order block ($${nearestBullishOB!.low.toFixed(2)} - $${nearestBullishOB!.high.toFixed(2)})`
      : atBearishOB
        ? `Price at bearish order block ($${nearestBearishOB!.low.toFixed(2)} - $${nearestBearishOB!.high.toFixed(2)})`
        : nearestBullishOB
          ? `Bullish OB nearby at $${nearestBullishOB.low.toFixed(2)} - $${nearestBullishOB.high.toFixed(2)}`
          : nearestBearishOB
            ? `Bearish OB nearby at $${nearestBearishOB.low.toFixed(2)} - $${nearestBearishOB.high.toFixed(2)}`
            : "No order blocks identified",
  });

  // Max remaining: FVG 15 + BOS 15 + bias 15 + candle 10 = 55.
  // If current total + 55 cannot reach threshold, skip the rest (same tradeable result).
  const remainingMax = 55;
  if (totalScore + remainingMax < confluenceThreshold) {
    return { signal: null, details, totalScore, tradeable: false };
  }

  // 3. Fair Value Gaps (15 points)
  const fvgs = identifyFairValueGaps(intradayBars);
  const nearestBullishFVG = findNearestBullishFVG(fvgs, currentPrice);
  const nearestBearishFVG = findNearestBearishFVG(fvgs, currentPrice);

  const fvgFound = !!(nearestBullishFVG || nearestBearishFVG);
  const fvgScore = fvgFound ? 15 : 0;
  totalScore += fvgScore;

  pushDetail({
    name: "Fair Value Gap",
    found: fvgFound,
    score: fvgScore,
    maxScore: 15,
    description: nearestBullishFVG
      ? `Bullish FVG at $${nearestBullishFVG.low.toFixed(2)} - $${nearestBullishFVG.high.toFixed(2)} (unfilled)`
      : nearestBearishFVG
        ? `Bearish FVG at $${nearestBearishFVG.low.toFixed(2)} - $${nearestBearishFVG.high.toFixed(2)} (unfilled)`
        : "No unfilled fair value gaps nearby",
  });

  // 4. Break of Structure (15 points) - Multi-TF: 15Min alignment for full score
  const bosSignals5m = detectBreakOfStructure(intradayBars);
  const bosAlignedBullish5m = isBOSAligned(bosSignals5m, "bullish");
  const bosAlignedBearish5m = isBOSAligned(bosSignals5m, "bearish");
  const bosFound5m = bosAlignedBullish5m || bosAlignedBearish5m;
  const latestBOS = getLatestBOS(bosSignals5m);

  let bosSignals15m: ReturnType<typeof detectBreakOfStructure> = [];
  let bosAligned15m = false;
  if (fifteenMinBars && fifteenMinBars.length >= 20) {
    bosSignals15m = detectBreakOfStructure(fifteenMinBars, 3, 30);
    bosAligned15m =
      isBOSAligned(bosSignals15m, "bullish") ||
      isBOSAligned(bosSignals15m, "bearish");
  }

  const fifteenMinAligns =
    fifteenMinBars &&
    bosFound5m &&
    bosAligned15m &&
    ((bosAlignedBullish5m && isBOSAligned(bosSignals15m, "bullish")) ||
      (bosAlignedBearish5m && isBOSAligned(bosSignals15m, "bearish")));

  const bosScore = fifteenMinAligns ? 15 : bosFound5m ? 10 : latestBOS ? 5 : 0;
  totalScore += bosScore;

  const bosFound = bosFound5m || bosAligned15m;
  const bosAlignedBearish = bosAlignedBearish5m;
  pushDetail({
    name: "Break of Structure",
    found: !!bosFound,
    score: bosScore,
    maxScore: 15,
    description: fifteenMinAligns
      ? `5m + 15m BOS aligned at $${latestBOS?.level.toFixed(2) ?? "?"}`
      : latestBOS
        ? `${latestBOS.type.charAt(0).toUpperCase() + latestBOS.type.slice(1)} BOS on 5m at $${latestBOS.level.toFixed(2)}${fifteenMinBars ? " (15m not aligned)" : ""}`
        : "No recent break of structure detected",
  });

  // 5. Daily Bias (15 points)
  const bias = determineDailyBias(hourlyBars);
  const biasScore = bias.direction !== "neutral" ? 15 : 0;
  totalScore += biasScore;

  pushDetail({
    name: "Daily Bias",
    found: bias.direction !== "neutral",
    score: biasScore,
    maxScore: 15,
    description:
      bias.direction !== "neutral"
        ? `${bias.direction.charAt(0).toUpperCase() + bias.direction.slice(1)} bias: price $${bias.current_price.toFixed(2)} vs 20 EMA $${bias.ma_value.toFixed(2)}`
        : "Neutral bias -- price near moving average, no clear direction",
  });

  // Determine trade direction (needed for candle confirmation)
  let side: "buy" | "sell" = "buy";
  if (bias.direction === "bearish" || (atSupplyZone && bosAlignedBearish)) {
    side = "sell";
  }

  // 6. Candle Confirmation (10 points) - REQUIRED for entry
  const atrBars =
    intradayBars.length > 30 ? intradayBars.slice(-30) : intradayBars;
  const atr = calculateATR(atrBars);
  let zoneHigh: number;
  let zoneLow: number;
  if (side === "buy") {
    const zone = nearestDemand || nearestBullishOB;
    zoneHigh = zone?.high ?? currentPrice + atr * 0.5;
    zoneLow = zone?.low ?? currentPrice - atr * 0.5;
  } else {
    const zone = nearestSupply || nearestBearishOB;
    zoneHigh = zone?.high ?? currentPrice + atr * 0.5;
    zoneLow = zone?.low ?? currentPrice - atr * 0.5;
  }
  const candleResult = detectCandleConfirmation(intradayBars, zoneHigh, zoneLow, side);
  totalScore += candleResult.score;

  pushDetail({
    name: "Candle Confirmation",
    found: candleResult.confirmed,
    score: candleResult.score,
    maxScore: 10,
    description: candleResult.description,
  });

  // Trade if threshold met AND (candle confirmed OR confluence is very strong)
  const tradeable =
    totalScore >= confluenceThreshold &&
    (candleResult.confirmed || totalScore >= 75);

  if (!tradeable) {
    return { signal: null, details, totalScore, tradeable };
  }

  // Calculate entry, stop loss, and take profit
  const entryPrice = currentPrice;
  let stopLoss: number;
  let takeProfit: number;

  if (side === "buy") {
    const zoneBottom = nearestDemand?.low || nearestBullishOB?.low;
    stopLoss = zoneBottom
      ? zoneBottom - atr * 0.2
      : entryPrice - atr * 1.5;
    const riskPerShare = entryPrice - stopLoss;
    takeProfit = entryPrice + riskPerShare * rrRatio;
  } else {
    const zoneTop = nearestSupply?.high || nearestBearishOB?.high;
    stopLoss = zoneTop
      ? zoneTop + atr * 0.2
      : entryPrice + atr * 1.5;
    const riskPerShare = stopLoss - entryPrice;
    takeProfit = entryPrice - riskPerShare * rrRatio;
  }

  const signal: AggregatedSignal = {
    symbol: "",
    side,
    entry_price: entryPrice,
    stop_loss: stopLoss,
    take_profit: takeProfit,
    confidence_score: totalScore,
    zone_high: zoneHigh,
    zone_low: zoneLow,
    signals: {
      supply_demand: (atDemandZone ? nearestDemand : atSupplyZone ? nearestSupply : null) || null,
      order_block: (atBullishOB ? nearestBullishOB : atBearishOB ? nearestBearishOB : null) || null,
      fair_value_gap: nearestBullishFVG || nearestBearishFVG || null,
      break_of_structure: latestBOS,
      daily_bias: bias,
      candle_confirmation: {
        confirmed: candleResult.confirmed,
        pattern: candleResult.pattern,
        score: candleResult.score,
        description: candleResult.description,
      },
    },
  };

  return { signal, details, totalScore, tradeable };
}
