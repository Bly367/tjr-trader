/**
 * Tests for risk-governance.ts
 *
 * Session window uses simulateEt / open-ended window ("00:00"–"23:59") to
 * avoid dependency on wall-clock time in CI.
 */

import { describe, it, expect } from "vitest";
import { checkRiskGovernance, getSessionDebugInfo } from "../risk-governance";

// Open-ended session window so other checks can be tested without time constraints
const alwaysOpenSession = { sessionStart: "00:00", sessionEnd: "23:59" };

const baseConfig = {
  maxRiskPercentPerTrade: 1,
  maxTradesPerDay: 3,
  dailyLossStopPercent: 2.5,
  symbolCooldownMinutes: 60,
  ...alwaysOpenSession,
};

const baseInput = {
  userId: "user-1",
  symbol: "AAPL",
  riskAmount: 10,
  accountBalance: 10_000,
  todayTradeCount: 0,
  todayRealizedPnl: 0,
  lastTradeBySymbol: null,
};

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — happy path", () => {
  it("allows a trade when all checks pass", () => {
    const result = checkRiskGovernance(baseConfig, baseInput);
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("ok");
  });
});

// ---------------------------------------------------------------------------
// Session window (checked first)
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — session", () => {
  it("blocks when simulated ET is before session start", () => {
    const result = checkRiskGovernance(
      { ...baseConfig, sessionStart: "09:30", sessionEnd: "16:00", _debugSimulateEt: "09:00" },
      baseInput
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("session");
    expect(result.message).toContain("09:30");
  });

  it("blocks when simulated ET is after session end", () => {
    const result = checkRiskGovernance(
      { ...baseConfig, sessionStart: "09:30", sessionEnd: "16:00", _debugSimulateEt: "16:01" },
      baseInput
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("session");
  });

  it("allows when simulated ET is exactly at session start", () => {
    const result = checkRiskGovernance(
      { ...baseConfig, sessionStart: "09:30", sessionEnd: "16:00", _debugSimulateEt: "09:30" },
      baseInput
    );
    expect(result.allowed).toBe(true);
  });

  it("allows when simulated ET is exactly at session end", () => {
    const result = checkRiskGovernance(
      { ...baseConfig, sessionStart: "09:30", sessionEnd: "16:00", _debugSimulateEt: "16:00" },
      baseInput
    );
    expect(result.allowed).toBe(true);
  });

  it("normalises session times provided in PostgreSQL TIME format (09:30:00)", () => {
    const result = checkRiskGovernance(
      {
        ...baseConfig,
        sessionStart: "09:30:00",
        sessionEnd: "16:00:00",
        _debugSimulateEt: "12:00",
      },
      baseInput
    );
    expect(result.allowed).toBe(true);
  });

  it("blocks single-digit hour session times correctly", () => {
    const result = checkRiskGovernance(
      { ...baseConfig, sessionStart: "9:30", sessionEnd: "16:00", _debugSimulateEt: "09:29" },
      baseInput
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("session");
  });
});

// ---------------------------------------------------------------------------
// Max trades per day
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — max trades", () => {
  it("blocks when daily limit is reached", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      todayTradeCount: 3,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("max_trades");
  });

  it("allows when one below the daily limit", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      todayTradeCount: 2,
    });
    expect(result.allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Daily loss stop
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — daily loss stop", () => {
  it("blocks when daily loss exceeds stop percent", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      todayRealizedPnl: -300, // 3% of $10,000 → exceeds 2.5% stop
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily_loss");
    expect(result.message).toContain("3.00%");
  });

  it("blocks at exactly the stop threshold", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      todayRealizedPnl: -250, // exactly 2.5%
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily_loss");
  });

  it("does not trigger on positive P&L", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      todayRealizedPnl: 300,
    });
    expect(result.allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Symbol cooldown
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — cooldown", () => {
  it("blocks when symbol is still in cooldown", () => {
    const closedAt = new Date(Date.now() - 30 * 60_000).toISOString(); // 30 min ago
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      lastTradeBySymbol: { symbol: "AAPL", closedAt },
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("cooldown");
    expect(result.message).toContain("AAPL");
  });

  it("allows after cooldown has expired", () => {
    const closedAt = new Date(Date.now() - 90 * 60_000).toISOString(); // 90 min ago
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      lastTradeBySymbol: { symbol: "AAPL", closedAt },
    });
    expect(result.allowed).toBe(true);
  });

  it("does not apply cooldown to a different symbol", () => {
    const closedAt = new Date(Date.now() - 30 * 60_000).toISOString();
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      lastTradeBySymbol: { symbol: "MSFT", closedAt }, // different symbol
    });
    expect(result.allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Risk percent per trade
// ---------------------------------------------------------------------------

describe("checkRiskGovernance — risk percent", () => {
  it("blocks when risk exceeds max risk percent", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      riskAmount: 200, // 2% of $10,000
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("risk_percent");
    expect(result.message).toContain("2.00%");
  });

  it("allows when risk is exactly at max", () => {
    const result = checkRiskGovernance(baseConfig, {
      ...baseInput,
      riskAmount: 100, // 1% of $10,000 = exactly 1%
    });
    // 1% > 1% is false → allowed
    expect(result.allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// getSessionDebugInfo (backward-compat shim)
// ---------------------------------------------------------------------------

describe("getSessionDebugInfo", () => {
  it("returns inWindow=true for simulated time inside session", () => {
    const info = getSessionDebugInfo("09:30", "16:00", { simulateEt: "14:30" });
    expect(info.inWindow).toBe(true);
    expect(info.currentEt).toBe("14:30");
  });

  it("returns inWindow=false for simulated time outside session", () => {
    const info = getSessionDebugInfo("09:30", "16:00", { simulateEt: "08:00" });
    expect(info.inWindow).toBe(false);
  });

  it("includes simulated flag", () => {
    const info = getSessionDebugInfo("09:30", "16:00", { simulateEt: "12:00" });
    expect(info.simulated).toBe(true);
  });

  it("returns nowUtcIso as a valid ISO string", () => {
    const info = getSessionDebugInfo("09:30", "16:00");
    expect(() => new Date(info.nowUtcIso)).not.toThrow();
  });
});
