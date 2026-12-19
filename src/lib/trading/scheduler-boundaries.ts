import { createAdminClient } from "@/lib/supabase/admin";
import { ALPACA_BAR_SETTLEMENT_BUFFER_S } from "./market-session";
import { autoLog } from "./logger";

const CANDLE_MINUTES = 5;
const CANDLE_MS = CANDLE_MINUTES * 60_000;
const SETTLEMENT_BUFFER_MS = ALPACA_BAR_SETTLEMENT_BUFFER_S * 1_000;

const DEFAULT_MAX_STALE_MINUTES = 30;

export function getCurrentCompletedBoundaryMs(nowMs: number): number {
  const adjustedMs = nowMs - CANDLE_MS - SETTLEMENT_BUFFER_MS;
  return Math.floor(adjustedMs / CANDLE_MS) * CANDLE_MS;
}

export function getCurrentCompletedBoundary(now: Date = new Date()): Date {
  return new Date(getCurrentCompletedBoundaryMs(now.getTime()));
}

export function isBoundaryStaleMs(
  boundaryMs: number,
  maxStaleMinutes: number = DEFAULT_MAX_STALE_MINUTES,
  nowMs: number = Date.now()
): boolean {
  return nowMs - boundaryMs > maxStaleMinutes * 60_000;
}

export function isBoundaryStale(
  boundary: Date,
  maxStaleMinutes: number = DEFAULT_MAX_STALE_MINUTES,
  now: Date = new Date()
): boolean {
  return isBoundaryStaleMs(boundary.getTime(), maxStaleMinutes, now.getTime());
}

export function boundaryAgeMinutesMs(boundaryMs: number, nowMs: number): number {
  const age = nowMs - boundaryMs;
  return age > 0 ? age / 60_000 : 0;
}

export function boundaryAgeMinutes(boundary: Date, now: Date = new Date()): number {
  return boundaryAgeMinutesMs(boundary.getTime(), now.getTime());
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
  const nowMs = now.getTime();
  const currentMs = currentBoundary.getTime();

  if (!lastCheckpoint) {
    const ageMin = boundaryAgeMinutesMs(currentMs, nowMs);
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
  let cursorMs = lastCheckpoint.getTime() + CANDLE_MS;

  while (cursorMs <= currentMs) {
    const ageMin = boundaryAgeMinutesMs(cursorMs, nowMs);
    const boundary = new Date(cursorMs);
    entries.push({
      boundary,
      boundaryIso: boundary.toISOString(),
      isStale: ageMin > maxStaleMinutes,
      staleAgeMinutes: ageMin,
    });
    cursorMs += CANDLE_MS;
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
