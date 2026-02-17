# TJR Auto Trader

Automated day trading tool built on TJR's trading methodology. Uses supply/demand zones, order blocks, fair value gaps, break of structure, and daily bias analysis to identify high-probability trade setups.

## Tech Stack

- **Next.js 16** (App Router) - Full-stack framework
- **Supabase** - Auth, Postgres database, row-level security
- **Shadcn/ui + Tailwind CSS** - Modern dark-mode UI
- **Alpaca Trading API** - Commission-free stock trading (paper & live)
- **TypeScript** - End-to-end type safety

## Features

- **Easy Mode Trading** - Enter a symbol and risk amount, the system analyzes and trades for you
- **TJR Strategy Engine** - Supply/demand zones, order blocks, FVGs, BOS detection, daily bias filter
- **Reasoning Engine** - Every trade decision is documented with a pre-trade, during-trade, and post-trade reasoning chain
- **Trade Journal** - Full history of all trades with strategy compliance scores
- **Position Sizing** - Automatic position sizing based on risk amount (1-2% max per TJR rules)
- **Bracket Orders** - Entry, stop loss, and take profit placed as a single order
- **PDT Warnings** - Pattern Day Trader rule tracking and warnings
- **Auto Trading** - Fully automated scanning and execution with risk governance (max trades/day, daily loss stop, session window)

## Getting Started

### Prerequisites

- Node.js 20+
- A [Supabase](https://supabase.com) account (free tier works)
- An [Alpaca](https://alpaca.markets) account (free paper trading)

### 1. Install Dependencies

```bash
cd tjr-trader
npm install
```

### 2. Configure Environment

Copy `.env.local` and fill in your keys:

```
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key

ALPACA_API_KEY=your-alpaca-paper-key
ALPACA_SECRET_KEY=your-alpaca-paper-secret
ALPACA_BASE_URL=https://paper-api.alpaca.markets
ALPACA_DATA_URL=https://data.alpaca.markets
```

### 3. Set Up Database

Run the SQL migration in your Supabase SQL editor:

```bash
# Run both migrations in Supabase Dashboard > SQL Editor (in order):
# 1. supabase/migrations/001_initial_schema.sql
# 2. supabase/migrations/002_auto_trading.sql
```

This creates: `user_settings`, `trades`, `trade_reasoning`, `trade_signals`, `auto_engine_state`, `auto_decision_log` tables with RLS policies.

### 4. Run the App

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## How It Works

### Trade Flow

1. **Enter Parameters** - Pick a symbol (e.g., AAPL), set risk amount ($10), choose R:R ratio (3:1)
2. **Strategy Analysis** - The engine fetches market data and runs TJR analysis:
   - Identifies supply/demand zones
   - Detects order blocks (institutional activity)
   - Finds fair value gaps (price imbalances)
   - Confirms break of structure (momentum)
   - Checks daily bias (1H EMA trend direction)
3. **Reasoning Chain** - Each analysis step is documented with pass/fail status
4. **Confluence Score** - Setup scored 0-100 based on signal alignment (70+ = tradeable)
5. **Position Sizing** - Calculates shares based on risk amount and stop distance
6. **Execution** - Places bracket order: market entry + stop loss + take profit
7. **Journal** - Trade and all reasoning saved for review

### Auto Trading

1. Enable **Auto Trading** in Settings and configure risk amount, max trades/day, session window.
2. Start with **Dry Run** enabled to log decisions without placing orders.
3. Go to **Auto Trading** page, click **Start Engine**. Scans run every 5 minutes during market hours via GitHub Actions (see below) or trigger manually via **Run Scan Now**.
4. When confluence 70+ and risk checks pass, bracket orders are placed automatically.

**Risk governance:** Max 1% risk/trade, configurable daily loss stop, symbol cooldown, session window (ET).

#### Continuous Scanning (GitHub Actions)

The app uses a GitHub Actions workflow to scan every 5 minutes during market hours (Mon–Fri, 9 AM–4 PM ET) without requiring Vercel Pro.

**One-time setup:** Add these secrets to your GitHub repo (Settings > Secrets and variables > Actions):

- **CRON_SECRET** – Same value as in Vercel env vars (used to authorize scan requests)
- **DEPLOY_URL** – Your Vercel deployment URL, e.g. `https://tjr-trader.vercel.app`

After pushing to GitHub, the workflow runs automatically on schedule. You can also trigger it manually from the Actions tab.

### TJR Strategy Rules

- Never risk more than 1-2% of account per trade
- Minimum 2:1 reward-to-risk ratio (3:1 recommended)
- Only trade with daily bias confirmation
- Skip setups that aren't obvious (70+ confluence required)
- Journal every trade with reasoning

## Project Structure

```
src/
├── app/                    # Next.js pages and API routes
│   ├── (auth)/            # Login/signup pages
│   ├── (dashboard)/       # Main app pages
│   └── api/               # REST API endpoints
├── components/            # React components
│   ├── dashboard/         # Dashboard-specific components
│   ├── trade/             # Trade setup components
│   ├── journal/           # Journal components
│   └── ui/                # Shadcn UI components
├── lib/
│   ├── alpaca/            # Alpaca API client & market data
│   ├── strategy/          # TJR strategy engine
│   ├── reasoning/         # Trade reasoning engine
│   ├── trading/           # Position sizer & executor
│   └── supabase/          # Supabase client setup
└── types/                 # TypeScript type definitions
```

## Disclaimer

**This is not financial advice.** Automated trading carries significant risk of loss. Paper trading mode is enabled by default and strongly recommended. The strategy analysis is an algorithmic approximation of TJR's teachings and does not guarantee profitable trades. Always understand the risks before trading with real money.
