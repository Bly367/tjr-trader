CREATE TABLE IF NOT EXISTS scheduler_checkpoint (
  id                       TEXT PRIMARY KEY DEFAULT 'global',
  last_processed_boundary  TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

INSERT INTO scheduler_checkpoint (id) VALUES ('global')
ON CONFLICT (id) DO NOTHING;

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_boundary
  ON scheduler_scan_ledger (boundary_ts);

CREATE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_created_at
  ON scheduler_scan_ledger (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_scan_ledger_status
  ON scheduler_scan_ledger (status);

ALTER TABLE scheduler_checkpoint ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_scan_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read scan ledger"
  ON scheduler_scan_ledger
  FOR SELECT
  USING (auth.role() = 'authenticated');

