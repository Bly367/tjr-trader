import type { Bar, FairValueGap } from "@/types/strategy";

/**
 * Identify Fair Value Gaps (FVGs) from price action.
 *
 * A Fair Value Gap is a 3-candle pattern where the middle candle's body
 * creates an imbalance -- a gap between candle 1 and candle 3.
 *
 * Bullish FVG: Candle 1 high < Candle 3 low (gap up)
 * Bearish FVG: Candle 1 low > Candle 3 high (gap down)
 *
 * FVGs act as magnets -- price tends to return to fill them.
 */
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

    // Bullish FVG: gap between candle 1 high and candle 3 low
    if (candle1.high < candle3.low) {
      const fvg: FairValueGap = {
        type: "bullish",
        low: candle1.high,
        high: candle3.low,
        midpoint: (candle1.high + candle3.low) / 2,
        filled: false,
        timestamp: candle2.timestamp,
      };

      // Check if subsequent bars have filled the gap
      fvg.filled = checkIfFilled(recentBars.slice(i + 3), fvg);
      fvgs.push(fvg);
    }

    // Bearish FVG: gap between candle 1 low and candle 3 high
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

/**
 * Get unfilled FVGs that could act as entry zones
 */
export function getUnfilledFVGs(fvgs: FairValueGap[]): FairValueGap[] {
  return fvgs.filter((fvg) => !fvg.filled);
}

/**
 * Find the nearest unfilled bullish FVG below the current price
 */
export function findNearestBullishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  const unfilled = getUnfilledFVGs(fvgs)
    .filter((fvg) => fvg.type === "bullish" && fvg.high < currentPrice)
    .sort((a, b) => b.high - a.high);

  return unfilled[0] || null;
}

/**
 * Find the nearest unfilled bearish FVG above the current price
 */
export function findNearestBearishFVG(
  fvgs: FairValueGap[],
  currentPrice: number
): FairValueGap | null {
  const unfilled = getUnfilledFVGs(fvgs)
    .filter((fvg) => fvg.type === "bearish" && fvg.low > currentPrice)
    .sort((a, b) => a.low - b.low);

  return unfilled[0] || null;
}

/**
 * Check if price is within a Fair Value Gap
 */
export function isPriceInFVG(price: number, fvg: FairValueGap): boolean {
  return price >= fvg.low && price <= fvg.high;
}

function checkIfFilled(subsequentBars: Bar[], fvg: FairValueGap): boolean {
  for (const bar of subsequentBars) {
    if (fvg.type === "bullish") {
      // Bullish FVG filled when price drops through the gap
      if (bar.low <= fvg.low) return true;
    } else {
      // Bearish FVG filled when price rallies through the gap
      if (bar.high >= fvg.high) return true;
    }
  }
  return false;
}
