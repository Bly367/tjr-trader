import type { Bar, BreakOfStructure } from "@/types/strategy";

export function detectBreakOfStructure(
  bars: Bar[],
  pivotStrength: number = 5,
  lookback: number = 50
): BreakOfStructure[] {
  const bosSignals: BreakOfStructure[] = [];

  if (bars.length < lookback) return bosSignals;

  const start = bars.length - lookback;
  const pivotHighs = findPivotHighs(bars, start, bars.length, pivotStrength);
  const pivotLows = findPivotLows(bars, start, bars.length, pivotStrength);
  const brokenBull = new Set<number>();
  const brokenBear = new Set<number>();

  for (let i = start + pivotStrength; i < bars.length; i++) {
    const bar = bars[i];
    const localIdx = i - start;

    for (let p = 0; p < pivotHighs.length; p++) {
      const pivot = pivotHighs[p];
      if (pivot.index < localIdx - pivotStrength && bar.close > pivot.level) {
        const key = Math.round(pivot.level * 100);
        if (!brokenBull.has(key)) {
          brokenBull.add(key);
          bosSignals.push({
            type: "bullish",
            level: pivot.level,
            timestamp: bar.timestamp,
            confirmed: true,
          });
        }
      }
    }

    for (let p = 0; p < pivotLows.length; p++) {
      const pivot = pivotLows[p];
      if (pivot.index < localIdx - pivotStrength && bar.close < pivot.level) {
        const key = Math.round(pivot.level * 100);
        if (!brokenBear.has(key)) {
          brokenBear.add(key);
          bosSignals.push({
            type: "bearish",
            level: pivot.level,
            timestamp: bar.timestamp,
            confirmed: true,
          });
        }
      }
    }
  }

  return bosSignals;
}

export function getLatestBOS(
  bosSignals: BreakOfStructure[]
): BreakOfStructure | null {
  if (bosSignals.length === 0) return null;
  return bosSignals[bosSignals.length - 1];
}

export function isBOSAligned(
  bosSignals: BreakOfStructure[],
  direction: "bullish" | "bearish"
): boolean {
  const latest = getLatestBOS(bosSignals);
  if (!latest) return false;
  return latest.type === direction && latest.confirmed;
}

interface PivotPoint {
  level: number;
  index: number;
}

function findPivotHighs(
  bars: Bar[],
  start: number,
  end: number,
  strength: number
): PivotPoint[] {
  const pivots: PivotPoint[] = [];
  const lo = start + strength;
  const hi = end - strength;
  for (let i = lo; i < hi; i++) {
    const level = bars[i].high;
    let isPivot = true;
    for (let j = 1; j <= strength; j++) {
      if (level <= bars[i - j].high || level <= bars[i + j].high) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) pivots.push({ level, index: i - start });
  }
  return pivots;
}

function findPivotLows(
  bars: Bar[],
  start: number,
  end: number,
  strength: number
): PivotPoint[] {
  const pivots: PivotPoint[] = [];
  const lo = start + strength;
  const hi = end - strength;
  for (let i = lo; i < hi; i++) {
    const level = bars[i].low;
    let isPivot = true;
    for (let j = 1; j <= strength; j++) {
      if (level >= bars[i - j].low || level >= bars[i + j].low) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) pivots.push({ level, index: i - start });
  }
  return pivots;
}
