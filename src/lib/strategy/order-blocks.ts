import type { Bar, OrderBlock } from "@/types/strategy";
import { calculateATR, getAverageVolume } from "@/lib/alpaca/market-data";

export function identifyOrderBlocks(
  bars: Bar[],
  volumeMultiplier: number = 1.3,
  rangeMultiplier: number = 0.6,
  lookback: number = 50
): OrderBlock[] {
  const orderBlocks: OrderBlock[] = [];

  if (bars.length < lookback) return orderBlocks;

  const start = bars.length - lookback;
  const atr = calculateATR(bars);
  const avgVolume = getAverageVolume(bars);

  if (atr === 0 || avgVolume === 0) return orderBlocks;

  const volThresh = avgVolume * volumeMultiplier;
  const rangeThresh = atr * rangeMultiplier;
  const impulseThresh = atr * 1.0;

  for (let i = start + 1; i < bars.length - 2; i++) {
    const bar = bars[i];
    const nextBar = bars[i + 1];
    const barRange = bar.high - bar.low;

    if (bar.volume <= volThresh || barRange >= rangeThresh) continue;

    const nextMove = nextBar.close - nextBar.open;
    const nextRange = nextBar.high - nextBar.low;

    if (nextMove > 0 && nextRange > impulseThresh) {
      orderBlocks.push({
        type: "bullish",
        high: bar.high,
        low: bar.low,
        volume: bar.volume,
        timestamp: bar.timestamp,
      });
    }

    if (nextMove < 0 && nextRange > impulseThresh) {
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

const OB_NEAR_THRESHOLD = 0.003;

export function findNearestBullishOB(
  orderBlocks: OrderBlock[],
  currentPrice: number
): OrderBlock | null {
  let atOB: OrderBlock | null = null;
  let bestNear: OrderBlock | null = null;
  let bestBelow: OrderBlock | null = null;

  for (let i = 0; i < orderBlocks.length; i++) {
    const ob = orderBlocks[i];
    if (ob.type !== "bullish") continue;
    const pad = (ob.high - ob.low) * 0.1;
    if (currentPrice >= ob.low - pad && currentPrice <= ob.high + pad) {
      atOB = ob;
      break;
    }
    if (ob.high < currentPrice) {
      const dist = (currentPrice - ob.high) / currentPrice;
      if (dist < OB_NEAR_THRESHOLD) {
        if (!bestNear || ob.high > bestNear.high) bestNear = ob;
      }
      if (!bestBelow || ob.high > bestBelow.high) bestBelow = ob;
    }
  }

  if (atOB) return atOB;
  if (bestNear) return bestNear;
  return bestBelow;
}

export function findNearestBearishOB(
  orderBlocks: OrderBlock[],
  currentPrice: number
): OrderBlock | null {
  let atOB: OrderBlock | null = null;
  let bestNear: OrderBlock | null = null;
  let bestAbove: OrderBlock | null = null;

  for (let i = 0; i < orderBlocks.length; i++) {
    const ob = orderBlocks[i];
    if (ob.type !== "bearish") continue;
    const pad = (ob.high - ob.low) * 0.1;
    if (currentPrice >= ob.low - pad && currentPrice <= ob.high + pad) {
      atOB = ob;
      break;
    }
    if (ob.low > currentPrice) {
      const dist = (ob.low - currentPrice) / currentPrice;
      if (dist < OB_NEAR_THRESHOLD) {
        if (!bestNear || ob.low < bestNear.low) bestNear = ob;
      }
      if (!bestAbove || ob.low < bestAbove.low) bestAbove = ob;
    }
  }

  if (atOB) return atOB;
  if (bestNear) return bestNear;
  return bestAbove;
}

export function isPriceAtOrderBlock(
  price: number,
  orderBlock: OrderBlock,
  tolerance: number = 0.003
): boolean {
  const range = orderBlock.high - orderBlock.low;
  const buffer = Math.max(range * tolerance, price * 0.002);
  return price >= orderBlock.low - buffer && price <= orderBlock.high + buffer;
}
