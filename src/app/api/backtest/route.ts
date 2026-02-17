import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { runBacktest } from "@/lib/backtesting/engine";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      symbol,
      startDate,
      endDate,
      riskAmount = 10,
      rrRatio = 3,
      initialCapital = 10000,
    } = body;

    if (!symbol || !startDate || !endDate) {
      return NextResponse.json(
        { error: "symbol, startDate, and endDate are required" },
        { status: 400 }
      );
    }
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H3", location: "src/app/api/backtest/route.ts:POST", message: "backtest request accepted", data: { symbol: String(symbol).toUpperCase(), startDate: String(startDate), endDate: String(endDate), riskAmount: Number(riskAmount) || 10, rrRatio: Number(rrRatio) || 3 }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion

    const result = await runBacktest({
      symbol: String(symbol).toUpperCase(),
      startDate: String(startDate),
      endDate: String(endDate),
      riskAmount: Number(riskAmount) || 10,
      rrRatio: Number(rrRatio) || 3,
      initialCapital: Number(initialCapital) || 10000,
    });
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H3", location: "src/app/api/backtest/route.ts:POST", message: "backtest finished", data: { totalTrades: result.totalTrades, winRate: Number(result.winRate.toFixed(2)), totalPnl: Number(result.totalPnl.toFixed(2)) }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion

    return NextResponse.json(result);
  } catch (error) {
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H3", location: "src/app/api/backtest/route.ts:POST", message: "backtest failed", data: { error: error instanceof Error ? error.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Backtest failed",
      },
      { status: 500 }
    );
  }
}
