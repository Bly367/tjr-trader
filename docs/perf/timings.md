# Performance timings

## Machine

| Field | Value |
|-------|-------|
| OS | Linux 6.12.115+ x86_64 |
| Node | v22.24.0 |
| npm | 10.9.9 |
| CPUs | 4 |
| CPU model | Intel(R) Xeon(R) Processor |
| MemTotal | ~15 GiB |

Reproduce: `./scripts/timing/run-all.sh <label>` and `AUTO_LOG_SILENT=1 npx tsx scripts/timing/bench-hotpaths.mjs`.

## Baseline (2026-12-17, label=`baseline`)

### Toolchain / app

| Path | ms | Notes |
|------|---:|-------|
| `npm install` (cold, empty `node_modules`) | ~19940 | One-shot on this VM |
| `npm test` | 866 | 50 tests / 2 files |
| `npm run build` | 12960 | Next.js 16 production build |
| Dev server Ready | 637 | `next dev` Turbopack |
| First `/login` (cold compile) | 2686 | TTFB incl. compile; subsequent faster |
| Playwright full feature walk (8 pages) | ~11911 | `scripts/timing/verify-playwright.mts` |

### Trading hot paths (`bench-hotpaths.mjs`, `AUTO_LOG_SILENT=1`)

| Path | iters | per-call ms | total ms |
|------|------:|------------:|---------:|
| `analyzeSymbol(800 bars)` | 30 | 0.614 | 18.4 |
| `analyzeSymbol(100 bars)` | 100 | 0.059 | 5.9 |
| `getMarketRegime(800)` | 50 | 0.290 | 14.5 |
| `calculateADX(800)` | 100 | 0.068 | 6.8 |
| `identifySupplyDemandZones(800)` | 200 | 0.007 | 1.4 |
| `identifyOrderBlocks(800)` | 200 | 0.011 | 2.1 |
| `identifyFairValueGaps(800)` | 200 | 0.0002 | 0.04 |
| `detectBreakOfStructure(800)` | 100 | 0.0005 | 0.05 |
| `calculatePositionSize` | 50000 | 0.00005 | 2.5 |
| `checkRiskGovernance` | 5000 | 0.185 | 924.7 |
| **backtest-like analyze loop (2000 bars, win=800)** | 1 | **540.2** | **540.2** |

Raw JSON: `docs/perf/raw/hotpaths-baseline.json`.

### Targets

- Aim **100×** on measured hot paths vs this baseline.
- Where unreachable, document formal lower bound in `docs/perf/floor.md` with measured number beside the bound.

## After speed PR (label=`after-speed`)

Hot paths (`docs/perf/raw/hotpaths-after-speed.json`):

| Path | Baseline ms | After ms | Speedup |
|------|------------:|---------:|--------:|
| analyzeSymbol(800) | 0.691 | 0.121 | 5.7× |
| getMarketRegime(800) | 0.291 | 0.019 | 15× |
| checkRiskGovernance | 0.174 | 0.0022 | 78× |
| backtest-like (2000, win=800) | 535.9 | 16.7 | 32× |
| calculatePositionSize | 0.000049 | 0.000050 | 1× (at floor) |

Floors for sub-100× paths: `docs/perf/floor.md`.
