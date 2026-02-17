import type { ReasoningStep } from "@/types/trade";

/**
 * Post-Trade Reasoning Engine
 *
 * Generates a review of the completed trade including:
 * - Outcome summary
 * - Strategy compliance score
 * - Lessons learned
 * - Performance analysis
 */

export interface TradeOutcome {
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  side: "buy" | "sell";
  quantity: number;
  riskAmount: number;
  pnl: number;
  preTradeScore: number;
  durationMinutes: number;
}

export function generatePostTradeReasoning(
  outcome: TradeOutcome
): ReasoningStep[] {
  const steps: ReasoningStep[] = [];
  const { entryPrice, exitPrice, stopLoss, takeProfit, side, pnl, riskAmount, preTradeScore, durationMinutes } = outcome;

  const riskPerShare = Math.abs(entryPrice - stopLoss);
  const actualPnlPerShare =
    side === "buy" ? exitPrice - entryPrice : entryPrice - exitPrice;
  const actualRR = riskPerShare > 0 ? actualPnlPerShare / riskPerShare : 0;
  const isWin = pnl > 0;
  const hitTarget = side === "buy"
    ? exitPrice >= takeProfit
    : exitPrice <= takeProfit;
  const hitStopLoss = side === "buy"
    ? exitPrice <= stopLoss
    : exitPrice >= stopLoss;

  // Step 1: Outcome Summary
  steps.push({
    step: "Trade Outcome",
    description: `${isWin ? "WIN" : "LOSS"}: ${side.toUpperCase()} closed at $${exitPrice.toFixed(2)} | PnL: $${pnl.toFixed(2)} (${actualRR.toFixed(1)}R) | Duration: ${formatDuration(durationMinutes)}`,
    passed: isWin,
    details: {
      entry_price: entryPrice,
      exit_price: exitPrice,
      pnl,
      actual_rr: actualRR,
      duration_minutes: durationMinutes,
      hit_target: hitTarget,
      hit_stop_loss: hitStopLoss,
    },
  });

  // Step 2: Target Analysis
  if (hitTarget) {
    steps.push({
      step: "Target Analysis",
      description: `Take profit target of $${takeProfit.toFixed(2)} was reached. Full R:R captured. Excellent execution.`,
      passed: true,
      details: { target_hit: true, take_profit: takeProfit },
    });
  } else if (hitStopLoss) {
    steps.push({
      step: "Target Analysis",
      description: `Stop loss at $${stopLoss.toFixed(2)} was triggered. Loss was contained within planned risk of $${riskAmount.toFixed(2)}. Risk management worked correctly.`,
      passed: true,
      details: { stop_loss_hit: true, stop_loss: stopLoss, planned_risk: riskAmount },
    });
  } else {
    steps.push({
      step: "Target Analysis",
      description: `Trade was closed manually at $${exitPrice.toFixed(2)}. Neither take profit ($${takeProfit.toFixed(2)}) nor stop loss ($${stopLoss.toFixed(2)}) was hit.`,
      passed: false,
      details: {
        manual_close: true,
        exit_price: exitPrice,
        take_profit: takeProfit,
        stop_loss: stopLoss,
      },
    });
  }

  // Step 3: Strategy Compliance
  const complianceScore = calculateComplianceScore(outcome);
  steps.push({
    step: "Strategy Compliance",
    description: `Strategy compliance score: ${complianceScore}/100. ${complianceScore >= 80 ? "Excellent adherence to TJR methodology." : complianceScore >= 60 ? "Good compliance, minor deviations noted." : "Review trading plan -- significant deviations detected."}`,
    passed: complianceScore >= 60,
    details: {
      compliance_score: complianceScore,
      pre_trade_score: preTradeScore,
    },
  });

  // Step 4: Risk Management Review
  const riskManaged = Math.abs(pnl) <= riskAmount * 1.1;
  steps.push({
    step: "Risk Management Review",
    description: riskManaged
      ? `Risk was managed correctly. ${isWin ? `Gained $${pnl.toFixed(2)} while only risking $${riskAmount.toFixed(2)}.` : `Loss of $${Math.abs(pnl).toFixed(2)} was within planned risk of $${riskAmount.toFixed(2)}.`}`
      : `Risk management deviation: ${isWin ? "Overexposure" : "Loss exceeded planned risk"}. Actual: $${Math.abs(pnl).toFixed(2)} vs Planned: $${riskAmount.toFixed(2)}.`,
    passed: riskManaged,
    details: {
      actual_loss: Math.abs(pnl),
      planned_risk: riskAmount,
      within_limits: riskManaged,
    },
  });

  // Step 5: Lessons Learned
  const lessons = generateLessons(outcome);
  steps.push({
    step: "Lessons Learned",
    description: lessons.join(" "),
    passed: true,
    details: { lessons },
  });

  return steps;
}

function calculateComplianceScore(outcome: TradeOutcome): number {
  let score = 0;

  // Pre-trade analysis quality (40 points)
  score += Math.min(outcome.preTradeScore * 0.4, 40);

  // Risk management (30 points)
  const withinRisk = Math.abs(outcome.pnl) <= outcome.riskAmount * 1.1;
  if (withinRisk) score += 30;
  else score += 15;

  // Execution (30 points)
  const hitTarget =
    outcome.side === "buy"
      ? outcome.exitPrice >= outcome.takeProfit
      : outcome.exitPrice <= outcome.takeProfit;
  const hitStopLoss =
    outcome.side === "buy"
      ? outcome.exitPrice <= outcome.stopLoss
      : outcome.exitPrice >= outcome.stopLoss;

  if (hitTarget || hitStopLoss) {
    score += 30; // Let the trade play out (good discipline)
  } else {
    score += 10; // Manual exit (may indicate emotional decision)
  }

  return Math.round(score);
}

function generateLessons(outcome: TradeOutcome): string[] {
  const lessons: string[] = [];
  const isWin = outcome.pnl > 0;

  if (isWin) {
    lessons.push(
      "Trade followed the plan and resulted in a profitable outcome."
    );
    if (outcome.preTradeScore >= 80) {
      lessons.push(
        "High confluence setups continue to show positive edge."
      );
    }
  } else {
    lessons.push(
      "Loss is a natural part of trading. Even high-probability setups lose sometimes."
    );
    if (outcome.preTradeScore < 70) {
      lessons.push(
        "Consider only taking setups with 70+ confluence score."
      );
    }
  }

  if (outcome.durationMinutes < 5) {
    lessons.push(
      "Very short trade duration. Check if this was a stop hunt or premature exit."
    );
  }

  return lessons;
}

function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}h ${mins}m`;
}
