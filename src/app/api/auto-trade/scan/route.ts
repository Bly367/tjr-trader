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
  // #region agent log
  fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H1_H2", location: "src/app/api/auto-trade/scan/route.ts:handleScan", message: "scan auth evaluated", data: { hasValidCron: Boolean(hasValidCron), hasAuth, method: request.method }, timestamp: Date.now() }) }).catch(() => {});
  // #endregion

  if (!hasValidCron && !hasAuth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await runAutoScan();
  // #region agent log
  fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H2_H4", location: "src/app/api/auto-trade/scan/route.ts:handleScan", message: "scan completed", data: { scanned: result.scanned, tradeable: result.tradeable, executed: result.executed, blocked: result.blocked }, timestamp: Date.now() }) }).catch(() => {});
  // #endregion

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
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H1_H2", location: "src/app/api/auto-trade/scan/route.ts:GET", message: "scan GET failed", data: { error: error instanceof Error ? error.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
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
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H1_H2", location: "src/app/api/auto-trade/scan/route.ts:POST", message: "scan POST failed", data: { error: error instanceof Error ? error.message : "Unknown error" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Scan failed",
      },
      { status: 500 }
    );
  }
}
