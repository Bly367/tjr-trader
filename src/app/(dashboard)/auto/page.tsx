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
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface EngineStatus {
  enabled: boolean;
  lastScanAt: string | null;
  lastDecision: string | null;
  updatedAt: string | null;
}

interface DecisionLog {
  id: string;
  symbol: string;
  action: string;
  reason: string | null;
  confluence_score: number | null;
  regime?: string | null;
  details?: Record<string, unknown>;
  created_at: string;
}

export default function AutoTradingPage() {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [decisions, setDecisions] = useState<DecisionLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [debugSession, setDebugSession] = useState<Record<string, unknown> | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/auto-trade");
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
      }
    } catch {
      toast.error("Failed to load status");
    }
  }, []);

  const loadDecisions = useCallback(async () => {
    try {
      const res = await fetch("/api/auto-trade/decisions?limit=20");
      if (res.ok) {
        const data = await res.json();
        setDecisions(data);
      }
    } catch {
      toast.error("Failed to load decisions");
    }
  }, []);

  useEffect(() => {
    const run = async () => {
      setLoading(true);
      await Promise.all([loadStatus(), loadDecisions()]);
      setLoading(false);
    };
    run();
  }, [loadStatus, loadDecisions]);

  async function handleToggle() {
    setToggling(true);
    try {
      const method = status?.enabled ? "DELETE" : "POST";
      const res = await fetch("/api/auto-trade", { method });
      if (res.ok) {
        await loadStatus();
        toast.success(status?.enabled ? "Auto trading stopped" : "Auto trading started");
      } else {
        toast.error("Failed to toggle");
      }
    } catch {
      toast.error("Failed to toggle");
    } finally {
      setToggling(false);
    }
  }

  async function handleScan(simulateEt?: string) {
    setScanning(true);
    try {
      const url = simulateEt ? `/api/auto-trade/scan?simulateSessionEt=${encodeURIComponent(simulateEt)}` : "/api/auto-trade/scan";
      const res = await fetch(url, { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        const suffix = simulateEt ? ` (simulated ${simulateEt} ET)` : "";
        toast.success(`Scan complete: ${data.scanned} scanned, ${data.executed} executed, ${data.blocked} blocked${suffix}`);
        await Promise.all([loadStatus(), loadDecisions()]);
      } else {
        toast.error(data.error || "Scan failed");
      }
    } catch {
      toast.error("Scan failed");
    } finally {
      setScanning(false);
    }
  }

  async function handleDebugSession(simulateEt?: string) {
    try {
      const url = simulateEt ? `/api/auto-trade/debug-session?simulateEt=${encodeURIComponent(simulateEt)}` : "/api/auto-trade/debug-session";
      const res = await fetch(url);
      const data = await res.json();
      if (res.ok) {
        setDebugSession(data);
      } else {
        toast.error("Debug session failed");
      }
    } catch {
      toast.error("Debug session failed");
    }
  }

  function formatAction(action: string) {
    const map: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
      executed: { label: "Executed", variant: "default" },
      blocked_confluence: { label: "Confluence", variant: "secondary" },
      blocked_risk: { label: "Risk", variant: "destructive" },
      blocked_session: { label: "Session", variant: "outline" },
      blocked_cooldown: { label: "Cooldown", variant: "outline" },
      blocked_daily_limit: { label: "Daily Limit", variant: "destructive" },
      blocked_daily_loss: { label: "Daily Loss", variant: "destructive" },
      blocked_dry_run: { label: "Dry Run", variant: "secondary" },
      managed_breakeven: { label: "Breakeven", variant: "default" },
      managed_trail: { label: "Trail", variant: "default" },
      skipped_regime: { label: "Regime", variant: "secondary" },
      limit_placed: { label: "Limit Placed", variant: "outline" },
      limit_expired: { label: "Limit Expired", variant: "outline" },
    };
    return map[action] ?? { label: action.replace(/_/g, " "), variant: "outline" as const };
  }

  if (loading || !status) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Auto Trading</h1>
        <p className="text-muted-foreground">
          Monitor the auto-scanner and control execution
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Engine Status</CardTitle>
            <CardDescription>
              Global kill switch and last scan info
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Status</span>
              <Badge variant={status.enabled ? "default" : "secondary"}>
                {status.enabled ? "Running" : "Stopped"}
              </Badge>
            </div>
            <div className="text-sm text-muted-foreground">
              <p>Last scan: {status.lastScanAt ? new Date(status.lastScanAt).toLocaleString() : "Never"}</p>
              <p>Last decision: {status.lastDecision || "—"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant={status.enabled ? "destructive" : "default"}
                onClick={handleToggle}
                disabled={toggling}
              >
                {toggling ? "..." : status.enabled ? "Stop Engine" : "Start Engine"}
              </Button>
              <Button variant="outline" onClick={() => handleScan()} disabled={scanning}>
                {scanning ? "Scanning..." : "Run Scan Now"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleScan("14:30")}
                disabled={scanning}
                title="Simulate 2:30 PM ET (market hours) for session check"
              >
                Scan (sim 2:30 ET)
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleDebugSession()}
                title="See current session check values"
              >
                Debug Session
              </Button>
            </div>
            {debugSession && (
              <pre className="text-xs bg-muted p-3 rounded overflow-auto max-h-40">
                {JSON.stringify(debugSession, null, 2)}
              </pre>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>How It Works</CardTitle>
            <CardDescription>
              Auto-trading flow and safety
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground space-y-2">
            <p>1. Enable auto mode in Settings and add symbols to your watchlist.</p>
            <p>2. Start the engine above. Cron runs a scan every 5 minutes.</p>
            <p>3. When confluence 70+ (or 80+ in weak trends), candle confirmation, and risk checks pass, a limit order is placed at the zone.</p>
            <p>4. Open trades are managed: breakeven at 1R, trailing stop at 2R.</p>
            <p>5. Ranging markets (ADX &lt; 20) are skipped. Use dry run first to log decisions without executing.</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Decisions</CardTitle>
          <CardDescription>
            Today&apos;s auto-trade decisions (executed and blocked)
          </CardDescription>
        </CardHeader>
        <CardContent>
          {decisions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No decisions yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {decisions.map((d) => {
                  const { label, variant } = formatAction(d.action);
                  return (
                    <TableRow key={d.id}>
                      <TableCell className="text-muted-foreground text-sm">
                        {new Date(d.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell className="font-medium">{d.symbol}</TableCell>
                      <TableCell>
                        <Badge variant={variant}>{label}</Badge>
                      </TableCell>
                      <TableCell>{d.confluence_score ?? "—"}</TableCell>
                      <TableCell className="text-muted-foreground text-sm max-w-[200px] truncate">
                        {d.reason ?? "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
