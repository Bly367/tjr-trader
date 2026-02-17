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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TradeDetail } from "@/components/journal/trade-detail";
import type { Trade } from "@/types/trade";
import { format } from "date-fns";

export default function JournalPage() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const fetchTrades = useCallback(async () => {
    setLoading(true);
    try {
      const url = statusFilter === "all"
        ? "/api/trades"
        : `/api/trades?status=${statusFilter}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        setTrades(data);
      }
    } catch {
      // Silently fail
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchTrades();
  }, [fetchTrades]);

  // Calculate stats
  const closedTrades = trades.filter((t) => t.status === "closed" && t.pnl !== null);
  const wins = closedTrades.filter((t) => t.pnl! > 0);
  const losses = closedTrades.filter((t) => t.pnl! < 0);
  const winRate = closedTrades.length > 0 ? (wins.length / closedTrades.length) * 100 : 0;
  const totalPnl = closedTrades.reduce((sum, t) => sum + (t.pnl || 0), 0);
  const avgRR = closedTrades.length > 0
    ? closedTrades.reduce((sum, t) => sum + t.rr_ratio, 0) / closedTrades.length
    : 0;

  function handleViewTrade(trade: Trade) {
    setSelectedTrade(trade);
    setDetailOpen(true);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl font-bold">Trade Journal</h1>
        <p className="text-muted-foreground">
          Review past trades, reasoning chains, and track your performance
        </p>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Trades
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{trades.length}</div>
            <p className="text-xs text-muted-foreground">
              {closedTrades.length} closed, {trades.length - closedTrades.length} open/pending
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Win Rate
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${winRate >= 50 ? "text-green-500" : "text-red-500"}`}>
              {winRate.toFixed(1)}%
            </div>
            <p className="text-xs text-muted-foreground">
              {wins.length}W / {losses.length}L
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total P&L
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div
              className={`text-2xl font-bold ${
                totalPnl >= 0 ? "text-green-500" : "text-red-500"
              }`}
            >
              {totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)}
            </div>
            <p className="text-xs text-muted-foreground">
              From {closedTrades.length} closed trades
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Avg R:R
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{avgRR.toFixed(1)}:1</div>
            <p className="text-xs text-muted-foreground">
              Target risk/reward ratio
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Trades Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>All Trades</CardTitle>
            <CardDescription>
              Click on a trade to view its full reasoning chain
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="closed">Closed</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={fetchTrades}>
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground">
              Loading trades...
            </div>
          ) : trades.length === 0 ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground">
              No trades found. Start trading to build your journal.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Side</TableHead>
                  <TableHead className="text-right">Entry</TableHead>
                  <TableHead className="text-right">SL</TableHead>
                  <TableHead className="text-right">TP</TableHead>
                  <TableHead className="text-right">R:R</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">P&L</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trades.map((trade) => (
                  <TableRow
                    key={trade.id}
                    className="cursor-pointer hover:bg-accent/50"
                    onClick={() => handleViewTrade(trade)}
                  >
                    <TableCell className="text-muted-foreground">
                      {format(new Date(trade.created_at), "MMM d, HH:mm")}
                    </TableCell>
                    <TableCell className="font-medium">{trade.symbol}</TableCell>
                    <TableCell>
                      <Badge
                        variant={trade.side === "buy" ? "default" : "destructive"}
                      >
                        {trade.side.toUpperCase()}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      ${trade.entry_price.toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right text-red-500">
                      ${trade.stop_loss.toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right text-green-500">
                      ${trade.take_profit.toFixed(2)}
                    </TableCell>
                    <TableCell className="text-right">
                      {trade.rr_ratio.toFixed(1)}:1
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          trade.status === "open"
                            ? "default"
                            : trade.status === "closed"
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {trade.status}
                      </Badge>
                    </TableCell>
                    <TableCell
                      className={`text-right font-medium ${
                        trade.pnl !== null
                          ? trade.pnl >= 0
                            ? "text-green-500"
                            : "text-red-500"
                          : "text-muted-foreground"
                      }`}
                    >
                      {trade.pnl !== null
                        ? `${trade.pnl >= 0 ? "+" : ""}$${trade.pnl.toFixed(2)}`
                        : "--"}
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm">
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Trade Detail Modal */}
      <TradeDetail
        trade={selectedTrade}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
      />
    </div>
  );
}
