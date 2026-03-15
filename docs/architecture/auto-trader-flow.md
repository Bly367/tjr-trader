# Auto-Trader Lifecycle Flow

Step-by-step lifecycle from scheduler trigger to order placement or skip.

## 1. Scheduler fires

- **Vercel cron**: `*/5 13-21 * * 1-5` UTC → sends `GET /api/auto-trade/scan` with `Authorization: Bearer <CRON_SECRET>`
- **GitHub Actions**: same schedule → sends `POST /api/auto-trade/scan`
- **UI manual**: user clicks "Run Scan Now" → `POST /api/auto-trade/scan` with session cookie

## 2. Route handler (`/api/auto-trade/scan/route.ts`)

1. **Env validation**: checks `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Returns 500 if any are missing.
2. **Auth**: accepts `Authorization: Bearer <CRON_SECRET>` OR valid Supabase session.
3. **Parse options**: `simulateSessionEt`, `diagnostics=true`.
4. Calls `runAutoScan(options)`.

## 3. Engine kill-switch

`auto_engine_state.enabled` is checked via admin Supabase client. If `false`, scan aborts immediately. Toggle via `POST /api/auto-trade` (enable) or `DELETE /api/auto-trade` (disable).

## 4. User discovery

Loads all rows from `user_settings` where `auto_mode_enabled = true`. If zero rows, scan aborts.

## 5. Per-user pre-flight

For each user:
- Resolve Alpaca keys (user-level keys → fall back to env `ALPACA_API_KEY`/`ALPACA_SECRET_KEY`)
- Log session context: `etHhmm`, `sessionStart`, `sessionEnd`, `inSessionWindow`, `marketOpen`, `dryRun`
- Fetch account balance and buying power from Alpaca
- Sync open trade statuses from Alpaca (`trade-sync.ts`)
- Manage open positions (breakeven at 1R, trail at 2R) (`trade-manager.ts`)
- Load `todayTradeCount` and `todayRealizedPnl` from Supabase

## 6. Per-symbol risk governance (`risk-governance.ts`)

Checks run in this exact order (fail-fast):

| # | Check | Block action |
|---|---|---|
| 1 | **Session window** — is current ET time within `[sessionStart, sessionEnd]`? | `blocked_session` |
| 2 | **Max trades/day** — `todayTradeCount >= maxTradesPerDay` | `blocked_daily_limit` |
| 3 | **Daily loss stop** — `todayRealizedPnl` loss ≥ `dailyLossStopPercent` of balance | `blocked_daily_loss` |
| 4 | **Symbol cooldown** — last closed trade for this symbol < `symbolCooldownMinutes` ago | `blocked_cooldown` |
| 5 | **Risk %** — `riskAmount / accountBalance > maxRiskPercentPerTrade` | `blocked_risk` |

If any check fails, the decision is logged to `auto_decision_log` and the symbol is skipped.

## 7. Strategy analysis (`executor.ts → aggregator.ts`)

1. Fetch 5-min bars (10 days), 15-min bars (10 days), 1-hour bars (30 days), latest quote
2. **Candle completeness guard**: strips the last (currently-forming) bar from each series using `getCompletedBars()`. Analysis never runs on an incomplete candle.
3. Check ≥ 20 complete 5-min bars. If not, return `blocked_risk`.
4. Run `analyzeSymbol()` → scores Supply/Demand (25), Order Blocks (20), FVGs (15), BOS (15), Daily Bias (15), Candle Confirmation (10) → total out of 100.
5. Threshold: 70+ (trending strong), 75+ (trending weak), 78+ (ranging).
6. If no setup: return `blocked_confluence`.

## 8. Position sizing

`calculatePositionSize()` converts `riskAmount` + `entry`/`stop` distance into shares. Returns `isValid = false` if result is zero or exceeds buying power.

## 9. Dry-run gate

If `user.auto_dry_run = true` OR `options.forceDryRun = true`: log the would-be order (symbol, side, qty, entry, SL, TP, score) and return `blocked_dry_run`. **No Alpaca call is made.**

> The `auto_dry_run` column defaults to `TRUE`. Users must explicitly disable it in Settings to execute live trades.

## 10. Order execution (`executor.ts`)

1. Validate all pre-trade reasoning steps pass (`allPreTradeStepsPass`).
2. Build `BracketOrderRequest` (entry limit or market + SL stop + TP limit).
3. Call `placeBracketOrder()` → Alpaca REST API.
4. On success: `persistTrade()` → insert to `trades` + `trade_reasoning`.
5. On failure: log error with Alpaca error message. Idempotency: if `client_order_id` already exists, fetch and reuse existing order.

## 11. Engine state update

`auto_engine_state` is updated with `last_scan_at` and a one-line summary string after every scan cycle completes.

## Decision log

Every per-symbol outcome (executed or blocked) is written to `auto_decision_log` with:
- `action`: one of `executed | blocked_confluence | blocked_risk | blocked_session | blocked_cooldown | blocked_daily_limit | blocked_daily_loss | blocked_dry_run`
- `reason`: human-readable explanation
- `confluence_score`: numeric score if analysis reached that stage
- `details`: JSON extras (order ID, dryRun flag, etc.)
