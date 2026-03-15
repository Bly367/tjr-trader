/**
 * Risk Governance
 *
 * Enforces hard limits before any auto-execution. Checks run in this order
 * (fail-fast — most likely to trip at top):
 *
 *   1. Session window (outside market hours → skip immediately)
 *   2. Max trades per day
 *   3. Daily realized loss stop
 *   4. Per-symbol cooldown
 *   5. Risk % per trade
 *
 * The session check is intentionally first: if it's outside the allowed
 * window there is no point evaluating any of the subsequent guards.
 *
 * All time logic is delegated to market-session.ts; no inline Intl calls here.
 */

import { getSessionContext, normalizeHhmm } from "./market-session";
import { autoLog } from "./logger";

export interface RiskGovernanceConfig {
  maxRiskPercentPerTrade: number;
  maxTradesPerDay: number;
  dailyLossStopPercent: number;
  symbolCooldownMinutes: number;
  /** "HH:mm" – already normalised by caller */
  sessionStart: string;
  /** "HH:mm" – already normalised by caller */
  sessionEnd: string;
  /** Debug only: override ET wall clock (e.g. "14:30"). Never set in production. */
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

// ---------------------------------------------------------------------------
// Public helpers (used by debug endpoint)
// ---------------------------------------------------------------------------

/**
 * Returns session-window debug context.
 * Delegates entirely to market-session.getSessionContext.
 * Kept for backwards-compatibility with the debug-session route.
 */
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

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function minutesSince(isoTimestamp: string): number {
  return (Date.now() - new Date(isoTimestamp).getTime()) / 60_000;
}

// ---------------------------------------------------------------------------
// Main check
// ---------------------------------------------------------------------------

export function checkRiskGovernance(
  config: RiskGovernanceConfig,
  input: RiskCheckInput
): RiskCheckResult {
  const normStart = normalizeHhmm(config.sessionStart);
  const normEnd = normalizeHhmm(config.sessionEnd);

  // 1. Session window — checked first; no point running other guards off-hours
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

  // 2. Max trades per day
  if (input.todayTradeCount >= config.maxTradesPerDay) {
    return {
      allowed: false,
      reason: "max_trades",
      message: `Max ${config.maxTradesPerDay} trades/day reached (${input.todayTradeCount} today).`,
    };
  }

  // 3. Daily realized loss stop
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

  // 4. Per-symbol cooldown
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

  // 5. Risk % per trade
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
