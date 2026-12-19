import type { Bar, FairValueGap } from "@/types/strategy";

export function identifyFairValueGaps(
  bars: Bar[],
  lookback: number = 50
): FairValueGap[] {
  const fvgs: FairValueGap[] = [];

  if (bars.length < 3) return fvgs;

  const recentBars = bars.slice(-lookback);

  for (let i = 0; i < recentBars.length - 2; i++) {
    const candle1 = recentBars[i];
    const candle2 = recentBars[i + 1];
    const candle3 = recentBars[i + 2];

    if (candle1.high < candle3.low) {
      const fvg: FairValueGap = {
        type: "bullish",
        low: candle1.high,
        high: candle3.low,
        midpoint: (candle1.high + candle3.low) / 2,
        filled: false,
        timestamp: candle2.timestamp,
      };

      fvg.filled = checkIfFilled(recentBars.slice(i + 3), fvg);
      fvgs.push(fvg);
    }

    if (candle1.low > candle3.high) {
      const fvg: FairValueGap = {
        type: "bearish",
        high: candle1.low,
        low: candle3.high,
        midpoint: (candle1.low + candle3.high) / 2,
        filled: false,
        timestamp: candle2.timestamp,
      };

      fvg.filled = checkIfFilled(recentBars.slice(i + 3), fvg);
      fvgs.push(fvg);
    }
  }

  return fvgs;
}

export function getUnfilledFVGs(fvgs: FairValueGap[]): FairValueGap[] {
  return fvgs.filter((fvg) => !fvg.filled);
}

export function findNearestBullishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  const unfilled = getUnfilledFVGs(fvgs)
    .filter((fvg) => fvg.type === "bullish" && fvg.high < currentPrice)
    .sort((a, b) => b.high - a.high);

  return unfilled[0] || null;
}

export function findNearestBearishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  const unfilled = getUnfilledFVGs(fvgs)
    .filter((fvg) => fvg.type === "bearish" && fvg.low > currentPrice)
    .sort((a, b) => a.low - b.low);

  return unfilled[0] || null;
}

export function isPriceInFVG(price: number, fvg: FairValueGap): boolean {
  return price >= fvg.low && price <= fvg.high;
}

function checkIfFilled(subsequentBars: Bar[], fvg: FairValueGap): boolean {
  for (const bar of subsequentBars) {
    if (fvg.type === "bullish") {

      if (bar.low <= fvg.low) return true;
    } else {

      if (bar.high >= fvg.high) return true;
    }
  }
  return false;
}
