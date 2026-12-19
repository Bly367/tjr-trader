import type { Bar, SupplyDemandZone } from "@/types/strategy";

export function identifySupplyDemandZones(
  bars: Bar[],
  minImpulseMultiplier: number = 2.0,
  lookback: number = 50
): SupplyDemandZone[] {
  const zones: SupplyDemandZone[] = [];

  if (bars.length < lookback) return zones;

  const recentBars = bars.slice(-lookback);
  const avgRange = calculateAverageRange(recentBars);

  for (let i = 2; i < recentBars.length - 1; i++) {
    const current = recentBars[i];
    const prev = recentBars[i - 1];
    const next = recentBars[i + 1];

    const currentRange = Math.abs(current.high - current.low);
    const nextRange = Math.abs(next.high - next.low);

    if (
      currentRange < avgRange * 0.8 &&
      nextRange > avgRange * minImpulseMultiplier &&
      next.close > next.open
    ) {
      const zone: SupplyDemandZone = {
        type: "demand",
        low: Math.min(current.low, prev.low),
        high: Math.max(current.high, prev.high),
        strength: calculateZoneStrength(nextRange, avgRange),
        timestamp: current.timestamp,
        touchCount: countZoneTouches(
          recentBars.slice(i + 1),
          Math.min(current.low, prev.low),
          Math.max(current.high, prev.high)
        ),
      };
      zones.push(zone);
    }

    if (
      currentRange < avgRange * 0.8 &&
      nextRange > avgRange * minImpulseMultiplier &&
      next.close < next.open
    ) {
      const zone: SupplyDemandZone = {
        type: "supply",
        low: Math.min(current.low, prev.low),
        high: Math.max(current.high, prev.high),
        strength: calculateZoneStrength(nextRange, avgRange),
        timestamp: current.timestamp,
        touchCount: countZoneTouches(
          recentBars.slice(i + 1),
          Math.min(current.low, prev.low),
          Math.max(current.high, prev.high)
        ),
      };
      zones.push(zone);
    }
  }

  return zones
    .filter((z) => z.touchCount <= 3)
    .sort((a, b) => b.strength - a.strength);
}

const NEAR_THRESHOLD = 0.005;

export function findNearestDemandZone(
  zones: SupplyDemandZone[],
  currentPrice: number
): SupplyDemandZone | null {
  const demandZones = zones.filter((z) => z.type === "demand");
  const inZone = demandZones.find((z) => currentPrice >= z.low && currentPrice <= z.high);
  if (inZone) return inZone;

  const belowAndNear = demandZones.filter(
    (z) => z.high < currentPrice && (currentPrice - z.high) / currentPrice < NEAR_THRESHOLD
  );
  if (belowAndNear.length > 0) {
    return belowAndNear.sort((a, b) => b.high - a.high)[0];
  }

  const below = demandZones.filter((z) => z.high < currentPrice).sort((a, b) => b.high - a.high);
  return below[0] || null;
}

export function findNearestSupplyZone(
  zones: SupplyDemandZone[],
  currentPrice: number
): SupplyDemandZone | null {
  const supplyZones = zones.filter((z) => z.type === "supply");
  const inZone = supplyZones.find((z) => currentPrice >= z.low && currentPrice <= z.high);
  if (inZone) return inZone;

  const aboveAndNear = supplyZones.filter(
    (z) => z.low > currentPrice && (z.low - currentPrice) / currentPrice < NEAR_THRESHOLD
  );
  if (aboveAndNear.length > 0) {
    return aboveAndNear.sort((a, b) => a.low - b.low)[0];
  }

  const above = supplyZones.filter((z) => z.low > currentPrice).sort((a, b) => a.low - b.low);
  return above[0] || null;
}

export function isPriceInZone(
  price: number,
  zone: SupplyDemandZone
): boolean {
  return price >= zone.low && price <= zone.high;
}

function calculateAverageRange(bars: Bar[]): number {
  const ranges = bars.map((b) => Math.abs(b.high - b.low));
  return ranges.reduce((sum, r) => sum + r, 0) / ranges.length;
}

function calculateZoneStrength(impulseRange: number, avgRange: number): number {
  const ratio = impulseRange / avgRange;
  return Math.min(Math.round(ratio * 25), 100);
}

function countZoneTouches(
  barsAfterZone: Bar[],
  zoneLow: number,
  zoneHigh: number
): number {
  let touches = 0;
  for (const bar of barsAfterZone) {
    if (bar.low <= zoneHigh && bar.high >= zoneLow) {
      touches++;
    }
  }
  return touches;
}
