/**
 * Auto-Trading Scanner
 *
 * Scans watchlist symbols for TJR setups, applies risk governance,
 * and optionally executes trades (or logs in dry-run mode).
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { analyzeAndPrepare } from "./executor";
import { executeTrade } from "./executor";
import { checkRiskGovernance } from "./risk-governance";
import { syncTradeStatuses } from "./trade-sync";
import { manageOpenTrades } from "./trade-manager";
import type { TradeAnalysis } from "@/types/trade";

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

export interface ScanDecision {
  symbol: string;
  action: "executed" | "blocked_confluence" | "blocked_risk" | "blocked_session" | "blocked_cooldown" | "blocked_daily_limit" | "blocked_daily_loss" | "blocked_dry_run";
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

async function getEngineEnabled(): Promise<boolean> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("auto_engine_state")
    .select("enabled")
    .eq("id", "global")
    .single();
  return data?.enabled === true;
}

async function getUsersWithAutoMode(): Promise<UserAutoSettings[]> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("user_settings")
    .select("*")
    .eq("auto_mode_enabled", true);

  if (error || !data) return [];
  return data as UserAutoSettings[];
}

async function getTodayTradeCount(userId: string): Promise<number> {
  const supabase = createAdminClient();
  const today = new Date().toISOString().split("T")[0];
  const { count } = await supabase
    .from("trades")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", `${today}T00:00:00Z`)
    .lte("created_at", `${today}T23:59:59Z`);
  return count ?? 0;
}

async function getTodayRealizedPnl(userId: string): Promise<number> {
  const supabase = createAdminClient();
  const today = new Date().toISOString().split("T")[0];
  const { data } = await supabase
    .from("trades")
    .select("pnl")
    .eq("user_id", userId)
    .eq("status", "closed")
    .not("pnl", "is", null)
    .gte("closed_at", `${today}T00:00:00Z`)
    .lte("closed_at", `${today}T23:59:59Z`);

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
  apiKey: string | undefined,
  secretKey: string | undefined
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
  action: ScanDecision["action"],
  reason?: string,
  confluenceScore?: number,
  details?: Record<string, unknown>
) {
  const supabase = createAdminClient();
  await supabase.from("auto_decision_log").insert({
    user_id: userId,
    symbol,
    action,
    reason,
    confluence_score: confluenceScore,
    details: details ?? {},
  });
}

async function updateEngineState(lastDecision: string) {
  const supabase = createAdminClient();
  await supabase
    .from("auto_engine_state")
    .update({
      last_scan_at: new Date().toISOString(),
      last_decision: lastDecision,
      updated_at: new Date().toISOString(),
    })
    .eq("id", "global");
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

export async function runAutoScan(options: AutoScanOptions = {}): Promise<AutoScanResult> {
  const decisions: ScanDecision[] = [];
  const diagnostics: SymbolDiagnostic[] = [];
  let scanned = 0;
  let tradeable = 0;
  let executed = 0;
  let blocked = 0;

  const engineEnabled = await getEngineEnabled();
  if (!engineEnabled) {
    await updateEngineState("Engine disabled (kill switch)");
    return {
      scanned: 0,
      tradeable: 0,
      executed: 0,
      blocked: 0,
      decisions: [],
      ...(options.diagnostics ? { diagnostics } : {}),
    };
  }

  const users = await getUsersWithAutoMode();
  if (users.length === 0) {
    await updateEngineState("No users with auto mode enabled");
    return {
      scanned: 0,
      tradeable: 0,
      executed: 0,
      blocked: 0,
      decisions: [],
      ...(options.diagnostics ? { diagnostics } : {}),
    };
  }

  const apiKey = process.env.ALPACA_API_KEY;
  const secretKey = process.env.ALPACA_SECRET_KEY;

  for (const user of users) {
    const userApiKey = user.alpaca_api_key || apiKey;
    const userSecretKey = user.alpaca_secret_key || secretKey;

    if (!userApiKey || !userSecretKey) {
      continue;
    }

    let accountInfo: { balance: number; buyingPower: number };
    try {
      accountInfo = await getAccountInfo(userApiKey, userSecretKey);
    } catch {
      continue;
    }
    const accountBalance = accountInfo.balance;

    if (!options.skipPositionManagement) {
      // Sync trade statuses from Alpaca before counting (critical for daily loss stop)
      await syncTradeStatuses(user.user_id, userApiKey, userSecretKey);
      // Manage open positions: breakeven at 1R, trail at 2R
      await manageOpenTrades(user.user_id, userApiKey, userSecretKey, user.is_paper_trading);
    }

    const todayCount = await getTodayTradeCount(user.user_id);
    const todayPnl = await getTodayRealizedPnl(user.user_id);

    const symbols = user.watchlist?.length ? user.watchlist : ["AAPL", "MSFT", "TSLA", "NVDA", "SPY"];
    const riskAmount = Number(user.auto_risk_amount) || 10;
    const rrRatio = Number(user.default_rr_ratio) || 3;

    const toTime = (t: string | null | undefined) => {
      if (!t) return "09:30";
      const s = String(t).trim();
      return s.length >= 5 ? s.slice(0, 5) : "09:30";
    };

    const riskConfig = {
      maxRiskPercentPerTrade: 1,
      maxTradesPerDay: user.auto_max_trades_per_day ?? 3,
      dailyLossStopPercent: user.auto_daily_loss_stop_percent ?? 2.5,
      symbolCooldownMinutes: user.auto_symbol_cooldown_minutes ?? 60,
      sessionStart: toTime(user.auto_session_start),
      sessionEnd: toTime(user.auto_session_end),
    };

    const BATCH_SIZE = 4;
    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const batch = symbols.slice(i, i + BATCH_SIZE);

      const batchResults = await Promise.allSettled(
        batch.map(async (symbol) => {
          scanned++;
          const symbolStartMs = Date.now();

          const lastTrade = await getLastClosedTradeForSymbol(user.user_id, symbol);

          const riskCheck = checkRiskGovernance(riskConfig, {
            userId: user.user_id,
            symbol,
            riskAmount,
            accountBalance,
            todayTradeCount: todayCount,
            todayRealizedPnl: todayPnl,
            lastTradeBySymbol: lastTrade
              ? { symbol: lastTrade.symbol, closedAt: lastTrade.closed_at }
              : null,
          });

          if (!riskCheck.allowed) {
            blocked++;
            const actionMap: Record<string, ScanDecision["action"]> = {
              max_trades: "blocked_daily_limit",
              daily_loss: "blocked_daily_loss",
              cooldown: "blocked_cooldown",
              session: "blocked_session",
              risk_percent: "blocked_risk",
            };
            const action = (riskCheck.reason && riskCheck.reason !== "ok" ? actionMap[riskCheck.reason] : null) ?? "blocked_risk";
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
            const action: ScanDecision["action"] = result.reasoning?.length
              ? "blocked_confluence"
              : "blocked_risk";
            const reason = result.error || "No tradeable setup (no details)";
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

          if (user.auto_dry_run || options.forceDryRun) {
            blocked++;
            decisions.push({
              symbol,
              action: "blocked_dry_run",
              reason: "Dry run: would execute",
              confluenceScore: result.trade.confidence_score,
            });
            await logDecision(
              user.user_id, symbol, "blocked_dry_run",
              "Dry run: would execute", result.trade.confidence_score, { dryRun: true }
            );
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "blocked_dry_run",
                stage: "execution",
                reason: "Dry run: would execute",
                confluenceScore: result.trade.confidence_score,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
            return;
          }

          const execResult = await executeTrade(result.trade, userApiKey, userSecretKey);

          if (execResult.success && execResult.orderId) {
            executed++;
            await persistTrade(user.user_id, result.trade, execResult.orderId);
            decisions.push({
              symbol, action: "executed",
              confluenceScore: result.trade.confidence_score,
              details: { orderId: execResult.orderId },
            });
            await logDecision(
              user.user_id, symbol, "executed", undefined,
              result.trade.confidence_score, { orderId: execResult.orderId }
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
            decisions.push({ symbol, action: "blocked_risk", reason: execResult.error });
            await logDecision(user.user_id, symbol, "blocked_risk", execResult.error);
            if (options.diagnostics) {
              diagnostics.push({
                userId: user.user_id,
                symbol,
                action: "blocked_risk",
                stage: "execution",
                reason: execResult.error,
                elapsedMs: Date.now() - symbolStartMs,
              });
            }
          }
        })
      );

      batchResults.forEach((r, idx) => {
        if (r.status === "rejected") {
          blocked++;
          decisions.push({
            symbol: batch[idx] ?? "unknown",
            action: "blocked_risk",
            reason: `Unexpected: ${r.reason}`,
          });
          if (options.diagnostics) {
            diagnostics.push({
              userId: user.user_id,
              symbol: batch[idx] ?? "unknown",
              action: "blocked_risk",
              stage: "analysis",
              reason: `Unexpected: ${r.reason}`,
              elapsedMs: 0,
            });
          }
        }
      });
    }
  }

  const lastMsg =
    decisions.length > 0
      ? `${scanned} scanned, ${executed} executed, ${blocked} blocked`
      : "Scan complete, no opportunities";

  await updateEngineState(lastMsg);

  return {
    scanned,
    tradeable,
    executed,
    blocked,
    decisions,
    ...(options.diagnostics ? { diagnostics } : {}),
  };
}
