import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { runAutoScan } from "@/lib/trading/auto-scanner";

async function handleDiagnostics(request: NextRequest) {
  const cronSecret = request.headers.get("authorization")?.replace("Bearer ", "");
  const envSecret = process.env.CRON_SECRET;
  const hasValidCron = envSecret && cronSecret === envSecret;

  const hasAuth = await (async () => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return !!user;
  })();

  if (!hasValidCron && !hasAuth) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await runAutoScan({
    diagnostics: true,
    forceDryRun: true,
    skipPositionManagement: true,
  });

  return NextResponse.json({
    success: true,
    mode: "diagnostics",
    forcedDryRun: true,
    skippedPositionManagement: true,
    ...result,
  });
}

export async function GET(request: NextRequest) {
  try {
    return await handleDiagnostics(request);
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Diagnostics scan failed",
      },
      { status: 500 }
    );
  }
}
