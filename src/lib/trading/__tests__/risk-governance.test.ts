import { checkRiskGovernance } from "../risk-governance";

const config = {
  maxRiskPercentPerTrade: 1,
  maxTradesPerDay: 3,
  dailyLossStopPercent: 2.5,
  symbolCooldownMinutes: 60,
  sessionStart: "00:00",
  sessionEnd: "23:59",
};

describe("checkRiskGovernance", () => {
  it("allows trade when all checks pass", () => {
    const result = checkRiskGovernance(config, {
      userId: "u1",
      symbol: "AAPL",
      riskAmount: 10,
      accountBalance: 10000,
      todayTradeCount: 0,
      todayRealizedPnl: 0,
      lastTradeBySymbol: null,
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("ok");
  });

  it("blocks when risk percent exceeds max", () => {
    const result = checkRiskGovernance(config, {
      userId: "u1",
      symbol: "AAPL",
      riskAmount: 200,
      accountBalance: 10000,
      todayTradeCount: 0,
      todayRealizedPnl: 0,
      lastTradeBySymbol: null,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("risk_percent");
  });

  it("blocks when max trades per day reached", () => {
    const result = checkRiskGovernance(config, {
      userId: "u1",
      symbol: "AAPL",
      riskAmount: 10,
      accountBalance: 10000,
      todayTradeCount: 3,
      todayRealizedPnl: 0,
      lastTradeBySymbol: null,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("max_trades");
  });

  it("blocks when daily loss stop triggered", () => {
    const result = checkRiskGovernance(config, {
      userId: "u1",
      symbol: "AAPL",
      riskAmount: 10,
      accountBalance: 10000,
      todayTradeCount: 0,
      todayRealizedPnl: -300,
      lastTradeBySymbol: null,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily_loss");
  });
});
