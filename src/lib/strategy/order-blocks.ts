import type { Bar, OrderBlock } from "@/types/strategy";
import { calculateATR, getAverageVolume } from "@/lib/alpaca/market-data";

/**
 * Identify order blocks from price action.
 *
 * Order blocks are high-volume, low-range candles that indicate
 * institutional accumulation (bullish OB) or distribution (bearish OB).
 *
 * Criteria:
 * - Volume > 1.5x average volume
 * - Range < 0.5x ATR (tight candle body)
 * - Followed by a strong directional move
 */
export function identifyOrderBlocks(
  bars: Bar[],
  volumeMultiplier: number = 1.3,
  rangeMultiplier: number = 0.6,
  lookback: number = 50
): OrderBlock[] {
  const orderBlocks: OrderBlock[] = [];

  if (bars.length < lookback) return orderBlocks;

  const recentBars = bars.slice(-lookback);
  const atr = calculateATR(recentBars);
  const avgVolume = getAverageVolume(recentBars);

  if (atr === 0 || avgVolume === 0) return orderBlocks;

  for (let i = 1; i < recentBars.length - 2; i++) {
    const bar = recentBars[i];
    const nextBar = recentBars[i + 1];
    const barRange = bar.high - bar.low;

    const isHighVolume = bar.volume > avgVolume * volumeMultiplier;
    const isLowRange = barRange < atr * rangeMultiplier;

    if (!isHighVolume || !isLowRange) continue;

    const nextMove = nextBar.close - nextBar.open;
    const nextRange = nextBar.high - nextBar.low;

    // Bullish order block: tight candle followed by strong bullish move
    if (nextMove > 0 && nextRange > atr * 1.0) {
      orderBlocks.push({
        type: "bullish",
        high: bar.high,
        low: bar.low,
        volume: bar.volume,
        timestamp: bar.timestamp,
      });
    }

    // Bearish order block: tight candle followed by strong bearish move
    if (nextMove < 0 && nextRange > atr * 1.0) {
      orderBlocks.push({
        type: "bearish",
        high: bar.high,
        low: bar.low,
        volume: bar.volume,
        timestamp: bar.timestamp,
      });
    }
  }

  return orderBlocks;
}

const OB_NEAR_THRESHOLD = 0.003; // 0.3% of price

/**
 * Find the nearest bullish order block: price at OB or OB just below (within 0.3%).
 */
export function findNearestBullishOB(
  orderBlocks: OrderBlock[],
  currentPrice: number
): OrderBlock | null {
  const bullishOBs = orderBlocks.filter((ob) => ob.type === "bullish");
  const atOB = bullishOBs.find(
    (ob) => currentPrice >= ob.low - (ob.high - ob.low) * 0.1 && currentPrice <= ob.high + (ob.high - ob.low) * 0.1
  );
  if (atOB) return atOB;

  const belowAndNear = bullishOBs.filter(
    (ob) => ob.high < currentPrice && (currentPrice - ob.high) / currentPrice < OB_NEAR_THRESHOLD
  );
  if (belowAndNear.length > 0) {
    return belowAndNear.sort((a, b) => b.high - a.high)[0];
  }

  const below = bullishOBs.filter((ob) => ob.high < currentPrice).sort((a, b) => b.high - a.high);
  return below[0] || null;
}

/**
 * Find the nearest bearish order block: price at OB or OB just above (within 0.3%).
 */
export function findNearestBearishOB(
  orderBlocks: OrderBlock[],
  currentPrice: number
): OrderBlock | null {
  const bearishOBs = orderBlocks.filter((ob) => ob.type === "bearish");
  const atOB = bearishOBs.find(
    (ob) => currentPrice >= ob.low - (ob.high - ob.low) * 0.1 && currentPrice <= ob.high + (ob.high - ob.low) * 0.1
  );
  if (atOB) return atOB;

  const aboveAndNear = bearishOBs.filter(
    (ob) => ob.low > currentPrice && (ob.low - currentPrice) / currentPrice < OB_NEAR_THRESHOLD
  );
  if (aboveAndNear.length > 0) {
    return aboveAndNear.sort((a, b) => a.low - b.low)[0];
  }

  const above = bearishOBs.filter((ob) => ob.low > currentPrice).sort((a, b) => a.low - b.low);
  return above[0] || null;
}

/**
 * Check if price is at or within an order block
 */
export function isPriceAtOrderBlock(
  price: number,
  orderBlock: OrderBlock,
  tolerance: number = 0.003
): boolean {
  const range = orderBlock.high - orderBlock.low;
  const buffer = Math.max(range * tolerance, (price * 0.002)); // at least 0.2% of price
  return price >= orderBlock.low - buffer && price <= orderBlock.high + buffer;
}
