"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AccountCard } from "@/components/dashboard/account-card";
import { PositionsTable } from "@/components/dashboard/positions-table";
import { RecentTrades } from "@/components/dashboard/recent-trades";
import type { AlpacaAccount, AlpacaPosition } from "@/types/alpaca";
import type { Trade } from "@/types/trade";
import Link from "next/link";

export default function DashboardPage() {
  const [account, setAccount] = useState<AlpacaAccount | null>(null);
  const [positions, setPositions] = useState<AlpacaPosition[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const [accountRes, positionsRes, tradesRes] = await Promise.all([
        fetch("/api/alpaca?action=account"),
        fetch("/api/alpaca?action=positions"),
        fetch("/api/trades"),
      ]);

      if (accountRes.ok) {
        setAccount(await accountRes.json());
      }
      if (positionsRes.ok) {
        setPositions(await positionsRes.json());
      }
      if (tradesRes.ok) {
        setTrades(await tradesRes.json());
      }

      setError(null);
    } catch (err) {
      setError("Failed to load dashboard data. Check your API keys in Settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const equity = account ? parseFloat(account.equity) : 0;
  const lastEquity = account ? parseFloat(account.last_equity) : 0;
  const dayPnl = equity - lastEquity;
  const dayPnlPercent = lastEquity > 0 ? (dayPnl / lastEquity) * 100 : 0;
  const buyingPower = account ? parseFloat(account.buying_power) : 0;
  const dayTradeCount = account?.daytrade_count ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground">
            Overview of your trading account and recent activity
          </p>
        </div>
        <Link href="/trade">
          <Button>
            <svg className="mr-2 h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            New Trade
          </Button>
        </Link>
      </div>

      {/* Error Banner */}
      {error && (
        <Card className="border-destructive">
          <CardContent className="pt-6">
            <p className="text-sm text-destructive">{error}</p>
            <p className="text-xs text-muted-foreground mt-1">
              Make sure you&apos;ve configured your Alpaca API keys in Settings, or set them as environment variables.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Account Overview Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <AccountCard
          title="Portfolio Value"
          value={loading ? "..." : `$${equity.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
          subtitle="Total equity"
          trend={dayPnl > 0 ? "up" : dayPnl < 0 ? "down" : "neutral"}
        />
        <AccountCard
          title="Day P&L"
          value={
            loading
              ? "..."
              : `${dayPnl >= 0 ? "+" : ""}$${dayPnl.toFixed(2)} (${dayPnlPercent >= 0 ? "+" : ""}${dayPnlPercent.toFixed(2)}%)`
          }
          subtitle="Today's performance"
          trend={dayPnl > 0 ? "up" : dayPnl < 0 ? "down" : "neutral"}
        />
        <AccountCard
          title="Buying Power"
          value={loading ? "..." : `$${buyingPower.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
          subtitle="Available for trading"
        />
        <AccountCard
          title="Day Trades"
          value={loading ? "..." : `${dayTradeCount}/3`}
          subtitle={
            dayTradeCount >= 3
              ? "PDT limit reached!"
              : "Used this week (PDT rule)"
          }
          trend={dayTradeCount >= 3 ? "down" : "neutral"}
        />
      </div>

      {/* Active Positions */}
      <Card>
        <CardHeader>
          <CardTitle>Active Positions</CardTitle>
          <CardDescription>
            Currently open positions in your account
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PositionsTable positions={positions} loading={loading} />
        </CardContent>
      </Card>

      {/* Recent Trades */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Recent Trades</CardTitle>
            <CardDescription>
              Your latest trades with TJR strategy analysis
            </CardDescription>
          </div>
          <Link href="/journal">
            <Button variant="outline" size="sm">
              View All
            </Button>
          </Link>
        </CardHeader>
        <CardContent>
          <RecentTrades trades={trades.slice(0, 5)} loading={loading} />
        </CardContent>
      </Card>

      {/* PDT Warning */}
      {dayTradeCount >= 2 && (
        <Card className="border-yellow-500/50 bg-yellow-500/5">
          <CardContent className="pt-6">
            <div className="flex items-start gap-3">
              <svg className="h-5 w-5 text-yellow-500 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
              </svg>
              <div>
                <h3 className="font-semibold text-yellow-500">
                  Pattern Day Trader Warning
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  You&apos;ve used {dayTradeCount} of 3 allowed day trades this week. Accounts under $25,000 are limited to 3 day trades per 5 business days. Exceeding this limit may restrict your account.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
