import { getSessionContext, normalizeHhmm } from "./market-session";
import { autoLog } from "./logger";

export interface RiskGovernanceConfig {
  maxRiskPercentPerTrade: number;
  maxTradesPerDay: number;
  dailyLossStopPercent: number;
  symbolCooldownMinutes: number;

  sessionStart: string;

  sessionEnd: string;

  _debugSimulateEt?: string;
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
  reason: "ok" | "session" | "max_trades" | "daily_loss" | "cooldown" | "risk_percent";
  message: string;
}

export function getSessionDebugInfo(
  sessionStart: string,
  sessionEnd: string,
  options?: { simulateEt?: string }
) {
  const ctx = getSessionContext(sessionStart, sessionEnd, options);
  return {
    nowUtcIso: ctx.utcIso,
    currentEt: ctx.etHhmm,
    sessionStart: ctx.sessionStart,
    sessionEnd: ctx.sessionEnd,
    inWindow: ctx.inSessionWindow,
    hour: ctx.etHhmm.split(":")[0],
    minute: ctx.etHhmm.split(":")[1],
    marketOpen: ctx.marketOpen,
    ...(ctx.simulated ? { simulated: true } : {}),
  };
}

function minutesSince(isoTimestamp: string): number {
  return (Date.now() - new Date(isoTimestamp).getTime()) / 60_000;
}

export function checkRiskGovernance(
  config: RiskGovernanceConfig,
  input: RiskCheckInput
): RiskCheckResult {
  const normStart = normalizeHhmm(config.sessionStart);
  const normEnd = normalizeHhmm(config.sessionEnd);

  const sessionCtx = getSessionContext(normStart, normEnd, {
    ...(config._debugSimulateEt ? { simulateEt: config._debugSimulateEt } : {}),
  });

  autoLog.info("SESSION_CHECK", `Session window check for ${input.symbol}`, {
    userId: input.userId,
    symbol: input.symbol,
    utcTime: sessionCtx.utcIso,
    etTime: sessionCtx.etHhmm,
    sessionStart: sessionCtx.sessionStart,
    sessionEnd: sessionCtx.sessionEnd,
    inSessionWindow: sessionCtx.inSessionWindow,
    marketOpen: sessionCtx.marketOpen,
    simulated: sessionCtx.simulated,
  });

  if (!sessionCtx.inSessionWindow) {
    return {
      allowed: false,
      reason: "session",
      message: `Outside session window (${normStart}–${normEnd} ET). Current ET: ${sessionCtx.etHhmm}.`,
    };
  }

  if (input.todayTradeCount >= config.maxTradesPerDay) {
    return {
      allowed: false,
      reason: "max_trades",
      message: `Max ${config.maxTradesPerDay} trades/day reached (${input.todayTradeCount} today).`,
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
      message: `Daily loss stop triggered: ${dailyLossPercent.toFixed(2)}% ≥ ${config.dailyLossStopPercent}% limit (P&L: $${input.todayRealizedPnl.toFixed(2)}).`,
    };
  }

  if (input.lastTradeBySymbol?.symbol === input.symbol) {
    const elapsed = minutesSince(input.lastTradeBySymbol.closedAt);
    const remaining = config.symbolCooldownMinutes - elapsed;
    if (remaining > 0) {
      return {
        allowed: false,
        reason: "cooldown",
        message: `${input.symbol} in cooldown: ${Math.ceil(remaining)} min remaining (${config.symbolCooldownMinutes} min cooldown).`,
      };
    }
  }

  const riskPercent =
    input.accountBalance > 0
      ? (input.riskAmount / input.accountBalance) * 100
      : Infinity;

  if (riskPercent > config.maxRiskPercentPerTrade) {
    return {
      allowed: false,
      reason: "risk_percent",
      message: `Risk ${riskPercent.toFixed(2)}% exceeds max ${config.maxRiskPercentPerTrade}% per trade (risk $${input.riskAmount} on $${input.accountBalance.toFixed(0)} balance).`,
    };
  }

  return {
    allowed: true,
    reason: "ok",
    message: "All risk checks passed.",
  };
}
