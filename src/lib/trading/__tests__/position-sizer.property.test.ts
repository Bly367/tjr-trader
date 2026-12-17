import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { calculatePositionSize } from "../position-sizer";

describe("position sizer invariants", () => {
  it("valid buys: qty*riskPerShare ≈ risk (within rounding), cost ≤ buyingPower", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1000, max: 1_000_000, noNaN: true }),
        fc.double({ min: 1000, max: 2_000_000, noNaN: true }),
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.double({ min: 10, max: 500, noNaN: true }),
        fc.double({ min: 0.05, max: 20, noNaN: true }),
        (accountBalance, buyingPower, riskAmount, entryPrice, stopDist) => {
          const stopLoss = entryPrice - stopDist;
          const r = calculatePositionSize({
            accountBalance,
            buyingPower,
            riskAmount,
            entryPrice,
            stopLoss,
            side: "buy",
          });
          if (!r.isValid) return;
          expect(r.quantity).toBeGreaterThan(0);
          expect(r.totalCost).toBeLessThanOrEqual(buyingPower + 1e-6);
          expect(r.riskPerShare).toBeGreaterThan(0);
          expect(Math.abs(r.riskAmount - r.quantity * r.riskPerShare)).toBeLessThan(1e-6);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("invalid stop on buy (stop >= entry) → invalid", () => {
    const r = calculatePositionSize({
      accountBalance: 10_000,
      buyingPower: 40_000,
      riskAmount: 50,
      entryPrice: 100,
      stopLoss: 100,
      side: "buy",
    });
    expect(r.isValid).toBe(false);
  });
});
