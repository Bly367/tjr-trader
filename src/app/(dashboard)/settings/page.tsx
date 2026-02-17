"use client";

import { useEffect, useState, useCallback } from "react";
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
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { UserSettings } from "@/types/trade";

const DEFAULT_WATCHLIST = ["AAPL", "MSFT", "TSLA", "NVDA", "SPY"];

export default function SettingsPage() {
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<"none" | "success" | "error">("none");

  // Form state
  const [alpacaApiKey, setAlpacaApiKey] = useState("");
  const [alpacaSecretKey, setAlpacaSecretKey] = useState("");
  const [isPaperTrading, setIsPaperTrading] = useState(true);
  const [defaultRiskPercent, setDefaultRiskPercent] = useState("1.0");
  const [defaultRrRatio, setDefaultRrRatio] = useState("3.0");
  const [watchlistInput, setWatchlistInput] = useState("");
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);

  // Auto-trading state
  const [autoModeEnabled, setAutoModeEnabled] = useState(false);
  const [autoMaxTradesPerDay, setAutoMaxTradesPerDay] = useState("3");
  const [autoDailyLossStopPercent, setAutoDailyLossStopPercent] = useState("2.5");
  const [autoSessionStart, setAutoSessionStart] = useState("09:30");
  const [autoSessionEnd, setAutoSessionEnd] = useState("16:00");
  const [autoSymbolCooldownMinutes, setAutoSymbolCooldownMinutes] = useState("60");
  const [autoDryRun, setAutoDryRun] = useState(true);
  const [autoRiskAmount, setAutoRiskAmount] = useState("10");

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data } = await supabase
        .from("user_settings")
        .select("*")
        .eq("user_id", user.id)
        .single();

      if (data) {
        setSettings(data);
        setAlpacaApiKey(data.alpaca_api_key || "");
        setAlpacaSecretKey(data.alpaca_secret_key || "");
        setIsPaperTrading(data.is_paper_trading);
        setDefaultRiskPercent(data.default_risk_percent.toString());
        setDefaultRrRatio(data.default_rr_ratio.toString());
        setWatchlist(data.watchlist || DEFAULT_WATCHLIST);
        setAutoModeEnabled(data.auto_mode_enabled ?? false);
        setAutoMaxTradesPerDay(String(data.auto_max_trades_per_day ?? 3));
        setAutoDailyLossStopPercent(String(data.auto_daily_loss_stop_percent ?? 2.5));
        setAutoSessionStart(data.auto_session_start ?? "09:30");
        setAutoSessionEnd(data.auto_session_end ?? "16:00");
        setAutoSymbolCooldownMinutes(String(data.auto_symbol_cooldown_minutes ?? 60));
        setAutoDryRun(data.auto_dry_run ?? true);
        setAutoRiskAmount(String(data.auto_risk_amount ?? 10));
      }
    } catch {
      toast.error("Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSave() {
    setSaving(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { error } = await supabase
        .from("user_settings")
        .upsert({
          user_id: user.id,
          alpaca_api_key: alpacaApiKey || null,
          alpaca_secret_key: alpacaSecretKey || null,
          is_paper_trading: isPaperTrading,
          default_risk_percent: parseFloat(defaultRiskPercent),
          default_rr_ratio: parseFloat(defaultRrRatio),
          watchlist,
          auto_mode_enabled: autoModeEnabled,
          auto_max_trades_per_day: parseInt(autoMaxTradesPerDay, 10) || 3,
          auto_daily_loss_stop_percent: parseFloat(autoDailyLossStopPercent) || 2.5,
          auto_session_start: autoSessionStart,
          auto_session_end: autoSessionEnd,
          auto_symbol_cooldown_minutes: parseInt(autoSymbolCooldownMinutes, 10) || 60,
          auto_dry_run: autoDryRun,
          auto_risk_amount: parseFloat(autoRiskAmount) || 10,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });

      if (error) {
        toast.error("Failed to save settings: " + error.message);
      } else {
        toast.success("Settings saved successfully");
      }
    } catch {
      toast.error("Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    setTestingConnection(true);
    setConnectionStatus("none");
    try {
      const response = await fetch("/api/alpaca?action=account");
      if (response.ok) {
        const account = await response.json();
        setConnectionStatus("success");
        toast.success(
          `Connected! Account: ${account.account_number} | Equity: $${parseFloat(account.equity).toFixed(2)}`
        );
      } else {
        setConnectionStatus("error");
        toast.error("Connection failed. Check your API keys.");
      }
    } catch {
      setConnectionStatus("error");
      toast.error("Connection test failed");
    } finally {
      setTestingConnection(false);
    }
  }

  function handleAddToWatchlist() {
    const symbol = watchlistInput.trim().toUpperCase();
    if (symbol && !watchlist.includes(symbol)) {
      setWatchlist([...watchlist, symbol]);
      setWatchlistInput("");
    }
  }

  function handleRemoveFromWatchlist(symbol: string) {
    setWatchlist(watchlist.filter((s) => s !== symbol));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Loading settings...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">Settings</h1>
        <p className="text-muted-foreground">
          Configure your Alpaca connection and trading preferences
        </p>
      </div>

      {/* Alpaca API Configuration */}
      <Card>
        <CardHeader>
          <CardTitle>Alpaca API Connection</CardTitle>
          <CardDescription>
            Connect your Alpaca paper trading account. Get your keys at{" "}
            <a
              href="https://app.alpaca.markets/paper/dashboard/overview"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              alpaca.markets
            </a>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="apiKey">API Key</Label>
            <Input
              id="apiKey"
              type="password"
              placeholder="PKXXXXXXXXXXXXXXXXXX"
              value={alpacaApiKey}
              onChange={(e) => setAlpacaApiKey(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="secretKey">Secret Key</Label>
            <Input
              id="secretKey"
              type="password"
              placeholder="Your Alpaca secret key"
              value={alpacaSecretKey}
              onChange={(e) => setAlpacaSecretKey(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-4">
            <Button
              variant="outline"
              onClick={handleTestConnection}
              disabled={testingConnection}
            >
              {testingConnection ? "Testing..." : "Test Connection"}
            </Button>
            {connectionStatus === "success" && (
              <Badge variant="outline" className="text-green-500 border-green-500/50">
                Connected
              </Badge>
            )}
            {connectionStatus === "error" && (
              <Badge variant="destructive">
                Failed
              </Badge>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            If no keys are provided, the app will use environment variables (ALPACA_API_KEY, ALPACA_SECRET_KEY).
          </p>
        </CardContent>
      </Card>

      {/* Trading Mode */}
      <Card>
        <CardHeader>
          <CardTitle>Trading Mode</CardTitle>
          <CardDescription>
            Control whether trades are placed in paper or live mode
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center space-x-2">
            <Checkbox
              id="paper"
              checked={isPaperTrading}
              onCheckedChange={(checked) => setIsPaperTrading(checked === true)}
            />
            <Label htmlFor="paper" className="flex items-center gap-2">
              Paper Trading Mode
              <Badge variant="secondary">Recommended</Badge>
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            Paper trading uses simulated money. Keep this enabled until you&apos;re confident in the system.
            Live trading is currently disabled for safety.
          </p>

          {!isPaperTrading && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/5 p-4">
              <p className="text-sm text-destructive font-medium">
                Live Trading Warning
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                Live trading involves real money and real risk. Ensure you fully understand the TJR strategy
                and have thoroughly tested with paper trading before switching to live mode.
                This feature is currently not available.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Default Risk Settings */}
      <Card>
        <CardHeader>
          <CardTitle>Default Risk Settings</CardTitle>
          <CardDescription>
            Configure your default risk parameters for new trades
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="riskPercent">Default Risk % per Trade</Label>
              <Select value={defaultRiskPercent} onValueChange={setDefaultRiskPercent}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0.5">0.5%</SelectItem>
                  <SelectItem value="1.0">1.0% (Recommended)</SelectItem>
                  <SelectItem value="1.5">1.5%</SelectItem>
                  <SelectItem value="2.0">2.0% (Max per TJR)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rrRatio">Default R:R Ratio</Label>
              <Select value={defaultRrRatio} onValueChange={setDefaultRrRatio}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="2.0">2:1 (Minimum)</SelectItem>
                  <SelectItem value="3.0">3:1 (Recommended)</SelectItem>
                  <SelectItem value="4.0">4:1</SelectItem>
                  <SelectItem value="5.0">5:1</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Auto Trading */}
      <Card>
        <CardHeader>
          <CardTitle>Auto Trading</CardTitle>
          <CardDescription>
            Enable fully automated TJR scanning and execution. Scans your watchlist every 5 minutes during market hours.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center space-x-2">
            <Checkbox
              id="autoMode"
              checked={autoModeEnabled}
              onCheckedChange={(checked) => setAutoModeEnabled(checked === true)}
            />
            <Label htmlFor="autoMode">Enable Auto Trading</Label>
          </div>

          <div className="flex items-center space-x-2">
            <Checkbox
              id="autoDryRun"
              checked={autoDryRun}
              onCheckedChange={(checked) => setAutoDryRun(checked === true)}
            />
            <Label htmlFor="autoDryRun" className="flex items-center gap-2">
              Dry Run Mode
              <Badge variant="secondary">Recommended first</Badge>
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            When enabled, the scanner finds setups but does not place orders. Use this to verify behavior before live auto-trading.
          </p>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="autoRisk">Risk Amount per Trade ($)</Label>
              <Input
                id="autoRisk"
                type="number"
                min="1"
                step="1"
                value={autoRiskAmount}
                onChange={(e) => setAutoRiskAmount(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="autoMaxTrades">Max Trades per Day</Label>
              <Select value={autoMaxTradesPerDay} onValueChange={setAutoMaxTradesPerDay}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1</SelectItem>
                  <SelectItem value="2">2</SelectItem>
                  <SelectItem value="3">3</SelectItem>
                  <SelectItem value="4">4</SelectItem>
                  <SelectItem value="5">5</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="autoDailyLoss">Daily Loss Stop (%)</Label>
              <Input
                id="autoDailyLoss"
                type="number"
                min="1"
                max="10"
                step="0.5"
                value={autoDailyLossStopPercent}
                onChange={(e) => setAutoDailyLossStopPercent(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="autoCooldown">Symbol Cooldown (min)</Label>
              <Input
                id="autoCooldown"
                type="number"
                min="15"
                step="15"
                value={autoSymbolCooldownMinutes}
                onChange={(e) => setAutoSymbolCooldownMinutes(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="autoSessionStart">Session Start (ET)</Label>
              <Input
                id="autoSessionStart"
                type="time"
                value={autoSessionStart}
                onChange={(e) => setAutoSessionStart(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="autoSessionEnd">Session End (ET)</Label>
              <Input
                id="autoSessionEnd"
                type="time"
                value={autoSessionEnd}
                onChange={(e) => setAutoSessionEnd(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Trades only execute during the session window (Eastern Time). Max 1% risk per trade enforced.
          </p>
        </CardContent>
      </Card>

      {/* Watchlist */}
      <Card>
        <CardHeader>
          <CardTitle>Watchlist</CardTitle>
          <CardDescription>
            Symbols to monitor for TJR trade setups
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <Input
              placeholder="Add symbol (e.g. AAPL)"
              value={watchlistInput}
              onChange={(e) => setWatchlistInput(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === "Enter" && handleAddToWatchlist()}
            />
            <Button variant="outline" onClick={handleAddToWatchlist}>
              Add
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {watchlist.map((symbol) => (
              <Badge
                key={symbol}
                variant="secondary"
                className="gap-1 cursor-pointer hover:bg-destructive/20"
                onClick={() => handleRemoveFromWatchlist(symbol)}
              >
                {symbol}
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </Badge>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Save Button */}
      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saving} size="lg">
          {saving ? "Saving..." : "Save Settings"}
        </Button>
      </div>
    </div>
  );
}
