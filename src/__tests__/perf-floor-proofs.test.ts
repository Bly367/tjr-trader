import { describe, expect, it } from "vitest";
import type { Bar } from "@/types/strategy";
import { runBacktestOnBars } from "@/lib/backtesting/engine";
import { aggregateEquityStats } from "@/lib/backtesting/equity-stats";
import {
  ALPACA_BAR_SETTLEMENT_BUFFER_S,
  getCurrentEt,
  getCurrentEtFromMs,
  isBarComplete,
  isMarketHours,
  NY_TZ,
  readEtPartsIntl,
} from "@/lib/trading/market-session";
import {
  getCurrentCompletedBoundaryMs,
  getMissedBoundaries,
} from "@/lib/trading/scheduler-boundaries";
import { calculateADX, getMarketRegime } from "@/lib/strategy/regime-filter";
import { buildLedgerQueryIndex, queryLedgerIndexed } from "@/lib/trading/ledger-query";

function bar(
  ts: string,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 1000
): Bar {
  return { timestamp: ts, open, high, low, close, volume };
}

function makeTrendBars(n: number, startMs: number, stepMs: number): Bar[] {
  const out: Bar[] = [];
  let px = 100;
  for (let i = 0; i < n; i++) {
    const open = px;
    const close = px + (i % 17 === 0 ? -1.2 : 0.35);
    out.push(
      bar(
        new Date(startMs + i * stepMs).toISOString(),
        open,
        Math.max(open, close) + 0.4,
        Math.min(open, close) - 0.4,
        close,
        1000 + i
      )
    );
    px = close;
  }
  return out;
}

describe("floor: causal bar-by-bar backtest (no lookahead / no sampling)", () => {
  it("invariant: exit simulation must see the stop bar; sampling every 2nd bar misses it", () => {
    const start = Date.UTC(2024, 0, 2, 14, 30, 0);
    const bars5m: Bar[] = [];
    for (let i = 0; i < 120; i++) {
      const px = 100 + i * 0.01;
      bars5m.push(
        bar(new Date(start + i * 5 * 60_000).toISOString(), px, px + 0.2, px - 0.2, px)
      );
    }
    bars5m[111] = bar(
      bars5m[111].timestamp,
      101,
      101.1,
      90,
      90.5
    );

    const stop = 95;
    const target = 110;

    let causalExit = -1;
    for (let i = 100; i < bars5m.length; i++) {
      if (bars5m[i].low <= stop) {
        causalExit = i;
        break;
      }
      if (bars5m[i].high >= target) {
        causalExit = i;
        break;
      }
    }
    expect(causalExit).toBe(111);

    let sampledExit = -1;
    for (let i = 100; i < bars5m.length; i += 2) {
      if (bars5m[i].low <= stop) {
        sampledExit = i;
        break;
      }
      if (bars5m[i].high >= target) {
        sampledExit = i;
        break;
      }
    }
    expect(sampledExit).not.toBe(111);
    expect(sampledExit === -1 || sampledExit > 111).toBe(true);
  });

  it("invariant: runBacktestOnBars is Omega(n) in bars examined for flat→signal search", () => {
    const start = Date.UTC(2024, 5, 3, 13, 30, 0);
    const small = makeTrendBars(200, start, 5 * 60_000);
    const large = makeTrendBars(800, start, 5 * 60_000);
    const bars15 = makeTrendBars(100, start, 15 * 60_000);

    const t0 = performance.now();
    runBacktestOnBars(small, bars15, { symbol: "T", riskAmount: 50 });
    const dtSmall = performance.now() - t0;

    const t1 = performance.now();
    runBacktestOnBars(large, bars15, { symbol: "T", riskAmount: 50 });
    const dtLarge = performance.now() - t1;

    expect(dtLarge).toBeGreaterThan(dtSmall * 1.5);
  });
});

describe("floor: exact ET/DST calendar semantics", () => {
  it("counterexample: fixed UTC-5 offset disagrees with America/New_York on a DST spring-forward instant", () => {
    const dstSpring = new Date("2024-03-11T12:00:00.000Z");
    const et = getCurrentEt(dstSpring);
    const fixedOffsetHour = (dstSpring.getUTCHours() - 5 + 24) % 24;
    expect(et.hour).not.toBe(fixedOffsetHour);
    expect(et.hour).toBe(8);
  });

  it("counterexample: fixed UTC-4 offset disagrees with America/New_York in deep winter EST", () => {
    const winter = new Date("2024-01-15T17:00:00.000Z");
    const et = getCurrentEt(winter);
    const fixedEdtHour = (winter.getUTCHours() - 4 + 24) % 24;
    expect(et.hour).not.toBe(fixedEdtHour);
    expect(et.hour).toBe(12);
  });

  it("invariant: weekend is never market hours under NY_TZ weekday rules", () => {
    const saturday = new Date("2024-06-08T15:00:00.000Z");
    expect(isMarketHours(saturday)).toBe(false);
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: NY_TZ,
      weekday: "short",
    });
    expect(formatter.format(saturday)).toBe("Sat");
  });

  it("invariant: fast ET path matches Intl across DST edges and a dense hourly year sample", () => {
    const points = [
      Date.parse("2024-03-10T06:59:00.000Z"),
      Date.parse("2024-03-10T07:00:00.000Z"),
      Date.parse("2024-11-03T05:59:00.000Z"),
      Date.parse("2024-11-03T06:00:00.000Z"),
    ];
    const start = Date.UTC(2024, 0, 1);
    for (let i = 0; i < 24 * 40; i++) points.push(start + i * 3600_000);
    for (const ms of points) {
      const fast = getCurrentEtFromMs(ms);
      const intl = readEtPartsIntl(new Date(ms));
      expect(fast.hour).toBe(intl.hour);
      expect(fast.minute).toBe(intl.minute);
      expect(fast.weekday).toBe(intl.weekday);
    }
  });
});

describe("floor: Alpaca bar settlement gate", () => {
  it("counterexample: treating a bar complete at exact close (buffer=0) violates the 30s settlement gate", () => {
    const timeframeMinutes = 5;
    const now = Date.now();
    const barOpen = new Date(now - timeframeMinutes * 60_000).toISOString();

    expect(isBarComplete(barOpen, timeframeMinutes, 0)).toBe(true);

    const almostSettledOpen = new Date(
      now - timeframeMinutes * 60_000 - (ALPACA_BAR_SETTLEMENT_BUFFER_S - 1) * 1000
    ).toISOString();
    expect(isBarComplete(almostSettledOpen, timeframeMinutes, ALPACA_BAR_SETTLEMENT_BUFFER_S)).toBe(
      false
    );

    const settledOpen = new Date(
      now - timeframeMinutes * 60_000 - (ALPACA_BAR_SETTLEMENT_BUFFER_S + 1) * 1000
    ).toISOString();
    expect(isBarComplete(settledOpen, timeframeMinutes, ALPACA_BAR_SETTLEMENT_BUFFER_S)).toBe(true);
  });
});

describe("floor: regime/ADX causal state dependence", () => {
  it("counterexample: shuffling bars changes ADX (order-dependent Omega(n) state)", () => {
    const start = Date.UTC(2024, 2, 1, 14, 0, 0);
    const ordered = makeTrendBars(80, start, 5 * 60_000);
    const shuffled = [...ordered].reverse();
    const adxOrdered = calculateADX(ordered);
    const adxShuffled = calculateADX(shuffled);
    expect(adxOrdered).not.toBe(adxShuffled);
  });

  it("counterexample: appending a shock bar changes regime outputs (must process the new bar)", () => {
    const start = Date.UTC(2024, 2, 1, 14, 0, 0);
    const bars = makeTrendBars(60, start, 5 * 60_000);
    const before = getMarketRegime(bars);
    const last = bars[bars.length - 1];
    const shocked = [
      ...bars,
      bar(
        new Date(Date.parse(last.timestamp) + 5 * 60_000).toISOString(),
        last.close,
        last.close + 40,
        last.close - 40,
        last.close + 35,
        50_000
      ),
    ];
    const after = getMarketRegime(shocked);
    expect(
      before.adx !== after.adx ||
        before.regime !== after.regime ||
        before.atrPercentile !== after.atrPercentile
    ).toBe(true);
  });
});

describe("floor: equity/drawdown aggregation Omega(n)", () => {
  it("counterexample: skipping every other trade understates max drawdown", () => {
    const trades = [
      { pnl: 100, rMultiple: 1, entryBarIndex: 10, barsHeld: 2 },
      { pnl: -250, rMultiple: -2.5, entryBarIndex: 20, barsHeld: 3 },
      { pnl: 50, rMultiple: 0.5, entryBarIndex: 30, barsHeld: 1 },
      { pnl: -300, rMultiple: -3, entryBarIndex: 40, barsHeld: 4 },
      { pnl: 80, rMultiple: 0.8, entryBarIndex: 50, barsHeld: 2 },
    ];
    const full = aggregateEquityStats(trades, 1000, 0, 60);
    const sampled = aggregateEquityStats(
      trades.filter((_, i) => i % 2 === 0),
      1000,
      0,
      60
    );
    expect(full.maxDrawdown).toBeGreaterThan(sampled.maxDrawdown);
  });

  it("invariant: exact totalPnl requires summing all trades", () => {
    const trades = Array.from({ length: 100 }, (_, i) => ({
      pnl: i % 2 === 0 ? 10 : -7,
      rMultiple: 1,
      entryBarIndex: i,
      barsHeld: 1,
    }));
    const full = aggregateEquityStats(trades, 1000, 0, 100);
    const shortcut = aggregateEquityStats(trades.slice(0, 50), 1000, 0, 100);
    expect(full.totalPnl).not.toBe(shortcut.totalPnl);
  });
});

describe("floor: scheduler boundary math exactness", () => {
  it("counterexample: flooring without settlement buffer advances the boundary too early", () => {
    const candleMs = 5 * 60_000;
    const boundaryTs = Date.UTC(2024, 0, 2, 15, 30, 0);
    const nowMs = boundaryTs + candleMs + 10_000;
    const withBuffer = getCurrentCompletedBoundaryMs(nowMs);
    const noBuffer = Math.floor((nowMs - candleMs) / candleMs) * candleMs;
    expect(noBuffer).toBe(boundaryTs);
    expect(withBuffer).toBe(boundaryTs - candleMs);
    expect(noBuffer).toBeGreaterThan(withBuffer);
  });

  it("invariant: missed boundaries between checkpoints are contiguous 5-minute steps", () => {
    const last = new Date(Date.UTC(2024, 0, 2, 14, 30, 0));
    const cur = new Date(Date.UTC(2024, 0, 2, 15, 0, 0));
    const missed = getMissedBoundaries(last, cur, 30, cur);
    expect(missed.length).toBe(6);
    for (let i = 1; i < missed.length; i++) {
      expect(missed[i].boundary.getTime() - missed[i - 1].boundary.getTime()).toBe(5 * 60_000);
    }
  });
});

describe("floor: ledger query correctness under status/time predicates", () => {
  it("counterexample: ignoring status returns rows that must be excluded", () => {
    const rows = [
      {
        id: 1,
        boundary_ts: "2024-01-02T15:00:00.000Z",
        status: "completed",
        scanned: 2,
        executed: 1,
        blocked: 0,
      },
      {
        id: 2,
        boundary_ts: "2024-01-02T15:05:00.000Z",
        status: "error",
        scanned: 2,
        executed: 0,
        blocked: 1,
      },
    ];
    const index = buildLedgerQueryIndex(rows);
    const completed = queryLedgerIndexed(index, "2024-01-02T15:00:00.000Z", "completed");
    expect(completed.count).toBe(1);
    expect(completed.executed).toBe(1);

    const naiveAll = rows.filter((r) => Date.parse(r.boundary_ts) >= Date.parse("2024-01-02T15:00:00.000Z"));
    expect(naiveAll.length).toBe(2);
    expect(naiveAll.length).toBeGreaterThan(completed.count);
  });
});

describe("floor: tool startup lower bounds (tsc/eslint/vitest)", () => {
  it("invariant: a no-op process spawn still has multi-ms platform floor (cannot be 100x below cold tool runs via algorithm alone)", async () => {
    const { spawnSync } = await import("node:child_process");
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const res = spawnSync(process.execPath, ["-e", "process.exit(0)"], { encoding: "utf8" });
      samples.push(performance.now() - t0);
      expect(res.status).toBe(0);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    expect(median).toBeGreaterThan(5);
  });
});
