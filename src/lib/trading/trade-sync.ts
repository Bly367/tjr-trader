/**
 * Trade Status Sync
 *
 * Syncs Alpaca order/position statuses back to the trades table.
 * Critical for: daily loss stop enforcement, accurate trade counts, PnL tracking.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { getPositions, getOrders } from "@/lib/alpaca/client";

export interface SyncResult {
  updated: number;
  errors: string[];
}

/**
 * Sync trade statuses from Alpaca to the database.
 * - Pending trades: if entry order filled, set status to "open"
 * - Open trades: if position closed (not in Alpaca positions), set status to "closed" with PnL
 * - Cancelled orders: update status to "cancelled"
 */
export async function syncTradeStatuses(
  userId: string,
  apiKey: string,
  secretKey: string,
  isPaper: boolean = true
): Promise<SyncResult> {
  const supabase = createAdminClient();
  const result: SyncResult = { updated: 0, errors: [] };

  try {
    const [positions, closedOrders] = await Promise.all([
      getPositions(apiKey, secretKey),
      getOrders("closed", 100, apiKey, secretKey),
    ]);

    const positionSymbols = new Set(positions.map((p) => p.symbol));

    const { data: openTrades } = await supabase
      .from("trades")
      .select("id, symbol, side, entry_price, quantity, status, alpaca_order_id")
      .eq("user_id", userId)
      .in("status", ["pending", "open"]);

    if (!openTrades || openTrades.length === 0) return result;

    const today = new Date().toISOString().split("T")[0];

    for (const trade of openTrades) {
      try {
        if (trade.status === "pending" && trade.alpaca_order_id) {
          const order = closedOrders.find((o) => o.id === trade.alpaca_order_id);
          if (order?.status === "filled") {
            await supabase
              .from("trades")
              .update({ status: "open", opened_at: new Date().toISOString() })
              .eq("id", trade.id);
            result.updated++;
          } else if (order?.status === "canceled" || order?.status === "cancelled") {
            await supabase
              .from("trades")
              .update({ status: "cancelled" })
              .eq("id", trade.id);
            result.updated++;
          }
          continue;
        }

        if (trade.status === "open") {
          const hasPosition = positionSymbols.has(trade.symbol);
          if (!hasPosition) {
            const exitOrders = closedOrders
              .filter(
                (o) =>
                  o.symbol === trade.symbol &&
                  o.id !== trade.alpaca_order_id &&
                  o.filled_at &&
                  o.filled_avg_price
              )
              .sort((a, b) => (b.filled_at ?? "").localeCompare(a.filled_at ?? ""));
            const exitOrder = exitOrders[0];

            const exitPrice = exitOrder?.filled_avg_price
              ? parseFloat(exitOrder.filled_avg_price)
              : null;

            let pnl: number | null = null;
            if (exitPrice != null) {
              const qty = Number(trade.quantity);
              pnl =
                trade.side === "buy"
                  ? (exitPrice - Number(trade.entry_price)) * qty
                  : (Number(trade.entry_price) - exitPrice) * qty;
              pnl = Math.round(pnl * 100) / 100;
            }

            await supabase
              .from("trades")
              .update({
                status: "closed",
                closed_at: new Date().toISOString(),
                pnl,
              })
              .eq("id", trade.id);
            result.updated++;
          }
        }
      } catch (err) {
        // #region agent log
        fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H2", location: "src/lib/trading/trade-sync.ts:syncTradeStatuses", message: "trade sync item failed", data: { userId, symbol: trade.symbol, error: err instanceof Error ? err.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
        // #endregion
        result.errors.push(
          `${trade.symbol}: ${err instanceof Error ? err.message : "Unknown error"}`
        );
      }
    }
  } catch (err) {
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H2", location: "src/lib/trading/trade-sync.ts:syncTradeStatuses", message: "trade sync failed", data: { userId, error: err instanceof Error ? err.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
    result.errors.push(err instanceof Error ? err.message : "Sync failed");
  }

  return result;
}
