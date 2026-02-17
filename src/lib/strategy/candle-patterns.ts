/**
 * Candle Confirmation Patterns
 *
 * Detects price action confirmation at key levels before entering:
 * - Rejection wicks (hammer/shooting star): wick >= 2x body at zone boundary
 * - Engulfing candles: bullish engulfing at demand, bearish engulfing at supply
 * - Pin bars: small body, long wick into zone, close outside zone
 */

import type { Bar } from "@/types/strategy";

export type CandlePattern =
  | "rejection_wick_bullish"   // Hammer at demand
  | "rejection_wick_bearish"   // Shooting star at supply
  | "engulfing_bullish"        // Bullish engulfing at demand
  | "engulfing_bearish"        // Bearish engulfing at supply
  | "pin_bar_bullish"          // Pin bar at demand
  | "pin_bar_bearish";         // Pin bar at supply

export interface CandleConfirmationResult {
  confirmed: boolean;
  pattern: CandlePattern | null;
  score: number; // 0 or 10
  description: string;
}

function getBodySize(bar: Bar): number {
  return Math.abs(bar.close - bar.open);
}

function getRange(bar: Bar): number {
  return bar.high - bar.low;
}

function getUpperWick(bar: Bar): number {
  return bar.high - Math.max(bar.open, bar.close);
}

function getLowerWick(bar: Bar): number {
  return Math.min(bar.open, bar.close) - bar.low;
}

function isBullish(bar: Bar): boolean {
  return bar.close > bar.open;
}

function isBearish(bar: Bar): boolean {
  return bar.close < bar.open;
}

/**
 * Rejection wick: wick >= 2x body.
 * Hammer (bullish): long lower wick, small body at top
 * Shooting star (bearish): long upper wick, small body at bottom
 */
function hasRejectionWick(bar: Bar, direction: "bullish" | "bearish"): boolean {
  const body = getBodySize(bar);
  const range = getRange(bar);
  if (range < 0.0001) return false; // Doji, skip

  const lowerWick = getLowerWick(bar);
  const upperWick = getUpperWick(bar);

  if (direction === "bullish") {
    return lowerWick >= 2 * body && lowerWick > upperWick;
  } else {
    return upperWick >= 2 * body && upperWick > lowerWick;
  }
}

/**
 * Engulfing: current candle body engulfs previous candle body.
 * Bullish engulfing: current green bar opens below prev red bar's close and closes above prev open
 * Bearish engulfing: current red bar opens above prev green bar's close and closes below prev open
 */
function hasEngulfing(prev: Bar, curr: Bar, direction: "bullish" | "bearish"): boolean {
  const prevBodyLow = Math.min(prev.open, prev.close);
  const prevBodyHigh = Math.max(prev.open, prev.close);
  const currBodyLow = Math.min(curr.open, curr.close);
  const currBodyHigh = Math.max(curr.open, curr.close);

  if (direction === "bullish") {
    return isBullish(curr) && isBearish(prev) &&
      curr.open <= prev.close && curr.close > prev.open &&
      currBodyLow < prevBodyLow && currBodyHigh > prevBodyHigh;
  } else {
    return isBearish(curr) && isBullish(prev) &&
      curr.open >= prev.close && curr.close < prev.open &&
      currBodyHigh > prevBodyHigh && currBodyLow < prevBodyLow;
  }
}

/**
 * Pin bar: body is small (<= 20% of range), one wick is long (>= 60% of range).
 * For bullish: long lower wick
 * For bearish: long upper wick
 */
function hasPinBar(bar: Bar, direction: "bullish" | "bearish"): boolean {
  const body = getBodySize(bar);
  const range = getRange(bar);
  if (range < 0.0001) return false;

  const lowerWick = getLowerWick(bar);
  const upperWick = getUpperWick(bar);

  if (direction === "bullish") {
    return body <= 0.2 * range && lowerWick >= 0.6 * range && lowerWick > upperWick;
  } else {
    return body <= 0.2 * range && upperWick >= 0.6 * range && upperWick > lowerWick;
  }
}

/**
 * Check if price (bar close) is at or near the zone.
 * Zone defined by zoneLow and zoneHigh. Candle close should be within zone or within tolerance.
 */
function isAtZoneBoundary(
  bar: Bar,
  zoneHigh: number,
  zoneLow: number,
  _direction: "bullish" | "bearish",
  tolerancePercent: number = 0.005
): boolean {
  const zoneRange = zoneHigh - zoneLow || 0.01;
  const tolerance = zoneRange * tolerancePercent;
  const close = bar.close;
  return close >= zoneLow - tolerance && close <= zoneHigh + tolerance;
}

/**
 * Main entry: Detect candle confirmation at a key level.
 * Uses the last 3 bars to check for patterns.
 */
export function detectCandleConfirmation(
  bars: Bar[],
  zoneHigh: number,
  zoneLow: number,
  side: "buy" | "sell"
): CandleConfirmationResult {
  const direction = side === "buy" ? "bullish" : "bearish";
  const lookback = Math.min(3, bars.length - 1);
  if (lookback < 1) {
    return {
      confirmed: false,
      pattern: null,
      score: 0,
      description: "Insufficient bars for candle confirmation",
    };
  }

  const lastBar = bars[bars.length - 1];
  const prevBar = bars[bars.length - 2];

  if (!isAtZoneBoundary(lastBar, zoneHigh, zoneLow, direction)) {
    return {
      confirmed: false,
      pattern: null,
      score: 0,
      description: "Last candle not at zone boundary",
    };
  }

  let pattern: CandlePattern | null = null;

  if (direction === "bullish") {
    if (hasRejectionWick(lastBar, "bullish")) {
      pattern = "rejection_wick_bullish";
    } else if (hasEngulfing(prevBar, lastBar, "bullish")) {
      pattern = "engulfing_bullish";
    } else if (hasPinBar(lastBar, "bullish")) {
      pattern = "pin_bar_bullish";
    }
  } else {
    if (hasRejectionWick(lastBar, "bearish")) {
      pattern = "rejection_wick_bearish";
    } else if (hasEngulfing(prevBar, lastBar, "bearish")) {
      pattern = "engulfing_bearish";
    } else if (hasPinBar(lastBar, "bearish")) {
      pattern = "pin_bar_bearish";
    }
  }

  if (pattern) {
    const labels: Record<CandlePattern, string> = {
      rejection_wick_bullish: "Hammer (rejection wick) at demand",
      rejection_wick_bearish: "Shooting star (rejection wick) at supply",
      engulfing_bullish: "Bullish engulfing at demand",
      engulfing_bearish: "Bearish engulfing at supply",
      pin_bar_bullish: "Bullish pin bar at demand",
      pin_bar_bearish: "Bearish pin bar at supply",
    };
    return {
      confirmed: true,
      pattern,
      score: 10,
      description: labels[pattern],
    };
  }

  return {
    confirmed: false,
    pattern: null,
    score: 0,
    description: `No candle confirmation at zone ($${zoneLow.toFixed(2)} - $${zoneHigh.toFixed(2)})`,
  };
}
