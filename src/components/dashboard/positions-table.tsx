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
import type { AlpacaPosition } from "@/types/alpaca";

interface PositionsTableProps {
  positions: AlpacaPosition[];
  loading?: boolean;
}

export function PositionsTable({ positions, loading }: PositionsTableProps) {
  if (loading) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground">
        Loading positions...
      </div>
    );
  }

  if (positions.length === 0) {
    return (
      <div className="flex items-center justify-center h-32 text-muted-foreground">
        No open positions
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Symbol</TableHead>
          <TableHead>Side</TableHead>
          <TableHead className="text-right">Qty</TableHead>
          <TableHead className="text-right">Avg Entry</TableHead>
          <TableHead className="text-right">Current</TableHead>
          <TableHead className="text-right">Market Value</TableHead>
          <TableHead className="text-right">P&L</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {positions.map((position) => {
          const pnl = parseFloat(position.unrealized_pl);
          const pnlPercent = parseFloat(position.unrealized_plpc) * 100;
          const isProfit = pnl >= 0;

          return (
            <TableRow key={position.asset_id}>
              <TableCell className="font-medium">{position.symbol}</TableCell>
              <TableCell>
                <Badge variant={position.side === "long" ? "default" : "destructive"}>
                  {position.side.toUpperCase()}
                </Badge>
              </TableCell>
              <TableCell className="text-right">{parseFloat(position.qty).toFixed(4)}</TableCell>
              <TableCell className="text-right">
                ${parseFloat(position.avg_entry_price).toFixed(2)}
              </TableCell>
              <TableCell className="text-right">
                ${parseFloat(position.current_price).toFixed(2)}
              </TableCell>
              <TableCell className="text-right">
                ${parseFloat(position.market_value).toFixed(2)}
              </TableCell>
              <TableCell
                className={`text-right font-medium ${
                  isProfit ? "text-green-500" : "text-red-500"
                }`}
              >
                {isProfit ? "+" : ""}${pnl.toFixed(2)} ({pnlPercent.toFixed(2)}%)
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
