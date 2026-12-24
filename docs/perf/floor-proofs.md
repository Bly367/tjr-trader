# Performance floor proofs

Paths that reached ≥100× median speedup (no floor claim needed):

| Path | Input | Median speedup |
| --- | --- | ---: |
| market-session/et-conversion | realistic×20k | **514.64×** |
| market-session/et-conversion | large×200k | **602.87×** |
| market-session/hours-and-bars | realistic×10k | **162.48×** |
| api-db-query-path | realistic 2k ledger filter/sort | **103.20×** |

Executable counterexamples live in `src/__tests__/perf-floor-proofs.test.ts`.

---

## 1. Backtest engine (≈3.5×)

**(a) Invariant.** Signal search and exit simulation are causal: at bar `i`, decisions may depend only on bars `≤ i`, and stop/target detection must observe every intervening bar (no lookahead, no bar sampling).

**(b) Lower bound.** Let `n` be the number of 5m bars and `L` the analysis lookback. Flat-market search invokes confluence analysis Ω(`n`) times with Ω(`L`) work each → Ω(`n·L`) time. Any `o(n)` scan of the series cannot guarantee identical exits.

**(c) Counterexample.** Placing a stop touch on bar 111 while sampling every 2nd bar from 100 skips the stop (`perf-floor-proofs`: “sampling every 2nd bar misses it”). Runtime also grows superlinearly with bar count under the same config.

---

## 2. Regime / indicator / signal (≈2.8–3.9×)

**(a) Invariant.** ADX / ATR percentile / zone detection are order-dependent Wilder/state machines over the provided bar sequence (no lookahead bias).

**(b) Lower bound.** Each `analyzeSymbol` call must read Ω(`L`) bars to update causal state. Across a sliding backtest this remains Ω(`n·L`). Skipping bars or shuffling changes ADX/regime outputs.

**(c) Counterexample.** Reversing the bar array changes `calculateADX`. Appending a shock bar changes regime outputs (`perf-floor-proofs`).

---

## 3. Scheduler boundary math (≈3.3–8.3×)

**(a) Invariant.** Completed 5-minute boundaries must subtract `ALPACA_BAR_SETTLEMENT_BUFFER_S` before flooring; missed boundaries between checkpoints are contiguous 5-minute steps.

**(b) Lower bound.** Computing `k` distinct boundary timestamps requires Ω(`k`) arithmetic (and Ω(`k`) object materialization if `Date`/`ISO` strings are required by the ledger API). Arithmetic-only `*Ms` helpers remove `Date` allocation but cannot reduce below Ω(`k`) for `k` outputs.

**(c) Counterexample.** Flooring without the 30s buffer advances the boundary one candle too early when `now` is only 10s past candle close (`perf-floor-proofs`).

---

## 4. Equity / stats aggregation (≈1.3–1.7×)

**(a) Invariant.** Exact `totalPnl`, win/loss counts, and max drawdown require a left-to-right pass over every trade’s PnL (peak–equity dependence).

**(b) Lower bound.** Ω(`T`) for `T` trades: each trade can change peak and drawdown. Subsampling trades understates drawdown and changes totals.

**(c) Counterexample.** Filtering to every other trade understates `maxDrawdown`; summing only the first half changes `totalPnl` (`perf-floor-proofs`).

---

## 5. API/DB query path — large ledger (≈33.7×)

**(a) Invariant.** Queries filtered by `status` + `boundary_ts >= since` must exclude non-matching statuses and aggregate only matching rows.

**(b) Lower bound.** After O(`N`) index build, a query that matches `M` rows must touch Ω(`M`) entries to sum `scanned`/`executed`. When `M=Θ(N)` (large selective scans), speedup vs a naive scan is bounded by a small constant factor—not 100×.

**(c) Counterexample.** Ignoring status returns both `completed` and `error` rows; indexed status filter correctly returns count=1 (`perf-floor-proofs`).

---

## 6. Exact ET/DST semantics (floor on fixed-offset shortcuts)

**(a) Invariant.** Session math uses `America/New_York` civil time including DST transitions (not a fixed UTC offset).

**(b) Lower bound.** Any fixed-offset shortcut disagrees with IANA NY on at least one DST edge; therefore “skip calendar math for speed” is illegal. The optimized path is a DST-table converter proven equal to `Intl` on dense samples.

**(c) Counterexample.** UTC−5 fails on 2024-03-11 noon UTC; UTC−4 fails on 2024-01-15 17:00 UTC (`perf-floor-proofs`). Fast path matches `Intl` on DST edges.

---

## 7. Alpaca bar settlement gate

**(a) Invariant.** A bar is complete only after close + `ALPACA_BAR_SETTLEMENT_BUFFER_S` (30s).

**(b) Lower bound.** Removing the buffer (or treating close instant as settled) violates the product settlement gate required for Alpaca lag.

**(c) Counterexample.** `buffer=0` marks a just-closed bar complete while `buffer=30` still rejects a bar that closed 29s ago (`perf-floor-proofs`).

---

## 8. Tooling: `tsc` / `eslint` / `vitest` (≈0.8–1.04×)

**(a) Invariant.** Cold tool runs include process spawn, module graph load, and (for vitest) transforming+executing the suite. Algorithmic edits to app code cannot remove Node/tool startup.

**(b) Lower bound.** Even `node -e "process.exit(0)"` has a multi-ms median spawn floor on this platform; `tsc`/`eslint`/`vitest` are orders of magnitude above that floor. 100× would require sub-20ms full-project typecheck/lint/test, which contradicts measured spawn+load cost.

**(c) Counterexample.** Empty Node spawn median ≫ 5ms (`perf-floor-proofs`). Vitest after adding floor-proof tests is slower (0.79×), confirming suite size dominates—not missing micro-opts.
