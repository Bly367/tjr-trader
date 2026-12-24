import type { Bar, SupplyDemandZone } from "@/types/strategy";

export function identifySupplyDemandZones(
  bars: Bar[],
  minImpulseMultiplier: number = 2.0,
  lookback: number = 50
): SupplyDemandZone[] {
  const zones: SupplyDemandZone[] = [];

  if (bars.length < lookback) return zones;

  const start = bars.length - lookback;
  const end = bars.length;
  let rangeSum = 0;
  for (let i = start; i < end; i++) {
    rangeSum += bars[i].high - bars[i].low;
  }
  const avgRange = rangeSum / lookback;
  if (avgRange <= 0) return zones;

  for (let i = start + 2; i < end - 1; i++) {
    const current = bars[i];
    const prev = bars[i - 1];
    const next = bars[i + 1];

    const currentRange = current.high - current.low;
    const nextRange = next.high - next.low;
    const absCurrent = currentRange < 0 ? -currentRange : currentRange;
    const absNext = nextRange < 0 ? -nextRange : nextRange;

    if (
      absCurrent < avgRange * 0.8 &&
      absNext > avgRange * minImpulseMultiplier &&
      next.close > next.open
    ) {
      const low = prev.low < current.low ? prev.low : current.low;
      const high = prev.high > current.high ? prev.high : current.high;
      const touchCount = countZoneTouches(bars, i + 1, end, low, high);
      zones.push({
        type: "demand",
        low,
        high,
        strength: calculateZoneStrength(absNext, avgRange),
        timestamp: current.timestamp,
        touchCount,
      });
    }

    if (
      absCurrent < avgRange * 0.8 &&
      absNext > avgRange * minImpulseMultiplier &&
      next.close < next.open
    ) {
      const low = prev.low < current.low ? prev.low : current.low;
      const high = prev.high > current.high ? prev.high : current.high;
      const touchCount = countZoneTouches(bars, i + 1, end, low, high);
      zones.push({
        type: "supply",
        low,
        high,
        strength: calculateZoneStrength(absNext, avgRange),
        timestamp: current.timestamp,
        touchCount,
      });
    }
  }

  let write = 0;
  for (let i = 0; i < zones.length; i++) {
    if (zones[i].touchCount <= 3) zones[write++] = zones[i];
  }
  zones.length = write;
  zones.sort((a, b) => b.strength - a.strength);
  return zones;
}

const NEAR_THRESHOLD = 0.005;

export function findNearestDemandZone(
  zones: SupplyDemandZone[],
  currentPrice: number
): SupplyDemandZone | null {
  let inZone: SupplyDemandZone | null = null;
  let bestNear: SupplyDemandZone | null = null;
  let bestBelow: SupplyDemandZone | null = null;

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z.type !== "demand") continue;
    if (currentPrice >= z.low && currentPrice <= z.high) {
      inZone = z;
      break;
    }
    if (z.high < currentPrice) {
      const dist = (currentPrice - z.high) / currentPrice;
      if (dist < NEAR_THRESHOLD) {
        if (!bestNear || z.high > bestNear.high) bestNear = z;
      }
      if (!bestBelow || z.high > bestBelow.high) bestBelow = z;
    }
  }

  if (inZone) return inZone;
  if (bestNear) return bestNear;
  return bestBelow;
}

export function findNearestSupplyZone(
  zones: SupplyDemandZone[],
  currentPrice: number
): SupplyDemandZone | null {
  let inZone: SupplyDemandZone | null = null;
  let bestNear: SupplyDemandZone | null = null;
  let bestAbove: SupplyDemandZone | null = null;

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    if (z.type !== "supply") continue;
    if (currentPrice >= z.low && currentPrice <= z.high) {
      inZone = z;
      break;
    }
    if (z.low > currentPrice) {
      const dist = (z.low - currentPrice) / currentPrice;
      if (dist < NEAR_THRESHOLD) {
        if (!bestNear || z.low < bestNear.low) bestNear = z;
      }
      if (!bestAbove || z.low < bestAbove.low) bestAbove = z;
    }
  }

  if (inZone) return inZone;
  if (bestNear) return bestNear;
  return bestAbove;
}

export function isPriceInZone(price: number, zone: SupplyDemandZone): boolean {
  return price >= zone.low && price <= zone.high;
}

function calculateZoneStrength(impulseRange: number, avgRange: number): number {
  const ratio = impulseRange / avgRange;
  return Math.min(Math.round(ratio * 25), 100);
}

function countZoneTouches(
  bars: Bar[],
  from: number,
  to: number,
  zoneLow: number,
  zoneHigh: number
): number {
  let touches = 0;
  for (let i = from; i < to; i++) {
    const bar = bars[i];
    if (bar.low <= zoneHigh && bar.high >= zoneLow) touches++;
  }
  return touches;
}
