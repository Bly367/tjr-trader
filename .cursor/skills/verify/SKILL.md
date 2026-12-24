---
name: verify
description: Start the TJR Trader app and drive each user-facing feature with Playwright, capturing screenshots under docs/artifacts.
---

# Verify (TJR Trader)

## Prerequisites

```bash
cp .env.example .env.local   # or export vars below
npm install
npx playwright install chromium
```

Minimum env for UI smoke (no real Supabase/Alpaca needed for auth pages):

```bash
export NEXT_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-http://127.0.0.1:54321}"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e2e}"
export E2E_BYPASS_AUTH=1          # dashboard pages without a real session (dev/e2e only)
export AUTO_LOG_SILENT=1
```

## Start the app

```bash
# Dev (hot reload)
npm run dev -- -p 3000

# Or production-like
npm run build && npm run start -- -p 3000
```

## One-shot Playwright verify + screenshots

```bash
mkdir -p docs/artifacts
npx tsx scripts/timing/verify-playwright.mts
```

This script starts nothing — expect the app on `BASE_URL` (default `http://127.0.0.1:3000`). It walks every feature in `docs/feature-map.md` and writes PNGs to `docs/artifacts/`.

## Per-feature commands

| Feature | URL | Playwright assertion | Screenshot |
|---------|-----|----------------------|------------|
| Login | `/login` | `getByRole('heading')` or email input visible | `01-login.png` |
| Signup | `/signup` | email + password fields | `02-signup.png` |
| Dashboard | `/` | main landmark / account area | `03-dashboard.png` |
| Easy trade | `/trade` | symbol input / risk controls | `04-trade.png` |
| Journal | `/journal` | journal heading or empty state | `05-journal.png` |
| Auto trading | `/auto` | engine controls | `06-auto.png` |
| Backtest | `/backtest` | symbol + run controls | `07-backtest.png` |
| Settings | `/settings` | settings form | `08-settings.png` |

Dashboard routes require `E2E_BYPASS_AUTH=1` (see `src/app/(dashboard)/layout.tsx`) or a real Supabase session.

## Timing after verify

```bash
./scripts/timing/run-all.sh after-change
RUN_STARTUP_TIMING=1 node scripts/timing/startup-first-render.mjs
```
