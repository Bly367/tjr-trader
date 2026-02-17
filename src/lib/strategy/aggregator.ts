import type { Bar, AggregatedSignal } from "@/types/strategy";
import { identifySupplyDemandZones, findNearestDemandZone, findNearestSupplyZone, isPriceInZone } from "./supply-demand";
import { identifyOrderBlocks, findNearestBullishOB, findNearestBearishOB, isPriceAtOrderBlock } from "./order-blocks";
import { identifyFairValueGaps, findNearestBullishFVG, findNearestBearishFVG } from "./fair-value-gaps";
import { detectBreakOfStructure, isBOSAligned, getLatestBOS } from "./break-of-structure";
import { determineDailyBias, isBiasAligned } from "./daily-bias";
import { calculateATR } from "@/lib/alpaca/market-data";

/**
 * The Signal Aggregator is the brain of the TJR strategy engine.
 *
 * It combines all individual signals and scores setups based on confluence:
 * - Supply/Demand zones (25 points)
 * - Order blocks (20 points)
 * - Fair value gaps (20 points)
 * - Break of structure (20 points)
 * - Daily bias alignment (15 points)
 *
 * Only setups scoring 70+ are considered tradeable.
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

export function analyzeSymbol(
  intradayBars: Bar[],
  hourlyBars: Bar[],
  currentPrice: number,
  rrRatio: number = 3.0
): AnalysisResult {
  const details: SignalDetail[] = [];
  let totalScore = 0;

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

  details.push({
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

  // 2. Order Blocks (20 points)
  const orderBlocks = identifyOrderBlocks(intradayBars);
  const nearestBullishOB = findNearestBullishOB(orderBlocks, currentPrice);
  const nearestBearishOB = findNearestBearishOB(orderBlocks, currentPrice);

  const atBullishOB = nearestBullishOB && isPriceAtOrderBlock(currentPrice, nearestBullishOB, 0.003);
  const atBearishOB = nearestBearishOB && isPriceAtOrderBlock(currentPrice, nearestBearishOB, 0.003);
  const obFound = !!(atBullishOB || atBearishOB || nearestBullishOB || nearestBearishOB);
  const obScore = (atBullishOB || atBearishOB) ? 20 : (obFound ? 10 : 0);
  totalScore += obScore;

  details.push({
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

  // 3. Fair Value Gaps (20 points)
  const fvgs = identifyFairValueGaps(intradayBars);
  const nearestBullishFVG = findNearestBullishFVG(fvgs, currentPrice);
  const nearestBearishFVG = findNearestBearishFVG(fvgs, currentPrice);

  const fvgFound = !!(nearestBullishFVG || nearestBearishFVG);
  const fvgScore = fvgFound ? 20 : 0;
  totalScore += fvgScore;

  details.push({
    name: "Fair Value Gap",
    found: fvgFound,
    score: fvgScore,
    maxScore: 20,
    description: nearestBullishFVG
      ? `Bullish FVG at $${nearestBullishFVG.low.toFixed(2)} - $${nearestBullishFVG.high.toFixed(2)} (unfilled)`
      : nearestBearishFVG
        ? `Bearish FVG at $${nearestBearishFVG.low.toFixed(2)} - $${nearestBearishFVG.high.toFixed(2)} (unfilled)`
        : "No unfilled fair value gaps nearby",
  });

  // 4. Break of Structure (20 points)
  const bosSignals = detectBreakOfStructure(intradayBars);
  const latestBOS = getLatestBOS(bosSignals);
  const bosAlignedBullish = isBOSAligned(bosSignals, "bullish");
  const bosAlignedBearish = isBOSAligned(bosSignals, "bearish");
  const bosFound = !!(bosAlignedBullish || bosAlignedBearish);
  const bosScore = bosFound ? 20 : (latestBOS ? 5 : 0);
  totalScore += bosScore;

  details.push({
    name: "Break of Structure",
    found: bosFound,
    score: bosScore,
    maxScore: 20,
    description: latestBOS
      ? `${latestBOS.type.charAt(0).toUpperCase() + latestBOS.type.slice(1)} BOS confirmed at $${latestBOS.level.toFixed(2)}`
      : "No recent break of structure detected",
  });

  // 5. Daily Bias (15 points)
  const bias = determineDailyBias(hourlyBars);
  const biasScore = bias.direction !== "neutral" ? 15 : 0;
  totalScore += biasScore;

  details.push({
    name: "Daily Bias",
    found: bias.direction !== "neutral",
    score: biasScore,
    maxScore: 15,
    description:
      bias.direction !== "neutral"
        ? `${bias.direction.charAt(0).toUpperCase() + bias.direction.slice(1)} bias: price $${bias.current_price.toFixed(2)} vs 20 EMA $${bias.ma_value.toFixed(2)}`
        : "Neutral bias -- price near moving average, no clear direction",
  });

  // Determine trade direction
  const tradeable = totalScore >= 70;
  let side: "buy" | "sell" = "buy";

  if (bias.direction === "bearish" || (atSupplyZone && bosAlignedBearish)) {
    side = "sell";
  }

  if (!tradeable) {
    return { signal: null, details, totalScore, tradeable };
  }

  // Calculate entry, stop loss, and take profit
  const atr = calculateATR(intradayBars);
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
    signals: {
      supply_demand: (atDemandZone ? nearestDemand : atSupplyZone ? nearestSupply : null) || null,
      order_block: (atBullishOB ? nearestBullishOB : atBearishOB ? nearestBearishOB : null) || null,
      fair_value_gap: nearestBullishFVG || nearestBearishFVG || null,
      break_of_structure: latestBOS,
      daily_bias: bias,
    },
  };

  return { signal, details, totalScore, tradeable };
}
