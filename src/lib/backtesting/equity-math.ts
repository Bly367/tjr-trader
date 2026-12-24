/**
 * Finite PnL / equity helpers (bug ccf243b: near-zero stop distance → non-finite equity).
 */

export function tradePnl(args: {
  side: "buy" | "sell";
  entry: number;
  exit: number;
  stop: number;
  riskAmount: number;
}): number {
  const denom =
    args.side === "buy" ? args.entry - args.stop : args.stop - args.entry;
  if (!(Math.abs(denom) > 0.000001)) return 0;
  const raw =
    args.side === "buy"
      ? (args.exit - args.entry) * (args.riskAmount / denom)
      : (args.entry - args.exit) * (args.riskAmount / denom);
  return Number.isFinite(raw) ? raw : 0;
}

export function buildEquityCurve(
  trades: { pnl: number; barIndex: number }[],
  initialCapital: number,
  minLookback: number,
  finalBarIndex: number,
  maxPoints = 300
): { barIndex: number; equity: number }[] {
  let equity = initialCapital;
  let peak = initialCapital;
  const curve: { barIndex: number; equity: number }[] = [
    { barIndex: minLookback, equity: initialCapital },
  ];
  for (const t of trades) {
    const pnl = Number.isFinite(t.pnl) ? t.pnl : 0;
    equity += pnl;
    peak = Math.max(peak, equity);
    void peak;
    curve.push({ barIndex: t.barIndex, equity });
  }
  if (curve[curve.length - 1]?.barIndex !== finalBarIndex) {
    curve.push({ barIndex: finalBarIndex, equity });
  }
  if (curve.length <= maxPoints) return curve;
  const step = Math.ceil(curve.length / maxPoints);
  return curve.filter((_, idx) => idx % step === 0);
}
