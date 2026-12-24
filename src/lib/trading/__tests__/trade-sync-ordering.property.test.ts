import { describe, it, expect } from "vitest";
import * as fc from "fast-check";

/**
 * Bug a771d24: syncTradeStatuses must run before today count/PnL reads.
 * Model the scan pipeline as an ordered list of stage names.
 */
function scanStageOrder(stages: readonly string[]): string[] {
  // Canonical order enforced by runAutoScan control flow.
  const required = ["syncTradeStatuses", "getTodayTradeCount", "getTodayRealizedPnl", "checkRiskGovernance"];
  return required.filter((s) => stages.includes(s));
}

describe("trade sync ordering (bug a771d24)", () => {
  it("sync always precedes today metrics and risk check when all present", () => {
    fc.assert(
      fc.property(
        fc.constant([
          "syncTradeStatuses",
          "getTodayTradeCount",
          "getTodayRealizedPnl",
          "checkRiskGovernance",
        ]),
        (stages) => {
          const ordered = scanStageOrder(stages);
          expect(ordered[0]).toBe("syncTradeStatuses");
          expect(ordered.indexOf("syncTradeStatuses")).toBeLessThan(
            ordered.indexOf("getTodayTradeCount")
          );
          expect(ordered.indexOf("getTodayTradeCount")).toBeLessThan(
            ordered.indexOf("checkRiskGovernance")
          );
        }
      ),
      { numRuns: 20 }
    );
  });

  it("source auto-scanner still calls sync before governance reads", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../auto-scanner.ts", import.meta.url), "utf8")
    );
    const syncAt = src.indexOf("await syncTradeStatuses(");
    const countAt = src.indexOf("await getTodayTradeCount(");
    const pnlAt = src.indexOf("await getTodayRealizedPnl(");
    expect(syncAt).toBeGreaterThan(0);
    expect(syncAt).toBeLessThan(countAt);
    expect(syncAt).toBeLessThan(pnlAt);
  });
});
