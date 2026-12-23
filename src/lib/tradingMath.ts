export const INITIAL_VIRTUAL_BALANCE = 100000;

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatINR(value: number, showDecimals = true): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(safeValue);
}

export function formatSignedINR(value: number): string {
  const rounded = roundCurrency(value);
  if (rounded > 0) return `+${formatINR(rounded)}`;
  if (rounded < 0) return `-${formatINR(Math.abs(rounded))}`;
  return formatINR(0);
}

export function formatPercent(value: number, showPlus = true): string {
  const safe = Number.isFinite(value) ? value : 0;
  const formatted = Math.abs(safe).toFixed(2);
  if (safe > 0) return `${showPlus ? '+' : ''}${formatted}%`;
  if (safe < 0) return `-${formatted}%`;
  return `0.00%`;
}

export function formatCompactNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (safe >= 10000000) return `${(safe / 10000000).toFixed(2)} Cr`;
  if (safe >= 100000) return `${(safe / 100000).toFixed(2)} L`;
  if (safe >= 1000) return `${(safe / 1000).toFixed(1)} K`;
  return String(Math.round(safe));
}

export interface OrderValidationResult {
  valid: boolean;
  error?: string;
  totalAmount: number;
}

export function validateBuyOrder(
  availableBalance: number,
  unitPrice: number,
  quantity: number
): OrderValidationResult {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { valid: false, error: 'Quantity must be a positive whole number.', totalAmount: 0 };
  }
  if (quantity > 100000) {
    return { valid: false, error: 'Maximum order size is 100,000 shares per trade.', totalAmount: 0 };
  }
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    return { valid: false, error: 'Invalid stock price.', totalAmount: 0 };
  }
  const totalAmount = roundCurrency(unitPrice * quantity);
  if (totalAmount > roundCurrency(availableBalance)) {
    return {
      valid: false,
      error: `Insufficient balance. Order requires ${formatINR(totalAmount)}, available ${formatINR(availableBalance)}.`,
      totalAmount,
    };
  }
  return { valid: true, totalAmount };
}

export function validateSellOrder(
  ownedQuantity: number,
  unitPrice: number,
  quantity: number
): OrderValidationResult {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { valid: false, error: 'Quantity must be a positive whole number.', totalAmount: 0 };
  }
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    return { valid: false, error: 'Invalid stock price.', totalAmount: 0 };
  }
  if (ownedQuantity <= 0) {
    return { valid: false, error: 'You do not own any shares of this stock.', totalAmount: 0 };
  }
  if (quantity > ownedQuantity) {
    return {
      valid: false,
      error: `Cannot sell ${quantity} shares. You currently hold ${ownedQuantity} shares.`,
      totalAmount: 0,
    };
  }
  const totalAmount = roundCurrency(unitPrice * quantity);
  return { valid: true, totalAmount };
}

export const MIN_FUND_TRANSFER = 100;
export const MAX_DEPOSIT_AMOUNT = 1000000;

export function validateDepositAmount(amount: number): OrderValidationResult {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, error: 'Enter a valid deposit amount.', totalAmount: 0 };
  }
  const rounded = roundCurrency(amount);
  if (rounded < MIN_FUND_TRANSFER) {
    return {
      valid: false,
      error: `Minimum deposit is ${formatINR(MIN_FUND_TRANSFER)}.`,
      totalAmount: 0,
    };
  }
  if (rounded > MAX_DEPOSIT_AMOUNT) {
    return {
      valid: false,
      error: `Maximum single deposit is ${formatINR(MAX_DEPOSIT_AMOUNT)}.`,
      totalAmount: 0,
    };
  }
  return { valid: true, totalAmount: rounded };
}

export function validateWithdrawAmount(
  availableBalance: number,
  amount: number
): OrderValidationResult {
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, error: 'Enter a valid withdrawal amount.', totalAmount: 0 };
  }
  const rounded = roundCurrency(amount);
  if (rounded < MIN_FUND_TRANSFER) {
    return {
      valid: false,
      error: `Minimum withdrawal is ${formatINR(MIN_FUND_TRANSFER)}.`,
      totalAmount: 0,
    };
  }
  if (rounded > roundCurrency(availableBalance)) {
    return {
      valid: false,
      error: `Insufficient wallet balance. Available to withdraw: ${formatINR(availableBalance)}.`,
      totalAmount: rounded,
    };
  }
  return { valid: true, totalAmount: rounded };
}

export function calculateWeightedAverageCost(
  existingQuantity: number,
  existingAveragePrice: number,
  buyQuantity: number,
  buyPrice: number
): number {
  const totalQty = existingQuantity + buyQuantity;
  if (totalQty <= 0) return 0;
  const totalCost = existingQuantity * existingAveragePrice + buyQuantity * buyPrice;
  return roundCurrency(totalCost / totalQty);
}

export function calculateRealizedPnL(
  averageBuyPrice: number,
  sellPrice: number,
  sellQuantity: number
): number {
  return roundCurrency((sellPrice - averageBuyPrice) * sellQuantity);
}

export function calculateUnrealizedPnL(
  averageBuyPrice: number,
  currentPrice: number,
  quantity: number
): { amount: number; percent: number } {
  if (quantity <= 0 || averageBuyPrice <= 0) {
    return { amount: 0, percent: 0 };
  }
  const amount = roundCurrency((currentPrice - averageBuyPrice) * quantity);
  const invested = averageBuyPrice * quantity;
  const percent = roundCurrency((amount / invested) * 100);
  return { amount, percent };
}

export interface PortfolioHoldingInput {
  quantity: number;
  averageBuyPrice: number;
  currentPrice: number;
  previousClose: number;
}

export function calculatePortfolioSummaryValues(
  walletBalance: number,
  initialBalance: number,
  realizedPnL: number,
  holdings: PortfolioHoldingInput[]
) {
  let investedValue = 0;
  let currentHoldingsValue = 0;
  let dayChange = 0;
  let previousHoldingsValue = 0;

  for (const h of holdings) {
    investedValue += h.quantity * h.averageBuyPrice;
    currentHoldingsValue += h.quantity * h.currentPrice;
    previousHoldingsValue += h.quantity * h.previousClose;
    dayChange += h.quantity * (h.currentPrice - h.previousClose);
  }

  investedValue = roundCurrency(investedValue);
  currentHoldingsValue = roundCurrency(currentHoldingsValue);
  dayChange = roundCurrency(dayChange);

  const totalPortfolioValue = roundCurrency(walletBalance + currentHoldingsValue);
  const unrealizedPnL = roundCurrency(currentHoldingsValue - investedValue);
  const unrealizedPnLPercent = investedValue > 0 ? roundCurrency((unrealizedPnL / investedValue) * 100) : 0;
  const totalPnL = roundCurrency(realizedPnL + unrealizedPnL);
  const totalReturnPercent =
    initialBalance > 0 ? roundCurrency(((totalPortfolioValue - initialBalance) / initialBalance) * 100) : 0;
  const dayChangePercent =
    previousHoldingsValue > 0 ? roundCurrency((dayChange / previousHoldingsValue) * 100) : 0;

  return {
    walletBalance: roundCurrency(walletBalance),
    investedValue,
    currentHoldingsValue,
    totalPortfolioValue,
    unrealizedPnL,
    unrealizedPnLPercent,
    realizedPnL: roundCurrency(realizedPnL),
    totalPnL,
    totalReturnPercent,
    dayChange,
    dayChangePercent,
    holdingsCount: holdings.length,
  };
}

export function sliceHistoryByRange<T extends { date: string }>(
  history: T[],
  range: '1W' | '1M' | '3M' | '6M' | '1Y'
): T[] {
  const counts: Record<typeof range, number> = {
    '1W': 7,
    '1M': 30,
    '3M': 90,
    '6M': 180,
    '1Y': 365,
  };
  const limit = counts[range];
  if (history.length <= limit) return history;
  return history.slice(history.length - limit);
}

export function safeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
