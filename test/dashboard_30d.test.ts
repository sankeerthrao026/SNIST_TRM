import assert from 'node:assert/strict';
import { buildInitialDemoEntries, LogbookEntry } from '../lib/firebase/logbook';
import {
  calculateFullDashboardMetrics,
  computeOverviewTimeframeSummary,
} from '../lib/finance/metrics';
import { computePeriodCashFlows } from '../lib/risk/engine';

const nowMs = Date.now();
const entries = buildInitialDemoEntries();

// Baseline: two 30-day periods (prior 30d = ₹30,000 net; current 30d = ₹33,000 net)
const overview30d = computeOverviewTimeframeSummary(entries, '30d', nowMs);
const analyticsMonthly = calculateFullDashboardMetrics(entries, 'monthly', {
  referenceTimestamp: nowMs,
});
const periodCashFlows = computePeriodCashFlows(entries, nowMs);

assert.equal(overview30d.totalIncome, 45700, '30d overview income should be ₹45,700');
assert.equal(overview30d.totalExpenses, 12700, '30d overview expenses should be ₹12,700');
assert.equal(overview30d.netCashFlow, 33000, '30d overview net should be ₹33,000');
assert.equal(overview30d.incomeCount, 6);
assert.equal(overview30d.expenseCount, 6);
assert.equal(overview30d.transactionCount, 12);

assert.equal(analyticsMonthly.pnl.totalIncome, 45700, 'monthly analytics income should be ₹45,700');
assert.equal(analyticsMonthly.pnl.totalExpenses, 12700, 'monthly analytics expenses should be ₹12,700');
assert.equal(analyticsMonthly.pnl.netProfit, 33000, 'monthly analytics net should be ₹33,000');

assert.equal(periodCashFlows.currentPeriodIncome, 45700);
assert.equal(periodCashFlows.currentPeriodExpenses, 12700);
assert.equal(periodCashFlows.currentPeriodNetCashFlow, 33000);
assert.equal(periodCashFlows.previousNetCashFlow, 30000);

// After adding a ₹15,000 expense in the current 30-day window
const extraExpense: LogbookEntry = {
  id: 'test-exp-15k',
  date: 'Today',
  amount: 15000,
  type: 'expense',
  category: 'Equipment Maintenance',
  note: 'Emergency pump replacement',
  timestamp: nowMs,
};
const withExpense = [extraExpense, ...entries];

const overviewAfter = computeOverviewTimeframeSummary(withExpense, '30d', nowMs);
const analyticsAfter = calculateFullDashboardMetrics(withExpense, 'monthly', {
  referenceTimestamp: nowMs,
});
const periodAfter = computePeriodCashFlows(withExpense, nowMs);

assert.equal(overviewAfter.totalIncome, 45700, '30d overview income after ₹15k expense should stay ₹45,700');
assert.equal(overviewAfter.totalExpenses, 27700, '30d overview expenses after ₹15k expense should be ₹27,700');
assert.equal(overviewAfter.netCashFlow, 18000, '30d overview net after ₹15k expense should be ₹18,000');

assert.equal(analyticsAfter.pnl.totalIncome, 45700);
assert.equal(analyticsAfter.pnl.totalExpenses, 27700);
assert.equal(analyticsAfter.pnl.netProfit, 18000);

assert.equal(periodAfter.currentPeriodIncome, 45700);
assert.equal(periodAfter.currentPeriodExpenses, 27700);
assert.equal(periodAfter.currentPeriodNetCashFlow, 18000);
assert.equal(periodAfter.previousNetCashFlow, 30000);

console.log('PASS: dashboard_30d.test.ts — 30d totals match computePeriodCashFlows (₹33,000 -> ₹18,000 after ₹15k expense).');
