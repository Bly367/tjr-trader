/**
 * GET/POST /api/auto-trade/scan
 *
 * Triggers one auto-trading scan cycle.
 *
 * Authentication (either is sufficient):
 *   - x-cron-secret header or Authorization: Bearer matching CRON_SECRET  → cron-job.org / Vercel cron
 *   - Valid Supabase session cookie                                       → authenticated browser users
 *
 * Query params (GET or POST):
 *   simulateSessionEt=HH:MM  Override ET wall clock for session-window testing only.
 *                            Never set this in production cron calls.
 *   diagnostics=true         Return per-symbol diagnostic details (forces dry-run).
 *
 * Environment variables required:
 *   CRON_SECRET              Shared secret for cron callers (required for cron auth)
 *   ALPACA_API_KEY           Fallback Alpaca API key (required if no per-user key)
 *   ALPACA_SECRET_KEY        Fallback Alpaca secret key (required if no per-user key)
 *   NEXT_PUBLIC_SUPABASE_URL Supabase project URL
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY Supabase anon key
 *   SUPABASE_SERVICE_ROLE_KEY Supabase service role key (admin client)
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { runAutoScan } from "@/lib/trading/auto-scanner";
import { autoLog } from "@/lib/trading/logger";

// ---------------------------------------------------------------------------
// Environment validation
// ---------------------------------------------------------------------------

interface EnvValidation {
  ok: boolean;
  missing: string[];
  warnings: string[];
}

function validateEnv(): EnvValidation {
  const missing: string[] = [];
  const warnings: string[] = [];

  // Hard requirements (scan cannot proceed without these)
  const required = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ];
  for (const key of required) {
    if (!process.env[key]) missing.push(key);
  }

  // Soft requirements (scan will fail at runtime per-user if both are absent)
  if (!process.env.ALPACA_API_KEY) {
    warnings.push(
      "ALPACA_API_KEY not set — trades will only work for users with per-user Alpaca keys stored in settings."
    );
  }
  if (!process.env.ALPACA_SECRET_KEY) {
    warnings.push(
      "ALPACA_SECRET_KEY not set — trades will only work for users with per-user Alpaca keys stored in settings."
    );
  }
  if (!process.env.CRON_SECRET) {
    warnings.push(
      "CRON_SECRET not set — cron-authenticated scan calls will be rejected (401). Set CRON_SECRET in Vercel / GitHub Actions secrets."
    );
  }

  return { ok: missing.length === 0, missing, warnings };
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

async function handleScan(request: NextRequest): Promise<NextResponse> {
  const envCheck = validateEnv();
  if (!envCheck.ok) {
    autoLog.error("ENV_CHECK", "Missing required environment variables", {
      missing: envCheck.missing as unknown as string,
    });
    return NextResponse.json(
      {
        error: "Server misconfiguration: missing required environment variables",
        missing: envCheck.missing,
      },
      { status: 500 }
    );
  }

  if (envCheck.warnings.length > 0) {
    for (const w of envCheck.warnings) {
      autoLog.warn("ENV_CHECK", w);
    }
  }

  // ── Auth ─────────────────────────────────────────────────────────────────
  // Accept either x-cron-secret (cron-job.org) or Authorization: Bearer (Vercel cron)
  const headerSecret = request.headers.get("x-cron-secret")?.trim();
  const bearerToken = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const cronToken = headerSecret ?? bearerToken ?? null;
  const cronSecret = process.env.CRON_SECRET;
  const hasValidCron = !!(cronSecret && cronToken === cronSecret);

  // Only check session auth if cron auth failed (saves a DB round-trip on cron calls)
  const hasAuth = hasValidCron
    ? true
    : await (async () => {
        try {
          const supabase = await createClient();
          const {
            data: { user },
          } = await supabase.auth.getUser();
          return !!user;
        } catch {
          return false;
        }
      })();

  if (!hasValidCron && !hasAuth) {
    autoLog.warn("SCAN_ABORT", "Unauthorized scan request rejected", {
      hasCronToken: !!cronToken,
      cronSecretConfigured: !!cronSecret,
    });
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const trigger = hasValidCron ? "cron" : "manual-ui";

  // ── Parse options ────────────────────────────────────────────────────────
  const params = request.nextUrl.searchParams;
  const simulateEt = params.get("simulateSessionEt");
  const diagnosticsParam = params.get("diagnostics");

  // Diagnostics mode forces dry-run and skips position management
  const isDiagnosticsMode = diagnosticsParam === "true";

  autoLog.info("SCAN_START", "Scan request received", {
    trigger,
    utcTime: new Date().toISOString(),
    simulateSessionEt: simulateEt ?? undefined,
    diagnosticsMode: isDiagnosticsMode,
  });

  // ── Run scan ─────────────────────────────────────────────────────────────
  const result = await runAutoScan({
    ...(simulateEt ? { simulateSessionEt: simulateEt } : {}),
    ...(isDiagnosticsMode
      ? { diagnostics: true, forceDryRun: true, skipPositionManagement: true }
      : {}),
  });

  return NextResponse.json({
    success: true,
    trigger,
    utcTime: new Date().toISOString(),
    ...(isDiagnosticsMode ? { mode: "diagnostics", forcedDryRun: true } : {}),
    ...result,
  });
}

// ---------------------------------------------------------------------------
// Route exports
// ---------------------------------------------------------------------------

/** GET /api/auto-trade/scan — used by Vercel cron (sends GET with Auth header) */
export async function GET(request: NextRequest) {
  try {
    return await handleScan(request);
  } catch (error) {
    autoLog.error("ERROR", "Scan route threw an unhandled error", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Scan failed",
      },
      { status: 500 }
    );
  }
}

/** POST /api/auto-trade/scan — used by authenticated UI manual triggers */
export async function POST(request: NextRequest) {
  try {
    return await handleScan(request);
  } catch (error) {
    autoLog.error("ERROR", "Scan route threw an unhandled error", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Scan failed",
      },
      { status: 500 }
    );
  }
}
