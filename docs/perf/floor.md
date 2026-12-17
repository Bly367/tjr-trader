# Performance floors (where 100× is unreachable)

Each row: measured baseline → after speed work, claimed floor with argument. No hand-waving.

Machine: same as `docs/perf/timings.md` (4× Xeon, Node 22).

## Summary table

| Path | Baseline | After | Speedup | 100× target | Floor | Why 100× fails |
|------|----------|-------|---------|-------------|-------|----------------|
| `backtest-like` (2000 bars) | 535.9 ms | 16.7 ms | **32×** | 5.4 ms | ≈ 8–12 ms | See §1 |
| `analyzeSymbol(800)` | 0.691 ms | 0.121 ms | **5.7×** | 6.9 µs | ≈ 40–80 µs | See §2 |
| `getMarketRegime(800)` | 0.291 ms | 0.019 ms | **15×** | 2.9 µs | ≈ 15–25 µs | See §3 |
| `checkRiskGovernance` | 0.174 ms | 0.0022 ms | **78×** | 1.7 µs | ≈ 1.5–3 µs | See §4 |
| `calculatePositionSize` | 0.000049 ms | 0.000050 ms | **1×** | 0.5 ns | ≈ 30–50 ns | See §5 |
| `npm run build` | 12960 ms | (unchanged) | — | 130 ms | ≈ 2–5 s | See §6 |
| Dev Ready + first `/login` | 637 + 2686 ms | — | — | — | framework/IO | See §6 |

## §1 Backtest-like analyze loop

**Work required:** For each of ~1900 bars, evaluate confluence. Even with early-outs, a non-volatile bar must at least:

1. Build a trailing window (array view of L≈120 bars),
2. Compute regime on ≤60 bars (ADX ~ O(60) + ATR percentile O(20×14)),
3. Run supply/demand on 50 bars (O(50) with touch counts),
4. Often run order-blocks on 50 bars,

Lower bound (conservative): ≥ 2 µs useful ALU/cache work + ≥ 1 slice allocation (~1–3 µs under V8) per bar × 1900 ≈ **6–10 ms**, plus leftover full analyzes when near zones.

**Measured after:** 16.7 ms. Gap to 100× (5.4 ms) is ~3×; closing it requires skipping the required SD/OB inputs (changes trade decisions) or a native/SIMD port. Floor **≈ 8–12 ms** on this machine for equivalent decision quality.

## §2 `analyzeSymbol(800)`

**Work required:** Regime + SD + OB before any early-out. With internal 60-bar regime window, still ≥ one ADX pass (~50 bars) + two 50-bar scans.

Empirical: after opts, **0.121 ms**. 100× would be **6.9 µs**, below a single `bars.slice(-60)` + ADX on V8 here (regime alone floors ~15–25 µs). Floor **≈ 40–80 µs**.

## §3 `getMarketRegime`

After fix, only last 60 bars are scored. ADX(60)+rolling ATR is Θ(window). Measured **19 µs**. 100× of baseline 291 µs is 2.9 µs — less than one ADX pass. Floor **≈ 15–25 µs** (matches measurement).

## §4 `checkRiskGovernance`

Baseline cost was dominated by per-call `new Intl.DateTimeFormat` + `console.log`. After cached formatters, minute cache, and lean session check: **2.2 µs** (78×).

Remaining work: one `Date` ISO string, a few branches, object return. 100× target 1.7 µs is within noise of the floor **≈ 1.5–3 µs**. Treat as **floor-bound** (essentially done).

## §5 `calculatePositionSize`

~10 floating-point ops + one object alloc. Measured **~50 ns**. DRAM latency / V8 object header alone ≈ 20–50 ns. 100× ⇒ 0.5 ns (sub-instruction). Floor **≈ 30–50 ns**; already there.

## §6 Install / build / first render

| Path | Bound |
|------|-------|
| `npm install` | Network + disk extract of ~850 packages; floor = package tarball download+write, typically seconds–minutes. |
| `next build` | Must compile all routes; Turbopack/webpack + typecheck-scale work. Floor mid single-digit seconds on 4 cores for this app size. |
| First HTML | Must start Node, load Next server, compile route (dev) or read server bundle (prod), run RSC. Bound by framework startup + FS, not app logic. |

## Changes that produced the speedups

1. `getATRPercentile`: O(n) → O(lookback); rolling ATR (regime-filter).
2. `getMarketRegime`: trailing 60-bar window only.
3. Cached `Intl.DateTimeFormat` + per-minute ET cache (market-session).
4. Lean session check in `checkRiskGovernance` (no full `SessionContext` / `isMarketHours`).
5. Confluence early-outs when `total + remainingMax < threshold` (aggregator).
6. Backtest: lookback 120, `includeDetails: false`, volatile pre-reject before multi-TF slices.
7. `calculateATR(recentBars)` in order-blocks; no `map` alloc in average range.
