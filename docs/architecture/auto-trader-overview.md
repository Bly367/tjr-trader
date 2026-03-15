# Auto-Trader Overview

## What it does

TJR Trader Bot scans a user-defined watchlist of equity symbols every 5 minutes during US market hours. For each symbol it evaluates a multi-factor confluence model (Supply/Demand, Order Blocks, FVGs, Break of Structure, Daily Bias, Candle Confirmation). When all risk gates pass and the confluence score is high enough, it places a bracket order (entry + stop-loss + take-profit) via the Alpaca API.

## Entry points

| Trigger | Path | Auth |
|---|---|---|
| Vercel cron | `GET /api/auto-trade/scan` | `Authorization: Bearer <CRON_SECRET>` |
| GitHub Actions | `POST /api/auto-trade/scan` | `Authorization: Bearer <CRON_SECRET>` |
| UI manual scan | `POST /api/auto-trade/scan` | Supabase session cookie |
| UI diagnostics | `GET /api/auto-trade/scan/diagnostics` | Supabase session cookie |
| UI session debug | `GET /api/auto-trade/debug-session` | Supabase session cookie |

## Key services and files

| File | Responsibility |
|---|---|
| `src/lib/trading/auto-scanner.ts` | Top-level scan orchestrator |
| `src/lib/trading/executor.ts` | Per-symbol analysis and order placement |
| `src/lib/trading/risk-governance.ts` | Hard risk limits (session, daily cap, loss stop, cooldown, risk %) |
| `src/lib/trading/market-session.ts` | **Single source of truth** for all time/session/candle logic |
| `src/lib/trading/logger.ts` | Structured `[AUTO_TRADER][TAG]` log lines |
| `src/lib/strategy/aggregator.ts` | TJR signal scoring engine |
| `src/lib/alpaca/client.ts` | Alpaca order placement |
| `src/lib/alpaca/market-data.ts` | Bar and quote fetching |
| `src/lib/trading/trade-sync.ts` | Syncs open trade statuses from Alpaca |
| `src/lib/trading/trade-manager.ts` | Breakeven/trailing-stop management |
| `vercel.json` | Vercel cron schedule |
| `.github/workflows/auto-scan.yml` | GitHub Actions 5-minute schedule |

## Data flow

```
Scheduler (Vercel cron / GitHub Actions / UI)
    │
    ▼
POST/GET /api/auto-trade/scan
    │  validates env vars, checks auth
    ▼
runAutoScan() [auto-scanner.ts]
    │  checks engine kill-switch (auto_engine_state)
    │  loads users with auto_mode_enabled = true
    │  syncs open positions from Alpaca
    │
    ├── for each symbol:
    │       checkRiskGovernance()    → session / daily limit / loss stop / cooldown / risk %
    │       analyzeAndPrepare()      → fetch bars → candle completeness → strategy → position size
    │       dry-run check            → if auto_dry_run=true, log and skip
    │       executeTrade()           → place bracket order via Alpaca
    │       persistTrade()           → write to Supabase trades table
    │
    ▼
updateEngineState()   → update auto_engine_state with last_scan_at + summary
logDecision()         → write to auto_decision_log for each symbol
```

## State in Supabase

| Table | Purpose |
|---|---|
| `auto_engine_state` | Global kill-switch; `enabled = false` prevents all scans |
| `user_settings` | Per-user config: session window, dry-run, watchlist, risk amount, keys |
| `auto_decision_log` | Audit trail of every per-symbol decision |
| `trades` | Open and closed positions; drives daily count + P&L guards |
| `trade_reasoning` | Pre-trade reasoning chain for each executed trade |

## Dry-run mode

`auto_dry_run` defaults to `TRUE` in the `user_settings` schema. This is intentional: new users see decisions logged without real money at risk. **No trades will execute until a user explicitly sets `auto_dry_run = false` in Settings.** The logger emits a prominent `[AUTO_TRADER][ORDER_SUBMIT] DRY-RUN` warning for every skipped order.
