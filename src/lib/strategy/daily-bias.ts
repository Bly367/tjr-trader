import type { Bar, DailyBias } from "@/types/strategy";
import { calculateEMA } from "@/lib/alpaca/market-data";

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

  const distancePercent = ((currentPrice - currentEMA) / currentEMA) * 100;

  let direction: "bullish" | "bearish" | "neutral";
  if (distancePercent > neutralThresholdPercent) {
    direction = "bullish";
  } else if (distancePercent < -neutralThresholdPercent) {
    direction = "bearish";
  } else {
    direction = "neutral";
  }

  const strength = Math.min(Math.round(Math.abs(distancePercent) * 20), 100);

  return {
    direction,
    ma_value: currentEMA,
    current_price: currentPrice,
    strength,
  };
}
