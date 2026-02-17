/**
 * Active Position Manager
 *
 * Manages open trades: move stop to breakeven at 1R, trail at 2R+.
 * Called on every scan cycle.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { getPosition, getOrders, replaceOrder } from "@/lib/alpaca/client";

export interface ManageResult {
  breakevenCount: number;
  trailCount: number;
  errors: string[];
}

async function logManagementAction(
  userId: string,
  symbol: string,
  action: "managed_breakeven" | "managed_trail",
  reason: string,
  details?: Record<string, unknown>
) {
  const supabase = createAdminClient();
  await supabase.from("auto_decision_log").insert({
    user_id: userId,
    symbol,
    action,
    reason,
    details: details ?? {},
  });
}

/**
 * Manage open trades: breakeven at 1R, trail at 2R.
 * Fetches positions, matches to DB trades, updates stop-loss orders.
 */
export async function manageOpenTrades(
  userId: string,
  apiKey: string,
  secretKey: string,
  isPaper: boolean = true
): Promise<ManageResult> {
  const supabase = createAdminClient();
  const result: ManageResult = { breakevenCount: 0, trailCount: 0, errors: [] };

  try {
    const { data: openTrades } = await supabase
      .from("trades")
      .select("id, symbol, side, entry_price, stop_loss, take_profit, quantity")
      .eq("user_id", userId)
      .eq("status", "open");

    if (!openTrades || openTrades.length === 0) return result;

    const openOrders = await getOrders("open", 50, apiKey, secretKey);

    for (const trade of openTrades) {
      try {
        const position = await getPosition(trade.symbol, apiKey, secretKey);
        if (!position) continue;

        const currentPrice = parseFloat(position.current_price);
        const entry = Number(trade.entry_price);
        const origStop = Number(trade.stop_loss);
        const riskPerShare = Math.abs(entry - origStop);
        if (riskPerShare < 0.0001) continue;

        const rMultiple =
          trade.side === "buy"
            ? (currentPrice - entry) / riskPerShare
            : (entry - currentPrice) / riskPerShare;

        const stopOrder = openOrders.find(
          (o) => o.symbol === trade.symbol && o.stop_price != null
        );
        if (!stopOrder) continue;

        const currentStop = parseFloat(stopOrder.stop_price ?? "0");

        if (rMultiple >= 2) {
          const newStop =
            trade.side === "buy"
              ? entry + riskPerShare
              : entry - riskPerShare;
          if (Math.abs(currentStop - newStop) > 0.01) {
            await replaceOrder(stopOrder.id, { stop_price: newStop }, apiKey, secretKey, isPaper);
            await logManagementAction(
              userId,
              trade.symbol,
              "managed_trail",
              `Trailed stop to 1R at $${newStop.toFixed(2)} (price at ${rMultiple.toFixed(1)}R)`,
              { newStop, rMultiple }
            );
            result.trailCount++;
          }
        } else if (rMultiple >= 1) {
          if (Math.abs(currentStop - entry) > 0.01) {
            await replaceOrder(stopOrder.id, { stop_price: entry }, apiKey, secretKey, isPaper);
            await logManagementAction(
              userId,
              trade.symbol,
              "managed_breakeven",
              `Moved stop to breakeven at $${entry.toFixed(2)} (price at ${rMultiple.toFixed(1)}R)`,
              { rMultiple }
            );
            result.breakevenCount++;
          }
        }
      } catch (err) {
        // #region agent log
        fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H1_H2", location: "src/lib/trading/trade-manager.ts:manageOpenTrades", message: "trade management item failed", data: { userId, symbol: trade.symbol, error: err instanceof Error ? err.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
        // #endregion
        result.errors.push(
          `${trade.symbol}: ${err instanceof Error ? err.message : "Unknown error"}`
        );
      }
    }
  } catch (err) {
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H1_H2", location: "src/lib/trading/trade-manager.ts:manageOpenTrades", message: "trade management failed", data: { userId, error: err instanceof Error ? err.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
    result.errors.push(err instanceof Error ? err.message : "Manage failed");
  }

  return result;
}
