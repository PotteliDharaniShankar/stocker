import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_VIRTUAL_BALANCE,
  calculatePortfolioSummaryValues,
  calculateRealizedPnL,
  calculateUnrealizedPnL,
  calculateWeightedAverageCost,
  formatINR,
  safeCsvCell,
  validateBuyOrder,
  validateDepositAmount,
  validateSellOrder,
  validateWithdrawAmount,
} from './tradingMath';

test('INITIAL_VIRTUAL_BALANCE is ₹1,00,000', () => {
  assert.equal(INITIAL_VIRTUAL_BALANCE, 100000);
  assert.equal(formatINR(100000), '₹1,00,000.00');
});

test('validateBuyOrder approves valid order within balance and blocks overdraft', () => {
  const ok = validateBuyOrder(100000, 3850.5, 10);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalAmount, 38505);

  const overdraft = validateBuyOrder(10000, 3850.5, 3);
  assert.equal(overdraft.valid, false);
  assert.match(overdraft.error ?? '', /Insufficient balance/i);

  const badQty = validateBuyOrder(100000, 500, 0);
  assert.equal(badQty.valid, false);

  const fractional = validateBuyOrder(100000, 500, 2.5);
  assert.equal(fractional.valid, false);
});

test('validateSellOrder allows selling owned shares and blocks overselling', () => {
  const ok = validateSellOrder(10, 4000, 4);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalAmount, 16000);

  const oversell = validateSellOrder(5, 4000, 6);
  assert.equal(oversell.valid, false);
  assert.match(oversell.error ?? '', /currently hold 5/i);

  const zeroHeld = validateSellOrder(0, 4000, 1);
  assert.equal(zeroHeld.valid, false);
});

test('calculateWeightedAverageCost blends buy lots accurately', () => {
  const avg = calculateWeightedAverageCost(10, 1000, 10, 1200);
  assert.equal(avg, 1100);

  const firstBuy = calculateWeightedAverageCost(0, 0, 5, 2450.25);
  assert.equal(firstBuy, 2450.25);
});

test('realized and unrealized P&L math calculates gains and losses accurately', () => {
  assert.equal(calculateRealizedPnL(1000, 1150, 4), 600);
  assert.equal(calculateRealizedPnL(1200, 1100, 3), -300);

  const unrealizedGain = calculateUnrealizedPnL(2000, 2200, 5);
  assert.equal(unrealizedGain.amount, 1000);
  assert.equal(unrealizedGain.percent, 10);

  const unrealizedLoss = calculateUnrealizedPnL(500, 450, 10);
  assert.equal(unrealizedLoss.amount, -500);
  assert.equal(unrealizedLoss.percent, -10);
});

test('calculatePortfolioSummaryValues reconciles wallet, holdings, and returns', () => {
  const summary = calculatePortfolioSummaryValues(50000, 100000, 2000, [
    { quantity: 10, averageBuyPrice: 2500, currentPrice: 2800, previousClose: 2700 },
    { quantity: 20, averageBuyPrice: 1200, currentPrice: 1150, previousClose: 1180 },
  ]);

  // Invested: 25000 + 24000 = 49000; Current: 28000 + 23000 = 51000
  assert.equal(summary.investedValue, 49000);
  assert.equal(summary.currentHoldingsValue, 51000);
  assert.equal(summary.totalPortfolioValue, 101000);
  assert.equal(summary.unrealizedPnL, 2000);
  assert.equal(summary.realizedPnL, 2000);
  assert.equal(summary.totalPnL, 4000);
  assert.equal(summary.dayChange, 400); // 10*(100) + 20*(-30) = 1000 - 600 = 400
  assert.equal(summary.totalReturnPercent, 1);
});

test('safeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(safeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(safeCsvCell('TCS'), `"TCS"`);
});

test('validateDepositAmount enforces min ₹100 and max ₹10,00,000', () => {
  assert.equal(validateDepositAmount(5000).valid, true);
  assert.equal(validateDepositAmount(5000).totalAmount, 5000);
  assert.equal(validateDepositAmount(50).valid, false);
  assert.equal(validateDepositAmount(-1000).valid, false);
  assert.equal(validateDepositAmount(2000000).valid, false);
});

test('validateWithdrawAmount blocks withdrawals exceeding balance or below ₹100', () => {
  assert.equal(validateWithdrawAmount(100000, 25000).valid, true);
  assert.equal(validateWithdrawAmount(100000, 25000).totalAmount, 25000);
  assert.equal(validateWithdrawAmount(10000, 15000).valid, false);
  assert.equal(validateWithdrawAmount(10000, 50).valid, false);
  assert.equal(validateWithdrawAmount(10000, 0).valid, false);
});
