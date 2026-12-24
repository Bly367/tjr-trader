export interface EquityTradeInput {
  pnl: number;
  rMultiple: number;
  entryBarIndex: number;
  barsHeld: number;
}

export interface EquityStatsResult {
  totalPnl: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  totalTrades: number;
  profitFactor: number;
  avgRR: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  equityCurve: { barIndex: number; equity: number }[];
}

export function aggregateEquityStats(
  trades: EquityTradeInput[],
  initialCapital: number,
  minLookback: number,
  finalBarIndex: number,
  maxCurvePoints = 300
): EquityStatsResult {
  let totalPnl = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let rSum = 0;

  let equity = initialCapital;
  let peak = initialCapital;
  let maxDrawdown = 0;
  const equityCurve: { barIndex: number; equity: number }[] = [
    { barIndex: minLookback, equity: initialCapital },
  ];

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    const pnl = Number.isFinite(t.pnl) ? t.pnl : 0;
    totalPnl += pnl;
    rSum += t.rMultiple;
    if (pnl > 0) {
      winningTrades++;
      grossProfit += pnl;
    } else {
      losingTrades++;
      if (pnl < 0) grossLoss -= pnl;
    }

    equity += pnl;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDrawdown) maxDrawdown = dd;
    equityCurve.push({
      barIndex: t.entryBarIndex + t.barsHeld,
      equity,
    });
  }

  const lastIdx = Math.max(minLookback, finalBarIndex);
  if (equityCurve[equityCurve.length - 1]?.barIndex !== lastIdx) {
    equityCurve.push({ barIndex: lastIdx, equity });
  }

  let sampled = equityCurve;
  if (equityCurve.length > maxCurvePoints) {
    const step = Math.ceil(equityCurve.length / maxCurvePoints);
    sampled = [];
    for (let idx = 0; idx < equityCurve.length; idx += step) {
      sampled.push(equityCurve[idx]);
    }
  }

  return {
    totalPnl,
    winningTrades,
    losingTrades,
    winRate: trades.length > 0 ? (winningTrades / trades.length) * 100 : 0,
    totalTrades: trades.length,
    profitFactor:
      grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
    avgRR: trades.length > 0 ? rSum / trades.length : 0,
    maxDrawdown,
    maxDrawdownPercent: initialCapital > 0 ? (maxDrawdown / initialCapital) * 100 : 0,
    equityCurve: sampled,
  };
}
