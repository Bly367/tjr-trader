# Vercel + cron-job.org Scheduling Setup

## Architecture Overview

The TJR Trader bot is deployed on **Vercel** (Hobby tier). The 5-minute scheduling
is handled by **cron-job.org** — a free, dedicated HTTP cron service.

```
cron-job.org  ──(POST every 5 min)──►  Vercel: /api/auto-trade/trigger
                                              │
                                              ▼
                                    Checkpoint-aware scan
                                    ├── Boundary math
                                    ├── Missed-window catch-up
                                    ├── Duplicate guard (scan ledger)
                                    └── runAutoScan() → Alpaca
```

**Key principle**: cron-job.org is only the external clock. All trading logic,
session windows, risk governance, candle completeness, duplicate protection, and
checkpointing live inside the Vercel app.

---

## Why Not Vercel Hobby Cron?

Vercel Hobby plans allow at most **one cron job per day**, which cannot drive a
5-minute scan cycle. Vercel Pro/Enterprise plans support sub-hourly crons but
require a paid subscription.

## Why Not GitHub Actions as Primary Scheduler?

GitHub Actions scheduled workflows (`on: schedule`) have two critical failure modes
for trading bots:

1. **Delivery delay**: Under repository queue pressure, GitHub scheduled workflows
   can be delayed by 10–30+ minutes. For a strategy that depends on fresh 5-minute
   candle signals, this renders the trigger unreliable.
2. **Inactivity deactivation**: GitHub automatically disables scheduled workflows on
   repositories with no pushes for 60 days. This creates a silent failure where the
   bot simply stops running.

GitHub Actions is retained as a **manual-recovery fallback only** (see
`.github/workflows/auto-scan.yml`).

## Why cron-job.org?

- Free tier supports 1-minute minimum interval
- HTTP POST with custom headers (required for `x-cron-secret` auth)
- Dashboard shows execution history and failure alerts
- Simple setup — no code required, just a URL + header

---

## cron-job.org Setup Steps

### Prerequisites

1. Your Vercel app is deployed and accessible at `https://your-app.vercel.app`
2. `CRON_SECRET` is set in your Vercel environment variables (Project Settings →
   Environment Variables). Use a strong random string (32+ characters).

### Step 1: Create a cron-job.org Account

Go to [https://cron-job.org](https://cron-job.org) and sign up for a free account.

### Step 2: Create a New Cron Job

Click **"Create cronjob"** and fill in the following:

| Field | Value |
|---|---|
| **Title** | TJR Trader — Auto Scan |
| **URL** | `https://your-app.vercel.app/api/auto-trade/trigger` |
| **Execution schedule** | Every 5 minutes |
| **HTTP method** | `POST` |
| **Request timeout** | 90 seconds |
| **Failure handling** | Enable email notifications |
| **Retries on failure** | 1 retry after 1 minute |

### Step 3: Add the Authentication Header

In the **"Advanced"** section → **"Headers"**, click **"Add header"**:

| Header Name | Header Value |
|---|---|
| `x-cron-secret` | *(your CRON_SECRET value from Vercel)* |

> **Security note**: This header value must exactly match `CRON_SECRET` in your
> Vercel environment. Requests without a valid header are rejected with HTTP 401.

### Step 4: Set the Schedule

Under **"Execution schedule"**:
- Select **"Every N minutes"** → set to `5`

Or use the cron expression: `*/5 * * * *`

The app's internal session window logic (09:30–16:00 ET, Mon–Fri) will skip
scans outside trading hours, so running cron-job.org 24/7 is safe and correct.

### Step 5: Save and Enable

Click **"Create"**. The job will show as **"Enabled"** with an upcoming
execution time.

### Step 6: Verify the First Trigger

After the first execution, check:

1. **cron-job.org dashboard** → job history → HTTP 200 response
2. **Vercel Logs** → look for `[AUTO_TRADER][TRIGGER_RECEIVED]` followed by
   `[AUTO_TRADER][RUN_COMPLETE]`

---

## Environment Variables Required on Vercel

| Variable | Required | Purpose |
|---|---|---|
| `CRON_SECRET` | **Hard required** | Shared secret — must match cron-job.org header |
| `SUPABASE_SERVICE_ROLE_KEY` | **Hard required** | Admin DB access |
| `NEXT_PUBLIC_SUPABASE_URL` | **Hard required** | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Hard required** | Supabase anon key |
| `ALPACA_API_KEY` | Soft (fallback) | Fallback Alpaca key if no per-user key |
| `ALPACA_SECRET_KEY` | Soft (fallback) | Fallback Alpaca secret |
| `MAX_STALE_CANDLE_MINUTES` | Optional | Max age before skipping a missed window (default: 30) |

---

## How cron-job.org Interacts With the App

```
cron-job.org fires every 5 minutes
    │
    │  POST /api/auto-trade/trigger
    │  Header: x-cron-secret: <CRON_SECRET>
    ▼
Trigger endpoint authenticates request
    │
    ├── Read checkpoint (last processed boundary)
    ├── Compute current completed 5-min boundary
    ├── Find all missed boundaries since checkpoint
    │
    └── For each missed boundary:
        ├── Skip if stale (> MAX_STALE_CANDLE_MINUTES old)
        ├── Skip if duplicate (ledger shows already completed)
        ├── Skip if outside market hours
        └── Run full scan → update checkpoint → write ledger row
```

---

## Fallback: GitHub Actions Manual Recovery

If cron-job.org is unavailable, run the manual recovery workflow:

1. Go to your GitHub repository → **Actions** tab
2. Select **"Auto-Trade Scan (Manual Recovery)"**
3. Click **"Run workflow"** → enter a reason → run

This calls `/api/auto-trade/trigger` the same way cron-job.org does, so the
checkpoint-aware catch-up logic will process any missed windows automatically.
