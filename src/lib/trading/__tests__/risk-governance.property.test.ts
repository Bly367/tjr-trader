import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { checkRiskGovernance } from "../risk-governance";

const open = { sessionStart: "00:00", sessionEnd: "23:59" };

describe("risk governance properties", () => {
  it("max trades: count >= max ⇒ blocked", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), fc.integer({ min: 0, max: 20 }), (max, count) => {
        const r = checkRiskGovernance(
          {
            maxRiskPercentPerTrade: 1,
            maxTradesPerDay: max,
            dailyLossStopPercent: 5,
            symbolCooldownMinutes: 60,
            ...open,
          },
          {
            userId: "u",
            symbol: "AAPL",
            riskAmount: 10,
            accountBalance: 10_000,
            todayTradeCount: count,
            todayRealizedPnl: 0,
            lastTradeBySymbol: null,
          }
        );
        if (count >= max) {
          expect(r.allowed).toBe(false);
          expect(r.reason).toBe("max_trades");
        }
      }),
      { numRuns: 100 }
    );
  });

  it("risk percent: risk/balance*100 > max ⇒ blocked", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1000, max: 100_000, noNaN: true }),
        fc.double({ min: 0.1, max: 5, noNaN: true }),
        fc.double({ min: 1, max: 10_000, noNaN: true }),
        (balance, maxPct, riskAmount) => {
          const r = checkRiskGovernance(
            {
              maxRiskPercentPerTrade: maxPct,
              maxTradesPerDay: 10,
              dailyLossStopPercent: 50,
              symbolCooldownMinutes: 0,
              ...open,
            },
            {
              userId: "u",
              symbol: "AAPL",
              riskAmount,
              accountBalance: balance,
              todayTradeCount: 0,
              todayRealizedPnl: 0,
              lastTradeBySymbol: null,
            }
          );
          const pct = (riskAmount / balance) * 100;
          if (pct > maxPct) {
            expect(r.allowed).toBe(false);
            expect(r.reason).toBe("risk_percent");
          }
        }
      ),
      { numRuns: 150 }
    );
  });
});
