export interface Bar {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type ZoneType = "supply" | "demand";
export type SignalType =
  | "demand_zone"
  | "supply_zone"
  | "order_block"
  | "fair_value_gap"
  | "break_of_structure"
  | "liquidity_sweep";

export interface SupplyDemandZone {
  type: ZoneType;
  high: number;
  low: number;
  strength: number;
  timestamp: string;
  touchCount: number;
}

export interface OrderBlock {
  type: "bullish" | "bearish";
  high: number;
  low: number;
  volume: number;
  timestamp: string;
}

export interface FairValueGap {
  type: "bullish" | "bearish";
  high: number;
  low: number;
  midpoint: number;
  filled: boolean;
  timestamp: string;
}

export interface BreakOfStructure {
  type: "bullish" | "bearish";
  level: number;
  timestamp: string;
  confirmed: boolean;
}

export interface DailyBias {
  direction: "bullish" | "bearish" | "neutral";
  ma_value: number;
  current_price: number;
  strength: number;
}

export interface TradeSignal {
  id?: string;
  user_id?: string;
  symbol: string;
  signal_type: SignalType;
  timeframe: string;
  price_level: number;
  confidence: number;
  reasoning: string;
  status: "active" | "expired" | "triggered";
  created_at?: string;
}

export interface CandlePatternResult {
  confirmed: boolean;
  pattern: string | null;
  score: number;
  description: string;
}

export interface AggregatedSignal {
  symbol: string;
  side: "buy" | "sell";
  entry_price: number;
  stop_loss: number;
  take_profit: number;
  confidence_score: number;
  zone_high?: number; // For limit order entry
  zone_low?: number;
  signals: {
    supply_demand: SupplyDemandZone | null;
    order_block: OrderBlock | null;
    fair_value_gap: FairValueGap | null;
    break_of_structure: BreakOfStructure | null;
    daily_bias: DailyBias;
    candle_confirmation?: CandlePatternResult;
  };
}
