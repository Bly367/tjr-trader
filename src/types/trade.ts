export type TradeStatus = "pending" | "open" | "closed" | "cancelled";
export type TradeSide = "buy" | "sell";
export type ReasoningPhase = "pre_trade" | "during_trade" | "post_trade";

export interface Trade {
  id: string;
  user_id: string;
  symbol: string;
  side: TradeSide;
  entry_price: number;
  stop_loss: number;
  take_profit: number;
  quantity: number;
  risk_amount: number;
  rr_ratio: number;
  status: TradeStatus;
  pnl: number | null;
  opened_at: string;
  closed_at: string | null;
  alpaca_order_id: string | null;
  created_at: string;
}

export interface TradeReasoning {
  id: string;
  trade_id: string;
  phase: ReasoningPhase;
  step: string;
  description: string;
  passed: boolean;
  details: Record<string, unknown>;
  created_at: string;
}

export interface UserSettings {
  id: string;
  user_id: string;
  alpaca_api_key: string | null;
  alpaca_secret_key: string | null;
  is_paper_trading: boolean;
  default_risk_percent: number;
  default_rr_ratio: number;
  watchlist: string[];
  auto_mode_enabled?: boolean;
  auto_max_trades_per_day?: number;
  auto_daily_loss_stop_percent?: number;
  auto_session_start?: string;
  auto_session_end?: string;
  auto_symbol_cooldown_minutes?: number;
  auto_dry_run?: boolean;
  auto_risk_amount?: number;
  created_at: string;
  updated_at: string;
}

export interface TradeSetupRequest {
  symbol: string;
  risk_amount: number;
  rr_ratio: number;
}

export type EntryType = "market" | "limit";

export interface TradeAnalysis {
  symbol: string;
  side: TradeSide;
  entry_price: number;
  stop_loss: number;
  take_profit: number;
  quantity: number;
  risk_amount: number;
  rr_ratio: number;
  confidence_score: number;
  reasoning: ReasoningStep[];
  entry_type?: EntryType;
  limit_price?: number; // For limit orders: price at zone boundary
}

export interface ReasoningStep {
  step: string;
  description: string;
  passed: boolean;
  details: Record<string, unknown>;
}
