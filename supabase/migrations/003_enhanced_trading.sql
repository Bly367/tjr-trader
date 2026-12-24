DO $$
DECLARE
  r record;
BEGIN
  FOR r IN (
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'auto_decision_log'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%action%'
  ) LOOP
    EXECUTE format('ALTER TABLE auto_decision_log DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE auto_decision_log ADD CONSTRAINT auto_decision_log_action_check CHECK (
  action IN (
    'executed', 'blocked_confluence', 'blocked_risk', 'blocked_session',
    'blocked_cooldown', 'blocked_daily_limit', 'blocked_daily_loss', 'blocked_dry_run',
    'managed_breakeven', 'managed_trail', 'skipped_regime', 'limit_placed', 'limit_expired'
  )
);

ALTER TABLE auto_decision_log ADD COLUMN IF NOT EXISTS regime TEXT;

ALTER TABLE trades ADD COLUMN IF NOT EXISTS entry_type TEXT DEFAULT 'market';

