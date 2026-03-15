# Scheduling and Session Logic

## Scheduler sources

There are two independent scheduler mechanisms. Both call the same endpoint.

### 1. Vercel Cron (`vercel.json`)

```json
{
  "crons": [{
    "path": "/api/auto-trade/scan",
    "schedule": "*/5 13-21 * * 1-5"
  }]
}
```

- Sends a `GET` request with `Authorization: Bearer <CRON_SECRET>`.
- **Vercel Pro/Enterprise**: fires every 5 minutes, covering 13:00–21:00 UTC Mon–Fri.
- **Vercel Hobby**: minimum frequency is once per day. The `*/5` pattern will not work. Use GitHub Actions instead.
- `CRON_SECRET` must be set as a Vercel environment variable.

### 2. GitHub Actions (`.github/workflows/auto-scan.yml`)

```yaml
schedule:
  - cron: "*/5 13-21 * * 1-5"
```

- Sends a `POST` request.
- Requires two GitHub Actions secrets:
  - `CRON_SECRET`: must match the value in the deployment env
  - `DEPLOY_URL`: e.g. `https://yourapp.vercel.app`
- **This is the only way to achieve 5-minute frequency on Vercel Hobby plans.**

## UTC coverage rationale

| Season | UTC offset | Market open ET | Market open UTC | Market close ET | Market close UTC |
|---|---|---|---|---|---|
| Winter (EST) | −5 | 09:30 | 14:30 | 16:00 | 21:00 |
| Summer (EDT) | −4 | 09:30 | 13:30 | 16:00 | 20:00 |

Starting at `13:xx` UTC covers both seasons. The risk-governance session window (`09:30`–`16:00` ET) acts as the fine-grained gate; scans that fire at 13:00 UTC (before 9:30 AM ET) are simply blocked by the session check and do no harm.

## Session window evaluation (`market-session.ts`)

**Single source of truth**: `src/lib/trading/market-session.ts`

Key functions:

| Function | Purpose |
|---|---|
| `getCurrentEt(now?)` | Returns current ET time as `{hour, minute, hhmm, utcIso}` |
| `normalizeHhmm(raw)` | Parses any time string to zero-padded `"HH:mm"`. Handles `"9:30"`, `"09:30:00"`, `"09:30:00+00"` |
| `isWithinSessionWindow(time, start, end)` | Inclusive boundary check; handles overnight sessions |
| `isMarketHours(now?)` | Weekday + 09:30–16:00 ET check (no holiday calendar) |
| `getSessionContext(start, end, opts?)` | Full context object for logging and debug endpoints |

**Simulation override**: pass `options.simulateEt = "14:30"` to override the real clock. Used by the debug endpoint and "Scan (sim 2:30 ET)" UI button. Never set in production cron calls.

## Candle completeness (`market-session.ts`)

Alpaca bar endpoints include the **current in-progress bar** by default. Analysing a partial candle produces misleading signals.

Key functions:

| Function | Purpose |
|---|---|
| `isBarComplete(timestamp, timeframeMinutes, bufferSeconds?)` | True if `now >= barClose + buffer` (default buffer: 30s) |
| `getCompletedBars(bars, timeframeMinutes)` | Strips the last bar if not yet complete |

**Minimum effective scan interval** for a 5Min strategy: 5 minutes 30 seconds. At 5:29 after bar open, the bar is not considered complete yet.

## Common failure modes

### Scans not running at all

1. **GitHub Actions secrets not set**: workflow validates `CRON_SECRET` and `DEPLOY_URL` and exits with code 1 if either is missing. Check Actions tab for red X runs.
2. **CRON_SECRET mismatch**: the cron sends a valid-looking Bearer token, but it doesn't match the deployment env var. Results in `401 Unauthorized` from the route.
3. **Vercel Hobby plan**: `*/5` cron pattern is ignored; only once-per-day fires.
4. **Engine kill-switch**: `auto_engine_state.enabled = false`. Check via UI "Engine Status" card.

### Scans running but all blocked_session

1. **User session window doesn't cover the scan time**. Example: session set to `09:30–10:00`, Vercel fires at 10:30 AM EDT → blocked. Widen the session end or use GitHub Actions for more granular coverage.
2. **EDT vs EST confusion**: if you configured the session assuming EST (UTC-5) but it's summer (EDT, UTC-4), a single-fire Vercel cron at 14:30 UTC = 10:30 AM EDT, not 9:30 AM.
3. **Session times stored incorrectly**: check `auto_session_start` / `auto_session_end` via the Debug Session button on the Auto Trading page.

### Scans running but all blocked_dry_run

`auto_dry_run` defaults to `TRUE` in the schema. Every new user starts in dry-run mode. To enable live trading: Settings → Auto Trading → uncheck "Dry Run".

### Scans running but risk checks block all symbols

Use the Diagnostics endpoint (`GET /api/auto-trade/scan/diagnostics`) which forces dry-run and returns per-symbol details including which risk check failed and why.
