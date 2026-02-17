import { placeBracketOrder, getAccount, getOrderByClientOrderId } from "@/lib/alpaca/client";
import { getBars, getLatestQuote } from "@/lib/alpaca/market-data";
import { analyzeSymbol } from "@/lib/strategy/aggregator";
import { generatePreTradeReasoning, allPreTradeStepsPass } from "@/lib/reasoning/pre-trade";
import { calculatePositionSize } from "./position-sizer";
import type { TradeAnalysis, ReasoningStep } from "@/types/trade";
import type { BracketOrderRequest } from "@/types/alpaca";
import { subDays, formatISO } from "date-fns";

/**
 * Trade Executor
 *
 * Orchestrates the full trade flow:
 * 1. Fetch market data
 * 2. Run TJR strategy analysis
 * 3. Generate reasoning chain
 * 4. Calculate position size
 * 5. Execute bracket order (entry + SL + TP)
 */

export interface ExecutionResult {
  success: boolean;
  trade?: TradeAnalysis;
  orderId?: string;
  reasoning: ReasoningStep[];
  error?: string;
}

export async function analyzeAndPrepare(
  symbol: string,
  riskAmount: number,
  rrRatio: number = 3.0,
  apiKey?: string,
  secretKey?: string
): Promise<ExecutionResult> {
  try {
    // 1. Fetch account info
    const account = await getAccount(apiKey, secretKey);
    const accountBalance = parseFloat(account.equity);
    const buyingPower = parseFloat(account.buying_power);

    // 2. Fetch market data
    const now = new Date();
    const startDate = formatISO(subDays(now, 10));
    const hourlyStart = formatISO(subDays(now, 30));

    const [intradayBars, hourlyBars, quote] = await Promise.all([
      getBars(symbol, "5Min", startDate, undefined, 200, apiKey, secretKey),
      getBars(symbol, "1Hour", hourlyStart, undefined, 200, apiKey, secretKey),
      getLatestQuote(symbol, apiKey, secretKey),
    ]);

    const currentPrice = (quote.ask_price + quote.bid_price) / 2;

    if (intradayBars.length < 20) {
      return {
        success: false,
        reasoning: [],
        error: `Insufficient market data for ${symbol}. Need at least 20 bars, got ${intradayBars.length}.`,
      };
    }

    // 3. Run strategy analysis
    const analysis = analyzeSymbol(intradayBars, hourlyBars, currentPrice, rrRatio);

    if (!analysis.tradeable || !analysis.signal) {
      return {
        success: false,
        reasoning: analysis.details.map((d) => ({
          step: d.name,
          description: d.description,
          passed: d.found,
          details: { score: d.score, maxScore: d.maxScore },
        })),
        error: `No tradeable setup found for ${symbol}. Confluence score: ${analysis.totalScore}/100 (need 70+).`,
      };
    }

    const signal = { ...analysis.signal, symbol };

    // 4. Calculate position size
    const posSize = calculatePositionSize({
      accountBalance,
      buyingPower,
      riskAmount,
      entryPrice: signal.entry_price,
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

    // 5. Generate pre-trade reasoning
    const reasoning = generatePreTradeReasoning(
      symbol,
      signal,
      analysis.details,
      analysis.totalScore,
      riskAmount,
      accountBalance,
      posSize.quantity
    );

    const tradeAnalysis: TradeAnalysis = {
      symbol,
      side: signal.side,
      entry_price: signal.entry_price,
      stop_loss: signal.stop_loss,
      take_profit: signal.take_profit,
      quantity: posSize.quantity,
      risk_amount: posSize.riskAmount,
      rr_ratio: rrRatio,
      confidence_score: analysis.totalScore,
      reasoning,
    };

    return {
      success: true,
      trade: tradeAnalysis,
      reasoning,
    };
  } catch (error) {
    return {
      success: false,
      reasoning: [],
      error: `Analysis failed: ${error instanceof Error ? error.message : "Unknown error"}`,
    };
  }
}

function generateClientOrderId(trade: TradeAnalysis): string {
  const key = `${trade.symbol}-${trade.side}-${trade.quantity.toFixed(4)}-${trade.entry_price.toFixed(2)}-${trade.stop_loss.toFixed(2)}`;
  const hash = key.split("").reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0);
  return `tjr-${trade.symbol}-${Math.abs(hash).toString(36).slice(0, 10)}`;
}

function isMarketClosedError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("market") && (lower.includes("closed") || lower.includes("open"))
  );
}

export async function executeTrade(
  trade: TradeAnalysis,
  apiKey?: string,
  secretKey?: string
): Promise<{ success: boolean; orderId?: string; error?: string }> {
  try {
    if (!allPreTradeStepsPass(trade.reasoning)) {
      return {
        success: false,
        error: "Cannot execute: critical pre-trade checklist items have not passed.",
      };
    }

    const order: BracketOrderRequest = {
      symbol: trade.symbol,
      qty: trade.quantity,
      side: trade.side,
      type: "market",
      time_in_force: "day",
      order_class: "bracket",
      client_order_id: generateClientOrderId(trade),
      take_profit: {
        limit_price: parseFloat(trade.take_profit.toFixed(2)),
      },
      stop_loss: {
        stop_price: parseFloat(trade.stop_loss.toFixed(2)),
      },
    };

    const result = await placeBracketOrder(order, apiKey, secretKey);

    return {
      success: true,
      orderId: result.id,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Unknown error";

    if (msg.toLowerCase().includes("client order id") && msg.toLowerCase().includes("already exist")) {
      const clientOrderId = generateClientOrderId(trade);
      const existing = await getOrderByClientOrderId(clientOrderId, apiKey, secretKey);
      if (existing) {
        return { success: true, orderId: existing.id };
      }
    }

    const friendlyError = isMarketClosedError(msg)
      ? "Market is closed. Orders execute during regular session (9:30 AM - 4:00 PM ET)."
      : `Order execution failed: ${msg}`;
    return {
      success: false,
      error: friendlyError,
    };
  }
}
