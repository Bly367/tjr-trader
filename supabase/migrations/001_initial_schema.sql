-- User settings table
CREATE TABLE IF NOT EXISTS user_settings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE NOT NULL,
  alpaca_api_key TEXT,
  alpaca_secret_key TEXT,
  is_paper_trading BOOLEAN DEFAULT TRUE NOT NULL,
  default_risk_percent NUMERIC(5,2) DEFAULT 1.0 NOT NULL,
  default_rr_ratio NUMERIC(5,2) DEFAULT 3.0 NOT NULL,
  watchlist TEXT[] DEFAULT ARRAY['AAPL', 'MSFT', 'TSLA', 'NVDA', 'SPY']::TEXT[],
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Trades table
CREATE TABLE IF NOT EXISTS trades (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  entry_price NUMERIC(12,4) NOT NULL,
  stop_loss NUMERIC(12,4) NOT NULL,
  take_profit NUMERIC(12,4) NOT NULL,
  quantity NUMERIC(12,6) NOT NULL,
  risk_amount NUMERIC(12,4) NOT NULL,
  rr_ratio NUMERIC(5,2) NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL CHECK (status IN ('pending', 'open', 'closed', 'cancelled')),
  pnl NUMERIC(12,4),
  opened_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  closed_at TIMESTAMPTZ,
  alpaca_order_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Trade reasoning table
CREATE TABLE IF NOT EXISTS trade_reasoning (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  trade_id UUID REFERENCES trades(id) ON DELETE CASCADE NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('pre_trade', 'during_trade', 'post_trade')),
  step TEXT NOT NULL,
  description TEXT NOT NULL,
  passed BOOLEAN NOT NULL,
  details JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Trade signals table
CREATE TABLE IF NOT EXISTS trade_signals (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  symbol TEXT NOT NULL,
  signal_type TEXT NOT NULL CHECK (signal_type IN (
    'demand_zone', 'supply_zone', 'order_block',
    'fair_value_gap', 'break_of_structure', 'liquidity_sweep'
  )),
  timeframe TEXT NOT NULL,
  price_level NUMERIC(12,4) NOT NULL,
  confidence NUMERIC(5,2) NOT NULL,
  reasoning TEXT,
  status TEXT DEFAULT 'active' NOT NULL CHECK (status IN ('active', 'expired', 'triggered')),
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Indexes
CREATE INDEX idx_trades_user_id ON trades(user_id);
CREATE INDEX idx_trades_status ON trades(status);
CREATE INDEX idx_trade_reasoning_trade_id ON trade_reasoning(trade_id);
CREATE INDEX idx_trade_signals_user_id ON trade_signals(user_id);
CREATE INDEX idx_trade_signals_symbol ON trade_signals(symbol);

-- Row Level Security
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE trade_reasoning ENABLE ROW LEVEL SECURITY;
ALTER TABLE trade_signals ENABLE ROW LEVEL SECURITY;

-- RLS Policies
CREATE POLICY "Users can view own settings" ON user_settings
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own settings" ON user_settings
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own settings" ON user_settings
  FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can view own trades" ON trades
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own trades" ON trades
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own trades" ON trades
  FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can view own trade reasoning" ON trade_reasoning
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM trades WHERE trades.id = trade_reasoning.trade_id AND trades.user_id = auth.uid())
  );
CREATE POLICY "Users can insert own trade reasoning" ON trade_reasoning
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM trades WHERE trades.id = trade_reasoning.trade_id AND trades.user_id = auth.uid())
  );

CREATE POLICY "Users can view own signals" ON trade_signals
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own signals" ON trade_signals
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update own signals" ON trade_signals
  FOR UPDATE USING (auth.uid() = user_id);

-- Auto-create user_settings row on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.user_settings (user_id)
  VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
