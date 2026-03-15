# Strategy and Execution Map

## Signal generation

| File | What it produces |
|---|---|
| `src/lib/strategy/aggregator.ts` | Main entry point. Calls all sub-analyzers, scores confluence (0–100), returns `AggregatedSignal` or null |
| `src/lib/strategy/supply-demand.ts` | Identifies supply and demand zones; scores 25 pts |
| `src/lib/strategy/order-blocks.ts` | Identifies bullish/bearish order blocks; scores 20 pts |
| `src/lib/strategy/fair-value-gaps.ts` | Identifies unfilled fair value gaps; scores 15 pts |
| `src/lib/strategy/break-of-structure.ts` | Detects BOS on 5m and 15m; scores 10–15 pts |
| `src/lib/strategy/daily-bias.ts` | Bullish/bearish/neutral based on 20-EMA position; scores 15 pts |
| `src/lib/strategy/candle-patterns.ts` | Bullish/bearish candle confirmation at zone; scores 10 pts |
| `src/lib/strategy/regime-filter.ts` | ADX + ATR-percentile regime (trending/ranging/volatile). Volatile → hard skip |

## Confluence thresholds

| Regime | Required score |
|---|---|
| Trending strong (ADX ≥ 25) | 70+ |
| Trending weak (ADX < 25) | 75+ |
| Ranging | 78+ |
| Volatile | Always skipped |

Candle confirmation is additionally required unless score ≥ 75 (very high confluence can override missing candle confirmation).

## Risk filters

| File | What it enforces |
|---|---|
| `src/lib/trading/risk-governance.ts` | Session window, max trades/day, daily loss stop, symbol cooldown, risk % per trade |
| `src/lib/trading/position-sizer.ts` | Converts `riskAmount` + entry/stop distance to shares; validates vs buying power |
| `src/lib/reasoning/pre-trade.ts` | Final go/no-go checklist (`allPreTradeStepsPass`). Must pass before order placement |

## Order execution

| File | What it does |
|---|---|
| `src/lib/alpaca/client.ts` | `placeBracketOrder`, `getAccount`, `getOrderByClientOrderId`, etc. |
| `src/lib/trading/executor.ts` | Orchestrates: fetch bars → candle guard → strategy → sizing → reasoning → execute |
| `src/lib/trading/trade-sync.ts` | Polls Alpaca for status updates on open trades (filled, partially filled, cancelled) |
| `src/lib/trading/trade-manager.ts` | Moves stop to breakeven at 1R; activates trailing stop at 2R |

## Bracket order structure

```
{
  symbol, qty, side,
  type: "limit" | "market",     // limit when zone boundaries available
  time_in_force: "day",
  order_class: "bracket",
  client_order_id: "tjr-AAPL-<hash>",   // deterministic for idempotency
  limit_price: <zone boundary>,           // only for limit orders
  take_profit: { limit_price: <TP> },
  stop_loss: { stop_price: <SL> }
}
```

## Idempotency

`client_order_id` is derived deterministically from `symbol + side + qty + entry + stop`. If Alpaca rejects with "client order id already exists", the executor looks up the existing order and returns its ID as a success. This prevents duplicate orders on retry.

## Data flow for a single symbol

```
getBars(5Min)  getBars(15Min)  getBars(1Hour)  getLatestQuote
      │               │               │               │
      └───────────────┴───────────────┘               │
              getCompletedBars() ← strip partial bar  │
                      │                               │
               analyzeSymbol()                  currentPrice
                      │
              AggregatedSignal (or null)
                      │
             calculatePositionSize()
                      │
            generatePreTradeReasoning()
                      │
              allPreTradeStepsPass() ?
                      │
              placeBracketOrder() → Alpaca
                      │
               persistTrade() → Supabase
```
