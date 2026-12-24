# Cleanup delta (non-test source)

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| Non-test source files (`src/**`, excl. `__tests__`) | 79 | 76 | −3 |
| Non-test source LOC | 10,272 | 9,933 | −339 |

## Deleted items

**Unused UI components**

- `src/components/ui/avatar.tsx`
- `src/components/ui/dropdown-menu.tsx`
- `src/components/ui/sheet.tsx`
- `src/components/ui/tabs.tsx`
- `src/components/ui/tooltip.tsx`

**Unused public assets**

- `public/vercel.svg`, `public/next.svg`, `public/globe.svg`, `public/file.svg`, `public/window.svg`

**Unused dependencies removed from `package.json`**

- `zustand`, `zod`
- `puppeteer`, `playwright`, `@playwright/test`

**Dead exports / helpers removed**

- `getSnapshot`, `calculateSMA` from `market-data.ts`
- `isBiasAligned`, `describeBias` from `daily-bias.ts`
- `getUnfilledFVGs`, `isPriceInFVG` public exports from `fair-value-gaps.ts` (inlined nearest-FVG scans)

## Added (perf infrastructure; not counted as “cleanup”)

- `src/lib/backtesting/equity-stats.ts`
- `src/lib/trading/ledger-query.ts`
- `scripts/perf-benchmark.ts`
- `src/__tests__/perf-floor-proofs.test.ts`
- `docs/perf/*`
