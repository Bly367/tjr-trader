import { createAdminClient } from "@/lib/supabase/admin";
import { ALPACA_BAR_SETTLEMENT_BUFFER_S } from "./market-session";
import { autoLog } from "./logger";

const CANDLE_MINUTES = 5;
const CANDLE_MS = CANDLE_MINUTES * 60_000;
const SETTLEMENT_BUFFER_MS = ALPACA_BAR_SETTLEMENT_BUFFER_S * 1_000;

const DEFAULT_MAX_STALE_MINUTES = 30;

export function getCurrentCompletedBoundary(now: Date = new Date()): Date {
  const adjustedMs = now.getTime() - CANDLE_MS - SETTLEMENT_BUFFER_MS;
  const boundaryMs = Math.floor(adjustedMs / CANDLE_MS) * CANDLE_MS;
  return new Date(boundaryMs);
}

export function isBoundaryStale(
  boundary: Date,
  maxStaleMinutes: number = DEFAULT_MAX_STALE_MINUTES,
  now: Date = new Date()
): boolean {
  const ageMs = now.getTime() - boundary.getTime();
  return ageMs > maxStaleMinutes * 60_000;
}

export function boundaryAgeMinutes(boundary: Date, now: Date = new Date()): number {
  return Math.max(0, (now.getTime() - boundary.getTime()) / 60_000);
}

export interface BoundaryEntry {
  boundary: Date;
  boundaryIso: string;
  isStale: boolean;
  staleAgeMinutes: number;
}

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
