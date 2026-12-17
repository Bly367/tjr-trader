# Bug ledger → property tests

| commit | bug | property | test file |
|--------|-----|----------|-----------|
| `9ec62c2` | Equity-curve dots used theme CSS vars and were invisible on dark charts | Absolute hex `fill`/`stroke`; `activeDot.r > dot.r` | `src/lib/backtesting/__tests__/fmt-num.property.test.ts` |
| `21bf4bf` | `getBars` did not page; long ranges truncated | Page concatenation in order; `limit>0` ⇒ `len ≤ limit` | `src/lib/alpaca/__tests__/market-data-pagination.property.test.ts` |
| `2bde526` | Failed analysis could omit a decision log entry | Every scanned symbol → exactly one decision with non-empty reason | `src/lib/trading/__tests__/scan-decisions.property.test.ts` |
| `01ed350` | `.toFixed` on null/non-finite crashed backtest UI | `fmtNum` never throws; non-finite → `"0.00"` | `src/lib/backtesting/__tests__/fmt-num.property.test.ts` |
| `b713bdd` | Settings upsert missing `onConflict: user_id` | Upsert options always `{ onConflict: "user_id" }` | `src/lib/trading/__tests__/settings-upsert.property.test.ts` |
| `ccf243b` | Near-zero stop distance → non-finite PnL/equity | `tradePnl` finite; equity curve anchored + ≤300 points | `src/lib/backtesting/__tests__/equity-curve.property.test.ts` |
| `a771d24` | Today count/PnL read before `syncTradeStatuses` | Sync precedes count/PnL/governance in source order | `src/lib/trading/__tests__/trade-sync-ordering.property.test.ts` |
