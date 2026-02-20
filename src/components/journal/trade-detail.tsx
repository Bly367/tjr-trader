"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ReasoningChain } from "@/components/trade/reasoning-chain";
import type { Trade, TradeReasoning } from "@/types/trade";
import { format } from "date-fns";

interface TradeDetailProps {
  trade: Trade | null;
  open: boolean;
  onClose: () => void;
}

export function TradeDetail({ trade, open, onClose }: TradeDetailProps) {
  const [reasoning, setReasoning] = useState<TradeReasoning[]>([]);
  const [loadedTradeId, setLoadedTradeId] = useState<string | null>(null);

  useEffect(() => {
    if (trade && open) {
      fetch(`/api/reasoning?trade_id=${trade.id}`)
        .then((res) => res.json())
        .then((data) => {
          setLoadedTradeId(trade.id);
          if (Array.isArray(data)) {
            setReasoning(data);
          }
        })
        .catch(() => {
          setLoadedTradeId(trade.id);
          setReasoning([]);
        });
    }
  }, [trade, open]);

  if (!trade) return null;

  const riskPerShare = Math.abs(trade.entry_price - trade.stop_loss);
  const rewardPerShare = Math.abs(trade.take_profit - trade.entry_price);
  const actualRR = riskPerShare > 0 ? rewardPerShare / riskPerShare : 0;
  const loading = open && !!trade && loadedTradeId !== trade.id;

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <span className="text-xl">{trade.symbol}</span>
            <Badge variant={trade.side === "buy" ? "default" : "destructive"}>
              {trade.side.toUpperCase()}
            </Badge>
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
          </DialogTitle>
          <DialogDescription>
            Opened {format(new Date(trade.opened_at), "MMM d, yyyy 'at' h:mm a")}
            {trade.closed_at && ` | Closed ${format(new Date(trade.closed_at), "MMM d, yyyy 'at' h:mm a")}`}
          </DialogDescription>
        </DialogHeader>

        <Separator />

        {/* Trade Parameters */}
        <div className="grid grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-muted-foreground">Entry Price</p>
            <p className="font-medium text-lg">${trade.entry_price.toFixed(2)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Stop Loss</p>
            <p className="font-medium text-lg text-red-500">
              ${trade.stop_loss.toFixed(2)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Take Profit</p>
            <p className="font-medium text-lg text-green-500">
              ${trade.take_profit.toFixed(2)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">Quantity</p>
            <p className="font-medium">{trade.quantity.toFixed(4)} shares</p>
          </div>
          <div>
            <p className="text-muted-foreground">Risk Amount</p>
            <p className="font-medium">${trade.risk_amount.toFixed(2)}</p>
          </div>
          <div>
            <p className="text-muted-foreground">R:R Ratio</p>
            <p className="font-medium">{actualRR.toFixed(1)}:1</p>
          </div>
        </div>

        {/* P&L */}
        {trade.pnl !== null && (
          <>
            <Separator />
            <div className="flex items-center justify-between rounded-lg bg-muted/30 p-4">
              <span className="text-muted-foreground font-medium">
                Trade Result
              </span>
              <span
                className={`text-2xl font-bold ${
                  trade.pnl >= 0 ? "text-green-500" : "text-red-500"
                }`}
              >
                {trade.pnl >= 0 ? "+" : ""}${trade.pnl.toFixed(2)}
              </span>
            </div>
          </>
        )}

        {/* Reasoning Chain */}
        <Separator />
        <div>
          <h3 className="font-semibold mb-3">Trade Reasoning</h3>
          <ReasoningChain
            steps={reasoning.map((r) => ({
              step: r.step,
              description: r.description,
              passed: r.passed,
              details: r.details,
            }))}
            loading={loading}
          />
          {!loading && reasoning.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">
              No reasoning data available for this trade.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
