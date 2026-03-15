import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionDebugInfo } from "@/lib/trading/risk-governance";
import { normalizeHhmm } from "@/lib/trading/market-session";

/**
 * GET /api/auto-trade/debug-session
 *
 * Returns the session window check values (current ET time, inWindow, etc.)
 * so you can debug session issues without waiting for market hours.
 *
 * Query params:
 *   - simulateEt=14:30 - Pretend it's 2:30 PM ET to test "in session" logic
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: settings } = await supabase
    .from("user_settings")
    .select("auto_session_start, auto_session_end")
    .eq("user_id", user.id)
    .single();

  const sessionStart = normalizeHhmm(settings?.auto_session_start);
  const sessionEnd = normalizeHhmm(settings?.auto_session_end);
  const simulateEt = request.nextUrl.searchParams.get("simulateEt");

  const info = getSessionDebugInfo(sessionStart, sessionEnd, {
    ...(simulateEt && /^\d{1,2}:\d{2}$/.test(simulateEt.trim())
      ? { simulateEt: simulateEt.trim() }
      : {}),
  });
  return NextResponse.json({
    ...info,
    rawFromDb: {
      auto_session_start: settings?.auto_session_start ?? null,
      auto_session_end: settings?.auto_session_end ?? null,
    },
  });
}
