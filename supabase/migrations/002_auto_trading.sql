-- Auto-trading configuration columns on user_settings
ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS auto_mode_enabled BOOLEAN DEFAULT FALSE NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_max_trades_per_day INTEGER DEFAULT 3 NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_daily_loss_stop_percent NUMERIC(5,2) DEFAULT 2.5 NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_session_start TIME DEFAULT '09:30' NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_session_end TIME DEFAULT '16:00' NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_symbol_cooldown_minutes INTEGER DEFAULT 60 NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_dry_run BOOLEAN DEFAULT TRUE NOT NULL,
  ADD COLUMN IF NOT EXISTS auto_risk_amount NUMERIC(12,4) DEFAULT 10 NOT NULL;

-- Global engine state (single row, kill switch)
CREATE TABLE IF NOT EXISTS auto_engine_state (
  id TEXT PRIMARY KEY DEFAULT 'global',
  enabled BOOLEAN DEFAULT FALSE NOT NULL,
  last_scan_at TIMESTAMPTZ,
  last_decision TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

INSERT INTO auto_engine_state (id, enabled) VALUES ('global', FALSE)
ON CONFLICT (id) DO NOTHING;

-- Decision log for blocked/executed auto trades (audit trail)
CREATE TABLE IF NOT EXISTS auto_decision_log (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  symbol TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('executed', 'blocked_confluence', 'blocked_risk', 'blocked_session', 'blocked_cooldown', 'blocked_daily_limit', 'blocked_daily_loss', 'blocked_dry_run')),
  reason TEXT,
  confluence_score NUMERIC(5,2),
  details JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auto_decision_log_user_id ON auto_decision_log(user_id);
CREATE INDEX IF NOT EXISTS idx_auto_decision_log_created_at ON auto_decision_log(created_at);

ALTER TABLE auto_engine_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE auto_decision_log ENABLE ROW LEVEL SECURITY;

-- RLS: users can read engine state (for dashboard)
CREATE POLICY "Anyone can read engine state" ON auto_engine_state
  FOR SELECT USING (true);

-- Only service role can update engine state (via admin client)
-- RLS: users can view own decision logs
CREATE POLICY "Users can view own decision logs" ON auto_decision_log
  FOR SELECT USING (auth.uid() = user_id);
