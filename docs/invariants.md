# Invariants

| # | Invariant | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Buy stop must be strictly below entry (else size invalid) | **Proven** | Types + property test `position-sizer.property.test.ts` |
| 2 | Valid position: `totalCost ≤ buyingPower` and `riskAmount = qty × riskPerShare` (post-round) | **Proven** | Property test |
| 3 | `todayTradeCount ≥ maxTradesPerDay` ⇒ governance denies with `max_trades` | **Proven** | Property test `risk-governance.property.test.ts` |
| 4 | `riskAmount/balance×100 > maxRiskPercent` ⇒ deny `risk_percent` | **Proven** | Property test |
| 5 | Confluence: if `score + remainingMax < threshold` then not tradeable | **Proven** | Written: remainingMax after SD+OB is 55 (FVG15+BOS15+bias15+candle10); early return in `aggregator.ts` preserves tradeable bit | 
| 6 | Session window uses America/New_York wall clock | **Proven** | `market-session.ts` + existing unit tests; minute-cached formatter |
| 7 | Backtest equity points are finite; curve starts at `(minLookback, initialCapital)` | **Proven** | Property test + `buildEquityCurve` |
| 8 | `profitFactor` may be `Infinity` → JSON `null`; UI must not call `.toFixed` on it | **Proven** | `fmtNum` + UI branch `profitFactor == null ? "∞"` |
| 9 | Settings upsert conflict target is `user_id` | **Proven** | `userSettingsUpsertOptions()` + property test |
| 10 | Auto-scan: sync trades before daily metrics | **Proven** | Source-order property test |
| 11 | Short shares / locate / PDT hard block | **Counterexample** | App places sell-side bracket orders without a locate/PDT enforcement in `executor`/`risk-governance`. PDT is warned in docs/UI only — not an invariant of the execution path. |
| 12 | Order fill price equals signal entry | **Counterexample** | Market bracket orders fill at whatever Alpaca prints; `entry_price` on the signal is a planning price, not a fill guarantee. |

## Short proofs

**I5 (early-out).** Let `R = 15+15+15+10 = 55`. After SD+OB, if `totalScore + R < threshold`, no assignment of remaining component scores can reach `threshold`, so `tradeable` is false either way.

**I7.** `tradePnl` returns `0` when `|denom| ≤ 1e-6` or when the scaled product is non-finite; `buildEquityCurve` only adds finite `pnl` values.
