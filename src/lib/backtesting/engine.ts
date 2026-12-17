/**
 * Backtesting Engine
 *
 * Replays historical bars through the TJR strategy, simulates entries/exits,
 * and computes performance metrics.
 */

import { getBars } from "@/lib/alpaca/market-data";
import { analyzeSymbol } from "@/lib/strategy/aggregator";
import { getMarketRegime } from "@/lib/strategy/regime-filter";
import type { Bar } from "@/types/strategy";

export interface BacktestConfig {
  symbol: string;
  startDate: string;
  endDate: string;
  riskAmount: number;
  rrRatio?: number;
  initialCapital?: number;
  apiKey?: string;
  secretKey?: string;
}

export interface SimulatedTrade {
  symbol: string;
  side: "buy" | "sell";
  entryBarIndex: number;
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  exitReason: "stop" | "target" | "breakeven" | "trail";
  pnl: number;
  rMultiple: number;
  barsHeld: number;
}

export interface BacktestResult {
  trades: SimulatedTrade[];
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  totalPnl: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  profitFactor: number;
  avgRR: number;
  equityCurve: { barIndex: number; equity: number }[];
  barsLoaded5m: number;
  barsLoaded15m: number;
}

function downSampleToHourly(bars: Bar[]): Bar[] {
  if (bars.length === 0) return [];
  const hourly: Bar[] = [];
  const byHour = new Map<string, Bar[]>();

  for (const bar of bars) {
    const ts = new Date(bar.timestamp);
    const key = `${ts.getUTCFullYear()}-${ts.getUTCMonth()}-${ts.getUTCDate()}-${ts.getUTCHours()}`;
    if (!byHour.has(key)) byHour.set(key, []);
    byHour.get(key)!.push(bar);
  }

  for (const [, group] of Array.from(byHour.entries()).sort()) {
    const first = group[0];
    const last = group[group.length - 1];
    hourly.push({
      timestamp: first.timestamp,
      open: first.open,
      high: Math.max(...group.map((b) => b.high)),
      low: Math.min(...group.map((b) => b.low)),
      close: last.close,
      volume: group.reduce((s, b) => s + b.volume, 0),
    });
  }

  return hourly.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function simulateExit(
  bars: Bar[],
  startIndex: number,
  side: "buy" | "sell",
  entry: number,
  stopLoss: number,
  takeProfit: number
): { exitIndex: number; exitPrice: number; reason: SimulatedTrade["exitReason"] } {
  for (let i = startIndex + 1; i < bars.length; i++) {
    const bar = bars[i];
    if (side === "buy") {
      if (bar.low <= stopLoss) {
        return { exitIndex: i, exitPrice: stopLoss, reason: "stop" };
      }
      if (bar.high >= takeProfit) {
        return { exitIndex: i, exitPrice: takeProfit, reason: "target" };
      }
    } else {
      if (bar.high >= stopLoss) {
        return { exitIndex: i, exitPrice: stopLoss, reason: "stop" };
      }
      if (bar.low <= takeProfit) {
        return { exitIndex: i, exitPrice: takeProfit, reason: "target" };
      }
    }
  }
  const lastBar = bars[bars.length - 1];
  return {
    exitIndex: bars.length - 1,
    exitPrice: lastBar.close,
    reason: "stop",
  };
}

export async function runBacktest(config: BacktestConfig): Promise<BacktestResult> {
  const {
    symbol,
    startDate,
    endDate,
    riskAmount,
    rrRatio = 3,
    initialCapital = 10000,
    apiKey,
    secretKey,
  } = config;

  const [bars5m, bars15m] = await Promise.all([
    getBars(symbol, "5Min", startDate, endDate, 0, apiKey, secretKey),
    getBars(symbol, "15Min", startDate, endDate, 0, apiKey, secretKey),
  ]);

  if (bars5m.length < 100) {
    return {
      trades: [],
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      totalPnl: 0,
      maxDrawdown: 0,
      maxDrawdownPercent: 0,
      profitFactor: 0,
      avgRR: 0,
      equityCurve: [],
      barsLoaded5m: bars5m.length,
      barsLoaded15m: bars15m.length,
    };
  }

  const hourlyBars = downSampleToHourly(bars5m);
  const bars5mTs = bars5m.map((b) => new Date(b.timestamp).getTime());
  const bars15mTs = bars15m.map((b) => new Date(b.timestamp).getTime());
  const hourlyTs = hourlyBars.map((b) => new Date(b.timestamp).getTime());
  const trades: SimulatedTrade[] = [];
  let inPosition = false;
  let positionSide: "buy" | "sell" | null = null;
  let positionEntry = 0;
  let positionSL = 0;
  let positionTP = 0;
  let positionSignal: ReturnType<typeof analyzeSymbol>["signal"] | null = null;
  let positionBarIndex = 0;

  const minLookback = 100;
  // Detectors use ≤50-bar lookbacks; regime uses ≤60. Keep a small cushion.
  const intradayLookback = 120;
  const fifteenLookback = 120;
  const hourlyLookback = 120;
  let fifteenIdx = -1;
  let hourlyIdx = -1;

  for (let i = minLookback; i < bars5m.length; i++) {
    if (inPosition && positionSignal) {
      const exit = simulateExit(
        bars5m,
        positionBarIndex,
        positionSide!,
        positionEntry,
        positionSL,
        positionTP
      );

      const denom =
        positionSide === "buy"
          ? positionEntry - positionSL
          : positionSL - positionEntry;
      const pnlRaw =
        Math.abs(denom) > 0.000001
          ? (positionSide === "buy"
              ? (exit.exitPrice - positionEntry) * (riskAmount / denom)
              : (positionEntry - exit.exitPrice) * (riskAmount / denom))
          : 0;
      const pnl = Number.isFinite(pnlRaw) ? pnlRaw : 0;

      const riskPerShare = Math.abs(positionEntry - positionSL);
      const rMult =
        riskPerShare > 0.0001
          ? (positionSide === "buy"
              ? (exit.exitPrice - positionEntry) / riskPerShare
              : (positionEntry - exit.exitPrice) / riskPerShare)
          : 0;

      trades.push({
        symbol,
        side: positionSide!,
        entryBarIndex: positionBarIndex,
        entryTime: bars5m[positionBarIndex]?.timestamp ?? "",
        entryPrice: positionEntry,
        exitTime: bars5m[exit.exitIndex]?.timestamp ?? "",
        exitPrice: exit.exitPrice,
        stopLoss: positionSL,
        takeProfit: positionTP,
        exitReason: exit.reason,
        pnl,
        rMultiple: rMult,
        barsHeld: exit.exitIndex - positionBarIndex,
      });

      inPosition = false;
      positionSignal = null;
      i = exit.exitIndex;
      continue;
    }

    const currentTs = bars5mTs[i];
    while (hourlyIdx + 1 < hourlyTs.length && hourlyTs[hourlyIdx + 1] <= currentTs) {
      hourlyIdx++;
    }
    while (fifteenIdx + 1 < bars15mTs.length && bars15mTs[fifteenIdx + 1] <= currentTs) {
      fifteenIdx++;
    }

    const intradayStart = Math.max(0, i - intradayLookback + 1);
    const intradaySlice = bars5m.slice(intradayStart, i + 1);
    // Reject volatile bars before allocating hourly/15m slices.
    if (getMarketRegime(intradaySlice).regime === "volatile") {
      continue;
    }

    const hourlySlice =
      hourlyIdx >= 0
        ? hourlyBars.slice(Math.max(0, hourlyIdx - hourlyLookback + 1), hourlyIdx + 1)
        : [];
    const fifteenMinSlice =
      fifteenIdx >= 0
        ? bars15m.slice(Math.max(0, fifteenIdx - fifteenLookback + 1), fifteenIdx + 1)
        : [];

    const currentPrice = bars5m[i].close;
    const analysis = analyzeSymbol(
      intradaySlice,
      hourlySlice.length >= 20 ? hourlySlice : intradaySlice,
      currentPrice,
      rrRatio,
      fifteenMinSlice.length >= 20 ? fifteenMinSlice : undefined,
      { includeDetails: false }
    );

    if (analysis.tradeable && analysis.signal && !inPosition) {
      inPosition = true;
      positionSide = analysis.signal.side;
      positionEntry = analysis.signal.entry_price;
      positionSL = analysis.signal.stop_loss;
      positionTP = analysis.signal.take_profit;
      positionSignal = analysis.signal;
      positionBarIndex = i;
    }
  }

  const totalPnl = trades.reduce((s, t) => s + t.pnl, 0);
  const winningTrades = trades.filter((t) => t.pnl > 0).length;
  const losingTrades = trades.filter((t) => t.pnl <= 0).length;
  const grossProfit = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
  const avgRR =
    trades.length > 0
      ? trades.reduce((s, t) => s + t.rMultiple, 0) / trades.length
      : 0;

  let equity = initialCapital;
  let peak = initialCapital;
  let maxDrawdown = 0;
  const equityCurve: { barIndex: number; equity: number }[] = [
    { barIndex: minLookback, equity: initialCapital },
  ];

  for (const t of trades) {
    const tradePnl = Number.isFinite(t.pnl) ? t.pnl : 0;
    equity += tradePnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    equityCurve.push({
      barIndex: t.entryBarIndex + t.barsHeld,
      equity,
    });
  }

  const finalBarIndex = Math.max(minLookback, bars5m.length - 1);
  if (equityCurve[equityCurve.length - 1]?.barIndex !== finalBarIndex) {
    equityCurve.push({ barIndex: finalBarIndex, equity });
  }

  const maxCurvePoints = 300;
  const equityCurveSampled =
    equityCurve.length <= maxCurvePoints
      ? equityCurve
      : equityCurve.filter((_, idx) => idx % Math.ceil(equityCurve.length / maxCurvePoints) === 0);

  return {
    trades,
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    winRate: trades.length > 0 ? (winningTrades / trades.length) * 100 : 0,
    totalPnl,
    maxDrawdown,
    maxDrawdownPercent: initialCapital > 0 ? (maxDrawdown / initialCapital) * 100 : 0,
    profitFactor,
    avgRR,
    equityCurve: equityCurveSampled,
    barsLoaded5m: bars5m.length,
    barsLoaded15m: bars15m.length,
  };
}
