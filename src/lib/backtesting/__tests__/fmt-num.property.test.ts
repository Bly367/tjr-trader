import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { equityDotsUseAbsoluteHex, fmtNum } from "../format";

describe("fmtNum property (bug 01ed350)", () => {
  it("never throws and always returns a string", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(null),
          fc.constant(undefined),
          fc.constant(NaN),
          fc.constant(Infinity),
          fc.constant(-Infinity),
          fc.double(),
          fc.string(),
          fc.integer()
        ),
        fc.integer({ min: 0, max: 6 }),
        (value, digits) => {
          const out = fmtNum(value, digits);
          expect(typeof out).toBe("string");
          expect(out.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("maps non-finite/nullish to 0.00", () => {
    for (const v of [null, undefined, NaN, Infinity, -Infinity, "nope"]) {
      expect(fmtNum(v)).toBe("0.00");
    }
  });
});

describe("equity dots (bug 9ec62c2)", () => {
  it("always uses absolute hex fills with activeDot.r > dot.r", () => {
    expect(equityDotsUseAbsoluteHex()).toBe(true);
  });
});
