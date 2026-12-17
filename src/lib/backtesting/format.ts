/**
 * Safe numeric formatting for backtest UI.
 * Never throws; non-finite / nullish → "0.00" (Infinity profitFactor handled by caller).
 */
export function fmtNum(value: unknown, digits = 2): string {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n.toFixed(digits) : "0.00";
}

/** Absolute hex fills for equity markers (theme CSS vars are invisible on dark charts). */
export const EQUITY_DOT = {
  fill: "#22c55e",
  stroke: "#0f172a",
  r: 4.5,
} as const;

export const EQUITY_ACTIVE_DOT = {
  fill: "#f59e0b",
  stroke: "#0f172a",
  r: 8,
} as const;

export function equityDotsUseAbsoluteHex(): boolean {
  const hex = /^#[0-9a-fA-F]{6}$/;
  return (
    hex.test(EQUITY_DOT.fill) &&
    hex.test(EQUITY_DOT.stroke) &&
    hex.test(EQUITY_ACTIVE_DOT.fill) &&
    hex.test(EQUITY_ACTIVE_DOT.stroke) &&
    EQUITY_ACTIVE_DOT.r > EQUITY_DOT.r
  );
}
