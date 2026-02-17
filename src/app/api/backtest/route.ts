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

    const result = await runBacktest({
      symbol: String(symbol).toUpperCase(),
      startDate: String(startDate),
      endDate: String(endDate),
      riskAmount: Number(riskAmount) || 10,
      rrRatio: Number(rrRatio) || 3,
      initialCapital: Number(initialCapital) || 10000,
    });

    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Backtest failed",
      },
      { status: 500 }
    );
  }
}
