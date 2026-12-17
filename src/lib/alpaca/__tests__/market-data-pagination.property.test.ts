import { describe, it, expect, vi, afterEach } from "vitest";
import * as fc from "fast-check";
import { getBars } from "../market-data";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getBars pagination (bug 21bf4bf)", () => {
  it("concatenates pages in order; honors positive limit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: -1, max: 20 }),
        async (pageSizes, limit) => {
          const pages = pageSizes.map((n, pageIdx) => {
            const bars = Array.from({ length: n }, (_, i) => ({
              t: new Date(Date.UTC(2024, 0, 1, 0, pageIdx * 10 + i)).toISOString(),
              o: 1,
              h: 2,
              l: 0.5,
              c: 1.5,
              v: 100,
            }));
            return bars;
          });
          let call = 0;
          vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
              const bars = pages[call] ?? [];
              const next = call < pages.length - 1 ? `tok-${call}` : null;
              call++;
              return {
                ok: true,
                json: async () => ({ bars, next_page_token: next }),
                text: async () => "",
              };
            })
          );

          const result = await getBars(
            "AAPL",
            "5Min",
            "2024-01-01",
            "2024-02-01",
            limit,
            "k",
            "s"
          );
          const total = pages.reduce((s, p) => s + p.length, 0);
          if (limit <= 0) {
            expect(result.length).toBe(total);
          } else {
            expect(result.length).toBe(Math.min(limit, total));
          }
          // order preserved: timestamps non-decreasing
          for (let i = 1; i < result.length; i++) {
            expect(result[i].timestamp >= result[i - 1].timestamp).toBe(true);
          }
        }
      ),
      { numRuns: 40 }
    );
  });
});
