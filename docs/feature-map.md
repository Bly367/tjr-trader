# Feature map

Every user-facing surface, its entry files, and how to verify it.

| Feature | Entry file(s) | Verify |
|---------|---------------|--------|
| Login | `src/app/(auth)/login/page.tsx` | Open `/login`; email/password form renders; screenshot `docs/artifacts/01-login.png` |
| Signup | `src/app/(auth)/signup/page.tsx` | Open `/signup`; form renders; `02-signup.png` |
| Dashboard home | `src/app/(dashboard)/page.tsx`, `components/dashboard/*` | Open `/` with auth or `E2E_BYPASS_AUTH=1`; account/positions chrome; `03-dashboard.png` |
| Easy Mode trade | `src/app/(dashboard)/trade/page.tsx`, `components/trade/reasoning-chain.tsx`, `lib/trading/executor.ts`, `lib/strategy/aggregator.ts` | Open `/trade`; symbol + risk UI; `04-trade.png` |
| Trade journal | `src/app/(dashboard)/journal/page.tsx`, `components/journal/trade-detail.tsx` | Open `/journal`; list/empty state; `05-journal.png` |
| Auto trading | `src/app/(dashboard)/auto/page.tsx`, `lib/trading/auto-scanner.ts`, `app/api/auto-trade/**` | Open `/auto`; start/scan controls; `06-auto.png` |
| Backtest | `src/app/(dashboard)/backtest/page.tsx`, `lib/backtesting/engine.ts` | Open `/backtest`; run form + chart area; `07-backtest.png` |
| Settings | `src/app/(dashboard)/settings/page.tsx` | Open `/settings`; upsert form; `08-settings.png` |

## Supporting (API / non-page)

| Capability | Entry | Verify |
|------------|-------|--------|
| Strategy analysis API | `app/api/analysis/route.ts` → `analyzeSymbol` | Unit/bench: `node` hotpath bench; optional authenticated POST |
| Reasoning API | `app/api/reasoning/route.ts` | Authenticated POST |
| Trades API | `app/api/trades/route.ts` | Authenticated GET/POST |
| Alpaca proxy | `app/api/alpaca/route.ts` | Authenticated; needs Alpaca keys |
| Auto-scan trigger | `app/api/auto-trade/trigger/route.ts` | Secure header + scheduler env |
| Risk governance | `lib/trading/risk-governance.ts` | `npm test` + property tests |
| Position sizing | `lib/trading/position-sizer.ts` | Unit + property tests |
| Market session | `lib/trading/market-session.ts` | `npm test` |

## Hot paths (CPU)

Measured by `scripts/timing/bench-hotpaths.mjs`:

1. `analyzeSymbol` — `src/lib/strategy/aggregator.ts`
2. `getMarketRegime` / `calculateADX` — `src/lib/strategy/regime-filter.ts`
3. Zone detectors — `supply-demand.ts`, `order-blocks.ts`, `fair-value-gaps.ts`, `break-of-structure.ts`
4. Backtest loop — `src/lib/backtesting/engine.ts` (repeated `analyzeSymbol`)
5. `calculatePositionSize` — `src/lib/trading/position-sizer.ts`
6. `checkRiskGovernance` — `src/lib/trading/risk-governance.ts`
