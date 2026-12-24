import type { Bar } from "@/types/strategy";

export type MarketRegime = "trending" | "ranging" | "volatile";

export interface RegimeResult {
  regime: MarketRegime;
  adx: number;
  atrPercentile: number;
}

function getTrueRange(bar: Bar, prevClose: number): number {
  const hl = bar.high - bar.low;
  const hc = bar.high - prevClose;
  const lc = prevClose - bar.low;
  const absHc = hc < 0 ? -hc : hc;
  const absLc = lc < 0 ? -lc : lc;
  return hl > absHc ? (hl > absLc ? hl : absLc) : absHc > absLc ? absHc : absLc;
}

export function calculateADX(bars: Bar[], period: number = 14): number {
  if (bars.length < period + 2) return 0;

  const n = bars.length - 1;
  const tr = new Float64Array(n);
  const plusDM = new Float64Array(n);
  const minusDM = new Float64Array(n);

  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i];
    const prev = bars[i - 1];
    const idx = i - 1;
    tr[idx] = getTrueRange(bar, prev.close);
    const upMove = bar.high - prev.high;
    const downMove = prev.low - bar.low;
    plusDM[idx] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[idx] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let atr = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 0; i < period; i++) {
    atr += tr[i];
    plusSmooth += plusDM[i];
    minusSmooth += minusDM[i];
  }

  const dxLen = n - period + 1;
  if (dxLen < 2) return 0;

  const dx = new Float64Array(dxLen);
  for (let i = period - 1; i < n; i++) {
    if (i >= period) {
      atr = atr - atr / period + tr[i];
      plusSmooth = plusSmooth - plusSmooth / period + plusDM[i];
      minusSmooth = minusSmooth - minusSmooth / period + minusDM[i];
    }
    const plusDI = atr > 0 ? (100 * plusSmooth) / atr : 0;
    const minusDI = atr > 0 ? (100 * minusSmooth) / atr : 0;
    const sum = plusDI + minusDI;
    const diff = plusDI > minusDI ? plusDI - minusDI : minusDI - plusDI;
    dx[i - (period - 1)] = sum > 0 ? (100 * diff) / sum : 0;
  }

  if (dx.length < period) return 0;

  let adx = 0;
  for (let i = 0; i < period; i++) adx += dx[i];
  adx /= period;
  for (let i = period; i < dx.length; i++) {
    adx = (adx * (period - 1) + dx[i]) / period;
  }

  return Math.round(adx * 10) / 10;
}

function atrOnRollingSlice(bars: Bar[], endIdx: number, period: number): number {
  const start = endIdx - period - 1;
  if (start < 0) return 0;
  let atr = 0;
  for (let i = start + 1; i <= start + period; i++) {
    atr += getTrueRange(bars[i], bars[i - 1].close);
  }
  atr /= period;
  atr =
    (atr * (period - 1) + getTrueRange(bars[endIdx], bars[endIdx - 1].close)) /
    period;
  return atr;
}

function getATRPercentile(bars: Bar[], lookback: number = 20): number {
  const atrPeriod = 14;
  if (bars.length < lookback + 15) return 50;

  const atrs = new Float64Array(bars.length - lookback);
  let n = 0;
  for (let i = lookback; i < bars.length; i++) {
    atrs[n++] = atrOnRollingSlice(bars, i, atrPeriod);
  }
  if (n === 0) return 50;

  const current = atrs[n - 1];
  let rank = 0;
  for (let i = 0; i < n; i++) {
    if (atrs[i] <= current) rank++;
  }
  return (rank / n) * 100;
}

export function getMarketRegime(bars: Bar[], period: number = 14): RegimeResult {
  const adx = calculateADX(bars, period);
  const atrPercentile = getATRPercentile(bars);

  if (atrPercentile >= 90) {
    return { regime: "volatile", adx, atrPercentile };
  }

  if (adx >= 20) {
    return { regime: "trending", adx, atrPercentile };
  }

  return { regime: "ranging", adx, atrPercentile };
}
