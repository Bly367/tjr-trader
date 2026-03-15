# Idempotency and Stale-Signal Rules

## Problem Statement

A 5-minute cron trigger has two adversarial failure modes:

1. **Duplicate triggers**: cron-job.org fires twice for the same slot (retry,
   network duplicate, or overlapping execution).
2. **Stale signals**: the trigger was delayed long enough that the underlying
   candle signal is no longer actionable.

Neither failure is acceptable for a trading bot. A duplicate trigger could place
two orders for the same setup. A stale signal could place an order at a price
that has long since moved away from the planned entry.

---

## Layer 1: Scan Ledger Duplicate Protection (Boundary Level)

**Where**: `src/lib/trading/scheduler-boundaries.ts` → `isLedgerDuplicate()`

Before running `runAutoScan()` for any boundary, the trigger endpoint queries
`scheduler_scan_ledger` for an existing `status = 'completed'` row with the same
`boundary_ts`.

```typescript
const alreadyProcessed = await isLedgerDuplicate(boundary);
if (alreadyProcessed) {
  autoLog.info("DUPLICATE_GUARD_SKIP", "Boundary already processed — skipping", {
    boundaryTs: boundary.toISOString(),
    isDuplicate: true,
  });
  // skip — advance checkpoint, do not call runAutoScan
}
```

**Result**: if cron-job.org fires a retry within the same 5-minute slot, the
second hit finds the completed ledger row and returns immediately without running
the scan.

### Why completed-only?

If the previous run had `status = 'error'`, we allow a retry. Only `status = 'completed'`
blocks re-execution. This means a failed scan can always be re-attempted.

---

## Layer 2: Alpaca Client Order ID Idempotency (Order Level)

**Where**: `src/lib/trading/executor.ts` → `generateClientOrderId()` + `executeTrade()`

Even if the boundary-level duplicate guard is bypassed (e.g., parallel requests
racing to process the same boundary), the order layer provides a second defense.

Every bracket order submitted to Alpaca uses a deterministic `client_order_id`
derived from the trade parameters:

```typescript
function generateClientOrderId(trade: TradeAnalysis): string {
  const key = `${trade.symbol}-${trade.side}-${trade.quantity.toFixed(4)}-${trade.entry_price.toFixed(2)}-${trade.stop_loss.toFixed(2)}`;
  const hash = key.split("").reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0);
  return `tjr-${trade.symbol}-${Math.abs(hash).toString(36).slice(0, 10)}`;
}
```

If a duplicate order attempt uses the same parameters (same price, quantity,
stop-loss), it generates the same `client_order_id`. Alpaca returns an error for
duplicate IDs, which `executeTrade()` catches and resolves by looking up the
existing order:

```typescript
// Alpaca error: "client order id already exists"
if (msg.toLowerCase().includes("client order id") && msg.includes("already exist")) {
  const existing = await getOrderByClientOrderId(clientOrderId, apiKey, secretKey);
  if (existing) {
    return { success: true, orderId: existing.id };  // treat as success
  }
}
```

---

## Layer 3: Risk Governance Per-Symbol Cooldown

**Where**: `src/lib/trading/risk-governance.ts`

Even if both prior layers were bypassed, risk governance enforces a
per-symbol cooldown period (default: 60 minutes). A symbol that was traded
within the cooldown window is blocked, preventing rapid re-entry.

---

## Stale Signal Rules

**Where**: `src/lib/trading/scheduler-boundaries.ts` → `isBoundaryStale()`
          `src/app/api/auto-trade/trigger/route.ts` → main loop

A boundary is stale if its age exceeds `MAX_STALE_CANDLE_MINUTES` (default 30).

```typescript
export function isBoundaryStale(boundary: Date, maxStaleMinutes = 30): boolean {
  const ageMs = Date.now() - boundary.getTime();
  return ageMs > maxStaleMinutes * 60_000;
}
```

**Why stale signals are dangerous**:
- A 5-minute candle signal is designed to be acted on within a few minutes of
  the candle closing. The entry zone, stop-loss, and take-profit are calculated
  based on the price structure at candle close.
- After 30+ minutes, the price has likely moved out of the entry zone. Placing
  a bracket order at a stale level risks: immediate stop-loss hit (entering
  at a worse price than planned), or filling at a price that no longer has the
  planned R:R.

### Stale Skip Behaviour

When a boundary is stale:
1. `[AUTO_TRADER][STALE_SIGNAL_SKIP]` is logged with `staleAgeMinutes` and `maxStaleMinutes`
2. A ledger row is written with `status = 'skipped_stale'`
3. The checkpoint is still advanced past this boundary (so future triggers
   don't re-visit it)
4. `runAutoScan()` is NOT called

---

## Retry Safety

| Scenario | Result |
|---|---|
| cron-job.org fires twice for same boundary | 2nd hit: `DUPLICATE_GUARD_SKIP` — no duplicate order |
| cron-job.org retries after 1-min timeout | Retry: ledger row exists, `DUPLICATE_GUARD_SKIP` |
| Vercel cold-start duplicates the request | Both hit ledger; 2nd completes first write, 2nd finds existing row |
| Scan errors, cron fires again next cycle | Next cycle: ledger shows `error` → allows retry |
| Same trade params submitted twice to Alpaca | Alpaca: duplicate client_order_id → existing order returned |

---

## Overlap Protection

The trigger endpoint processes boundaries sequentially (not in parallel) within
a single invocation. There is no internal parallelism across windows.

Per-symbol analysis within a single window runs in batches of 4 via
`Promise.allSettled` in `runAutoScan()` — this is parallel within a window but
cannot produce duplicate orders because each symbol is unique per batch.

---

## Summary: Defense in Depth

```
Duplicate trigger arrives
    │
    ▼
[1] Scan ledger check: boundary already completed?
    ├── Yes → DUPLICATE_GUARD_SKIP, return immediately
    └── No  → proceed to scan
                  │
                  ▼
             [2] Alpaca client_order_id: same parameters?
                  ├── Yes (duplicate) → lookup existing order, return success
                  └── No (new trade)  → place order normally
                              │
                              ▼
                         [3] Risk governance cooldown:
                              ├── In cooldown → blocked_cooldown
                              └── Clear → execute trade
```
