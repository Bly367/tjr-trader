import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { analyzeAndPrepare } from "@/lib/trading/executor";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { symbol, risk_amount, rr_ratio } = body;

    if (!symbol || !risk_amount) {
      return NextResponse.json(
        { error: "Missing required fields: symbol, risk_amount" },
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

    const result = await analyzeAndPrepare(
      symbol.toUpperCase(),
      parseFloat(risk_amount),
      parseFloat(rr_ratio) || settings?.default_rr_ratio || 3.0,
      apiKey,
      secretKey
    );

    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Analysis failed" },
      { status: 500 }
    );
  }
}
