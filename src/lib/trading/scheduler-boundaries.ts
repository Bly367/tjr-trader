/**
 * Scheduler Boundaries
 *
 * Handles all checkpoint-based catch-up logic for the 5-minute scan cycle:
 *
 *   1. Compute the last COMPLETED 5-minute candle boundary (floor with 30s buffer)
 *   2. Read the last checkpoint from Supabase (which boundary was last processed)
 *   3. Enumerate every missed 5-minute boundary since the last checkpoint
 *   4. Flag boundaries that exceed the max-stale threshold (skip them)
 *   5. Check the scan ledger for duplicates (idempotency guard)
 *   6. After processing, write the new checkpoint and insert a ledger row
 *
 * Terminology:
 *   "boundary" — the UTC timestamp at the START (open) of a 5-minute candle.
 *                e.g. a candle opening at 14:30:00 UTC has boundary 14:30:00 UTC.
 *   "completed" — the candle has closed AND the 30-second propagation buffer has
 *                elapsed. A 14:30 candle is complete at 14:35:30 UTC.
 *   "stale"    — the boundary is older than MAX_STALE_CANDLE_MINUTES from now.
 *                Processing a 30+ minute old signal risks acting on a setup that
 *                the market has already moved far past.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { autoLog } from "./logger";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CANDLE_MINUTES = 5;
const CANDLE_MS = CANDLE_MINUTES * 60_000;
/** Seconds after bar close before Alpaca data is reliably settled */
const SETTLEMENT_BUFFER_S = 30;
const SETTLEMENT_BUFFER_MS = SETTLEMENT_BUFFER_S * 1_000;

const DEFAULT_MAX_STALE_MINUTES = 30;

// ---------------------------------------------------------------------------
// Pure boundary math
// ---------------------------------------------------------------------------

/**
 * Returns the UTC Date representing the START of the last fully settled
 * 5-minute candle.
 *
 * Formula: floor((now - (5min + 30s)) / 5min) * 5min
 *
 * Examples (candle T = opens at T, closes at T+5min, complete at T+5:30):
 *   now = 14:07:00 → boundary = 14:00:00  (14:05:30 has passed ✓)
 *   now = 14:05:45 → boundary = 14:00:00  (14:05:30 has passed ✓)
 *   now = 14:05:25 → boundary = 13:55:00  (14:05:30 has NOT passed yet)
 */
export function getCurrentCompletedBoundary(now: Date = new Date()): Date {
  const adjustedMs = now.getTime() - CANDLE_MS - SETTLEMENT_BUFFER_MS;
  const boundaryMs = Math.floor(adjustedMs / CANDLE_MS) * CANDLE_MS;
  return new Date(boundaryMs);
}

/**
 * Returns whether the given boundary is older than `maxStaleMinutes`
 * from the reference time `now`.
 */
export function isBoundaryStale(
  boundary: Date,
  maxStaleMinutes: number = DEFAULT_MAX_STALE_MINUTES,
  now: Date = new Date()
): boolean {
  const ageMs = now.getTime() - boundary.getTime();
  return ageMs > maxStaleMinutes * 60_000;
}

/**
 * Computes how many minutes old a boundary is relative to now.
 * Returns 0 if the boundary is in the future (should not happen in practice).
 */
export function boundaryAgeMinutes(boundary: Date, now: Date = new Date()): number {
  return Math.max(0, (now.getTime() - boundary.getTime()) / 60_000);
}

// ---------------------------------------------------------------------------
// Missed boundary computation
// ---------------------------------------------------------------------------

export interface BoundaryEntry {
  boundary: Date;
  boundaryIso: string;
  isStale: boolean;
  staleAgeMinutes: number;
}

/**
 * Returns an ordered list (oldest → newest) of every 5-minute boundary that
 * has not yet been checkpointed, up to and including `currentBoundary`.
 *
 * When `lastCheckpoint` is null (first run), returns only `[currentBoundary]`
 * so the first invocation starts fresh rather than processing an unbounded
 * catch-up window.
 *
 * Each entry is annotated with staleness so the caller can decide whether to
 * process it or skip it.
 */
export function getMissedBoundaries(
  lastCheckpoint: Date | null,
  currentBoundary: Date,
  maxStaleMinutes: number = DEFAULT_MAX_STALE_MINUTES,
  now: Date = new Date()
): BoundaryEntry[] {
  if (!lastCheckpoint) {
    const ageMin = boundaryAgeMinutes(currentBoundary, now);
    return [
      {
        boundary: currentBoundary,
        boundaryIso: currentBoundary.toISOString(),
        isStale: ageMin > maxStaleMinutes,
        staleAgeMinutes: ageMin,
      },
    ];
  }

  const entries: BoundaryEntry[] = [];
  let cursor = new Date(lastCheckpoint.getTime() + CANDLE_MS);

  while (cursor <= currentBoundary) {
    const ageMin = boundaryAgeMinutes(cursor, now);
    entries.push({
      boundary: new Date(cursor),
      boundaryIso: cursor.toISOString(),
      isStale: ageMin > maxStaleMinutes,
      staleAgeMinutes: ageMin,
    });
    cursor = new Date(cursor.getTime() + CANDLE_MS);
  }

  return entries;
}

// ---------------------------------------------------------------------------
// Supabase checkpoint operations
// ---------------------------------------------------------------------------

/**
 * Reads the last successfully processed boundary from `scheduler_checkpoint`.
 * Returns null on first run (no checkpoint row yet) or on read error.
 */
export async function readCheckpoint(): Promise<Date | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("scheduler_checkpoint")
    .select("last_processed_boundary")
    .eq("id", "global")
    .single();

  if (error) {
    autoLog.warn("CHECKPOINT_READ", "Failed to read checkpoint — treating as first run", {
      reason: error.message,
    });
    return null;
  }

  if (!data?.last_processed_boundary) return null;

  const parsed = new Date(data.last_processed_boundary);
  return isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Writes the given boundary as the new checkpoint.
 * Uses upsert so it works on first run and subsequent runs.
 */
export async function writeCheckpoint(boundary: Date): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.from("scheduler_checkpoint").upsert(
    {
      id: "global",
      last_processed_boundary: boundary.toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );

  if (error) {
    autoLog.error("CHECKPOINT_WRITE", "Failed to write checkpoint", {
      boundaryTs: boundary.toISOString(),
      reason: error.message,
    });
  }
}

// ---------------------------------------------------------------------------
// Scan ledger operations (duplicate protection + observability)
// ---------------------------------------------------------------------------

export type LedgerStatus =
  | "completed"
  | "skipped_stale"
  | "skipped_session"
  | "skipped_duplicate"
  | "error";

export interface LedgerRecord {
  boundary_ts: string;
  trigger_source: string;
  triggered_at: string;
  market_open: boolean | null;
  in_session_window: boolean | null;
  scanned: number;
  executed: number;
  blocked: number;
  status: LedgerStatus;
  error_message?: string;
}

/**
 * Returns true if a 'completed' ledger entry already exists for `boundary`.
 * Used to prevent re-processing the same boundary on retries or duplicate cron hits.
 * Errors are treated as "not duplicate" so a failed run can always be retried.
 */
export async function isLedgerDuplicate(boundary: Date): Promise<boolean> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("scheduler_scan_ledger")
    .select("id, status")
    .eq("boundary_ts", boundary.toISOString())
    .eq("status", "completed")
    .maybeSingle();

  if (error) {
    autoLog.warn("DUPLICATE_GUARD_SKIP", "Ledger read error — assuming not duplicate", {
      boundaryTs: boundary.toISOString(),
      reason: error.message,
    });
    return false;
  }
  return !!data;
}

/**
 * Inserts a ledger row for the given boundary.
 * On unique-key conflict (same boundary already exists in any status), updates
 * the existing row so retries always have an accurate final status.
 */
export async function writeLedgerRow(record: LedgerRecord): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("scheduler_scan_ledger")
    .upsert(record, { onConflict: "boundary_ts" });

  if (error) {
    autoLog.warn("CHECKPOINT_WRITE", "Failed to write scan ledger row", {
      boundaryTs: record.boundary_ts,
      status: record.status,
      reason: error.message,
    });
  }
}
