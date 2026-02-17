import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tradeId = request.nextUrl.searchParams.get("trade_id");

    if (!tradeId) {
      return NextResponse.json(
        { error: "Missing trade_id parameter" },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from("trade_reasoning")
      .select("*")
      .eq("trade_id", tradeId)
      .order("created_at", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch reasoning" },
      { status: 500 }
    );
  }
}
