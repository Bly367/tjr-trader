import type { Bar, DailyBias } from "@/types/strategy";
import { calculateEMA } from "@/lib/alpaca/market-data";

/**
 * Determine daily bias using 1-hour chart and moving averages.
 *
 * TJR methodology: use the 1-hour MA to filter trade direction.
 * - Price above 1H 20 EMA = bullish bias -> only take longs
 * - Price below 1H 20 EMA = bearish bias -> only take shorts
 * - Price near the MA = neutral -> skip trading
 */
export function determineDailyBias(
  hourlyBars: Bar[],
  emaPeriod: number = 20,
  neutralThresholdPercent: number = 0.15
): DailyBias {
  if (hourlyBars.length < emaPeriod + 1) {
    return {
      direction: "neutral",
      ma_value: 0,
      current_price: hourlyBars.length > 0 ? hourlyBars[hourlyBars.length - 1].close : 0,
      strength: 0,
    };
  }

  const ema = calculateEMA(hourlyBars, emaPeriod);
  const currentEMA = ema[ema.length - 1];
  const currentPrice = hourlyBars[hourlyBars.length - 1].close;

  const distancePercent =
    ((currentPrice - currentEMA) / currentEMA) * 100;

  let direction: "bullish" | "bearish" | "neutral";
  if (distancePercent > neutralThresholdPercent) {
    direction = "bullish";
  } else if (distancePercent < -neutralThresholdPercent) {
    direction = "bearish";
  } else {
    direction = "neutral";
  }

  // Strength: how far from the MA (capped at 100)
  const strength = Math.min(
    Math.round(Math.abs(distancePercent) * 20),
    100
  );

  return {
    direction,
    ma_value: currentEMA,
    current_price: currentPrice,
    strength,
  };
}

/**
 * Check if daily bias confirms the trade direction
 */

/**
 * Get a human-readable description of the daily bias
 */
