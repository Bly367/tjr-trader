import type { ReasoningStep, TradeSide } from "@/types/trade";
import type { AggregatedSignal, DailyBias, SupplyDemandZone, OrderBlock, FairValueGap, BreakOfStructure } from "@/types/strategy";
import type { SignalDetail } from "@/lib/strategy/aggregator";

/**
 * Pre-Trade Reasoning Engine
 *
 * Generates a detailed reasoning chain for every trade decision,
 * following TJR's pre-trade checklist:
 * 1. News check
 * 2. Daily bias confirmation
 * 3. Zone identification
 * 4. Confluence score
 * 5. Risk/Reward verification
 * 6. Position sizing
 */
export function generatePreTradeReasoning(
  symbol: string,
  signal: AggregatedSignal,
  signalDetails: SignalDetail[],
  totalScore: number,
  riskAmount: number,
  accountBalance: number,
  quantity: number
): ReasoningStep[] {
  const steps: ReasoningStep[] = [];
  const side: TradeSide = signal.side;
  const riskPercent = ((riskAmount / accountBalance) * 100).toFixed(2);

  // Step 1: News Check
  steps.push({
    step: "News Check",
    description: `Checking for major news events affecting ${symbol}. Note: Automated news checking is not yet integrated. Please verify manually that no major earnings, FOMC, or economic data releases are imminent.`,
    passed: true,
    details: {
      symbol,
      warning: "Manual verification recommended",
    },
  });

  // Step 2: Daily Bias
  const bias: DailyBias = signal.signals.daily_bias;
  const biasAligned =
    (side === "buy" && bias.direction === "bullish") ||
    (side === "sell" && bias.direction === "bearish");

  steps.push({
    step: "Daily Bias",
    description: biasAligned
      ? `${bias.direction.charAt(0).toUpperCase() + bias.direction.slice(1)} bias confirmed: price $${bias.current_price.toFixed(2)} is ${side === "buy" ? "above" : "below"} 1H 20 EMA at $${bias.ma_value.toFixed(2)}. Aligned with ${side} direction.`
      : bias.direction === "neutral"
        ? `Neutral bias: price $${bias.current_price.toFixed(2)} is near 1H 20 EMA at $${bias.ma_value.toFixed(2)}. Caution advised.`
        : `Warning: ${bias.direction} bias conflicts with ${side} direction. Price at $${bias.current_price.toFixed(2)} vs 1H 20 EMA at $${bias.ma_value.toFixed(2)}.`,
    passed: biasAligned,
    details: {
      direction: bias.direction,
      current_price: bias.current_price,
      ema_value: bias.ma_value,
      strength: bias.strength,
    },
  });

  // Step 3: Zone Identification
  const sdZone: SupplyDemandZone | null = signal.signals.supply_demand;
  const orderBlock: OrderBlock | null = signal.signals.order_block;

  if (sdZone) {
    steps.push({
      step: "Zone Identification",
      description: `${sdZone.type.charAt(0).toUpperCase() + sdZone.type.slice(1)} zone identified at $${sdZone.low.toFixed(2)} - $${sdZone.high.toFixed(2)} (strength: ${sdZone.strength}/100, touches: ${sdZone.touchCount}). ${sdZone.touchCount <= 1 ? "Fresh zone -- higher probability." : "Zone has been tested -- watch for break."}`,
      passed: true,
      details: {
        zone_type: sdZone.type,
        zone_low: sdZone.low,
        zone_high: sdZone.high,
        strength: sdZone.strength,
        touches: sdZone.touchCount,
      },
    });
  } else if (orderBlock) {
    steps.push({
      step: "Zone Identification",
      description: `${orderBlock.type.charAt(0).toUpperCase() + orderBlock.type.slice(1)} order block identified at $${orderBlock.low.toFixed(2)} - $${orderBlock.high.toFixed(2)} with volume ${orderBlock.volume.toLocaleString()}. Institutional interest zone.`,
      passed: true,
      details: {
        ob_type: orderBlock.type,
        ob_low: orderBlock.low,
        ob_high: orderBlock.high,
        volume: orderBlock.volume,
      },
    });
  } else {
    steps.push({
      step: "Zone Identification",
      description: "No clear supply/demand zone or order block identified at current price level.",
      passed: false,
      details: {},
    });
  }

  // Step 4: Confluence Score
  const confluenceItems = signalDetails
    .filter((d) => d.found)
    .map((d) => d.name);

  steps.push({
    step: "Confluence Score",
    description: `Setup has ${totalScore}/100 confluence score. Active signals: ${confluenceItems.length > 0 ? confluenceItems.join(" + ") : "None"}. ${totalScore >= 70 ? "Meets minimum threshold of 70." : `Below minimum threshold of 70 (need ${70 - totalScore} more points).`}`,
    passed: totalScore >= 70,
    details: {
      total_score: totalScore,
      active_signals: confluenceItems,
      signal_breakdown: signalDetails.map((d) => ({
        name: d.name,
        score: d.score,
        max: d.maxScore,
        found: d.found,
      })),
    },
  });

  // Step 5: Risk/Reward Verification
  const riskPerShare = Math.abs(signal.entry_price - signal.stop_loss);
  const rewardPerShare = Math.abs(signal.take_profit - signal.entry_price);
  const actualRR = riskPerShare > 0 ? rewardPerShare / riskPerShare : 0;

  steps.push({
    step: "Risk/Reward Verification",
    description: `Entry: $${signal.entry_price.toFixed(2)} | Stop Loss: $${signal.stop_loss.toFixed(2)} | Take Profit: $${signal.take_profit.toFixed(2)} | R:R = ${actualRR.toFixed(1)}:1. ${actualRR >= 2 ? "Meets minimum 2:1 requirement." : "WARNING: Below minimum 2:1 R:R ratio."}`,
    passed: actualRR >= 2,
    details: {
      entry_price: signal.entry_price,
      stop_loss: signal.stop_loss,
      take_profit: signal.take_profit,
      risk_per_share: riskPerShare,
      reward_per_share: rewardPerShare,
      rr_ratio: actualRR,
    },
  });

  // Step 6: Position Sizing
  const riskPercentPasses = parseFloat(riskPercent) <= 2;

  steps.push({
    step: "Position Size",
    description: `Risking $${riskAmount.toFixed(2)} (${riskPercent}% of $${accountBalance.toFixed(2)} account) = ${quantity.toFixed(4)} shares at $${signal.entry_price.toFixed(2)}. ${riskPercentPasses ? "Within 1-2% risk limit." : "WARNING: Exceeds 2% risk limit per TJR rules."}`,
    passed: riskPercentPasses,
    details: {
      risk_amount: riskAmount,
      risk_percent: parseFloat(riskPercent),
      account_balance: accountBalance,
      quantity,
      entry_price: signal.entry_price,
    },
  });

  return steps;
}

/**
 * Check if all pre-trade reasoning steps pass
 */
export function allPreTradeStepsPass(steps: ReasoningStep[]): boolean {
  const criticalSteps = ["Confluence Score", "Risk/Reward Verification", "Position Size"];
  return criticalSteps.every((stepName) => {
    const step = steps.find((s) => s.step === stepName);
    return step?.passed ?? false;
  });
}

// Re-export FairValueGap and BreakOfStructure types for use in reasoning descriptions
export type { FairValueGap, BreakOfStructure };
