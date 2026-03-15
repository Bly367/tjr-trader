/**
 * Trade Executor
 *
 * Orchestrates the full per-symbol trade flow:
 *   1. Load account data (balance, buying power)
 *   2. Fetch multi-timeframe market data from Alpaca
 *   3. Validate candle completeness — strip the current in-progress bar so
 *      analysis never runs on a partial candle
 *   4. Run TJR strategy analysis (aggregator)
 *   5. Generate pre-trade reasoning chain
 *   6. Calculate position size
 *   7. Place bracket order (entry + SL + TP)
 *
 * Candle completeness note:
 *   Alpaca /v2/stocks/{symbol}/bars returns bars including the current
 *   in-progress bar by default. Analysing an incomplete bar produces
 *   misleading signals (e.g. a bullish engulfing that hasn't finished
 *   forming yet). getCompletedBars() strips the last bar if it hasn't
 *   closed yet, giving analysis a 30-second buffer after bar close for
 *   data propagation. This means the minimum useful scan interval is
 *   5 minutes + 30 seconds for a 5Min strategy.
 */

import { placeBracketOrder, getAccount, getOrderByClientOrderId } from "@/lib/alpaca/client";
import { getBars, getLatestQuote } from "@/lib/alpaca/market-data";
import { analyzeSymbol } from "@/lib/strategy/aggregator";
import { generatePreTradeReasoning, allPreTradeStepsPass } from "@/lib/reasoning/pre-trade";
import { calculatePositionSize } from "./position-sizer";
import { getCompletedBars, TIMEFRAME_MINUTES } from "./market-session";
import { autoLog } from "./logger";
import type { TradeAnalysis, ReasoningStep } from "@/types/trade";
import type { BracketOrderRequest } from "@/types/alpaca";
import { subDays, formatISO } from "date-fns";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ExecutionResult {
  success: boolean;
  trade?: TradeAnalysis;
  orderId?: string;
  reasoning: ReasoningStep[];
  error?: string;
}

// ---------------------------------------------------------------------------
// analyzeAndPrepare
// ---------------------------------------------------------------------------

export async function analyzeAndPrepare(
  symbol: string,
  riskAmount: number,
  rrRatio: number = 3.0,
  apiKey?: string,
  secretKey?: string,
  preloadedAccount?: { balance: number; buyingPower: number }
): Promise<ExecutionResult> {
  try {
    // ── 1. Account info ───────────────────────────────────────────────────
    let accountBalance: number;
    let buyingPower: number;
    if (preloadedAccount) {
      accountBalance = preloadedAccount.balance;
      buyingPower = preloadedAccount.buyingPower;
    } else {
      const account = await getAccount(apiKey, secretKey);
      accountBalance = parseFloat(account.equity);
      buyingPower = parseFloat(account.buying_power);
    }

    // ── 2. Fetch raw bars ─────────────────────────────────────────────────
    const now = new Date();
    const startDate = formatISO(subDays(now, 10));
    const hourlyStart = formatISO(subDays(now, 30));

    const [rawIntraday, rawFifteenMin, rawHourly, quote] = await Promise.all([
      getBars(symbol, "5Min", startDate, undefined, 200, apiKey, secretKey),
      getBars(symbol, "15Min", startDate, undefined, 100, apiKey, secretKey),
      getBars(symbol, "1Hour", hourlyStart, undefined, 200, apiKey, secretKey),
      getLatestQuote(symbol, apiKey, secretKey),
    ]);

    // ── 3. Candle completeness guard ──────────────────────────────────────
    // Strip the last bar if it is still open (the current in-progress candle).
    // We log this so it's obvious in production why bar counts differ.

    const { bars: intradayBars, lastBarComplete: intraday5mComplete, lastBarTimestamp: intraday5mLastTs } =
      getCompletedBars(rawIntraday, TIMEFRAME_MINUTES["5Min"]);
    const { bars: fifteenMinBars } =
      getCompletedBars(rawFifteenMin, TIMEFRAME_MINUTES["15Min"]);
    const { bars: hourlyBars } =
      getCompletedBars(rawHourly, TIMEFRAME_MINUTES["1Hour"]);

    autoLog.info("CANDLE_CHECK", `Candle completeness for ${symbol}`, {
      symbol,
      timeframe: "5Min",
      latestBarTime: intraday5mLastTs ?? "none",
      barComplete: intraday5mComplete,
      barsTotal: rawIntraday.length,
      barsComplete: intradayBars.length,
      utcTime: now.toISOString(),
    });

    // Need at least 20 complete bars for meaningful analysis
    if (intradayBars.length < 20) {
      const msg = intraday5mComplete
        ? `Insufficient completed bars for ${symbol}: ${intradayBars.length} (need ≥20)`
        : `Insufficient completed bars for ${symbol}: ${intradayBars.length} complete (latest bar still forming; opened ${intraday5mLastTs})`;

      autoLog.warn("CANDLE_CHECK", msg, {
        symbol,
        barsComplete: intradayBars.length,
        barComplete: intraday5mComplete,
        latestBarTime: intraday5mLastTs ?? "none",
      });

      return { success: false, reasoning: [], error: msg };
    }

    const currentPrice = (quote.ask_price + quote.bid_price) / 2;

    // ── 4. Strategy analysis ──────────────────────────────────────────────
    const analysis = analyzeSymbol(
      intradayBars,
      hourlyBars,
      currentPrice,
      rrRatio,
      fifteenMinBars
    );

    if (!analysis.tradeable || !analysis.signal) {
      return {
        success: false,
        reasoning: analysis.details.map((d) => ({
          step: d.name,
          description: d.description,
          passed: d.found,
          details: { score: d.score, maxScore: d.maxScore },
        })),
        error: `No tradeable setup for ${symbol}. Score: ${analysis.totalScore}/100 (threshold varies by regime).`,
      };
    }

    const signal = { ...analysis.signal, symbol };

    // ── 5. Entry / stop / take-profit ──────────────────────────────────────
    // Use zone boundary as limit price when available (tighter fill, cleaner R:R)
    const useLimitOrder = signal.zone_high != null && signal.zone_low != null;
    const entryPrice = useLimitOrder
      ? signal.side === "buy"
        ? signal.zone_high!
        : signal.zone_low!
      : signal.entry_price;

    const riskPerShare = Math.abs(entryPrice - signal.stop_loss);
    const takeProfit =
      signal.side === "buy"
        ? entryPrice + riskPerShare * rrRatio
        : entryPrice - riskPerShare * rrRatio;

    // ── 6. Position sizing ────────────────────────────────────────────────
    const posSize = calculatePositionSize({
      accountBalance,
      buyingPower,
      riskAmount,
      entryPrice,
      stopLoss: signal.stop_loss,
      side: signal.side,
    });

    if (!posSize.isValid) {
      return {
        success: false,
        reasoning: [],
        error: `Position sizing failed: ${posSize.warnings.join(". ")}`,
      };
    }

    // ── 7. Pre-trade reasoning ────────────────────────────────────────────
    const reasoning = generatePreTradeReasoning(
      symbol,
      { ...signal, entry_price: entryPrice, take_profit: takeProfit },
      analysis.details,
      analysis.totalScore,
      riskAmount,
      accountBalance,
      posSize.quantity
    );

    const tradeAnalysis: TradeAnalysis = {
      symbol,
      side: signal.side,
      entry_price: entryPrice,
      stop_loss: signal.stop_loss,
      take_profit: takeProfit,
      quantity: posSize.quantity,
      risk_amount: posSize.riskAmount,
      rr_ratio: rrRatio,
      confidence_score: analysis.totalScore,
      reasoning,
      entry_type: useLimitOrder ? "limit" : "market",
      limit_price: useLimitOrder ? entryPrice : undefined,
    };

    return { success: true, trade: tradeAnalysis, reasoning };
  } catch (error) {
    const msg = `Analysis failed: ${error instanceof Error ? error.message : "Unknown error"}`;
    autoLog.error("SETUP_ANALYSIS", msg, { symbol });
    return { success: false, reasoning: [], error: msg };
  }
}

// ---------------------------------------------------------------------------
// executeTrade
// ---------------------------------------------------------------------------

function generateClientOrderId(trade: TradeAnalysis): string {
  const key = `${trade.symbol}-${trade.side}-${trade.quantity.toFixed(4)}-${trade.entry_price.toFixed(2)}-${trade.stop_loss.toFixed(2)}`;
  const hash = key
    .split("")
    .reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0);
  return `tjr-${trade.symbol}-${Math.abs(hash).toString(36).slice(0, 10)}`;
}

function isMarketClosedError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes("market") && (lower.includes("closed") || lower.includes("open"));
}

export async function executeTrade(
  trade: TradeAnalysis,
  apiKey?: string,
  secretKey?: string
): Promise<{ success: boolean; orderId?: string; error?: string }> {
  try {
    if (!allPreTradeStepsPass(trade.reasoning)) {
      const msg = "Cannot execute: one or more critical pre-trade checklist steps did not pass.";
      autoLog.warn("ORDER_SUBMIT", msg, { symbol: trade.symbol });
      return { success: false, error: msg };
    }

    const useLimit = trade.entry_type === "limit" && trade.limit_price != null;
    const order: BracketOrderRequest = {
      symbol: trade.symbol,
      qty: trade.quantity,
      side: trade.side,
      type: useLimit ? "limit" : "market",
      time_in_force: "day",
      order_class: "bracket",
      client_order_id: generateClientOrderId(trade),
      ...(useLimit && { limit_price: parseFloat(trade.limit_price!.toFixed(2)) }),
      take_profit: {
        limit_price: parseFloat(trade.take_profit.toFixed(2)),
      },
      stop_loss: {
        stop_price: parseFloat(trade.stop_loss.toFixed(2)),
      },
    };

    autoLog.info("ORDER_SUBMIT", `Placing ${order.type} bracket order`, {
      symbol: trade.symbol,
      orderSide: order.side,
      orderType: order.type,
      orderQty: order.qty,
      orderPrice: useLimit ? order.limit_price : undefined,
      stopPrice: order.stop_loss.stop_price,
      takeProfit: order.take_profit.limit_price,
    });

    const result = await placeBracketOrder(order, apiKey, secretKey);

    autoLog.info("ORDER_RESULT", `Bracket order accepted by Alpaca`, {
      symbol: trade.symbol,
      orderId: result.id,
    });

    return { success: true, orderId: result.id };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Unknown error";

    // Idempotency: if the same client_order_id already exists, treat as success
    if (
      msg.toLowerCase().includes("client order id") &&
      msg.toLowerCase().includes("already exist")
    ) {
      const clientOrderId = generateClientOrderId(trade);
      const existing = await getOrderByClientOrderId(clientOrderId, apiKey, secretKey);
      if (existing) {
        autoLog.info("ORDER_RESULT", `Duplicate order detected — reusing existing order`, {
          symbol: trade.symbol,
          orderId: existing.id,
          clientOrderId,
        });
        return { success: true, orderId: existing.id };
      }
    }

    const friendlyError = isMarketClosedError(msg)
      ? "Market is closed. Orders execute during regular session (09:30–16:00 ET). Check your session window configuration."
      : `Order execution failed: ${msg}`;

    autoLog.error("ORDER_RESULT", `Order rejected by Alpaca: ${friendlyError}`, {
      symbol: trade.symbol,
      reason: friendlyError,
    });

    return { success: false, error: friendlyError };
  }
}
