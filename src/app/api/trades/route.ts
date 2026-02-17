import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { executeTrade } from "@/lib/trading/executor";
import type { TradeAnalysis } from "@/types/trade";

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const status = request.nextUrl.searchParams.get("status");
    let query = supabase
      .from("trades")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (status) {
      query = query.eq("status", status);
    }

    const { data, error } = await query.limit(50);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch trades" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const trade: TradeAnalysis = body.trade;

    if (!trade) {
      return NextResponse.json(
        { error: "Missing trade data" },
        { status: 400 }
      );
    }

    const { data: settings } = await supabase
      .from("user_settings")
      .select("*")
      .eq("user_id", user.id)
      .single();

    const apiKey = settings?.alpaca_api_key || process.env.ALPACA_API_KEY;
    const secretKey = settings?.alpaca_secret_key || process.env.ALPACA_SECRET_KEY;

    // Execute the trade via Alpaca
    const execResult = await executeTrade(trade, apiKey, secretKey);

    if (!execResult.success) {
      return NextResponse.json(
        { error: execResult.error },
        { status: 400 }
      );
    }

    // Save trade to database
    const { data: savedTrade, error: tradeError } = await supabase
      .from("trades")
      .insert({
        user_id: user.id,
        symbol: trade.symbol,
        side: trade.side,
        entry_price: trade.entry_price,
        stop_loss: trade.stop_loss,
        take_profit: trade.take_profit,
        quantity: trade.quantity,
        risk_amount: trade.risk_amount,
        rr_ratio: trade.rr_ratio,
        status: "open",
        alpaca_order_id: execResult.orderId,
      })
      .select()
      .single();

    if (tradeError) {
      return NextResponse.json(
        { error: tradeError.message },
        { status: 500 }
      );
    }

    // Save reasoning steps
    if (trade.reasoning && trade.reasoning.length > 0) {
      const reasoningRows = trade.reasoning.map((step) => ({
        trade_id: savedTrade.id,
        phase: "pre_trade" as const,
        step: step.step,
        description: step.description,
        passed: step.passed,
        details: step.details,
      }));

      await supabase.from("trade_reasoning").insert(reasoningRows);
    }

    return NextResponse.json({
      success: true,
      trade: savedTrade,
      orderId: execResult.orderId,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Trade execution failed" },
      { status: 500 }
    );
  }
}
