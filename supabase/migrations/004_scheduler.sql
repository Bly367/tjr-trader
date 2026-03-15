-- Scheduler checkpoint and scan ledger
--
-- scheduler_checkpoint: single-row table that tracks the last successfully
-- processed 5-minute candle boundary. Used for catch-up logic: if cron-job.org
-- fires late (or was down), the trigger endpoint can re-evaluate every missed
-- 5-minute window in order.
--
-- scheduler_scan_ledger: append-only audit table recording every scheduled
-- trigger attempt. Provides observability, duplicate protection, and a
-- heartbeat record that confirms the bot is alive.

-- ---------------------------------------------------------------------------
-- Checkpoint table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS scheduler_checkpoint (
  id                       TEXT PRIMARY KEY DEFAULT 'global',
  last_processed_boundary  TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Ensure the global row always exists
INSERT INTO scheduler_checkpoint (id) VALUES ('global')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Scan ledger table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS scheduler_scan_ledger (
  id               UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  boundary_ts      TIMESTAMPTZ NOT NULL,
  trigger_source   TEXT NOT NULL DEFAULT 'unknown',
  triggered_at     TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  market_open      BOOLEAN,
  in_session_window BOOLEAN,
  scanned          INTEGER DEFAULT 0,
  executed         INTEGER DEFAULT 0,
  blocked          INTEGER DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'completed'
                     CHECK (status IN (
                       'completed',
                       'skipped_stale',
                       'skipped_session',
                       'skipped_duplicate',
                       'error'
                     )),
  error_message    TEXT,
  created_at       TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Unique index on boundary_ts: one ledger row per 5-min boundary slot.
-- ON CONFLICT DO UPDATE in application code lets retries overwrite error rows.
CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_boundary
  ON scheduler_scan_ledger (boundary_ts);

CREATE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_created_at
  ON scheduler_scan_ledger (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_status
  ON scheduler_scan_ledger (status);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

ALTER TABLE scheduler_checkpoint ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_scan_ledger ENABLE ROW LEVEL SECURITY;

-- Checkpoint is managed exclusively by the service role (admin client);
-- no direct user access needed.
-- (No public policies — service role bypasses RLS.)

-- Dashboard users can read the scan ledger for observability.
CREATE POLICY "Authenticated users can read scan ledger"
  ON scheduler_scan_ledger
  FOR SELECT
  USING (auth.role() = 'authenticated');
