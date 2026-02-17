import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAccount, getPositions, getOrders } from "@/lib/alpaca/client";

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: settings } = await supabase
      .from("user_settings")
      .select("*")
      .eq("user_id", user.id)
      .single();

    const apiKey = settings?.alpaca_api_key || process.env.ALPACA_API_KEY;
    const secretKey = settings?.alpaca_secret_key || process.env.ALPACA_SECRET_KEY;

    const action = request.nextUrl.searchParams.get("action");

    switch (action) {
      case "account": {
        const account = await getAccount(apiKey, secretKey);
        return NextResponse.json(account);
      }
      case "positions": {
        const positions = await getPositions(apiKey, secretKey);
        return NextResponse.json(positions);
      }
      case "orders": {
        const status = request.nextUrl.searchParams.get("status") as "open" | "closed" | "all" || "open";
        const orders = await getOrders(status, 50, apiKey, secretKey);
        return NextResponse.json(orders);
      }
      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
