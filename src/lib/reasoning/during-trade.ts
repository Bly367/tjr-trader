import type { ReasoningStep } from "@/types/trade";

/**
 * During-Trade Reasoning Engine
 *
 * Monitors active trades and logs key events:
 * - Price milestones (1:1 R:R, 2:1, etc.)
 * - Stop loss adjustments
 * - Trade thesis validation
 */

export interface TradeMonitorState {
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  currentPrice: number;
  side: "buy" | "sell";
  highestPnl: number;
  lowestPnl: number;
}

export function generateDuringTradeReasoning(
  state: TradeMonitorState
): ReasoningStep[] {
  const steps: ReasoningStep[] = [];
  const { entryPrice, stopLoss, takeProfit, currentPrice, side } = state;

  const riskPerShare = Math.abs(entryPrice - stopLoss);
  const currentPnlPerShare =
    side === "buy" ? currentPrice - entryPrice : entryPrice - currentPrice;
  const currentRR = riskPerShare > 0 ? currentPnlPerShare / riskPerShare : 0;

  // Price movement check
  steps.push({
    step: "Price Movement",
    description: `Current price: $${currentPrice.toFixed(2)} | Entry: $${entryPrice.toFixed(2)} | PnL per share: $${currentPnlPerShare.toFixed(2)} (${currentRR.toFixed(1)}R)`,
    passed: currentPnlPerShare >= 0,
    details: {
      current_price: currentPrice,
      entry_price: entryPrice,
      pnl_per_share: currentPnlPerShare,
      current_rr: currentRR,
    },
  });

  // R:R milestone check
  if (currentRR >= 1.0) {
    steps.push({
      step: "R:R Milestone",
      description: `Trade has reached ${currentRR.toFixed(1)}:1 R:R. ${currentRR >= 1 && currentRR < 2 ? "Consider moving stop loss to breakeven to lock in gains." : currentRR >= 2 ? "Excellent progress. Consider trailing stop or partial take profit." : ""}`,
      passed: true,
      details: { current_rr: currentRR, milestone: Math.floor(currentRR) },
    });
  }

  // Breakeven consideration
  if (currentRR >= 1.0 && stopLoss !== entryPrice) {
    steps.push({
      step: "Breakeven Adjustment",
      description: `Price has moved ${currentRR.toFixed(1)}R in favor. Recommend moving stop loss from $${stopLoss.toFixed(2)} to breakeven at $${entryPrice.toFixed(2)} to protect capital.`,
      passed: true,
      details: {
        current_stop: stopLoss,
        suggested_stop: entryPrice,
        reason: "Price moved 1R+ in favor",
      },
    });
  }

  // Stop loss proximity warning
  const distanceToSL =
    side === "buy"
      ? currentPrice - stopLoss
      : stopLoss - currentPrice;
  const slProximityPercent = (distanceToSL / riskPerShare) * 100;

  if (slProximityPercent < 30 && slProximityPercent > 0) {
    steps.push({
      step: "Stop Loss Warning",
      description: `Price is within ${slProximityPercent.toFixed(0)}% of stop loss ($${stopLoss.toFixed(2)}). If thesis is invalidated, let the stop loss work -- do not move it further.`,
      passed: false,
      details: {
        distance_to_sl: distanceToSL,
        proximity_percent: slProximityPercent,
      },
    });
  }

  // Take profit proximity
  const distanceToTP =
    side === "buy"
      ? takeProfit - currentPrice
      : currentPrice - takeProfit;
  const tpProximityPercent = (1 - distanceToTP / Math.abs(takeProfit - entryPrice)) * 100;

  if (tpProximityPercent > 70) {
    steps.push({
      step: "Take Profit Approaching",
      description: `Price is ${tpProximityPercent.toFixed(0)}% of the way to take profit ($${takeProfit.toFixed(2)}). Let the trade run to target -- do not exit early out of fear.`,
      passed: true,
      details: {
        distance_to_tp: distanceToTP,
        proximity_percent: tpProximityPercent,
      },
    });
  }

  // Plan adherence reminder
  steps.push({
    step: "Plan Adherence",
    description: "Stick to the trading plan. Do not move stop loss further from entry. Do not add to a losing position. Trust the analysis.",
    passed: true,
    details: {
      stop_loss: stopLoss,
      take_profit: takeProfit,
      reminder: "TJR Rule: 90% of trading is psychology",
    },
  });

  return steps;
}
