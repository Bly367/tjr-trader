# 5-Minute Catch-Up Processing

## The Problem

A naive scheduler assumes every trigger fires exactly on time. In practice:

- cron-job.org can be delayed by a few seconds to a few minutes
- cron-job.org can be briefly unavailable
- Vercel cold-start can add latency
- Network hiccups can cause missed triggers

Without catch-up logic, missed triggers mean missed candle evaluations with no
recovery path.

---

## The Solution: Checkpoint-Based Catch-Up

The trigger endpoint maintains a **checkpoint** — the UTC timestamp of the last
5-minute candle boundary that was fully processed. On every trigger:

1. Compute the **current completed boundary** (most recently settled 5-min candle)
2. Read the **last checkpoint** from Supabase
3. Enumerate every missed boundary between (last checkpoint + 5min) and current boundary
4. Process each missed boundary in chronological order
5. Advance the checkpoint after each processed window

### Visual Example

```
Timeline (each slot = 5 min):
  ┌───────────────────────────────────────────────────────┐
  │ 13:00 │ 13:05 │ 13:10 │ 13:15 │ 13:20 │ 13:25 │ now  │
  └───────────────────────────────────────────────────────┘
     ✓      ✓      ✓     MISSED  MISSED    ← trigger fires at 13:27

Checkpoint before trigger:  13:10
Current completed boundary:  13:25 (settled at 13:25:30)

getMissedBoundaries(13:10, 13:25):
  → [13:15, 13:20, 13:25]   (3 missed boundaries to process)
```

---

## Boundary Math

A 5-minute boundary is the UTC timestamp of the **opening** of a 5-minute candle.

The "current completed boundary" is calculated as:

```typescript
// A candle opening at T closes at T+5min.
// With 30-second Alpaca settlement buffer, it's "complete" at T+5:30.
// We floor (now − 5:30) to the nearest 5-minute slot.
const adjustedMs = now.getTime() - (5 * 60 + 30) * 1_000;
const boundary = new Date(Math.floor(adjustedMs / (5 * 60_000)) * (5 * 60_000));
```

Examples:

| Wall clock (`now`) | Boundary returned | Reasoning |
|---|---|---|
| 14:07:00 UTC | 14:00:00 UTC | 14:05:30 has passed (14:00 candle complete) |
| 14:05:45 UTC | 14:00:00 UTC | 14:05:30 has passed (14:00 candle complete) |
| 14:05:25 UTC | 13:55:00 UTC | 14:05:30 has NOT passed (14:00 candle still settling) |
| 14:10:00 UTC | 14:05:00 UTC | 14:10:30 has not passed; 14:05:30 has |

---

## Completed Candle Requirements

The analysis pipeline in `executor.ts` only operates on **complete** candles:

- `getCompletedBars()` strips the last bar from Alpaca's response if it hasn't
  fully closed yet (uses the same 30-second buffer)
- Minimum of 20 complete bars required for meaningful strategy analysis
- If the latest bar is still forming, the scan returns `blocked_confluence`
  naturally — no wasted order attempts

Because catch-up boundaries are always at least 5 minutes old, their candles
are always complete by the time the catch-up scan runs.

---

## Max Stale Delay

Windows older than `MAX_STALE_CANDLE_MINUTES` (default: 30 minutes) are skipped.

**Why**: Acting on a 35-minute-old signal is dangerous. The market price may have
moved far from the signal's entry zone, making the risk/reward invalid. The
strategy analysis was designed for fresh setups.

The threshold is configurable via the `MAX_STALE_CANDLE_MINUTES` environment
variable (Vercel Project Settings → Environment Variables). Valid range: 5–60 minutes.

```typescript
export function isBoundaryStale(
  boundary: Date,
  maxStaleMinutes: number = 30,
  now: Date = new Date()
): boolean {
  const ageMs = now.getTime() - boundary.getTime();
  return ageMs > maxStaleMinutes * 60_000;
}
```

### Example Catch-Up Scenarios

| Scenario | cron-job.org down for | Windows missed | Stale at 30min limit |
|---|---|---|---|
| Brief delay | 7 minutes | 1 | 0 skipped → all processed |
| Short outage | 20 minutes | 4 | 0 skipped → all processed |
| Longer outage | 45 minutes | 9 | 3 skipped (oldest 3 > 30min old) |
| Extended outage | 2 hours | 24 | Most skipped — only last 30min processed |

---

## Checkpoint Storage

The checkpoint is stored in the `scheduler_checkpoint` table (single global row):

```sql
CREATE TABLE scheduler_checkpoint (
  id                       TEXT PRIMARY KEY DEFAULT 'global',
  last_processed_boundary  TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ DEFAULT NOW()
);
```

The endpoint upserts this row after successfully completing each boundary's scan.

### First Run Behaviour

On the first ever trigger (no checkpoint row), `getMissedBoundaries()` returns
only `[currentBoundary]` — it does not attempt to backfill historical windows.
This prevents an unbounded catch-up storm on initial deployment.

---

## Scan Ledger

Every boundary attempt is recorded in `scheduler_scan_ledger`:

```sql
boundary_ts      TIMESTAMPTZ UNIQUE NOT NULL  -- the 5-min candle start time
trigger_source   TEXT                          -- 'cron-job.org', 'manual', etc.
triggered_at     TIMESTAMPTZ                   -- when the trigger arrived
market_open      BOOLEAN                       -- was market open at boundary?
in_session_window BOOLEAN                      -- in user session window?
scanned          INTEGER                       -- symbols evaluated
executed         INTEGER                       -- orders placed
blocked          INTEGER                       -- symbols blocked
status           TEXT                          -- completed / skipped_* / error
error_message    TEXT                          -- error detail if status=error
```

The `UNIQUE` constraint on `boundary_ts` enables the idempotency check:
`isLedgerDuplicate()` queries for `status = 'completed'` on the boundary.

---

## Related Files

| File | Purpose |
|---|---|
| `src/lib/trading/scheduler-boundaries.ts` | All boundary math, checkpoint, and ledger functions |
| `src/app/api/auto-trade/trigger/route.ts` | The trigger endpoint that orchestrates catch-up |
| `supabase/migrations/004_scheduler.sql` | DB schema for checkpoint + ledger |
| `src/lib/trading/market-session.ts` | Candle completeness (`getCompletedBars`, `isBarComplete`) |
