import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Bar } from "../src/types/strategy";
import { analyzeSymbol } from "../src/lib/strategy/aggregator";
import { getMarketRegime, calculateADX } from "../src/lib/strategy/regime-filter";
import { identifySupplyDemandZones } from "../src/lib/strategy/supply-demand";
import { identifyOrderBlocks } from "../src/lib/strategy/order-blocks";
import { identifyFairValueGaps } from "../src/lib/strategy/fair-value-gaps";
import { detectBreakOfStructure } from "../src/lib/strategy/break-of-structure";
import { determineDailyBias } from "../src/lib/strategy/daily-bias";
import { detectCandleConfirmation } from "../src/lib/strategy/candle-patterns";
import { calculateATR, calculateEMA } from "../src/lib/alpaca/market-data";
import {
  getCurrentEt,
  getCurrentEtFromMs,
  isMarketHours,
  isBarComplete,
  getCompletedBars,
  normalizeHhmm,
  getSessionContext,
  ALPACA_BAR_SETTLEMENT_BUFFER_S,
} from "../src/lib/trading/market-session";
import {
  getCurrentCompletedBoundary,
  getCurrentCompletedBoundaryMs,
  getMissedBoundaries,
  isBoundaryStale,
  isBoundaryStaleMs,
  boundaryAgeMinutes,
  boundaryAgeMinutesMs,
} from "../src/lib/trading/scheduler-boundaries";
import { buildLedgerQueryIndex, queryLedgerIndexed } from "../src/lib/trading/ledger-query";
import { runBacktestOnBars } from "../src/lib/backtesting/engine";
import { aggregateEquityStats } from "../src/lib/backtesting/equity-stats";

type Phase = "before" | "after";

interface SampleStats {
  medianMs: number;
  p95Ms: number;
  meanMs: number;
  n: number;
}

interface BenchRow {
  path: string;
  input: string;
  iterations: number;
  stats: SampleStats;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarize(samplesMs: number[]): SampleStats {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const mean = samplesMs.reduce((s, v) => s + v, 0) / Math.max(samplesMs.length, 1);
  return {
    medianMs: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    meanMs: mean,
    n: samplesMs.length,
  };
}

function nowMs(): number {
  return performance.now();
}

function makeBars(count: number, startMs: number, stepMs: number, seed = 1): Bar[] {
  const bars: Bar[] = [];
  let price = 100 + (seed % 17);
  for (let i = 0; i < count; i++) {
    const drift = Math.sin((i + seed) / 17) * 0.4 + Math.cos((i + seed) / 29) * 0.25;
    const open = price;
    const close = Math.max(1, open + drift);
    const high = Math.max(open, close) + 0.15 + ((i + seed) % 5) * 0.05;
    const low = Math.min(open, close) - 0.15 - ((i + seed) % 3) * 0.04;
    bars.push({
      timestamp: new Date(startMs + i * stepMs).toISOString(),
      open,
      high,
      low,
      close,
      volume: 1000 + ((i * 37 + seed * 11) % 5000),
    });
    price = close;
  }
  return bars;
}

function timeFn(fn: () => void, rounds: number, warmup = 2): SampleStats {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const t0 = nowMs();
    fn();
    samples.push(nowMs() - t0);
  }
  return summarize(samples);
}

function timeTool(cmd: string, args: string[], rounds: number): SampleStats {
  const samples: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const t0 = nowMs();
    const res = spawnSync(cmd, args, {
      cwd: resolve(process.cwd()),
      encoding: "utf8",
      env: process.env,
    });
    samples.push(nowMs() - t0);
    if (res.status !== 0) {
      throw new Error(`${cmd} ${args.join(" ")} failed: ${res.stderr || res.stdout}`);
    }
  }
  return summarize(samples);
}

function buildLedger(n: number) {
  const rows = [];
  const base = Date.UTC(2024, 0, 2, 14, 30, 0);
  for (let i = 0; i < n; i++) {
    rows.push({
      id: i,
      boundary_ts: new Date(base + i * 5 * 60_000).toISOString(),
      status: i % 7 === 0 ? "error" : i % 5 === 0 ? "skipped_stale" : "completed",
      scanned: (i * 3) % 20,
      executed: i % 4 === 0 ? 1 : 0,
      blocked: i % 9 === 0 ? 1 : 0,
    });
  }
  return rows;
}

function runSuite(): BenchRow[] {
  const rows: BenchRow[] = [];
  const startMs = Date.UTC(2024, 5, 3, 13, 30, 0);
  const barsRealistic = makeBars(800, startMs, 5 * 60_000, 3);
  const barsLarge = makeBars(8000, startMs, 5 * 60_000, 7);
  const bars15Realistic = makeBars(300, startMs, 15 * 60_000, 5);
  const bars15Large = makeBars(3000, startMs, 15 * 60_000, 11);
  const hourlyRealistic = makeBars(300, startMs, 60 * 60_000, 13);
  const hourlyLarge = makeBars(2000, startMs, 60 * 60_000, 17);
  const ledgerRealistic = buildLedger(2_000);
  const ledgerLarge = buildLedger(50_000);
  const now = new Date("2024-06-03T18:05:30.000Z");
  const barTs = new Date(now.getTime() - 10 * 60_000).toISOString();

  rows.push({
    path: "market-session/et-conversion",
    input: "realistic×20k",
    iterations: 8,
    stats: timeFn(() => {
      for (let i = 0; i < 20_000; i++) {
        getCurrentEtFromMs(startMs + i * 60_000);
      }
      getCurrentEt(new Date(startMs));
    }, 8),
  });

  rows.push({
    path: "market-session/et-conversion",
    input: "large×200k",
    iterations: 5,
    stats: timeFn(() => {
      for (let i = 0; i < 200_000; i++) {
        getCurrentEtFromMs(startMs + i * 60_000);
      }
    }, 5),
  });

  rows.push({
    path: "market-session/hours-and-bars",
    input: "realistic×10k",
    iterations: 8,
    stats: timeFn(() => {
      for (let i = 0; i < 10_000; i++) {
        const d = new Date(startMs + i * 60_000);
        isMarketHours(d);
        normalizeHhmm("9:30:00-04:00");
        isBarComplete(barTs, 5, ALPACA_BAR_SETTLEMENT_BUFFER_S);
        getSessionContext("09:30", "16:00");
      }
      getCompletedBars(barsRealistic, 5);
    }, 8),
  });

  rows.push({
    path: "regime-indicator-signal",
    input: "realistic×200 analyze",
    iterations: 6,
    stats: timeFn(() => {
      for (let i = 0; i < 200; i++) {
        const slice = barsRealistic.slice(Math.max(0, barsRealistic.length - 400 + (i % 50)), barsRealistic.length);
        getMarketRegime(slice);
        calculateADX(slice);
        identifySupplyDemandZones(slice);
        identifyOrderBlocks(slice);
        identifyFairValueGaps(slice);
        detectBreakOfStructure(slice);
        determineDailyBias(hourlyRealistic);
        calculateATR(slice);
        calculateEMA(hourlyRealistic, 20);
        detectCandleConfirmation(slice, slice[slice.length - 1].high, slice[slice.length - 1].low, "buy");
        analyzeSymbol(slice, hourlyRealistic, slice[slice.length - 1].close, 3, bars15Realistic);
      }
    }, 6),
  });

  rows.push({
    path: "regime-indicator-signal",
    input: "large×40 analyze",
    iterations: 5,
    stats: timeFn(() => {
      for (let i = 0; i < 40; i++) {
        const end = Math.min(barsLarge.length, 1200 + i * 50);
        const slice = barsLarge.slice(end - 800, end);
        getMarketRegime(slice);
        analyzeSymbol(slice, hourlyLarge.slice(-300), slice[slice.length - 1].close, 3, bars15Large.slice(-300));
      }
    }, 5),
  });

  rows.push({
    path: "scheduler-boundary-math",
    input: "realistic×50k boundaries",
    iterations: 8,
    stats: timeFn(() => {
      for (let i = 0; i < 50_000; i++) {
        const nMs = startMs + i * 60_000;
        const bMs = getCurrentCompletedBoundaryMs(nMs);
        isBoundaryStaleMs(bMs, 30, nMs);
        boundaryAgeMinutesMs(bMs, nMs);
      }
      const last = new Date(startMs);
      const cur = new Date(startMs + 5 * 60_000 * 200);
      getMissedBoundaries(last, cur, 30, cur);
      getCurrentCompletedBoundary(cur);
      isBoundaryStale(cur, 30, cur);
      boundaryAgeMinutes(cur, cur);
    }, 8),
  });

  rows.push({
    path: "scheduler-boundary-math",
    input: "large×500k boundaries",
    iterations: 5,
    stats: timeFn(() => {
      for (let i = 0; i < 500_000; i++) {
        getCurrentCompletedBoundaryMs(startMs + i * 1_000);
      }
    }, 5),
  });

  rows.push({
    path: "equity-stats-aggregation",
    input: "realistic 2k trades",
    iterations: 10,
    stats: timeFn(() => {
      const trades = [];
      for (let i = 0; i < 2_000; i++) {
        trades.push({
          pnl: Math.sin(i / 9) * 40 + (i % 7 === 0 ? -80 : 12),
          rMultiple: Math.sin(i / 11) * 1.5,
          entryBarIndex: i * 3,
          barsHeld: 2 + (i % 10),
        });
      }
      aggregateEquityStats(trades, 10_000, 100, 20_000);
    }, 10),
  });

  rows.push({
    path: "equity-stats-aggregation",
    input: "large 50k trades",
    iterations: 8,
    stats: timeFn(() => {
      const trades = [];
      for (let i = 0; i < 50_000; i++) {
        trades.push({
          pnl: Math.sin(i / 9) * 40 + (i % 7 === 0 ? -80 : 12),
          rMultiple: Math.sin(i / 11) * 1.5,
          entryBarIndex: i * 3,
          barsHeld: 2 + (i % 10),
        });
      }
      aggregateEquityStats(trades, 10_000, 100, 200_000);
    }, 8),
  });

  const indexRealistic = buildLedgerQueryIndex(ledgerRealistic);
  const indexLarge = buildLedgerQueryIndex(ledgerLarge);

  rows.push({
    path: "api-db-query-path",
    input: "realistic 2k ledger filter/sort",
    iterations: 10,
    stats: timeFn(() => {
      for (let i = 0; i < 200; i++) {
        queryLedgerIndexed(indexRealistic, ledgerRealistic[i].boundary_ts, "completed");
      }
    }, 10),
  });

  rows.push({
    path: "api-db-query-path",
    input: "large 50k ledger filter/sort",
    iterations: 6,
    stats: timeFn(() => {
      for (let i = 0; i < 40; i++) {
        queryLedgerIndexed(indexLarge, ledgerLarge[i * 100].boundary_ts, "completed");
      }
    }, 6),
  });

  rows.push({
    path: "backtest-engine",
    input: "realistic 800/300 bars",
    iterations: 5,
    stats: timeFn(() => {
      runBacktestOnBars(barsRealistic, bars15Realistic, {
        symbol: "TEST",
        riskAmount: 100,
        rrRatio: 3,
        initialCapital: 10_000,
      });
    }, 5),
  });

  rows.push({
    path: "backtest-engine",
    input: "large 4000/1500 bars",
    iterations: 3,
    stats: timeFn(() => {
      runBacktestOnBars(barsLarge.slice(0, 4000), bars15Large.slice(0, 1500), {
        symbol: "TEST",
        riskAmount: 100,
        rrRatio: 3,
        initialCapital: 10_000,
      });
    }, 3),
  });

  rows.push({
    path: "tool/tsc",
    input: "npx tsc --noEmit",
    iterations: 2,
    stats: timeTool("npx", ["tsc", "--noEmit", "--pretty", "false"], 2),
  });

  rows.push({
    path: "tool/eslint",
    input: "npx eslint .",
    iterations: 2,
    stats: timeTool("npx", ["eslint", ".", "--max-warnings", "0"], 2),
  });

  rows.push({
    path: "tool/vitest",
    input: "npm test",
    iterations: 2,
    stats: timeTool("npm", ["test"], 2),
  });

  return rows;
}

function main() {
  const phase = (process.argv[2] as Phase) || "before";
  if (phase !== "before" && phase !== "after") {
    throw new Error("Usage: tsx scripts/perf-benchmark.ts [before|after]");
  }

  const outDir = resolve("docs/perf");
  mkdirSync(outDir, { recursive: true });
  const results = runSuite();
  const outPath = resolve(outDir, `benchmark-${phase}.json`);
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        phase,
        capturedAt: new Date().toISOString(),
        node: process.version,
        results,
      },
      null,
      2
    )
  );
  console.log(`Wrote ${outPath}`);

  const beforePath = resolve(outDir, "benchmark-before.json");
  const afterPath = resolve(outDir, "benchmark-after.json");
  if (existsSync(beforePath) && existsSync(afterPath)) {
    const before = JSON.parse(readFileSync(beforePath, "utf8"));
    const after = JSON.parse(readFileSync(afterPath, "utf8"));
    const table = [];
    for (const b of before.results as BenchRow[]) {
      const a = (after.results as BenchRow[]).find((r) => r.path === b.path && r.input === b.input);
      if (!a) continue;
      const speedupMedian = b.stats.medianMs / Math.max(a.stats.medianMs, 1e-9);
      const speedupP95 = b.stats.p95Ms / Math.max(a.stats.p95Ms, 1e-9);
      table.push({
        path: b.path,
        input: b.input,
        beforeMedianMs: b.stats.medianMs,
        afterMedianMs: a.stats.medianMs,
        speedupMedian: Number(speedupMedian.toFixed(2)),
        beforeP95Ms: b.stats.p95Ms,
        afterP95Ms: a.stats.p95Ms,
        speedupP95: Number(speedupP95.toFixed(2)),
      });
    }
    writeFileSync(resolve(outDir, "benchmark-comparison.json"), JSON.stringify(table, null, 2));
    console.log("Wrote docs/perf/benchmark-comparison.json");
    for (const row of table) {
      console.log(
        `${row.path} | ${row.input} | ${row.beforeMedianMs.toFixed(2)} → ${row.afterMedianMs.toFixed(2)} ms | ${row.speedupMedian}x`
      );
    }
  }
}

main();
