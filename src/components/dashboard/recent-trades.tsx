"use client";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { Trade } from "@/types/trade";
import { format } from "date-fns";

interface RecentTradesProps {
  trades: Trade[];
  loading?: boolean;
}

export function RecentTrades({ trades, loading }: RecentTradesProps) {
  if (loading) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground">
        Loading trades...
      </div>
    );
  }

  if (trades.length === 0) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground">
        No trades yet. Go to New Trade to get started.
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Date</TableHead>
          <TableHead>Symbol</TableHead>
          <TableHead>Side</TableHead>
          <TableHead className="text-right">Entry</TableHead>
          <TableHead className="text-right">R:R</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">P&L</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {trades.map((trade) => (
          <TableRow key={trade.id}>
            <TableCell className="text-muted-foreground">
              {format(new Date(trade.created_at), "MMM d, HH:mm")}
            </TableCell>
            <TableCell className="font-medium">{trade.symbol}</TableCell>
            <TableCell>
              <Badge variant={trade.side === "buy" ? "default" : "destructive"}>
                {trade.side.toUpperCase()}
              </Badge>
            </TableCell>
            <TableCell className="text-right">
              ${trade.entry_price.toFixed(2)}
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
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
