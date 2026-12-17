/**
 * Pure helpers for auto-scan decision recording (bug 2bde526: no silent drops).
 */

export type ScanDecisionAction =
  | "executed"
  | "dry_run"
  | "blocked_risk"
  | "blocked_confluence"
  | "blocked_session"
  | "error";

export interface ScanDecision {
  symbol: string;
  action: ScanDecisionAction;
  reason: string;
  confluenceScore?: number;
}

/** Every scanned symbol must yield exactly one decision with a non-empty reason. */
export function assertDecisionsCoverSymbols(
  symbols: string[],
  decisions: ScanDecision[]
): boolean {
  if (decisions.length !== symbols.length) return false;
  const bySymbol = new Map(decisions.map((d) => [d.symbol, d]));
  for (const s of symbols) {
    const d = bySymbol.get(s);
    if (!d) return false;
    if (!d.reason || d.reason.trim() === "") return false;
  }
  return true;
}

export function decisionForFailedAnalysis(
  symbol: string,
  error: string | undefined,
  hasReasoning: boolean
): ScanDecision {
  return {
    symbol,
    action: hasReasoning ? "blocked_confluence" : "blocked_risk",
    reason: error ?? "No tradeable setup",
  };
}
