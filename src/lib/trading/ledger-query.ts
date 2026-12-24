export interface LedgerRow {
  id: number;
  boundary_ts: string;
  status: string;
  scanned: number;
  executed: number;
  blocked: number;
}

export interface LedgerQueryIndex {
  byStatus: Map<string, { ms: number; row: LedgerRow }[]>;
}

export function buildLedgerQueryIndex(rows: LedgerRow[]): LedgerQueryIndex {
  const byStatus = new Map<string, { ms: number; row: LedgerRow }[]>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const ms = Date.parse(row.boundary_ts);
    let bucket = byStatus.get(row.status);
    if (!bucket) {
      bucket = [];
      byStatus.set(row.status, bucket);
    }
    bucket.push({ ms, row });
  }
  for (const bucket of byStatus.values()) {
    bucket.sort((a, b) => a.ms - b.ms);
  }
  return { byStatus };
}

function lowerBound(arr: { ms: number }[], sinceMs: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].ms < sinceMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function queryLedgerIndexed(
  index: LedgerQueryIndex,
  sinceIso: string,
  status: string
): {
  count: number;
  scanned: number;
  executed: number;
  newest: string | null;
} {
  const bucket = index.byStatus.get(status);
  if (!bucket || bucket.length === 0) {
    return { count: 0, scanned: 0, executed: 0, newest: null };
  }

  const sinceMs = Date.parse(sinceIso);
  const start = lowerBound(bucket, sinceMs);
  let scanned = 0;
  let executed = 0;
  for (let i = start; i < bucket.length; i++) {
    scanned += bucket[i].row.scanned;
    executed += bucket[i].row.executed;
  }
  const count = bucket.length - start;
  const newest =
    count > 0 ? bucket[bucket.length - 1].row.boundary_ts : null;
  return { count, scanned, executed, newest };
}

export function queryLedgerScan(
  rows: LedgerRow[],
  sinceIso: string,
  status: string
): {
  count: number;
  scanned: number;
  executed: number;
  newest: string | null;
} {
  return queryLedgerIndexed(buildLedgerQueryIndex(rows), sinceIso, status);
}
