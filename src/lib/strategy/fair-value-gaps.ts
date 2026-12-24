import type { Bar, FairValueGap } from "@/types/strategy";

export function identifyFairValueGaps(
  bars: Bar[],
  lookback: number = 50
): FairValueGap[] {
  const fvgs: FairValueGap[] = [];

  if (bars.length < 3) return fvgs;

  const start = bars.length > lookback ? bars.length - lookback : 0;
  const end = bars.length;

  for (let i = start; i < end - 2; i++) {
    const candle1 = bars[i];
    const candle2 = bars[i + 1];
    const candle3 = bars[i + 2];

    if (candle1.high < candle3.low) {
      const fvg: FairValueGap = {
        type: "bullish",
        low: candle1.high,
        high: candle3.low,
        midpoint: (candle1.high + candle3.low) / 2,
        filled: checkIfFilled(bars, i + 3, end, "bullish", candle1.high),
        timestamp: candle2.timestamp,
      };
      fvgs.push(fvg);
    }

    if (candle1.low > candle3.high) {
      const fvg: FairValueGap = {
        type: "bearish",
        high: candle1.low,
        low: candle3.high,
        midpoint: (candle1.low + candle3.high) / 2,
        filled: checkIfFilled(bars, i + 3, end, "bearish", candle1.low),
        timestamp: candle2.timestamp,
      };
      fvgs.push(fvg);
    }
  }

  return fvgs;
}

export function findNearestBullishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  let best: FairValueGap | null = null;
  for (let i = 0; i < fvgs.length; i++) {
    const fvg = fvgs[i];
    if (fvg.filled || fvg.type !== "bullish" || fvg.high >= currentPrice) continue;
    if (!best || fvg.high > best.high) best = fvg;
  }
  return best;
}

export function findNearestBearishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  let best: FairValueGap | null = null;
  for (let i = 0; i < fvgs.length; i++) {
    const fvg = fvgs[i];
    if (fvg.filled || fvg.type !== "bearish" || fvg.low <= currentPrice) continue;
    if (!best || fvg.low < best.low) best = fvg;
  }
  return best;
}

function checkIfFilled(
  bars: Bar[],
  from: number,
  to: number,
  type: "bullish" | "bearish",
  level: number
): boolean {
  if (type === "bullish") {
    for (let i = from; i < to; i++) {
      if (bars[i].low <= level) return true;
    }
  } else {
    for (let i = from; i < to; i++) {
      if (bars[i].high >= level) return true;
    }
  }
  return false;
}
