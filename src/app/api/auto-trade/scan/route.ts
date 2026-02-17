import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { runAutoScan } from "@/lib/trading/auto-scanner";

async function handleScan(request: NextRequest) {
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
}

/**
 * GET /api/auto-trade/scan
 *
 * Used by Vercel cron (sends GET). Same auth + scan as POST.
 */
export async function GET(request: NextRequest) {
  try {
    return handleScan(request);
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

/**
 * POST /api/auto-trade/scan
 *
 * Runs the auto-trading scan. Callable by:
 * - Authenticated user (to trigger manual scan)
 * - Cron job with CRON_SECRET header (e.g. GitHub Actions)
 */
export async function POST(request: NextRequest) {
  try {
    return handleScan(request);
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
