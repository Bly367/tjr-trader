"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { BacktestResult, SimulatedTrade } from "@/lib/backtesting/engine";
import { toast } from "sonner";

const POPULAR_SYMBOLS = ["SPY", "QQQ", "AAPL", "MSFT", "TSLA", "NVDA", "AMD", "META"];

export default function BacktestPage() {
  const [symbol, setSymbol] = useState("SPY");
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [riskAmount, setRiskAmount] = useState("10");
  const [rrRatio, setRrRatio] = useState("3");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  function fmtNum(value: unknown, digits = 2): string {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? n.toFixed(digits) : "0.00";
  }

  function renderDot(props: unknown) {
    const p = props as { cx?: number; cy?: number; payload?: { barIndex?: number; equity?: number } };
    return (
      <circle
        cx={p?.cx}
        cy={p?.cy}
        r={4.5}
        stroke="#0f172a"
        strokeWidth={2}
        fill="#22c55e"
      />
    );
  }

  function renderActiveDot(props: unknown) {
    const p = props as { cx?: number; cy?: number; payload?: { barIndex?: number; equity?: number } };
    return (
      <circle
        cx={p?.cx}
        cy={p?.cy}
        r={8}
        stroke="#0f172a"
        strokeWidth={2.5}
        fill="#f59e0b"
      />
    );
  }


  async function handleRun() {
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          startDate,
          endDate,
          riskAmount: Number(riskAmount) || 10,
          rrRatio: Number(rrRatio) || 3,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Backtest failed");
      }
      const data = await res.json();
      setResult(data);
      toast.success("Backtest complete");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backtest failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Backtest</h1>
        <p className="text-muted-foreground">
          Run the TJR strategy on historical data to validate performance before live trading
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Configuration</CardTitle>
          <CardDescription>
            Select symbol, date range, and risk parameters. Uses Alpaca historical data.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4">
          <div className="space-y-2">
            <Label>Symbol</Label>
            <div className="flex gap-2">
              <Input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                placeholder="e.g. SPY"
              />
              <div className="flex gap-1">
                {POPULAR_SYMBOLS.map((s) => (
                  <Badge
                    key={s}
                    variant={symbol === s ? "default" : "outline"}
                    className="cursor-pointer"
                    onClick={() => setSymbol(s)}
                  >
                    {s}
                  </Badge>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-2">
            <Label>Start Date</Label>
            <Input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>End Date</Label>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>Risk Amount ($)</Label>
            <Input
              type="number"
              min="1"
              value={riskAmount}
              onChange={(e) => setRiskAmount(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label>R:R Ratio</Label>
            <Input
              type="number"
              min="2"
              step="0.5"
              value={rrRatio}
              onChange={(e) => setRrRatio(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button onClick={handleRun} disabled={loading}>
              {loading ? "Running..." : "Run Backtest"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {result && (
        <>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Data Loaded
              </CardTitle>
              <CardDescription>
                {symbol} from {startDate} to {endDate}
              </CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              <span className="font-medium">{result.barsLoaded5m.toLocaleString()}</span> 5m bars
              {" · "}
              <span className="font-medium">{result.barsLoaded15m.toLocaleString()}</span> 15m bars
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Total Trades</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{result.totalTrades}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Win Rate</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{fmtNum(result.winRate, 1)}%</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Total P&L</CardTitle>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold ${result.totalPnl >= 0 ? "text-green-600" : "text-red-600"}`}>
                  ${fmtNum(result.totalPnl, 2)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Max Drawdown</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-red-600">
                  {fmtNum(result.maxDrawdownPercent, 1)}%
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Profit Factor</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">
                  {result.profitFactor == null ? "∞" : fmtNum(result.profitFactor, 2)}
                </div>
              </CardContent>
            </Card>
          </div>

          {result.equityCurve.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Equity Curve</CardTitle>
                <CardDescription>Simulated equity over the backtest period</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-[300px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={result.equityCurve}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="barIndex" />
                      <YAxis />
                      <Tooltip formatter={(v: number | undefined) => [`$${Number(v ?? 0).toFixed(2)}`, "Equity"]} />
                      <Line
                        type="monotone"
                        dataKey="equity"
                        stroke="hsl(var(--primary))"
                        strokeWidth={3}
                        connectNulls
                        dot={renderDot}
                        activeDot={renderActiveDot}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Trades</CardTitle>
              <CardDescription>Trade-by-trade results</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead>Entry Time</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Exit Time</TableHead>
                    <TableHead>Exit</TableHead>
                    <TableHead>Exit Reason</TableHead>
                    <TableHead>P&L</TableHead>
                    <TableHead>R Multiple</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.trades.map((t: SimulatedTrade, i: number) => (
                    <TableRow key={i}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell>
                        <Badge variant={t.side === "buy" ? "default" : "secondary"}>{t.side}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {t.entryTime ? new Date(t.entryTime).toLocaleString() : "—"}
                      </TableCell>
                      <TableCell>${fmtNum(t.entryPrice, 2)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {t.exitTime ? new Date(t.exitTime).toLocaleString() : "—"}
                      </TableCell>
                      <TableCell>${fmtNum(t.exitPrice, 2)}</TableCell>
                      <TableCell>{t.exitReason}</TableCell>
                      <TableCell className={t.pnl >= 0 ? "text-green-600" : "text-red-600"}>
                        ${fmtNum(t.pnl, 2)}
                      </TableCell>
                      <TableCell>{fmtNum(t.rMultiple, 2)}R</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
