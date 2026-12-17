import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { buildEquityCurve, tradePnl } from "../equity-math";

describe("equity / pnl (bug ccf243b)", () => {
  it("tradePnl is always finite", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("buy" as const, "sell" as const),
        fc.double({ min: 1, max: 1000, noNaN: true }),
        fc.double({ min: 1, max: 1000, noNaN: true }),
        fc.double({ min: 1, max: 1000, noNaN: true }),
        fc.double({ min: 0.01, max: 500, noNaN: true }),
        (side, entry, exit, stop, riskAmount) => {
          const pnl = tradePnl({ side, entry, exit, stop, riskAmount });
          expect(Number.isFinite(pnl)).toBe(true);
        }
      ),
      { numRuns: 300 }
    );
  });

  it("equity curve anchors + finite + sampled ≤ 300", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            pnl: fc.double({ min: -100, max: 100, noNaN: true }),
            barIndex: fc.integer({ min: 100, max: 5000 }),
          }),
          { maxLength: 80 }
        ),
        fc.integer({ min: 1000, max: 50_000 }),
        fc.integer({ min: 200, max: 10_000 }),
        (trades, initialCapital, barsLen) => {
          const minLookback = 100;
          const finalBarIndex = Math.max(minLookback, barsLen - 1);
          const curve = buildEquityCurve(
            trades,
            initialCapital,
            minLookback,
            finalBarIndex,
            300
          );
          expect(curve[0]).toEqual({
            barIndex: minLookback,
            equity: initialCapital,
          });
          expect(curve.length).toBeLessThanOrEqual(300);
          for (const p of curve) {
            expect(Number.isFinite(p.equity)).toBe(true);
          }
          expect(curve[curve.length - 1]?.barIndex).toBeDefined();
        }
      ),
      { numRuns: 80 }
    );
  });
});
