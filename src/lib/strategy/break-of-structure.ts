import type { Bar, BreakOfStructure } from "@/types/strategy";

/**
 * Detect Break of Structure (BOS) in price action.
 *
 * BOS occurs when price breaks above a recent swing high (bullish)
 * or below a recent swing low (bearish).
 *
 * We use 5-bar pivot highs and lows as reference points.
 * A break signals a potential shift in market structure.
 */
export function detectBreakOfStructure(
  bars: Bar[],
  pivotStrength: number = 5,
  lookback: number = 50
): BreakOfStructure[] {
  const bosSignals: BreakOfStructure[] = [];

  if (bars.length < lookback) return bosSignals;

  const recentBars = bars.slice(-lookback);
  const pivotHighs = findPivotHighs(recentBars, pivotStrength);
  const pivotLows = findPivotLows(recentBars, pivotStrength);

  // Check for bullish BOS (price breaks above recent pivot high)
  for (let i = pivotStrength; i < recentBars.length; i++) {
    const bar = recentBars[i];

    for (const pivot of pivotHighs) {
      if (pivot.index < i - pivotStrength && bar.close > pivot.level) {
        // Confirm the break: price should close above the level
        const alreadyBroken = bosSignals.some(
          (b) =>
            b.type === "bullish" &&
            Math.abs(b.level - pivot.level) < 0.01
        );

        if (!alreadyBroken) {
          bosSignals.push({
            type: "bullish",
            level: pivot.level,
            timestamp: bar.timestamp,
            confirmed: true,
          });
        }
      }
    }

    for (const pivot of pivotLows) {
      if (pivot.index < i - pivotStrength && bar.close < pivot.level) {
        const alreadyBroken = bosSignals.some(
          (b) =>
            b.type === "bearish" &&
            Math.abs(b.level - pivot.level) < 0.01
        );

        if (!alreadyBroken) {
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

/**
 * Get the most recent BOS signal
 */
export function getLatestBOS(
  bosSignals: BreakOfStructure[]
): BreakOfStructure | null {
  if (bosSignals.length === 0) return null;
  return bosSignals[bosSignals.length - 1];
}

/**
 * Check if BOS aligns with a given trade direction
 */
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

function findPivotHighs(bars: Bar[], strength: number): PivotPoint[] {
  const pivots: PivotPoint[] = [];

  for (let i = strength; i < bars.length - strength; i++) {
    let isPivot = true;
    for (let j = 1; j <= strength; j++) {
      if (
        bars[i].high <= bars[i - j].high ||
        bars[i].high <= bars[i + j].high
      ) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) {
      pivots.push({ level: bars[i].high, index: i });
    }
  }

  return pivots;
}

function findPivotLows(bars: Bar[], strength: number): PivotPoint[] {
  const pivots: PivotPoint[] = [];

  for (let i = strength; i < bars.length - strength; i++) {
    let isPivot = true;
    for (let j = 1; j <= strength; j++) {
      if (
        bars[i].low >= bars[i - j].low ||
        bars[i].low >= bars[i + j].low
      ) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) {
      pivots.push({ level: bars[i].low, index: i });
    }
  }

  return pivots;
}
