/**
 * Risk Governance
 *
 * Enforces hard limits before any auto-execution:
 * - Max risk per trade (1%)
 * - Max trades per day
 * - Daily realized loss stop
 * - Per-symbol cooldown
 * - Session window (NY hours)
 */

export interface RiskGovernanceConfig {
  maxRiskPercentPerTrade: number;
  maxTradesPerDay: number;
  dailyLossStopPercent: number;
  symbolCooldownMinutes: number;
  sessionStart: string; // "HH:mm"
  sessionEnd: string;   // "HH:mm"
}

export interface RiskCheckInput {
  userId: string;
  symbol: string;
  riskAmount: number;
  accountBalance: number;
  todayTradeCount: number;
  todayRealizedPnl: number;
  lastTradeBySymbol: { symbol: string; closedAt: string } | null;
}

export interface RiskCheckResult {
  allowed: boolean;
  reason?: "ok" | "max_trades" | "daily_loss" | "cooldown" | "session" | "risk_percent";
  message: string;
}

const NY_TIMEZONE = "America/New_York";

function isWithinSession(sessionStart: string, sessionEnd: string): boolean {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const current = `${hour}:${minute}`;

  // Handle overnight session (e.g. 21:00 - 04:00)
  if (sessionStart > sessionEnd) {
    return current >= sessionStart || current <= sessionEnd;
  }
  return current >= sessionStart && current <= sessionEnd;
}

function parseTime(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function minutesSince(timestamp: string): number {
  const then = new Date(timestamp).getTime();
  const now = Date.now();
  return (now - then) / (1000 * 60);
}

export function checkRiskGovernance(
  config: RiskGovernanceConfig,
  input: RiskCheckInput
): RiskCheckResult {
  const riskPercent = (input.riskAmount / input.accountBalance) * 100;

  if (riskPercent > config.maxRiskPercentPerTrade) {
    return {
      allowed: false,
      reason: "risk_percent",
      message: `Risk ${riskPercent.toFixed(2)}% exceeds max ${config.maxRiskPercentPerTrade}% per trade.`,
    };
  }

  if (input.todayTradeCount >= config.maxTradesPerDay) {
    return {
      allowed: false,
      reason: "max_trades",
      message: `Max ${config.maxTradesPerDay} trades/day reached (${input.todayTradeCount}).`,
    };
  }

  const dailyLossPercent =
    input.accountBalance > 0
      ? (Math.abs(Math.min(0, input.todayRealizedPnl)) / input.accountBalance) * 100
      : 0;

  if (input.todayRealizedPnl < 0 && dailyLossPercent >= config.dailyLossStopPercent) {
    return {
      allowed: false,
      reason: "daily_loss",
      message: `Daily loss stop triggered (${dailyLossPercent.toFixed(2)}% >= ${config.dailyLossStopPercent}%).`,
    };
  }

  if (input.lastTradeBySymbol?.symbol === input.symbol) {
    const mins = minutesSince(input.lastTradeBySymbol.closedAt);
    if (mins < config.symbolCooldownMinutes) {
      return {
        allowed: false,
        reason: "cooldown",
        message: `Symbol ${input.symbol} in cooldown (${Math.ceil(config.symbolCooldownMinutes - mins)} min left).`,
      };
    }
  }

  if (!isWithinSession(config.sessionStart, config.sessionEnd)) {
    return {
      allowed: false,
      reason: "session",
      message: `Outside session window (${config.sessionStart}-${config.sessionEnd} ET).`,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    message: "All risk checks passed.",
  };
}
