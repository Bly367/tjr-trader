import { getBars } from "@/lib/alpaca/market-data";
import { analyzeSymbol } from "@/lib/strategy/aggregator";
import type { Bar } from "@/types/strategy";
import { aggregateEquityStats } from "./equity-stats";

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

export interface BacktestBarsConfig {
  symbol: string;
  riskAmount: number;
  rrRatio?: number;
  initialCapital?: number;
}

function downSampleToHourly(bars: Bar[]): Bar[] {
  if (bars.length === 0) return [];

  type Agg = {
    timestamp: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    key: number;
  };

  const order: number[] = [];
  const map = new Map<number, Agg>();

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const ms = Date.parse(bar.timestamp);
    const key = Math.floor(ms / 3_600_000);
    let agg = map.get(key);
    if (!agg) {
      agg = {
        timestamp: bar.timestamp,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        key,
      };
      map.set(key, agg);
      order.push(key);
    } else {
      if (bar.high > agg.high) agg.high = bar.high;
      if (bar.low < agg.low) agg.low = bar.low;
      agg.close = bar.close;
      agg.volume += bar.volume;
    }
  }

  order.sort((a, b) => a - b);
  const hourly: Bar[] = new Array(order.length);
  for (let i = 0; i < order.length; i++) {
    const agg = map.get(order[i])!;
    hourly[i] = {
      timestamp: agg.timestamp,
      open: agg.open,
      high: agg.high,
      low: agg.low,
      close: agg.close,
      volume: agg.volume,
    };
  }
  return hourly;
}

function simulateExit(
  bars: Bar[],
  startIndex: number,
  side: "buy" | "sell",
  stopLoss: number,
  takeProfit: number
): { exitIndex: number; exitPrice: number; reason: SimulatedTrade["exitReason"] } {
  if (side === "buy") {
    for (let i = startIndex + 1; i < bars.length; i++) {
      const bar = bars[i];
      if (bar.low <= stopLoss) {
        return { exitIndex: i, exitPrice: stopLoss, reason: "stop" };
      }
      if (bar.high >= takeProfit) {
        return { exitIndex: i, exitPrice: takeProfit, reason: "target" };
      }
    }
  } else {
    for (let i = startIndex + 1; i < bars.length; i++) {
      const bar = bars[i];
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

function emptyResult(bars5mLen: number, bars15mLen: number): BacktestResult {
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
    barsLoaded5m: bars5mLen,
    barsLoaded15m: bars15mLen,
  };
}

export function runBacktestOnBars(
  bars5m: Bar[],
  bars15m: Bar[],
  config: BacktestBarsConfig
): BacktestResult {
  const {
    symbol,
    riskAmount,
    rrRatio = 3,
    initialCapital = 10000,
  } = config;

  if (bars5m.length < 100) {
    return emptyResult(bars5m.length, bars15m.length);
  }

  const hourlyBars = downSampleToHourly(bars5m);
  const bars5mTs = new Float64Array(bars5m.length);
  for (let i = 0; i < bars5m.length; i++) bars5mTs[i] = Date.parse(bars5m[i].timestamp);
  const bars15mTs = new Float64Array(bars15m.length);
  for (let i = 0; i < bars15m.length; i++) bars15mTs[i] = Date.parse(bars15m[i].timestamp);
  const hourlyTs = new Float64Array(hourlyBars.length);
  for (let i = 0; i < hourlyBars.length; i++) hourlyTs[i] = Date.parse(hourlyBars[i].timestamp);

  const trades: SimulatedTrade[] = [];
  let inPosition = false;
  let positionSide: "buy" | "sell" | null = null;
  let positionEntry = 0;
  let positionSL = 0;
  let positionTP = 0;
  let positionSignal: ReturnType<typeof analyzeSymbol>["signal"] | null = null;
  let positionBarIndex = 0;

  const minLookback = 100;
  const intradayLookback = 800;
  const fifteenLookback = 300;
  const hourlyLookback = 300;
  let fifteenIdx = -1;
  let hourlyIdx = -1;

  for (let i = minLookback; i < bars5m.length; i++) {
    if (inPosition && positionSignal) {
      const exit = simulateExit(
        bars5m,
        positionBarIndex,
        positionSide!,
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
      fifteenMinSlice.length >= 20 ? fifteenMinSlice : undefined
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

  const stats = aggregateEquityStats(
    trades,
    initialCapital,
    minLookback,
    Math.max(minLookback, bars5m.length - 1)
  );

  return {
    trades,
    totalTrades: stats.totalTrades,
    winningTrades: stats.winningTrades,
    losingTrades: stats.losingTrades,
    winRate: stats.winRate,
    totalPnl: stats.totalPnl,
    maxDrawdown: stats.maxDrawdown,
    maxDrawdownPercent: stats.maxDrawdownPercent,
    profitFactor: stats.profitFactor,
    avgRR: stats.avgRR,
    equityCurve: stats.equityCurve,
    barsLoaded5m: bars5m.length,
    barsLoaded15m: bars15m.length,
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

  return runBacktestOnBars(bars5m, bars15m, {
    symbol,
    riskAmount,
    rrRatio,
    initialCapital,
  });
}
