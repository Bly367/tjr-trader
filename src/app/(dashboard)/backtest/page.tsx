"use client";

import { useEffect, useState } from "react";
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

  const [loggedRenderState, setLoggedRenderState] = useState(false);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      // #region agent log
      fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H3_H6", location: "src/app/(dashboard)/backtest/page.tsx:onError", message: "client runtime error", data: { message: event.message, filename: event.filename, lineno: event.lineno, colno: event.colno }, timestamp: Date.now() }) }).catch(() => {});
      // #endregion
    };
    window.addEventListener("error", onError);
    return () => window.removeEventListener("error", onError);
  }, []);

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
      // #region agent log
      fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H3_H6", location: "src/app/(dashboard)/backtest/page.tsx:handleRun", message: "backtest response shape", data: { hasResult: Boolean(data), totalTradesType: typeof data?.totalTrades, profitFactorType: typeof data?.profitFactor, profitFactorValue: data?.profitFactor, equityCurveLength: Array.isArray(data?.equityCurve) ? data.equityCurve.length : -1 }, timestamp: Date.now() }) }).catch(() => {});
      // #endregion
      setResult(data);
      toast.success("Backtest complete");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backtest failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!result || loggedRenderState) return;
    // #region agent log
    fetch("http://127.0.0.1:7242/ingest/d1b0284e-3bcd-42f2-b436-25678ece4378", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: "pre-fix", hypothesisId: "H6", location: "src/app/(dashboard)/backtest/page.tsx:render", message: "backtest render values", data: { winRate: result.winRate, totalPnl: result.totalPnl, maxDrawdownPercent: result.maxDrawdownPercent, profitFactor: result.profitFactor, tradesLength: result.trades?.length ?? -1 }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
    setLoggedRenderState(true);
  }, [result, loggedRenderState]);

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
                      <Line type="monotone" dataKey="equity" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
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
                    <TableHead>Entry</TableHead>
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
                      <TableCell>${fmtNum(t.entryPrice, 2)}</TableCell>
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
