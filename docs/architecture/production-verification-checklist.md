# Production Verification Checklist

Use this checklist after deploying the scheduler setup to confirm everything is
wired up correctly end-to-end.

---

## Pre-Flight: Environment Variables

Verify these are set in Vercel Project Settings → Environment Variables (Production):

- [ ] `CRON_SECRET` — non-empty, 32+ character random string
- [ ] `NEXT_PUBLIC_SUPABASE_URL` — your Supabase project URL
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY` — your Supabase anon key
- [ ] `SUPABASE_SERVICE_ROLE_KEY` — your Supabase service role key
- [ ] `ALPACA_API_KEY` — Alpaca API key (paper or live)
- [ ] `ALPACA_SECRET_KEY` — Alpaca secret key

---

## Pre-Flight: Database Migration

Confirm migration 004 has been applied to your Supabase project:

```sql
-- Run in Supabase SQL Editor to verify:
SELECT id, last_processed_boundary, updated_at FROM scheduler_checkpoint;
-- Should return 1 row: id='global', last_processed_boundary=NULL
```

```sql
SELECT COUNT(*) FROM scheduler_scan_ledger;
-- Should return 0 (or more if already running)
```

---

## Step 1: Verify the Endpoint Responds Correctly

**Test 1: Unauthorized rejection (no token)**

```bash
curl -X POST https://your-app.vercel.app/api/auto-trade/trigger
```

Expected: `HTTP 401` with `{ "success": false, "error": "Unauthorized" }`

**Test 2: GET method rejection**

```bash
curl https://your-app.vercel.app/api/auto-trade/trigger
```

Expected: `HTTP 405` with `{ "error": "Method Not Allowed..." }`

**Test 3: Authorized POST**

```bash
curl -X POST https://your-app.vercel.app/api/auto-trade/trigger \
  -H "x-cron-secret: YOUR_CRON_SECRET_HERE" \
  -H "Content-Type: application/json"
```

Expected: `HTTP 200` with `{ "success": true, "windows": [...], ... }`

---

## Step 2: Verify Auth in Vercel Logs

In Vercel → your project → Logs, after the authorized POST, look for:

```
[AUTO_TRADER][TRIGGER_RECEIVED] Scheduled trigger received | {"triggerSource":"...","utcTime":"..."}
[AUTO_TRADER][AUTH_VALIDATED] Trigger authentication passed | {"authMethod":"x-cron-secret"}
[AUTO_TRADER][ENV_VALIDATED] Environment validation passed | {"ok":true,...}
[AUTO_TRADER][CHECKPOINT_READ] Checkpoint read from Supabase | {"lastCheckpoint":null,"isFirstRun":true}
[AUTO_TRADER][MISSED_WINDOWS_COMPUTED] Missed boundaries computed | {"missedWindowCount":1,...}
```

Confirm:
- [ ] `AUTH_VALIDATED` appears (not `401` rejection log)
- [ ] `ENV_VALIDATED` shows `ok: true`
- [ ] `CHECKPOINT_READ` shows the correct checkpoint (null on first run)
- [ ] `MISSED_WINDOWS_COMPUTED` shows `missedWindowCount: 1` (or more for catch-up)

---

## Step 3: Verify 5-Minute Window Evaluations

After several cron-job.org triggers, check Vercel Logs for a pattern like:

```
[AUTO_TRADER][WINDOW_EVALUATION] Evaluating 5-min window | {"boundaryTs":"2026-03-15T14:30:00.000Z",...}
[AUTO_TRADER][SESSION_CHECK] Market session check for boundary | {"marketOpen":true,"inSessionWindow":true}
[AUTO_TRADER][SCAN_START] Auto-scan cycle started | {"trigger":"cron",...}
[AUTO_TRADER][RUN_COMPLETE] Scheduled trigger run complete | {"windowsProcessed":1,...}
[AUTO_TRADER][CHECKPOINT_WRITE] Checkpoint advanced | {"boundaryTs":"2026-03-15T14:30:00.000Z"}
```

Confirm:
- [ ] `WINDOW_EVALUATION` appears each cycle during market hours
- [ ] `SESSION_CHECK` shows `marketOpen: true` during 09:30–16:00 ET on weekdays
- [ ] `CHECKPOINT_WRITE` appears after each processed window
- [ ] `CHECKPOINT_READ` on the next trigger shows the updated checkpoint

---

## Step 4: Verify Stale Skip is Working

Simulate a stale-skip by temporarily setting `MAX_STALE_CANDLE_MINUTES=1` in
Vercel env and waiting 2 minutes before the next trigger.

Expected log:

```
[AUTO_TRADER][STALE_SIGNAL_SKIP] Skipping stale boundary | {
  "boundaryTs": "...",
  "staleAgeMinutes": 7,
  "maxStaleMinutes": 1,
  "decisionReason": "Boundary is 7 min old, exceeds max 1 min stale threshold"
}
```

Reset `MAX_STALE_CANDLE_MINUTES` to `30` afterward.

---

## Step 5: Verify Duplicate Protection

Run two POST requests to `/api/auto-trade/trigger` within the same 5-minute slot
(same `currentBoundary`):

First request: processes the window normally.
Second request (same boundary): look for:

```
[AUTO_TRADER][DUPLICATE_GUARD_SKIP] Boundary already processed — skipping | {
  "boundaryTs": "...",
  "isDuplicate": true,
  "decisionReason": "Ledger shows status=completed for this boundary"
}
```

Also confirm in Supabase:
```sql
SELECT boundary_ts, status, scanned, executed
FROM scheduler_scan_ledger
ORDER BY created_at DESC LIMIT 10;
```

- [ ] Only one `completed` row per boundary slot
- [ ] No duplicate `completed` rows for the same `boundary_ts`

---

## Step 6: Verify Dry Run Mode is Obvious

When `auto_dry_run = true` for a user (default), look for:

```
[AUTO_TRADER][SCAN_START] DRY-RUN MODE IS ACTIVE — no real orders will be placed | {
  "userId": "...",
  "userDryRun": true,
  "forceDryRun": false
}
[AUTO_TRADER][ORDER_SUBMIT] DRY-RUN: skipping live order for AAPL | {
  "dryRun": true,
  "hint": "Set auto_dry_run = false in Settings to enable live execution."
}
```

And in `auto_decision_log`:
```sql
SELECT action, reason, created_at FROM auto_decision_log
WHERE action = 'blocked_dry_run'
ORDER BY created_at DESC LIMIT 5;
```

- [ ] `blocked_dry_run` entries appear with full order details in `reason`
- [ ] No actual Alpaca orders were placed (check Alpaca paper dashboard)

---

## Step 7: Verify Alpaca Pipeline is Reachable

Enable live mode (set `auto_dry_run = false` for a test user) and trigger a scan
during market hours. Look for:

```
[AUTO_TRADER][SESSION_CHECK] User session context | {"marketOpen":true,"inSessionWindow":true}
[AUTO_TRADER][CANDLE_CHECK] Candle completeness for AAPL | {"barComplete":true,"barsComplete":198}
[AUTO_TRADER][SETUP_ANALYSIS] Running strategy analysis for AAPL | ...
[AUTO_TRADER][ORDER_SUBMIT] Submitting bracket order for AAPL | {
  "orderSide": "buy",
  "orderType": "limit",
  "orderQty": 0.5,
  "dryRun": false
}
[AUTO_TRADER][ORDER_RESULT] Bracket order accepted by Alpaca | {
  "orderId": "abc123..."
}
```

- [ ] `CANDLE_CHECK` shows `barComplete: true` with ≥20 complete bars
- [ ] `ORDER_SUBMIT` shows `dryRun: false`
- [ ] `ORDER_RESULT` shows `orderId` from Alpaca
- [ ] Order appears in Alpaca paper/live dashboard
- [ ] Row appears in `trades` table in Supabase

---

## Step 8: Verify cron-job.org is Triggering Correctly

In cron-job.org dashboard:

- [ ] Job status shows **"Enabled"**
- [ ] Last execution shows HTTP 200
- [ ] Execution history has entries every 5 minutes
- [ ] No recent failures / alert emails

In Vercel Logs, filter by `[AUTO_TRADER][TRIGGER_RECEIVED]` — you should see
entries arriving every 5 minutes with `triggerSource: "cron-job.org"`.

---

## Step 9: Verify Scan Ledger is Populating

```sql
SELECT
  boundary_ts,
  trigger_source,
  market_open,
  in_session_window,
  scanned,
  executed,
  blocked,
  status,
  created_at
FROM scheduler_scan_ledger
ORDER BY created_at DESC
LIMIT 20;
```

Expected pattern during market hours:

| boundary_ts | status | scanned | executed |
|---|---|---|---|
| 14:35:00 UTC | completed | 5 | 0 |
| 14:30:00 UTC | completed | 5 | 0 |
| 14:25:00 UTC | completed | 5 | 1 |

Expected pattern outside market hours:

| boundary_ts | status |
|---|---|
| 22:00:00 UTC | skipped_session |
| 21:55:00 UTC | skipped_session |

---

## Troubleshooting

### No logs appearing in Vercel

Check that cron-job.org is configured with:
- Correct URL (`/api/auto-trade/trigger`, not `/api/auto-trade/scan`)
- HTTP method: `POST`
- Header `x-cron-secret` set to your `CRON_SECRET` value

### HTTP 401 errors

- Confirm `CRON_SECRET` is set in Vercel environment variables (and re-deployed after setting)
- Confirm the header value in cron-job.org exactly matches — no trailing spaces
- Check both Production and Preview environments if testing on a preview URL

### HTTP 500 "missing required environment variables"

The response body lists which env vars are missing. Set them in Vercel and
trigger a new deployment.

### `windowsProcessed: 0` every cycle

The market is closed (outside 09:30–16:00 ET Mon–Fri) OR the engine kill-switch
is off (`auto_engine_state.enabled = false`). Check:

```sql
SELECT enabled FROM auto_engine_state WHERE id = 'global';
```

If `false`, click "Start Engine" in the auto-trading dashboard UI.

### Orders blocked with `blocked_session`

The user's `auto_session_start`/`auto_session_end` in `user_settings` may be
set to a window that excludes the current time. Use the Debug Session button
in the UI to inspect the session context.
