/**
 * Position Sizer
 *
 * Calculates the correct position size based on:
 * - Risk amount (e.g., $10)
 * - Entry price and stop loss distance
 * - Account buying power validation
 * - Support for fractional shares
 */

export interface PositionSizeInput {
  accountBalance: number;
  buyingPower: number;
  riskAmount: number;
  entryPrice: number;
  stopLoss: number;
  side: "buy" | "sell";
}

export interface PositionSizeResult {
  quantity: number;
  riskAmount: number;
  riskPerShare: number;
  totalCost: number;
  riskPercent: number;
  isValid: boolean;
  warnings: string[];
}

export function calculatePositionSize(
  input: PositionSizeInput
): PositionSizeResult {
  const { accountBalance, buyingPower, riskAmount, entryPrice, stopLoss, side } = input;
  const warnings: string[] = [];

  // Calculate risk per share
  const riskPerShare =
    side === "buy"
      ? entryPrice - stopLoss
      : stopLoss - entryPrice;

  if (riskPerShare <= 0) {
    return {
      quantity: 0,
      riskAmount: 0,
      riskPerShare: 0,
      totalCost: 0,
      riskPercent: 0,
      isValid: false,
      warnings: ["Invalid stop loss: must be below entry for buys, above entry for sells."],
    };
  }

  // Calculate quantity based on risk
  let quantity = riskAmount / riskPerShare;

  // Calculate total cost
  let totalCost = quantity * entryPrice;

  // Check buying power
  if (totalCost > buyingPower) {
    quantity = buyingPower / entryPrice;
    totalCost = quantity * entryPrice;
    warnings.push(
      `Position size reduced to fit buying power ($${buyingPower.toFixed(2)}). New risk: $${(quantity * riskPerShare).toFixed(2)}`
    );
  }

  // Check risk percentage
  const actualRisk = quantity * riskPerShare;
  const riskPercent = (actualRisk / accountBalance) * 100;

  if (riskPercent > 2) {
    warnings.push(
      `Risk of ${riskPercent.toFixed(2)}% exceeds TJR's recommended 1-2% maximum. Consider reducing risk amount.`
    );
  }

  // Round quantity for fractional shares (Alpaca supports fractional)
  quantity = Math.floor(quantity * 10000) / 10000;

  if (quantity <= 0) {
    return {
      quantity: 0,
      riskAmount: 0,
      riskPerShare,
      totalCost: 0,
      riskPercent: 0,
      isValid: false,
      warnings: ["Position size too small. Increase risk amount or choose a different stock."],
    };
  }

  return {
    quantity,
    riskAmount: quantity * riskPerShare,
    riskPerShare,
    totalCost: quantity * entryPrice,
    riskPercent,
    isValid: true,
    warnings,
  };
}

/**
 * Validate that a trade respects TJR risk management rules
 */
export function validateRiskManagement(
  riskAmount: number,
  accountBalance: number,
  maxRiskPercent: number = 2.0
): { valid: boolean; message: string } {
  const riskPercent = (riskAmount / accountBalance) * 100;

  if (riskPercent > maxRiskPercent) {
    return {
      valid: false,
      message: `Risk of $${riskAmount.toFixed(2)} is ${riskPercent.toFixed(2)}% of your account ($${accountBalance.toFixed(2)}). TJR recommends never risking more than ${maxRiskPercent}% per trade.`,
    };
  }

  if (riskAmount <= 0) {
    return {
      valid: false,
      message: "Risk amount must be greater than zero.",
    };
  }

  return {
    valid: true,
    message: `Risk of $${riskAmount.toFixed(2)} is ${riskPercent.toFixed(2)}% of your account. Within TJR guidelines.`,
  };
}
