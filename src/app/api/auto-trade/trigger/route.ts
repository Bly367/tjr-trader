/**
 * POST /api/auto-trade/trigger
 *
 * Dedicated scheduled-trigger endpoint for cron-job.org.
 *
 * Architecture:
 *   - cron-job.org fires POST requests every 5 minutes.
 *   - This endpoint authenticates, validates env, computes missed 5-minute
 *     candle boundaries since the last checkpoint, and runs one scan per
 *     actionable boundary.
 *   - All trading logic (Alpaca, risk governance, strategy, order placement)
 *     lives in runAutoScan() — this route only adds scheduling concerns.
 *
 * Authentication:
 *   Primary:   x-cron-secret: <CRON_SECRET>   (preferred for cron-job.org)
 *   Fallback:  Authorization: Bearer <CRON_SECRET>
 *
 * Only POST is accepted. GET is not supported to prevent accidental browser
 * triggers and to match cron-job.org's recommended HTTP method.
 *
 * Returns structured JSON suitable for cron-job.org success/failure detection
 * and for Vercel log grepping.
 */

import { NextRequest, NextResponse } from "next/server";
import { runAutoScan } from "@/lib/trading/auto-scanner";
import { autoLog } from "@/lib/trading/logger";
import {
  validateSchedulerEnv,
  schedulerConfigSummary,
} from "@/lib/trading/scheduler-config";
import {
  getCurrentCompletedBoundary,
  getMissedBoundaries,
  isBoundaryStale,
  readCheckpoint,
  writeCheckpoint,
  isLedgerDuplicate,
  writeLedgerRow,
  boundaryAgeMinutes,
} from "@/lib/trading/scheduler-boundaries";
import { isMarketHours, getSessionContext } from "@/lib/trading/market-session";

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

function extractToken(request: NextRequest): string | null {
  // Primary: x-cron-secret header (cron-job.org custom header support)
  const headerDirect = request.headers.get("x-cron-secret");
  if (headerDirect) return headerDirect.trim();

  // Fallback: standard Authorization Bearer
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }

  return null;
}

function isAuthorized(token: string | null, cronSecret: string): boolean {
  if (!token || !cronSecret) return false;
  // Constant-time comparison to prevent timing attacks
  if (token.length !== cronSecret.length) return false;
  let mismatch = 0;
  for (let i = 0; i < token.length; i++) {
    mismatch |= token.charCodeAt(i) ^ cronSecret.charCodeAt(i);
  }
  return mismatch === 0;
}

// ---------------------------------------------------------------------------
// POST handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest): Promise<NextResponse> {
  const triggerReceivedAt = new Date();
  const triggerSource = request.headers.get("x-trigger-source") ?? "cron-job.org";

  autoLog.info("TRIGGER_RECEIVED", "Scheduled trigger received", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    method: request.method,
    userAgent: request.headers.get("user-agent") ?? undefined,
  });

  // ── 1. Auth ───────────────────────────────────────────────────────────────
  const envResult = validateSchedulerEnv();
  const token = extractToken(request);

  if (!isAuthorized(token, envResult.config.cronSecret)) {
    autoLog.warn("TRIGGER_RECEIVED", "Unauthorized trigger — rejecting", {
      triggerSource,
      utcTime: triggerReceivedAt.toISOString(),
      hasToken: !!token,
      cronSecretConfigured: !!envResult.config.cronSecret,
    });
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  autoLog.info("AUTH_VALIDATED", "Trigger authentication passed", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    authMethod: request.headers.get("x-cron-secret") ? "x-cron-secret" : "Authorization-Bearer",
  });

  // ── 2. Env validation ─────────────────────────────────────────────────────
  if (!envResult.ok) {
    autoLog.error("ENV_VALIDATED", "Hard environment requirements not met — aborting", {
      triggerSource,
      utcTime: triggerReceivedAt.toISOString(),
      missing: envResult.missing.join(", "),
    });
    return NextResponse.json(
      {
        success: false,
        error: "Server misconfiguration: missing required environment variables",
        missing: envResult.missing,
      },
      { status: 500 }
    );
  }

  for (const w of envResult.warnings) {
    autoLog.warn("ENV_VALIDATED", w, { triggerSource });
  }

  autoLog.info("ENV_VALIDATED", "Environment validation passed", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    ...schedulerConfigSummary(envResult),
  });

  const { maxStaleCandleMinutes } = envResult.config;

  // ── 3. Compute boundary and catch-up windows ──────────────────────────────
  const currentBoundary = getCurrentCompletedBoundary(triggerReceivedAt);

  autoLog.info("BOUNDARY_CHECK", "Current completed 5-min boundary", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    boundaryTs: currentBoundary.toISOString(),
    staleAgeMinutes: boundaryAgeMinutes(currentBoundary, triggerReceivedAt),
    maxStaleMinutes: maxStaleCandleMinutes,
  });

  const lastCheckpoint = await readCheckpoint();

  autoLog.info("CHECKPOINT_READ", "Checkpoint read from Supabase", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    lastCheckpoint: lastCheckpoint?.toISOString() ?? null,
    currentBoundary: currentBoundary.toISOString(),
    isFirstRun: !lastCheckpoint,
  });

  const missedBoundaries = getMissedBoundaries(
    lastCheckpoint,
    currentBoundary,
    maxStaleCandleMinutes,
    triggerReceivedAt
  );

  autoLog.info("MISSED_WINDOWS_COMPUTED", "Missed boundaries computed", {
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    missedWindowCount: missedBoundaries.length,
    currentBoundary: currentBoundary.toISOString(),
    lastCheckpoint: lastCheckpoint?.toISOString() ?? null,
    boundaries: missedBoundaries.map((b) => ({
      boundaryTs: b.boundaryIso,
      staleAgeMinutes: Math.round(b.staleAgeMinutes),
      isStale: b.isStale,
    })),
  });

  // ── 4. Process each missed boundary in order ──────────────────────────────
  let windowsProcessed = 0;
  let windowsSkippedStale = 0;
  let windowsSkippedDuplicate = 0;
  let lastProcessedBoundary = lastCheckpoint;

  const windowResults: Array<{
    boundaryTs: string;
    status: string;
    scanned?: number;
    executed?: number;
    blocked?: number;
    reason?: string;
  }> = [];

  for (const entry of missedBoundaries) {
    const { boundary, boundaryIso, isStale, staleAgeMinutes } = entry;

    autoLog.info("WINDOW_EVALUATION", "Evaluating 5-min window", {
      triggerSource,
      utcTime: new Date().toISOString(),
      boundaryTs: boundaryIso,
      staleAgeMinutes: Math.round(staleAgeMinutes),
      maxStaleMinutes: maxStaleCandleMinutes,
      isStale,
    });

    // ── 4a. Stale check ────────────────────────────────────────────────────
    if (isStale) {
      autoLog.warn("STALE_SIGNAL_SKIP", "Skipping stale boundary", {
        triggerSource,
        utcTime: new Date().toISOString(),
        boundaryTs: boundaryIso,
        staleAgeMinutes: Math.round(staleAgeMinutes),
        maxStaleMinutes: maxStaleCandleMinutes,
        decisionReason: `Boundary is ${Math.round(staleAgeMinutes)} min old, exceeds max ${maxStaleCandleMinutes} min stale threshold`,
      });

      await writeLedgerRow({
        boundary_ts: boundaryIso,
        trigger_source: triggerSource,
        triggered_at: triggerReceivedAt.toISOString(),
        market_open: null,
        in_session_window: null,
        scanned: 0,
        executed: 0,
        blocked: 0,
        status: "skipped_stale",
        error_message: `Age ${Math.round(staleAgeMinutes)}min > max ${maxStaleCandleMinutes}min`,
      });

      windowsSkippedStale++;
      // Still advance the checkpoint past stale windows so we don't
      // re-visit them on the next cron hit.
      lastProcessedBoundary = boundary;
      windowResults.push({
        boundaryTs: boundaryIso,
        status: "skipped_stale",
        reason: `${Math.round(staleAgeMinutes)}min old`,
      });
      continue;
    }

    // ── 4b. Duplicate guard ───────────────────────────────────────────────
    const alreadyProcessed = await isLedgerDuplicate(boundary);
    if (alreadyProcessed) {
      autoLog.info("DUPLICATE_GUARD_SKIP", "Boundary already processed — skipping", {
        triggerSource,
        utcTime: new Date().toISOString(),
        boundaryTs: boundaryIso,
        isDuplicate: true,
        decisionReason: "Ledger shows status=completed for this boundary",
      });

      windowsSkippedDuplicate++;
      lastProcessedBoundary = boundary;
      windowResults.push({ boundaryTs: boundaryIso, status: "skipped_duplicate" });
      continue;
    }

    // ── 4c. Session / market check ────────────────────────────────────────
    const marketOpen = isMarketHours(boundary);
    const sessionCtx = getSessionContext("09:30", "16:00");

    autoLog.info("SESSION_CHECK", "Market session check for boundary", {
      triggerSource,
      utcTime: new Date().toISOString(),
      boundaryTs: boundaryIso,
      marketOpen,
      etTime: sessionCtx.etHhmm,
      inSessionWindow: sessionCtx.inSessionWindow,
    });

    // If the boundary itself was outside market hours, record it and skip.
    // (Risk governance inside runAutoScan will also enforce this per-user,
    //  but catching it here avoids an unnecessary full scan.)
    if (!isMarketHours(boundary)) {
      autoLog.info("SESSION_CHECK", "Boundary is outside market hours — skipping scan", {
        triggerSource,
        utcTime: new Date().toISOString(),
        boundaryTs: boundaryIso,
        marketOpen: false,
        decisionReason: "Outside 09:30–16:00 ET Mon–Fri",
      });

      await writeLedgerRow({
        boundary_ts: boundaryIso,
        trigger_source: triggerSource,
        triggered_at: triggerReceivedAt.toISOString(),
        market_open: false,
        in_session_window: false,
        scanned: 0,
        executed: 0,
        blocked: 0,
        status: "skipped_session",
      });

      lastProcessedBoundary = boundary;
      windowResults.push({
        boundaryTs: boundaryIso,
        status: "skipped_session",
        reason: "Outside market hours",
      });
      continue;
    }

    // ── 4d. Run the full scan for this boundary ───────────────────────────
    autoLog.info("WINDOW_EVALUATION", "Running full scan for boundary", {
      triggerSource,
      utcTime: new Date().toISOString(),
      boundaryTs: boundaryIso,
      marketOpen: true,
      inSessionWindow: sessionCtx.inSessionWindow,
      dryRun: false,
    });

    let scanStatus: "completed" | "error" = "completed";
    let scanError: string | undefined;
    let scanResult = { scanned: 0, executed: 0, blocked: 0 };

    try {
      const result = await runAutoScan({});
      scanResult = {
        scanned: result.scanned,
        executed: result.executed,
        blocked: result.blocked,
      };

      autoLog.info("RUN_COMPLETE", "Scan completed for boundary", {
        triggerSource,
        utcTime: new Date().toISOString(),
        boundaryTs: boundaryIso,
        scanned: result.scanned,
        executed: result.executed,
        blocked: result.blocked,
        dryRun: false,
      });
    } catch (err) {
      scanStatus = "error";
      scanError = err instanceof Error ? err.message : String(err);

      autoLog.error("ERROR", "Scan threw an unhandled error for boundary", {
        triggerSource,
        utcTime: new Date().toISOString(),
        boundaryTs: boundaryIso,
        reason: scanError,
      });
    }

    // ── 4e. Write ledger row ──────────────────────────────────────────────
    await writeLedgerRow({
      boundary_ts: boundaryIso,
      trigger_source: triggerSource,
      triggered_at: triggerReceivedAt.toISOString(),
      market_open: marketOpen,
      in_session_window: sessionCtx.inSessionWindow,
      scanned: scanResult.scanned,
      executed: scanResult.executed,
      blocked: scanResult.blocked,
      status: scanStatus,
      error_message: scanError,
    });

    // ── 4f. Advance checkpoint ────────────────────────────────────────────
    await writeCheckpoint(boundary);
    lastProcessedBoundary = boundary;

    autoLog.info("CHECKPOINT_WRITE", "Checkpoint advanced", {
      triggerSource,
      utcTime: new Date().toISOString(),
      boundaryTs: boundaryIso,
      status: scanStatus,
    });

    windowsProcessed++;
    windowResults.push({
      boundaryTs: boundaryIso,
      status: scanStatus,
      scanned: scanResult.scanned,
      executed: scanResult.executed,
      blocked: scanResult.blocked,
      ...(scanError ? { reason: scanError } : {}),
    });
  }

  // If all boundaries were stale/skipped but checkpoint wasn't advanced,
  // advance it to current so the next run doesn't re-evaluate them.
  if (lastProcessedBoundary && lastProcessedBoundary !== lastCheckpoint) {
    await writeCheckpoint(lastProcessedBoundary);
  }

  const totalElapsedMs = Date.now() - triggerReceivedAt.getTime();

  autoLog.info("RUN_COMPLETE", "Scheduled trigger run complete", {
    triggerSource,
    utcTime: new Date().toISOString(),
    missedWindowCount: missedBoundaries.length,
    windowsProcessed,
    windowsSkippedStale,
    windowsSkippedDuplicate,
    elapsedMs: totalElapsedMs,
    lastCheckpoint: lastProcessedBoundary?.toISOString() ?? null,
  });

  return NextResponse.json({
    success: true,
    triggerSource,
    utcTime: triggerReceivedAt.toISOString(),
    currentBoundary: currentBoundary.toISOString(),
    missedWindowCount: missedBoundaries.length,
    windowsProcessed,
    windowsSkippedStale,
    windowsSkippedDuplicate,
    elapsedMs: totalElapsedMs,
    windows: windowResults,
  });
}

// ---------------------------------------------------------------------------
// Reject non-POST methods
// ---------------------------------------------------------------------------

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      error: "Method Not Allowed. Use POST with x-cron-secret header.",
      hint: "See docs/architecture/secure-scheduled-endpoint.md",
    },
    { status: 405 }
  );
}
