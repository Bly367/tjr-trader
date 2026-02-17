/**
 * Market Regime Filter
 *
 * Uses ADX (Average Directional Index) to measure trend strength.
 * - ADX > 25: Trending (trade normally)
 * - ADX 20-25: Weak trend (require higher confluence)
 * - ADX < 20: Ranging/choppy (skip)
 * - ATR in top 90th percentile: Volatile (skip - news/earnings)
 */

import type { Bar } from "@/types/strategy";
import { calculateATR } from "@/lib/alpaca/market-data";

export type MarketRegime = "trending" | "ranging" | "volatile";

export interface RegimeResult {
  regime: MarketRegime;
  adx: number;
  atrPercentile: number;
}

function getTrueRange(bar: Bar, prevClose: number): number {
  return Math.max(
    bar.high - bar.low,
    Math.abs(bar.high - prevClose),
    Math.abs(bar.low - prevClose)
  );
}

function getPlusDM(bar: Bar, prev: Bar): number {
  const upMove = bar.high - prev.high;
  const downMove = prev.low - bar.low;
  if (upMove > downMove && upMove > 0) return upMove;
  return 0;
}

function getMinusDM(bar: Bar, prev: Bar): number {
  const upMove = bar.high - prev.high;
  const downMove = prev.low - bar.low;
  if (downMove > upMove && downMove > 0) return downMove;
  return 0;
}

/**
 * Calculate ADX (Average Directional Index).
 * Standard period is 14.
 */
export function calculateADX(bars: Bar[], period: number = 14): number {
  if (bars.length < period + 2) return 0;

  const tr: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];

  for (let i = 1; i < bars.length; i++) {
    tr.push(getTrueRange(bars[i], bars[i - 1].close));
    plusDM.push(getPlusDM(bars[i], bars[i - 1]));
    minusDM.push(getMinusDM(bars[i], bars[i - 1]));
  }

  const smooth = (arr: number[], len: number): number[] => {
    const out: number[] = [];
    let sum = arr.slice(0, len).reduce((s, v) => s + v, 0);
    out.push(sum);
    for (let i = len; i < arr.length; i++) {
      sum = sum - sum / len + arr[i];
      out.push(sum);
    }
    return out;
  };

  const atr = smooth(tr, period);
  const plusDMSmooth = smooth(plusDM, period);
  const minusDMSmooth = smooth(minusDM, period);

  const plusDI: number[] = [];
  const minusDI: number[] = [];
  for (let i = 0; i < atr.length; i++) {
    plusDI.push(atr[i] > 0 ? (100 * plusDMSmooth[i]) / atr[i] : 0);
    minusDI.push(atr[i] > 0 ? (100 * minusDMSmooth[i]) / atr[i] : 0);
  }

  const dx: number[] = [];
  for (let i = 0; i < plusDI.length; i++) {
    const sum = plusDI[i] + minusDI[i];
    const diff = Math.abs(plusDI[i] - minusDI[i]);
    dx.push(sum > 0 ? (100 * diff) / sum : 0);
  }

  if (dx.length < 2) return 0;

  let adx = dx.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < dx.length; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
  }

  return Math.round(adx * 10) / 10;
}

/**
 * Get ATR percentile (0-100) relative to last lookback bars.
 */
function getATRPercentile(bars: Bar[], lookback: number = 20): number {
  if (bars.length < lookback + 15) return 50;

  const atrPeriod = 14;
  const atrs: number[] = [];
  for (let i = lookback; i < bars.length; i++) {
    const slice = bars.slice(i - atrPeriod - 1, i + 1);
    atrs.push(calculateATR(slice, atrPeriod));
  }

  if (atrs.length === 0) return 50;
  const current = atrs[atrs.length - 1];
  const sorted = [...atrs].sort((a, b) => a - b);
  const rank = sorted.filter((v) => v <= current).length;
  return (rank / sorted.length) * 100;
}

/**
 * Determine market regime from bar data.
 */
export function getMarketRegime(bars: Bar[], period: number = 14): RegimeResult {
  const adx = calculateADX(bars, period);
  const atrPercentile = getATRPercentile(bars);

  if (atrPercentile >= 90) {
    return {
      regime: "volatile",
      adx,
      atrPercentile,
    };
  }

  if (adx >= 25) {
    return {
      regime: "trending",
      adx,
      atrPercentile,
    };
  }

  if (adx >= 20) {
    return {
      regime: "trending",
      adx,
      atrPercentile,
    };
  }

  return {
    regime: "ranging",
    adx,
    atrPercentile,
  };
}
