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

export type MarketRegime = "trending" | "ranging" | "volatile";

export interface RegimeResult {
  regime: MarketRegime;
  adx: number;
  atrPercentile: number;
}

/** Bars needed for stable ADX(period) + ATR percentile(lookback). */
export const REGIME_WINDOW_BARS = 60;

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
    let sum = 0;
    for (let i = 0; i < len; i++) sum += arr[i];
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

  const dx: number[] = [];
  for (let i = 0; i < atr.length; i++) {
    const plusDI = atr[i] > 0 ? (100 * plusDMSmooth[i]) / atr[i] : 0;
    const minusDI = atr[i] > 0 ? (100 * minusDMSmooth[i]) / atr[i] : 0;
    const sum = plusDI + minusDI;
    const diff = Math.abs(plusDI - minusDI);
    dx.push(sum > 0 ? (100 * diff) / sum : 0);
  }

  if (dx.length < 2) return 0;

  let adx = 0;
  for (let i = 0; i < period; i++) adx += dx[i];
  adx /= period;
  for (let i = period; i < dx.length; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
  }

  return Math.round(adx * 10) / 10;
}

/**
 * ATR percentile (0-100) of the latest ATR vs the last `lookback` ATR samples.
 * O(lookback * atrPeriod) — not O(bars.length).
 */
function getATRPercentile(bars: Bar[], lookback: number = 20): number {
  const atrPeriod = 14;
  if (bars.length < lookback + atrPeriod + 1) return 50;

  const atrs: number[] = [];
  // Rolling Wilder ATR over the window ending at each of the last `lookback` bars.
  const startIdx = bars.length - lookback; // first end-index of the percentile window
  // Seed ATR at startIdx using the prior `atrPeriod` true ranges.
  let atr = 0;
  for (let i = startIdx - atrPeriod + 1; i <= startIdx; i++) {
    atr += getTrueRange(bars[i], bars[i - 1].close);
  }
  atr /= atrPeriod;
  atrs.push(atr);

  for (let i = startIdx + 1; i < bars.length; i++) {
    const tr = getTrueRange(bars[i], bars[i - 1].close);
    atr = (atr * (atrPeriod - 1) + tr) / atrPeriod;
    atrs.push(atr);
  }

  const current = atrs[atrs.length - 1];
  let rank = 0;
  for (const v of atrs) if (v <= current) rank++;
  return (rank / atrs.length) * 100;
}

/**
 * Determine market regime from bar data.
 * Only the trailing REGIME_WINDOW_BARS are used (ADX/ATR are local).
 */
export function getMarketRegime(bars: Bar[], period: number = 14): RegimeResult {
  const window =
    bars.length > REGIME_WINDOW_BARS ? bars.slice(-REGIME_WINDOW_BARS) : bars;
  const adx = calculateADX(window, period);
  const atrPercentile = getATRPercentile(window);

  if (atrPercentile >= 90) {
    return { regime: "volatile", adx, atrPercentile };
  }

  if (adx >= 20) {
    return { regime: "trending", adx, atrPercentile };
  }

  return { regime: "ranging", adx, atrPercentile };
}
