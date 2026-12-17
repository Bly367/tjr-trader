import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  assertDecisionsCoverSymbols,
  decisionForFailedAnalysis,
} from "../scan-decisions";

describe("scan decisions (bug 2bde526)", () => {
  it("every scanned symbol gets exactly one non-empty reason", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), {
          minLength: 1,
          maxLength: 8,
        }),
        (symbols) => {
          const decisions = symbols.map((symbol) =>
            decisionForFailedAnalysis(symbol, undefined, false)
          );
          expect(assertDecisionsCoverSymbols(symbols, decisions)).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });

  it("empty reasoning still yields a decision (no silent drop)", () => {
    const d = decisionForFailedAnalysis("AAPL", undefined, false);
    expect(d.reason.length).toBeGreaterThan(0);
    expect(d.action).toBe("blocked_risk");
  });
});
