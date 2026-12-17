#!/usr/bin/env node
/**
 * Reproducible CPU benches for trading hot paths.
 * Usage: node scripts/timing/bench-hotpaths.mjs
 * Requires: npx tsx (or node with --import tsx) — we use vitest/vite-node via npx tsx.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { performance } from "node:perf_hooks";

const root = path.resolve(import.meta.dirname, "../..");

// Load TS modules through tsx register
await import("tsx/esm");

const { analyzeSymbol } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/aggregator.ts")).href
);
const { calculatePositionSize } = await import(
  pathToFileURL(path.join(root, "src/lib/trading/position-sizer.ts")).href
);
const { checkRiskGovernance } = await import(
  pathToFileURL(path.join(root, "src/lib/trading/risk-governance.ts")).href
);
const { getMarketRegime, calculateADX } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/regime-filter.ts")).href
);
const { identifySupplyDemandZones } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/supply-demand.ts")).href
);
const { identifyOrderBlocks } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/order-blocks.ts")).href
);
const { identifyFairValueGaps } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/fair-value-gaps.ts")).href
);
const { detectBreakOfStructure } = await import(
  pathToFileURL(path.join(root, "src/lib/strategy/break-of-structure.ts")).href
);

function makeBars(n, seed = 1) {
  const bars = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const wobble = Math.sin((i + seed) * 0.17) * 1.5 + ((i * 13) % 7) * 0.05;
    const open = price;
    const close = price + wobble * 0.1;
    const high = Math.max(open, close) + 0.3;
    const low = Math.min(open, close) - 0.3;
    bars.push({
      timestamp: new Date(Date.UTC(2024, 0, 2, 14, 30) + i * 5 * 60_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 10_000 + (i % 50) * 100,
    });
    price = close;
  }
  return bars;
}

function bench(name, fn, { warmup = 3, iters = 50 } = {}) {
  for (let i = 0; i < warmup; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) fn();
  const ms = performance.now() - t0;
  return { name, iters, totalMs: ms, perCallMs: ms / iters };
}

const bars800 = makeBars(800);
const bars100 = makeBars(100);
const hourly = makeBars(100, 2);
const bars15 = makeBars(100, 3);

const results = [];

results.push(
  bench("analyzeSymbol(800 bars)", () => {
    analyzeSymbol(bars800, hourly, bars800[bars800.length - 1].close, 3, bars15);
  }, { iters: 30 })
);

results.push(
  bench("analyzeSymbol(800, no details)", () => {
    analyzeSymbol(bars800, hourly, bars800[bars800.length - 1].close, 3, bars15, {
      includeDetails: false,
    });
  }, { iters: 50 })
);

results.push(
  bench("analyzeSymbol(100 bars)", () => {
    analyzeSymbol(bars100, hourly, bars100[bars100.length - 1].close, 3, bars15);
  }, { iters: 100 })
);

results.push(
  bench("getMarketRegime(800)", () => getMarketRegime(bars800), { iters: 50 })
);

results.push(
  bench("calculateADX(800)", () => calculateADX(bars800), { iters: 100 })
);

results.push(
  bench("identifySupplyDemandZones(800)", () => identifySupplyDemandZones(bars800), {
    iters: 200,
  })
);

results.push(
  bench("identifyOrderBlocks(800)", () => identifyOrderBlocks(bars800), { iters: 200 })
);

results.push(
  bench("identifyFairValueGaps(800)", () => identifyFairValueGaps(bars800), { iters: 200 })
);

results.push(
  bench("detectBreakOfStructure(800)", () => detectBreakOfStructure(bars800), { iters: 100 })
);

results.push(
  bench("calculatePositionSize", () =>
    calculatePositionSize({
      accountBalance: 10_000,
      buyingPower: 40_000,
      riskAmount: 50,
      entryPrice: 150,
      stopLoss: 148,
      side: "buy",
    }), { iters: 50_000 })
);

results.push(
  bench(
    "checkRiskGovernance",
    () =>
      checkRiskGovernance(
        {
          maxRiskPercentPerTrade: 1,
          maxTradesPerDay: 3,
          dailyLossStopPercent: 2.5,
          symbolCooldownMinutes: 60,
          sessionStart: "00:00",
          sessionEnd: "23:59",
        },
        {
          userId: "u",
          symbol: "AAPL",
          riskAmount: 10,
          accountBalance: 10_000,
          todayTradeCount: 0,
          todayRealizedPnl: 0,
          lastTradeBySymbol: null,
        }
      ),
    { iters: 5_000 }
  )
);

// Synthetic backtest-like loop (matches engine lookback + no details)
const bars2k = makeBars(2000);
results.push(
  bench(
    "backtest-like analyze loop (2000 bars, win=800)",
    () => {
      const minLookback = 100;
      const win = 800;
      for (let i = minLookback; i < bars2k.length; i++) {
        const start = Math.max(0, i - win + 1);
        const slice = bars2k.slice(start, i + 1);
        analyzeSymbol(slice, hourly, bars2k[i].close, 3, bars15);
      }
    },
    { warmup: 0, iters: 1 }
  )
);

results.push(
  bench(
    "backtest-like analyze loop (2000 bars, win=120, no details)",
    () => {
      const minLookback = 100;
      const win = 120;
      for (let i = minLookback; i < bars2k.length; i++) {
        const start = Math.max(0, i - win + 1);
        const slice = bars2k.slice(start, i + 1);
        analyzeSymbol(slice, hourly, bars2k[i].close, 3, bars15, {
          includeDetails: false,
        });
      }
    },
    { warmup: 0, iters: 1 }
  )
);

const out = {
  timestamp: new Date().toISOString(),
  results: results.map((r) => ({
    ...r,
    totalMs: Number(r.totalMs.toFixed(3)),
    perCallMs: Number(r.perCallMs.toFixed(6)),
  })),
};

console.log(JSON.stringify(out, null, 2));
