/**
 * Auto-Trader Structured Logger
 *
 * Provides consistent, human-scannable log lines for the entire auto-trading
 * pipeline. Every log line follows the format:
 *
 *   [AUTO_TRADER][TAG] message | {"key":"value",...}
 *
 * This makes it trivial to grep production logs by tag, symbol, or userId.
 *
 * Usage:
 *   autoLog.info("SCAN_START", "Scan triggered", { trigger: "cron", utcTime: "..." })
 *   autoLog.warn("SESSION_CHECK", "Outside window", { etTime: "10:31", ... })
 *   autoLog.error("ERROR", "Order rejected", { symbol: "AAPL", reason: "..." })
 */

export type LogTag =
  // Existing tags
  | "SCAN_START"
  | "SCAN_COMPLETE"
  | "SCAN_ABORT"
  | "SCHEDULE_CHECK"
  | "SESSION_CHECK"
  | "CANDLE_CHECK"
  | "SETUP_ANALYSIS"
  | "RISK_CHECK"
  | "ORDER_SUBMIT"
  | "ORDER_RESULT"
  | "ENV_CHECK"
  | "ERROR"
  // Scheduler / trigger lifecycle tags
  | "TRIGGER_RECEIVED"
  | "AUTH_VALIDATED"
  | "ENV_VALIDATED"
  | "BOUNDARY_CHECK"
  | "CHECKPOINT_READ"
  | "MISSED_WINDOWS_COMPUTED"
  | "WINDOW_EVALUATION"
  | "STALE_SIGNAL_SKIP"
  | "DUPLICATE_GUARD_SKIP"
  | "CHECKPOINT_WRITE"
  | "RUN_COMPLETE";

export interface LogPayload {
  trigger?: string;
  userId?: string;
  symbol?: string;
  utcTime?: string;
  etTime?: string;
  sessionStart?: string;
  sessionEnd?: string;
  marketOpen?: boolean | null;
  inSessionWindow?: boolean;
  simulated?: boolean;
  timeframe?: string;
  latestBarTime?: string;
  barComplete?: boolean;
  barsTotal?: number;
  barsComplete?: number;
  confluenceScore?: number;
  threshold?: number;
  dryRun?: boolean;
  cooldownMins?: number;
  cooldownRemaining?: number;
  maxTradesPerDay?: number;
  todayTradeCount?: number;
  dailyPnl?: number;
  dailyLossStopPct?: number;
  riskPercent?: number;
  maxRiskPct?: number;
  reason?: string;
  allowed?: boolean;
  orderId?: string;
  orderType?: string;
  orderSide?: string;
  orderQty?: number;
  orderPrice?: number;
  stopPrice?: number;
  takeProfit?: number;
  engineEnabled?: boolean;
  scanned?: number;
  tradeable?: number;
  executed?: number;
  blocked?: number;
  elapsedMs?: number;
  // Scheduler / checkpoint fields
  triggerSource?: string;
  boundaryTs?: string;
  lastCheckpoint?: string | null;
  missedWindowCount?: number;
  isStale?: boolean;
  isDuplicate?: boolean;
  staleAgeMinutes?: number;
  maxStaleMinutes?: number;
  windowsProcessed?: number;
  windowsSkippedStale?: number;
  windowsSkippedDuplicate?: number;
  decisionReason?: string;
  [key: string]: unknown;
}

function formatLog(tag: LogTag, message: string, payload?: LogPayload): string {
  const base = `[AUTO_TRADER][${tag}] ${message}`;
  if (!payload || Object.keys(payload).length === 0) return base;
  return `${base} | ${JSON.stringify(payload)}`;
}

const silent = () =>
  process.env.AUTO_LOG_SILENT === "1" || process.env.AUTO_LOG_SILENT === "true";

export const autoLog = {
  info(tag: LogTag, message: string, payload?: LogPayload): void {
    if (silent()) return;
    console.log(formatLog(tag, message, payload));
  },
  warn(tag: LogTag, message: string, payload?: LogPayload): void {
    if (silent()) return;
    console.warn(formatLog(tag, message, payload));
  },
  error(tag: LogTag, message: string, payload?: LogPayload): void {
    // Errors still emit unless explicitly silenced (benches/tests).
    if (silent()) return;
    console.error(formatLog(tag, message, payload));
  },
};
