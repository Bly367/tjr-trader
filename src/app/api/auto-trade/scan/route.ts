import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { runAutoScan } from "@/lib/trading/auto-scanner";

/**
 * POST /api/auto-trade/scan
 *
 * Runs the auto-trading scan. Callable by:
 * - Authenticated user (to trigger manual scan)
 * - Cron job with CRON_SECRET header
 */
export async function POST(request: NextRequest) {
  try {
    const cronSecret = request.headers.get("authorization")?.replace("Bearer ", "");
    const envSecret = process.env.CRON_SECRET;

    const hasValidCron = envSecret && cronSecret === envSecret;
    const hasAuth = await (async () => {
      const supabase = await createClient();
      const { data: { user } } = await supabase.auth.getUser();
      return !!user;
    })();

    if (!hasValidCron && !hasAuth) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await runAutoScan();

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Scan failed",
      },
      { status: 500 }
    );
  }
}
