# Shrink report

## Counts

| Metric | Before (timing branch baseline src) | After shrink | Delta |
|--------|-------------------------------------|--------------|------:|
| LOC (`src` `*.ts/tsx/css`) | 11600 | ~10450 | **−1150 (−10%)** |
| `dependencies` | 16 | 14 | −2 (`zustand`, `zod`) |
| `devDependencies` | 16 | 14 | −2 (`puppeteer`, `@playwright/test`; keep `shadcn` — `globals.css` imports `shadcn/tailwind.css`) |

Brian’s half-codebase target would be ~5800 LOC. **Stopped at −10%** because further cuts are not provably safe without removing live features (dashboard, auto-scan, backtest UI, Alpaca/Supabase wiring). Remaining `src` is reachable from routes in `docs/feature-map.md`.

## Deleted (provably unused)

- UI never imported: `avatar`, `dropdown-menu`, `sheet`, `tabs`, `tooltip`
- Create-Next-App public SVGs unused by app
- Modules never imported: `reasoning/during-trade.ts`, `reasoning/post-trade.ts`, `supabase/middleware.ts`
- Dead exports: `cancelOrder`, `cancelAllOrders`, `getSnapshot`, `calculateSMA`, `isBiasAligned`, `describeBias`, `validateRiskManagement` (FVG helper kept private)
- Deps with zero TS imports: `zustand`, `zod`, `puppeteer`, `@playwright/test`
- Kept `shadcn`: CSS import in `src/app/globals.css` (`@import "shadcn/tailwind.css"`) — removing it breaks `next build` / Vercel

## Verification

- `npm test` — 50/50
- `npx tsc --noEmit` — clean
- Playwright feature walk — re-run on this branch
