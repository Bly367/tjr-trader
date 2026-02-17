"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ReasoningChain } from "@/components/trade/reasoning-chain";
import { toast } from "sonner";
import type { TradeAnalysis, ReasoningStep } from "@/types/trade";

const POPULAR_SYMBOLS = ["AAPL", "MSFT", "TSLA", "NVDA", "SPY", "QQQ", "AMD", "META", "AMZN", "GOOGL"];

export default function TradePage() {
  const [symbol, setSymbol] = useState("");
  const [riskAmount, setRiskAmount] = useState("10");
  const [rrRatio, setRrRatio] = useState("3");
  const [analyzing, setAnalyzing] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [analysis, setAnalysis] = useState<TradeAnalysis | null>(null);
  const [reasoning, setReasoning] = useState<ReasoningStep[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [totalScore, setTotalScore] = useState<number | undefined>(undefined);

  async function handleAnalyze() {
    if (!symbol.trim()) {
      toast.error("Please enter a symbol");
      return;
    }

    setAnalyzing(true);
    setAnalysis(null);
    setReasoning([]);
    setError(null);
    setTotalScore(undefined);

    try {
      const response = await fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: symbol.toUpperCase(),
          risk_amount: riskAmount,
          rr_ratio: rrRatio,
        }),
      });

      const data = await response.json();

      if (data.success && data.trade) {
        setAnalysis(data.trade);
        setReasoning(data.trade.reasoning || []);
        setTotalScore(data.trade.confidence_score);
        toast.success(`Analysis complete for ${symbol.toUpperCase()}`);
      } else {
        setError(data.error || "Analysis failed");
        setReasoning(data.reasoning || []);
        setTotalScore(
          data.reasoning?.reduce(
            (sum: number, r: ReasoningStep & { details?: { score?: number } }) =>
              sum + (r.details?.score || 0),
            0
          ) || undefined
        );
        toast.error(data.error || "No tradeable setup found");
      }
    } catch (err) {
      setError("Failed to analyze. Check your connection and API keys.");
      toast.error("Analysis request failed");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleExecute() {
    if (!analysis) return;

    setExecuting(true);
    try {
      const response = await fetch("/api/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trade: analysis }),
      });

      const data = await response.json();

      if (data.success) {
        toast.success(
          `Trade executed! Order ID: ${data.orderId}`,
          { duration: 5000 }
        );
        setAnalysis(null);
        setReasoning([]);
        setTotalScore(undefined);
      } else {
        toast.error(data.error || "Execution failed");
      }
    } catch (err) {
      toast.error("Failed to execute trade");
    } finally {
      setExecuting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">New Trade</h1>
        <p className="text-muted-foreground">
          Enter your parameters and let the TJR strategy engine find the setup
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Trade Setup Form */}
        <Card>
          <CardHeader>
            <CardTitle>Trade Setup</CardTitle>
            <CardDescription>
              Choose a symbol, set your risk, and the system handles the rest
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Symbol Selection */}
            <div className="space-y-2">
              <Label htmlFor="symbol">Symbol</Label>
              <Input
                id="symbol"
                placeholder="e.g. AAPL, TSLA, SPY"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                className="text-lg font-medium"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {POPULAR_SYMBOLS.map((s) => (
                  <Badge
                    key={s}
                    variant={symbol === s ? "default" : "outline"}
                    className="cursor-pointer hover:bg-accent"
                    onClick={() => setSymbol(s)}
                  >
                    {s}
                  </Badge>
                ))}
              </div>
            </div>

            <Separator />

            {/* Risk Amount */}
            <div className="space-y-2">
              <Label htmlFor="risk">Risk Amount ($)</Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  $
                </span>
                <Input
                  id="risk"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="10"
                  value={riskAmount}
                  onChange={(e) => setRiskAmount(e.target.value)}
                  className="pl-7 text-lg font-medium"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                This is the maximum amount you&apos;re willing to lose on this trade.
                TJR recommends 1-2% of your account.
              </p>
            </div>

            {/* R:R Ratio */}
            <div className="space-y-2">
              <Label htmlFor="rr">Reward:Risk Ratio</Label>
              <Select value={rrRatio} onValueChange={setRrRatio}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2">2:1 (Minimum per TJR)</SelectItem>
                  <SelectItem value="3">3:1 (Recommended)</SelectItem>
                  <SelectItem value="4">4:1 (Conservative)</SelectItem>
                  <SelectItem value="5">5:1 (Very Conservative)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                For every $1 risked, target ${rrRatio} in profit. Higher ratio = larger potential reward.
              </p>
            </div>

            <Separator />

            {/* Analyze Button */}
            <Button
              onClick={handleAnalyze}
              disabled={analyzing || !symbol.trim()}
              className="w-full h-12 text-base"
              size="lg"
            >
              {analyzing ? (
                <>
                  <svg className="mr-2 h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Analyzing {symbol}...
                </>
              ) : (
                <>
                  <svg className="mr-2 h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                  </svg>
                  Analyze Setup
                </>
              )}
            </Button>

            {/* Trade Summary */}
            {analysis && (
              <>
                <Separator />
                <div className="space-y-3 rounded-lg bg-muted/30 p-4">
                  <h3 className="font-semibold">Trade Summary</h3>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <span className="text-muted-foreground">Side</span>
                      <p className="font-medium">
                        <Badge variant={analysis.side === "buy" ? "default" : "destructive"}>
                          {analysis.side.toUpperCase()}
                        </Badge>
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Entry</span>
                      <p className="font-medium">${analysis.entry_price.toFixed(2)}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Stop Loss</span>
                      <p className="font-medium text-red-500">
                        ${analysis.stop_loss.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Take Profit</span>
                      <p className="font-medium text-green-500">
                        ${analysis.take_profit.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Quantity</span>
                      <p className="font-medium">{analysis.quantity.toFixed(4)} shares</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Risk</span>
                      <p className="font-medium">${analysis.risk_amount.toFixed(2)}</p>
                    </div>
                  </div>

                  <Button
                    onClick={handleExecute}
                    disabled={executing}
                    className="w-full bg-green-600 hover:bg-green-700 text-white"
                    size="lg"
                  >
                    {executing ? (
                      <>
                        <svg className="mr-2 h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        Placing Order...
                      </>
                    ) : (
                      <>
                        <svg className="mr-2 h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z" />
                        </svg>
                        Execute Trade
                      </>
                    )}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Reasoning Chain Panel */}
        <Card>
          <CardHeader>
            <CardTitle>Strategy Analysis</CardTitle>
            <CardDescription>
              TJR checklist -- each step is verified before trading
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!analyzing && reasoning.length === 0 && !error && (
              <div className="flex flex-col items-center justify-center h-64 text-muted-foreground text-center">
                <svg className="h-12 w-12 mb-4 opacity-50" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 0 1-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 0 1 4.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0 1 12 15a9.065 9.065 0 0 0-6.23.693L5 14.5m14.8.8 1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0 1 12 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5" />
                </svg>
                <p className="font-medium">Ready to Analyze</p>
                <p className="text-sm mt-1">
                  Enter a symbol and click Analyze to see the TJR strategy breakdown
                </p>
              </div>
            )}

            {error && !analyzing && reasoning.length === 0 && (
              <div className="rounded-lg border border-destructive/50 bg-destructive/5 p-4">
                <p className="text-sm text-destructive font-medium">Analysis Result</p>
                <p className="text-sm text-muted-foreground mt-1">{error}</p>
              </div>
            )}

            <ReasoningChain
              steps={reasoning}
              loading={analyzing}
              totalScore={totalScore}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
