/**
 * Auto-Trading Scanner
 *
 * Orchestrates one full scan cycle:
 *   1. Check engine kill-switch (auto_engine_state.enabled)
 *   2. Load users with auto_mode_enabled = true
 *   3. For each user, sync open positions from Alpaca (unless skipPositionManagement)
 *   4. For each symbol in the user's watchlist:
 *        a. Run risk governance checks (session → daily limit → loss stop → cooldown → risk%)
 *        b. Run strategy analysis and prepare trade
 *        c. If dry-run, log and skip
 *        d. Otherwise, execute bracket order and persist to DB
 *   5. Update engine state with scan summary
 *
 * Dry-run mode:
 *   The `auto_dry_run` column defaults to TRUE in user_settings.
 *   This is intentional: new users should see decisions logged before live money
 *   is at risk. The UI and these logs make dry-run status unmistakable.
 *
 * IMPORTANT: Remove or rotate any localhost debug fetch calls before deploying.
 * The `#region agent log` blocks that appeared in an earlier version have been
 * removed. All observability now flows through autoLog (see logger.ts).
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { analyzeAndPrepare, executeTrade } from "./executor";
import { checkRiskGovernance } from "./risk-governance";
import { syncTradeStatuses } from "./trade-sync";
import { manageOpenTrades } from "./trade-manager";
import { normalizeHhmm, getSessionContext } from "./market-session";
import { autoLog } from "./logger";
import { decisionForFailedAnalysis } from "./scan-decisions";
import type { TradeAnalysis } from "@/types/trade";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface AutoScannerConfig {
  dryRun: boolean;
}

export interface AutoScanResult {
  scanned: number;
  tradeable: number;
  executed: number;
  blocked: number;
  decisions: ScanDecision[];
  diagnostics?: SymbolDiagnostic[];
}

export interface AutoScanOptions {
  diagnostics?: boolean;
  forceDryRun?: boolean;
  skipPositionManagement?: boolean;
  /**
   * Debug only: simulate ET time for session window check (e.g. "14:30").
   * Never set this in production cron calls.
   */
  simulateSessionEt?: string;
}

export interface SymbolDiagnostic {
  userId: string;
  symbol: string;
  action: ScanDecision["action"];
  stage: "risk" | "analysis" | "execution";
  reason?: string;
  confluenceScore?: number;
  elapsedMs: number;
}

export type ScanDecisionAction =
  | "executed"
  | "blocked_confluence"
  | "blocked_risk"
  | "blocked_session"
  | "blocked_cooldown"
  | "blocked_daily_limit"
  | "blocked_daily_loss"
  | "blocked_dry_run";

export interface ScanDecision {
  symbol: string;
  action: ScanDecisionAction;
  reason?: string;
  confluenceScore?: number;
  details?: Record<string, unknown>;
}

export interface UserAutoSettings {
  user_id: string;
  alpaca_api_key: string | null;
  alpaca_secret_key: string | null;
  is_paper_trading: boolean;
  watchlist: string[];
  auto_mode_enabled: boolean;
  auto_max_trades_per_day: number;
  auto_daily_loss_stop_percent: number;
  auto_session_start: string;
  auto_session_end: string;
  auto_symbol_cooldown_minutes: number;
  auto_dry_run: boolean;
  auto_risk_amount: number;
  default_rr_ratio: number;
}

// ---------------------------------------------------------------------------
// Supabase helpers
// ---------------------------------------------------------------------------

async function getEngineEnabled(): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("auto_engine_state")
    .select("enabled")
    .eq("id", "global")
    .single();

  if (error) {
    autoLog.error("ERROR", "Failed to read engine state from Supabase", {
      reason: error.message,
    });
    return false;
  }
  return data?.enabled === true;
}

async function getUsersWithAutoMode(): Promise<UserAutoSettings[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("user_settings")
    .select("*")
    .eq("auto_mode_enabled", true);

  if (error) {
    autoLog.error("ERROR", "Failed to load users with auto mode", {
      reason: error.message,
    });
    return [];
  }
  return (data ?? []) as UserAutoSettings[];
}

async function getTodayTradeCount(userId: string): Promise<number> {
  const supabase = createAdminClient();
  // "today" uses UTC dates. For the US equity session (9:30–16:00 ET),
  // the UTC date always matches the ET calendar date during trading hours,
  // so no ET-day conversion is needed here.
  const today = new Date().toISOString().split("T")[0];
  const { count, error } = await supabase
    .from("trades")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", `${today}T00:00:00Z`)
    .lte("created_at", `${today}T23:59:59Z`);

  if (error) {
    autoLog.warn("ERROR", "Failed to count today's trades", {
      userId,
      reason: error.message,
    });
  }
  return count ?? 0;
}

async function getTodayRealizedPnl(userId: string): Promise<number> {
  const supabase = createAdminClient();
  const today = new Date().toISOString().split("T")[0];
  const { data, error } = await supabase
    .from("trades")
    .select("pnl")
    .eq("user_id", userId)
    .eq("status", "closed")
    .not("pnl", "is", null)
    .gte("closed_at", `${today}T00:00:00Z`)
    .lte("closed_at", `${today}T23:59:59Z`);

  if (error) {
    autoLog.warn("ERROR", "Failed to fetch today's P&L", {
      userId,
      reason: error.message,
    });
  }
  if (!data || data.length === 0) return 0;
  return data.reduce((sum, r) => sum + (Number(r.pnl) || 0), 0);
}

async function getLastClosedTradeForSymbol(
  userId: string,
  symbol: string
): Promise<{ symbol: string; closed_at: string } | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("trades")
    .select("symbol, closed_at")
    .eq("user_id", userId)
    .eq("symbol", symbol)
    .eq("status", "closed")
    .not("closed_at", "is", null)
    .order("closed_at", { ascending: false })
    .limit(1)
    .single();
  return data as { symbol: string; closed_at: string } | null;
}

async function getAccountInfo(
  apiKey: string,
  secretKey: string
): Promise<{ balance: number; buyingPower: number }> {
  const { getAccount } = await import("@/lib/alpaca/client");
  const account = await getAccount(apiKey, secretKey);
  return {
    balance: parseFloat(account.equity),
    buyingPower: parseFloat(account.buying_power),
  };
}

async function logDecision(
  userId: string,
  symbol: string,
  action: ScanDecisionAction,
  reason?: string,
  confluenceScore?: number,
  details?: Record<string, unknown>
) {
  const supabase = createAdminClient();
  const { error } = await supabase.from("auto_decision_log").insert({
    user_id: userId,
    symbol,
    action,
    reason,
    confluence_score: confluenceScore,
    details: details ?? {},
  });
  if (error) {
    autoLog.warn("ERROR", "Failed to persist decision log", {
      userId,
      symbol,
      action,
      reason: error.message,
    });
  }
}

async function updateEngineState(lastDecision: string) {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("auto_engine_state")
    .update({
      last_scan_at: new Date().toISOString(),
      last_decision: lastDecision,
      updated_at: new Date().toISOString(),
    })
    .eq("id", "global");

  if (error) {
    autoLog.warn("ERROR", "Failed to update engine state", {
      reason: error.message,
    });
  }
}

async function persistTrade(
  userId: string,
  trade: TradeAnalysis,
  orderId: string
) {
  const supabase = createAdminClient();
  const { data: savedTrade, error: tradeError } = await supabase
    .from("trades")
    .insert({
      user_id: userId,
      symbol: trade.symbol,
      side: trade.side,
      entry_price: trade.entry_price,
      stop_loss: trade.stop_loss,
      take_profit: trade.take_profit,
      quantity: trade.quantity,
      risk_amount: trade.risk_amount,
      rr_ratio: trade.rr_ratio,
      status: "open",
      alpaca_order_id: orderId,
      entry_type: trade.entry_type ?? "market",
    })
    .select()
    .single();

  if (tradeError) throw new Error(tradeError.message);

  if (trade.reasoning?.length) {
    await supabase.from("trade_reasoning").insert(
      trade.reasoning.map((step) => ({
        trade_id: savedTrade.id,
        phase: "pre_trade" as const,
        step: step.step,
        description: step.description,
        passed: step.passed,
        details: step.details,
      }))
    );
  }
}

// ---------------------------------------------------------------------------
// Risk-config action map
// ---------------------------------------------------------------------------

const RISK_REASON_TO_ACTION: Record<string, ScanDecisionAction> = {
  max_trades: "blocked_daily_limit",
  daily_loss: "blocked_daily_loss",
  cooldown: "blocked_cooldown",
  session: "blocked_session",
  risk_percent: "blocked_risk",
};

function riskReasonToAction(reason: string | undefined): ScanDecisionAction {
  if (!reason || reason === "ok") return "blocked_risk";
  return RISK_REASON_TO_ACTION[reason] ?? "blocked_risk";
}

// ---------------------------------------------------------------------------
// Main scanner
// ---------------------------------------------------------------------------

const BATCH_SIZE = 4;
const DEFAULT_WATCHLIST = ["AAPL", "MSFT", "TSLA", "NVDA", "SPY"];

export async function runAutoScan(
  options: AutoScanOptions = {}
): Promise<AutoScanResult> {
  const scanStart = Date.now();
  const decisions: ScanDecision[] = [];
  const diagnostics: SymbolDiagnostic[] = [];
  let scanned = 0;
  let tradeable = 0;
  let executed = 0;
  let blocked = 0;

  const trigger = options.simulateSessionEt
    ? `manual-sim-${options.simulateSessionEt}`
    : "cron";

  autoLog.info("SCAN_START", "Auto-scan cycle started", {
    trigger,
    utcTime: new Date().toISOString(),
    forceDryRun: options.forceDryRun ?? false,
    diagnosticsMode: options.diagnostics ?? false,
    simulateSessionEt: options.simulateSessionEt ?? null,
  });

  // ── 1. Engine kill-switch ─────────────────────────────────────────────────
  const engineEnabled = await getEngineEnabled();
  if (!engineEnabled) {
    autoLog.warn("SCAN_ABORT", "Engine disabled (kill switch is OFF)", {
      trigger,
    });
    await updateEngineState("Engine disabled (kill switch)");
    return emptyResult(options.diagnostics ? diagnostics : undefined);
  }
  autoLog.info("SCHEDULE_CHECK", "Engine is enabled", { engineEnabled: true });

  // ── 2. Users with auto mode ───────────────────────────────────────────────
  const users = await getUsersWithAutoMode();
  if (users.length === 0) {
    autoLog.warn("SCAN_ABORT", "No users with auto_mode_enabled = true", {
      trigger,
    });
    await updateEngineState("No users with auto mode enabled");
    return emptyResult(options.diagnostics ? diagnostics : undefined);
  }
  autoLog.info("SCAN_START", `Found ${users.length} user(s) to scan`, {
    trigger,
    userCount: users.length,
  });

  // Fall-back API keys from server environment (shared / paper key)
  const envApiKey = process.env.ALPACA_API_KEY;
  const envSecretKey = process.env.ALPACA_SECRET_KEY;

  // ── 3. Per-user scan ──────────────────────────────────────────────────────
  for (const user of users) {
    const userApiKey = user.alpaca_api_key || envApiKey;
    const userSecretKey = user.alpaca_secret_key || envSecretKey;

    if (!userApiKey || !userSecretKey) {
      autoLog.error("ERROR", "No Alpaca API keys for user — skipping", {
        userId: user.user_id,
        reason:
          "Neither user-level alpaca_api_key nor ALPACA_API_KEY env var is set.",
      });
      continue;
    }

    // Resolve and validate session window up-front so it appears in logs once
    const sessionStart = normalizeHhmm(user.auto_session_start);
    const sessionEnd = normalizeHhmm(user.auto_session_end);
    const sessionCtx = getSessionContext(sessionStart, sessionEnd, {
      ...(options.simulateSessionEt
        ? { simulateEt: options.simulateSessionEt }
        : {}),
    });

    autoLog.info("SESSION_CHECK", "User session context", {
      userId: user.user_id,
      utcTime: sessionCtx.utcIso,
      etTime: sessionCtx.etHhmm,
      sessionStart: sessionCtx.sessionStart,
      sessionEnd: sessionCtx.sessionEnd,
      inSessionWindow: sessionCtx.inSessionWindow,
      marketOpen: sessionCtx.marketOpen,
      dryRun: user.auto_dry_run || options.forceDryRun,
      simulated: sessionCtx.simulated,
    });

    // ── Account info ────────────────────────────────────────────────────────
    let accountInfo: { balance: number; buyingPower: number };
    try {
      accountInfo = await getAccountInfo(userApiKey, userSecretKey);
    } catch (err) {
      autoLog.error("ERROR", "Failed to fetch Alpaca account info — skipping user", {
        userId: user.user_id,
        reason: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    // ── Position management ─────────────────────────────────────────────────
    if (!options.skipPositionManagement) {
      try {
        await syncTradeStatuses(user.user_id, userApiKey, userSecretKey);
        await manageOpenTrades(
          user.user_id,
          userApiKey,
          userSecretKey,
          user.is_paper_trading
        );
      } catch (err) {
        autoLog.warn("ERROR", "Position management step failed (non-fatal)", {
          userId: user.user_id,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const todayCount = await getTodayTradeCount(user.user_id);
    const todayPnl = await getTodayRealizedPnl(user.user_id);
    const riskAmount = Number(user.auto_risk_amount) || 10;
    const rrRatio = Number(user.default_rr_ratio) || 3;

    const riskConfig = {
      maxRiskPercentPerTrade: 1,
      maxTradesPerDay: user.auto_max_trades_per_day ?? 3,
      dailyLossStopPercent: user.auto_daily_loss_stop_percent ?? 2.5,
      symbolCooldownMinutes: user.auto_symbol_cooldown_minutes ?? 60,
      sessionStart,
      sessionEnd,
      ...(options.simulateSessionEt
        ? { _debugSimulateEt: normalizeHhmm(options.simulateSessionEt) }
        : {}),
    };

    const isDryRun = user.auto_dry_run || (options.forceDryRun ?? false);

    if (isDryRun) {
      autoLog.info("SCAN_START", "DRY-RUN MODE IS ACTIVE — no real orders will be placed", {
        userId: user.user_id,
        userDryRun: user.auto_dry_run,
        forceDryRun: options.forceDryRun ?? false,
        hint: "To execute real trades, disable dry-run in Settings.",
      });
    }

    const symbols: string[] =
      user.watchlist?.length ? user.watchlist : DEFAULT_WATCHLIST;

    // ── Batch scan ──────────────────────────────────────────────────────────
    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const batch = symbols.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.allSettled(
        batch.map(async (symbol) => {
          scanned++;
          const symbolStartMs = Date.now();

          // ── Risk governance ─────────────────────────────────────────────
          const lastTrade = await getLastClosedTradeForSymbol(user.user_id, symbol);

          const riskCheck = checkRiskGovernance(riskConfig, {
            userId: user.user_id,
            symbol,
            riskAmount,
            accountBalance: accountInfo.balance,
            todayTradeCount: todayCount,
            todayRealizedPnl: todayPnl,
            lastTradeBySymbol: lastTrade
              ? { symbol: lastTrade.symbol, closedAt: lastTrade.closed_at }
              : null,
          });

          autoLog.info("RISK_CHECK", `Risk check for ${symbol}: ${riskCheck.reason}`, {
            userId: user.user_id,
            symbol,
            allowed: riskCheck.allowed,
            reason: riskCheck.reason,
            todayTradeCount: todayCount,
            maxTradesPerDay: riskConfig.maxTradesPerDay,
            dailyPnl: todayPnl,
            dailyLossStopPct: riskConfig.dailyLossStopPercent,
          });

          if (!riskCheck.allowed) {
            blocked++;
            const action = riskReasonToAction(riskCheck.reason);
            decisions.push({ symbol, action, reason: riskCheck.message });
            await logDecision(user.user_id, symbol, action, riskCheck.message);
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action,
                stage: "risk",
                reason: riskCheck.message,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
            return;
          }

          // ── Strategy analysis ────────────────────────────────────────────
          autoLog.info("SETUP_ANALYSIS", `Running strategy analysis for ${symbol}`, {
            userId: user.user_id,
            symbol,
            utcTime: new Date().toISOString(),
          });

          let result: Awaited<ReturnType<typeof analyzeAndPrepare>>;
          try {
            result = await analyzeAndPrepare(
              symbol,
              riskAmount,
              rrRatio,
              userApiKey,
              userSecretKey,
              accountInfo
            );
          } catch (err) {
            blocked++;
            const msg = `Analysis error: ${err instanceof Error ? err.message : "Unknown"}`;
            autoLog.error("SETUP_ANALYSIS", msg, { userId: user.user_id, symbol });
            decisions.push({ symbol, action: "blocked_risk", reason: msg });
            await logDecision(user.user_id, symbol, "blocked_risk", msg);
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "blocked_risk",
                stage: "analysis",
                reason: msg,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
            return;
          }

          if (!result.success || !result.trade) {
            blocked++;
            const score = result.reasoning?.length
              ? result.reasoning.reduce(
                  (s, r) => s + ((r.details as { score?: number })?.score ?? 0),
                  0
                )
              : 0;
            const failed = decisionForFailedAnalysis(
              symbol,
              result.error,
              !!result.reasoning?.length
            );
            const action = failed.action as ScanDecisionAction;
            const reason = failed.reason;

            autoLog.info("SETUP_ANALYSIS", `No setup for ${symbol}: ${reason}`, {
              userId: user.user_id,
              symbol,
              confluenceScore: score || undefined,
              reason,
            });

            decisions.push({ symbol, action, reason, confluenceScore: score || undefined });
            await logDecision(user.user_id, symbol, action, reason, score || undefined);
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action,
                stage: "analysis",
                reason,
                confluenceScore: score || undefined,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
            return;
          }

          tradeable++;

          autoLog.info("SETUP_ANALYSIS", `Tradeable setup found for ${symbol}`, {
            userId: user.user_id,
            symbol,
            confluenceScore: result.trade.confidence_score,
            orderSide: result.trade.side,
            orderPrice: result.trade.entry_price,
            stopPrice: result.trade.stop_loss,
            takeProfit: result.trade.take_profit,
            orderQty: result.trade.quantity,
            orderType: result.trade.entry_type,
            dryRun: isDryRun,
          });

          // ── Dry-run gate ─────────────────────────────────────────────────
          if (isDryRun) {
            blocked++;
            const dryRunReason = `DRY-RUN: setup valid (score ${result.trade.confidence_score}) — would place ${result.trade.entry_type} ${result.trade.side} ${result.trade.quantity} ${symbol} @ $${result.trade.entry_price.toFixed(2)}, SL $${result.trade.stop_loss.toFixed(2)}, TP $${result.trade.take_profit.toFixed(2)}`;

            autoLog.warn("ORDER_SUBMIT", `DRY-RUN: skipping live order for ${symbol}`, {
              userId: user.user_id,
              symbol,
              confluenceScore: result.trade.confidence_score,
              orderSide: result.trade.side,
              orderType: result.trade.entry_type,
              orderQty: result.trade.quantity,
              orderPrice: result.trade.entry_price,
              stopPrice: result.trade.stop_loss,
              takeProfit: result.trade.take_profit,
              dryRun: true,
              hint: "Set auto_dry_run = false in Settings to enable live execution.",
            });

            decisions.push({
              symbol,
              action: "blocked_dry_run",
              reason: dryRunReason,
              confluenceScore: result.trade.confidence_score,
            });
            await logDecision(
              user.user_id,
              symbol,
              "blocked_dry_run",
              dryRunReason,
              result.trade.confidence_score,
              { dryRun: true }
            );
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "blocked_dry_run",
                stage: "execution",
                reason: dryRunReason,
                confluenceScore: result.trade.confidence_score,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
            return;
          }

          // ── Live execution ────────────────────────────────────────────────
          autoLog.info("ORDER_SUBMIT", `Submitting bracket order for ${symbol}`, {
            userId: user.user_id,
            symbol,
            confluenceScore: result.trade.confidence_score,
            orderSide: result.trade.side,
            orderType: result.trade.entry_type,
            orderQty: result.trade.quantity,
            orderPrice: result.trade.entry_price,
            stopPrice: result.trade.stop_loss,
            takeProfit: result.trade.take_profit,
            dryRun: false,
          });

          const execResult = await executeTrade(
            result.trade,
            userApiKey,
            userSecretKey
          );

          if (execResult.success && execResult.orderId) {
            executed++;
            await persistTrade(user.user_id, result.trade, execResult.orderId);

            autoLog.info("ORDER_RESULT", `Order accepted for ${symbol}`, {
              userId: user.user_id,
              symbol,
              orderId: execResult.orderId,
              confluenceScore: result.trade.confidence_score,
            });

            decisions.push({
              symbol,
              action: "executed",
              confluenceScore: result.trade.confidence_score,
              details: { orderId: execResult.orderId },
            });
            await logDecision(
              user.user_id,
              symbol,
              "executed",
              undefined,
              result.trade.confidence_score,
              { orderId: execResult.orderId }
            );
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "executed",
                stage: "execution",
                confluenceScore: result.trade.confidence_score,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
          } else {
            blocked++;
            const execError = execResult.error ?? "Unknown execution error";

            autoLog.error("ORDER_RESULT", `Order rejected for ${symbol}: ${execError}`, {
              userId: user.user_id,
              symbol,
              reason: execError,
              confluenceScore: result.trade.confidence_score,
            });

            decisions.push({
              symbol,
              action: "blocked_risk",
              reason: execError,
            });
            await logDecision(user.user_id, symbol, "blocked_risk", execError);
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "blocked_risk",
                stage: "execution",
                reason: execError,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
          }
        })
      );

      // Surface any unexpected Promise rejections (should never happen, but
      // if they do they would silently swallow the symbol otherwise)
      batchResults.forEach((r, idx) => {
        if (r.status === "rejected") {
          blocked++;
          const symbol = batch[idx] ?? "unknown";
          const reason = `Unhandled rejection: ${r.reason}`;
          autoLog.error("ERROR", `Unhandled rejection processing ${symbol}`, {
            reason,
          });
          decisions.push({ symbol, action: "blocked_risk", reason });
          if (options.diagnostics) {
            diagnostics.push({
              userId: user.user_id,
              symbol,
              action: "blocked_risk",
              stage: "analysis",
              reason,
              elapsedMs: 0,
            });
          }
        }
      });
    }
  }

  // ── Final summary ─────────────────────────────────────────────────────────
  const summary =
    decisions.length > 0
      ? `${scanned} scanned, ${executed} executed, ${blocked} blocked`
      : "Scan complete — no symbols evaluated";

  await updateEngineState(summary);

  autoLog.info("SCAN_COMPLETE", summary, {
    trigger,
    scanned,
    tradeable,
    executed,
    blocked,
    elapsedMs: Date.now() - scanStart,
  });

  return {
    scanned,
    tradeable,
    executed,
    blocked,
    decisions,
    ...(options.diagnostics ? { diagnostics } : {}),
  };
}

function emptyResult(
  diagnostics?: SymbolDiagnostic[]
): AutoScanResult {
  return {
    scanned: 0,
    tradeable: 0,
    executed: 0,
    blocked: 0,
    decisions: [],
    ...(diagnostics !== undefined ? { diagnostics } : {}),
  };
}
