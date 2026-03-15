# Debugging Playbook

## Quick reference: log tags to grep

```
[AUTO_TRADER][SCAN_START]      — scan cycle started
[AUTO_TRADER][SCAN_ABORT]      — scan aborted before processing symbols
[AUTO_TRADER][SCAN_COMPLETE]   — scan finished; shows totals
[AUTO_TRADER][SCHEDULE_CHECK]  — engine kill-switch status
[AUTO_TRADER][SESSION_CHECK]   — per-user/per-symbol session window result
[AUTO_TRADER][CANDLE_CHECK]    — candle completeness for each symbol
[AUTO_TRADER][RISK_CHECK]      — per-symbol risk governance result
[AUTO_TRADER][SETUP_ANALYSIS]  — strategy scoring result
[AUTO_TRADER][ORDER_SUBMIT]    — order about to be placed (or dry-run message)
[AUTO_TRADER][ORDER_RESULT]    — Alpaca accepted or rejected
[AUTO_TRADER][ENV_CHECK]       — missing environment variables
[AUTO_TRADER][ERROR]           — unexpected errors
```

---

## Symptom: No trades taken (ever)

**Step 1 — Is the engine enabled?**
- UI: Auto Trading page → "Engine Status" card → should show "Running"
- DB: `SELECT enabled FROM auto_engine_state WHERE id = 'global';` → should be `true`
- Logs: `[AUTO_TRADER][SCAN_ABORT] Engine disabled` → toggle engine ON

**Step 2 — Is auto mode enabled for any user?**
- DB: `SELECT user_id, auto_mode_enabled FROM user_settings WHERE auto_mode_enabled = true;`
- Logs: `[AUTO_TRADER][SCAN_ABORT] No users with auto_mode_enabled = true` → enable in Settings

**Step 3 — Is dry-run mode ON?**
- DB: `SELECT user_id, auto_dry_run FROM user_settings;` — `true` by default
- Logs: `[AUTO_TRADER][ORDER_SUBMIT] DRY-RUN: skipping live order`
- Fix: Settings → Auto Trading → uncheck "Dry Run Mode"

**Step 4 — Is the session check blocking everything?**
- UI: Auto Trading page → "Debug Session" button
- API: `GET /api/auto-trade/debug-session` → check `inWindow`, `etHhmm`, `sessionStart`, `sessionEnd`
- Logs: `[AUTO_TRADER][SESSION_CHECK]` + `[AUTO_TRADER][RISK_CHECK] reason: session`
- Fix: widen the session window in Settings or verify the scheduler fires inside the window

**Step 5 — Are risk checks blocking?**
- Run diagnostics: `GET /api/auto-trade/scan/diagnostics` (forces dry-run, returns `diagnostics` array)
- Each entry has `stage`, `reason`, and `action`
- Common culprits: `max_trades`, `daily_loss`, `cooldown`, `risk_percent`

**Step 6 — Is confluence failing?**
- Logs: `[AUTO_TRADER][SETUP_ANALYSIS] No setup for <SYMBOL>: No tradeable setup for ...`
- The error includes the score and threshold. If score is consistently 50-65, the strategy is not finding confluence — this is expected in flat/choppy markets.
- Try adding more symbols to the watchlist, or review confluence thresholds in `aggregator.ts`

---

## Symptom: Scans run outside market hours

**Check the scheduler schedule:**
- Vercel cron: `vercel.json` → `"*/5 13-21 * * 1-5"` (UTC)
- GitHub Actions: `.github/workflows/auto-scan.yml` → same schedule
- 13:00 UTC = 09:00 ET (EDT) / 08:00 ET (EST). Scans before 09:30 ET are blocked by session check.

**Is the session check correctly configured?**
- Default session: `09:30`–`16:00` ET
- Logs: `[AUTO_TRADER][SESSION_CHECK]` will show `inSessionWindow: false` for off-hours scans
- Off-hours scans that are blocked are harmless (they just log `blocked_session` quickly)

---

## Symptom: Scan ran outside the configured session window

**Most common cause**: Vercel cron fires once per day at 14:30 UTC = 10:30 AM EDT (summer). If your session ends before 10:30 AM ET, the scan always misses it.

**Fix**:
1. Widen session end time (e.g. `16:00` instead of `10:00`)
2. OR use GitHub Actions for every-5-minute granularity

**Debug**:
```
GET /api/auto-trade/debug-session?simulateEt=10:30
```
Shows whether 10:30 AM would be inside or outside the configured window.

---

## Symptom: Dry-run confusion ("why aren't trades executing?")

`auto_dry_run` defaults to `TRUE` in the schema. All users start in dry-run mode.

**How to check:**
```sql
SELECT user_id, auto_dry_run FROM user_settings;
```

**Signs in logs:**
```
[AUTO_TRADER][ORDER_SUBMIT] DRY-RUN: skipping live order for AAPL | {"dryRun":true,"hint":"Set auto_dry_run = false in Settings..."}
```

**Fix:** Settings → Auto Trading → uncheck "Dry Run". The decision log will switch from `blocked_dry_run` to `executed`.

---

## Symptom: Market closed confusion ("order rejected: market is closed")

**Causes:**
1. Scan fires outside 09:30–16:00 ET (e.g. pre-market, post-market, weekend)
2. Market holiday (Alpaca enforces holidays at order time)
3. Session window is too wide and allows scans outside regular hours

**Check**: `[AUTO_TRADER][ORDER_RESULT] Order rejected by Alpaca: Market is closed`

**Fix**: Ensure `sessionStart` / `sessionEnd` match regular session 09:30–16:00. The route returns the Alpaca error message verbatim so it's clear what happened.

---

## Symptom: Candles not ready / incomplete candle in analysis

**What happens without the fix**: If a scan fires at 10:31 ET, the Alpaca bars include a partial 10:30 bar still forming. Analysis on that partial bar can produce false signals.

**What the fix does**: `getCompletedBars()` in `executor.ts` strips the last bar if it hasn't been closed for at least 30 seconds. Logs show:
```
[AUTO_TRADER][CANDLE_CHECK] Candle completeness for AAPL | {"barComplete":false,"barsTotal":41,"barsComplete":40}
```

**If bars are insufficient** (< 20 complete 5-min bars):
- Could mean: market just opened and not enough history in the IEX feed
- Could mean: symbol is newly listed or thinly traded
- Logs: `[AUTO_TRADER][CANDLE_CHECK] Insufficient completed bars for AAPL: 15 complete`

---

## Symptom: Order rejected by Alpaca

**Logs**: `[AUTO_TRADER][ORDER_RESULT] Order rejected by Alpaca: <reason>`

Common Alpaca rejection reasons:
- `insufficient buying power` → reduce `auto_risk_amount` or position size
- `market is closed` → scan ran outside regular hours; check session window
- `fractional orders not supported for this symbol` → quantity rounds to < 1
- `duplicate client_order_id` → handled automatically (idempotency logic reuses the existing order)
- `account restricted` → Alpaca account issue (Pattern Day Trader restriction, etc.)

---

## Useful diagnostic queries

```sql
-- Recent auto decisions
SELECT created_at, symbol, action, reason, confluence_score
FROM auto_decision_log
ORDER BY created_at DESC
LIMIT 50;

-- Count of each action type today
SELECT action, count(*) FROM auto_decision_log
WHERE created_at > current_date
GROUP BY action ORDER BY count DESC;

-- Engine state
SELECT * FROM auto_engine_state;

-- User auto config
SELECT user_id, auto_mode_enabled, auto_dry_run,
       auto_session_start, auto_session_end,
       auto_max_trades_per_day, auto_risk_amount
FROM user_settings;

-- Today's trades
SELECT symbol, side, status, entry_price, pnl, created_at
FROM trades WHERE created_at > current_date;
```

---

## Environment variables checklist

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Hard required | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Hard required | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Hard required | Admin client (bypasses RLS) |
| `CRON_SECRET` | Soft required | Authenticates cron callers |
| `ALPACA_API_KEY` | Soft required | Fallback trading key |
| `ALPACA_SECRET_KEY` | Soft required | Fallback trading secret |

Hard required = route returns 500 if missing. Soft required = warning logged; per-user keys still work.
