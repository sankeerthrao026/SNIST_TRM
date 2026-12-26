import assert from 'node:assert/strict';
import {
  parseSpokenTransaction,
  extractCleanNote,
  resolveSpokenDate,
} from '../lib/voice/speech';
import {
  buildTxTags,
  parseTxTags,
  entryAffectsPnL,
  entryAffectsCash,
} from '../lib/voice/transaction-types';
import {
  calculatePeriodPnL,
  generateCashFlowTimeSeries,
  calculateFullDashboardMetrics,
} from '../lib/finance/metrics';
import {
  evaluateProfitStability,
  evaluateExpenseDiscipline,
} from '../lib/finance/credit-score';
import type { LogbookEntry } from '../lib/firebase/logbook';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  FAIL  ${name}\n        ${err?.message || err}`);
    failed++;
  }
}

console.log('\n=== Voice Transaction Extraction & Accounting Classification Tests ===\n');

const REF_DATE = new Date('2026-12-26T10:00:00');

// 1. Core regression test
test('classifies "20000 were lent for suppliers" as money_lent (out), preserving "lent" in note', () => {
  const res = parseSpokenTransaction('20000 were lent for suppliers', REF_DATE);
  assert.equal(res.amount, 20000);
  assert.equal(res.txType, 'money_lent');
  assert.equal(res.cashDirection, 'out');
  assert.equal(res.type, 'expense');
  assert.equal(res.category, 'Money Lent');
  assert.match(res.note.toLowerCase(), /\blent\b/);
  assert.equal(res.needsClarification, false);
  assert.deepEqual(res.tags, ['#tx:money_lent', '#dir:out']);
});

// 2. All 8 transaction types
test('classifies sale (en)', () => {
  const res = parseSpokenTransaction('Sold 20 litres milk for 1500 rupees', REF_DATE);
  assert.equal(res.amount, 1500);
  assert.equal(res.txType, 'sale');
  assert.equal(res.cashDirection, 'in');
  assert.equal(res.type, 'income');
  assert.equal(res.category, 'Sales');
});

test('classifies expense with Veterinary -> Healthcare / Veterinary', () => {
  const res = parseSpokenTransaction('Spent 800 rupees on veterinary medicine', REF_DATE);
  assert.equal(res.amount, 800);
  assert.equal(res.txType, 'expense');
  assert.equal(res.cashDirection, 'out');
  assert.equal(res.type, 'expense');
  assert.equal(res.category, 'Healthcare / Veterinary');
});

test('classifies expense with raw material -> Raw Materials', () => {
  const res = parseSpokenTransaction('Bought raw material seeds for 3000', REF_DATE);
  assert.equal(res.amount, 3000);
  assert.equal(res.txType, 'expense');
  assert.equal(res.category, 'Raw Materials');
});

test('classifies supplier_payment', () => {
  const res = parseSpokenTransaction('Paid supplier bill 5000 rupees', REF_DATE);
  assert.equal(res.amount, 5000);
  assert.equal(res.txType, 'supplier_payment');
  assert.equal(res.cashDirection, 'out');
  assert.equal(res.category, 'Supplier Payment');
});

test('classifies supplier_advance and preserves "advance" in note', () => {
  const res = parseSpokenTransaction('Gave 4000 advance to feed vendor', REF_DATE);
  assert.equal(res.amount, 4000);
  assert.equal(res.txType, 'supplier_advance');
  assert.equal(res.cashDirection, 'out');
  assert.equal(res.category, 'Supplier Advance');
  assert.match(res.note.toLowerCase(), /\badvance\b/);
});

test('classifies loan_received and preserves "borrowed" in note', () => {
  const res = parseSpokenTransaction('Borrowed 50000 from bank', REF_DATE);
  assert.equal(res.amount, 50000);
  assert.equal(res.txType, 'loan_received');
  assert.equal(res.cashDirection, 'in');
  assert.equal(res.type, 'income');
  assert.equal(res.category, 'Loan Received');
  assert.match(res.note.toLowerCase(), /\bborrowed\b/);
});

test('classifies repayment and preserves "repaid" in note', () => {
  const res = parseSpokenTransaction('Repaid 6500 EMI installment', REF_DATE);
  assert.equal(res.amount, 6500);
  assert.equal(res.txType, 'repayment');
  assert.equal(res.cashDirection, 'out');
  assert.equal(res.category, 'Debt Repayment');
  assert.match(res.note.toLowerCase(), /\brepaid\b/);
});

test('classifies credit_sale as non-cash revenue and preserves "credit" in note', () => {
  const res = parseSpokenTransaction('Sold on credit 2500 rupees to Ramesh', REF_DATE);
  assert.equal(res.amount, 2500);
  assert.equal(res.txType, 'credit_sale');
  assert.equal(res.cashDirection, 'none');
  assert.equal(res.type, 'income');
  assert.equal(res.category, 'Credit Sale');
  assert.match(res.note.toLowerCase(), /\bcredit\b/);
});

// 3. Unknown phrases MUST NOT silently default to income / Sales
test('unknown phrase sets txType unknown, cashDirection unknown, needsClarification true', () => {
  const res = parseSpokenTransaction('20000 with Ravi', REF_DATE);
  assert.equal(res.amount, 20000);
  assert.equal(res.txType, 'unknown');
  assert.equal(res.cashDirection, 'unknown');
  assert.equal(res.needsClarification, true);
  assert.ok(res.clarificationQuestion && res.clarificationQuestion.length > 5);
});

// 4. Negatives / cancelled / unpaid cues
test('handles negative amount "-5000" by flagging needsClarification', () => {
  const res = parseSpokenTransaction('Sale -5000 rupees', REF_DATE);
  assert.equal(res.needsClarification, true);
  assert.ok(res.clarificationQuestion);
});

test('handles "not paid", "didn\'t pay", "cancelled" with needsClarification', () => {
  for (const phrase of [
    'Supplier bill 3000 not paid',
    "I didn't pay 1200 for feed",
    'Order 4000 cancelled',
  ]) {
    const res = parseSpokenTransaction(phrase, REF_DATE);
    assert.equal(res.needsClarification, true, `Expected clarification for: ${phrase}`);
  }
});

// 5. Past / future tense and date parsing
test('resolves yesterday, today, tomorrow, next week, and explicit ISO dates', () => {
  assert.deepEqual(resolveSpokenDate('yesterday spent 500 on feed', REF_DATE), {
    date: '2026-12-25',
    isFuture: false,
  });
  assert.deepEqual(resolveSpokenDate('today sold milk 1000', REF_DATE), {
    date: '2026-12-26',
    isFuture: false,
  });
  assert.deepEqual(resolveSpokenDate('tomorrow will pay 2000', REF_DATE), {
    date: '2026-12-27',
    isFuture: true,
  });
  assert.deepEqual(resolveSpokenDate('next week will pay supplier 5000', REF_DATE), {
    date: '2027-01-02',
    isFuture: true,
  });
  assert.deepEqual(resolveSpokenDate('2026-12-20 sale 4500', REF_DATE), {
    date: '2026-12-20',
    isFuture: false,
  });
});

test('future tense flags needsClarification', () => {
  const res = parseSpokenTransaction('I will pay 5000 tomorrow for feed', REF_DATE);
  assert.equal(res.needsClarification, true);
  assert.equal(res.date, '2026-12-27');
});

// 6. Scale words (en / te / hi)
test('parses lakh, crore, and thousand across en/te/hi', () => {
  assert.equal(parseSpokenTransaction('Borrowed 1.5 lakh', REF_DATE).amount, 150000);
  assert.equal(parseSpokenTransaction('1 crore loan received', REF_DATE).amount, 10000000);
  assert.equal(parseSpokenTransaction('50 వేలు అప్పు ఇచ్చాను', REF_DATE).amount, 50000);
  assert.equal(parseSpokenTransaction('2 लाख लोन मिला', REF_DATE).amount, 200000);
});

// 7. Multilingual Telugu, Hindi, and mixed speech
test('classifies Telugu, Hindi, and mixed phrases accurately', () => {
  const teLent = parseSpokenTransaction('రమేష్ కు 10000 అప్పు ఇచ్చా', REF_DATE);
  assert.equal(teLent.txType, 'money_lent');
  assert.equal(teLent.cashDirection, 'out');

  const hiAdv = parseSpokenTransaction('सप्लायर को 3000 एडवांस दिया', REF_DATE);
  assert.equal(hiAdv.txType, 'supplier_advance');
  assert.equal(hiAdv.cashDirection, 'out');

  const hiLoan = parseSpokenTransaction('बैंक से 20000 लोन मिला', REF_DATE);
  assert.equal(hiLoan.txType, 'loan_received');
  assert.equal(hiLoan.cashDirection, 'in');

  const teRepay = parseSpokenTransaction('బ్యాంకులో 5000 కిస్తీ తిరిగి చెల్లించా', REF_DATE);
  assert.equal(teRepay.txType, 'repayment');
  assert.equal(teRepay.cashDirection, 'out');

  const hiCredit = parseSpokenTransaction('2500 उधार बेचा', REF_DATE);
  assert.equal(hiCredit.txType, 'credit_sale');
  assert.equal(hiCredit.cashDirection, 'none');

  const mixed = parseSpokenTransaction('Ramesh ki 5000 advance ఇచ్చా', REF_DATE);
  assert.equal(mixed.txType, 'supplier_advance');
  assert.equal(mixed.cashDirection, 'out');
});

// 8. extractCleanNote preserves semantic terms
test('extractCleanNote preserves lent, advance, borrowed, repaid, credit', () => {
  for (const term of ['lent', 'advance', 'borrowed', 'repaid', 'credit']) {
    const note = extractCleanNote(`2000 ${term} supplier`, 2000);
    assert.match(note.toLowerCase(), new RegExp(`\\b${term}\\b`), `Lost term: ${term}`);
  }
});

// 9. Tag builder/parser helpers
test('buildTxTags and parseTxTags round-trip cleanly and untagged defaults true/true', () => {
  const tags = buildTxTags('money_lent', 'out', ['#custom', '#tx:sale', '#dir:in']);
  assert.deepEqual(tags.sort(), ['#custom', '#dir:out', '#tx:money_lent'].sort());

  const parsed = parseTxTags(tags);
  assert.equal(parsed.txType, 'money_lent');
  assert.equal(parsed.direction, 'out');
  assert.equal(parsed.affectsPnL, false);
  assert.equal(parsed.affectsCash, true);

  const untagged = parseTxTags(['#dairy']);
  assert.equal(untagged.affectsPnL, true);
  assert.equal(untagged.affectsCash, true);

  const creditSale = parseTxTags(['#tx:credit_sale', '#dir:none']);
  assert.equal(creditSale.affectsPnL, true);
  assert.equal(creditSale.affectsCash, false);
});

// 10. Downstream metrics & credit-score exclude non-P&L and non-cash appropriately
test('metrics.ts and credit-score.ts exclude non-P&L from P&L and credit_sale from cash', () => {
  const now = REF_DATE.getTime();
  const entries: LogbookEntry[] = [
    // Untagged legacy entries: ₹10,000 income, ₹2,000 expense -> P&L +8000, Cash +8000
    { id: '1', date: '26 Dec 2026', amount: 10000, type: 'income', category: 'Sales', note: 'Milk', timestamp: now },
    { id: '2', date: '26 Dec 2026', amount: 2000, type: 'expense', category: 'Feed / Supplies', note: 'Feed', timestamp: now },
    // Non-P&L cash-affecting entries:
    { id: '3', date: '26 Dec 2026', amount: 20000, type: 'expense', category: 'Money Lent', note: 'Lent', timestamp: now, tags: ['#tx:money_lent', '#dir:out'] },
    { id: '4', date: '26 Dec 2026', amount: 5000, type: 'expense', category: 'Supplier Advance', note: 'Advance', timestamp: now, tags: ['#tx:supplier_advance', '#dir:out'] },
    { id: '5', date: '26 Dec 2026', amount: 30000, type: 'income', category: 'Loan Received', note: 'Loan', timestamp: now, tags: ['#tx:loan_received', '#dir:in'] },
    { id: '6', date: '26 Dec 2026', amount: 4000, type: 'expense', category: 'Debt Repayment', note: 'EMI', timestamp: now, tags: ['#tx:repayment', '#dir:out'] },
    // Credit sale: YES Revenue/P&L, NO Cash
    { id: '7', date: '26 Dec 2026', amount: 3000, type: 'income', category: 'Credit Sale', note: 'Credit', timestamp: now, tags: ['#tx:credit_sale', '#dir:none'] },
  ];

  // Check P&L: income = 10000 + 3000 = 13000; expense = 2000; net = 11000
  const pnl = calculatePeriodPnL(entries);
  assert.equal(pnl.totalIncome, 13000);
  assert.equal(pnl.totalExpenses, 2000);
  assert.equal(pnl.netProfit, 11000);

  // Check credit-score P&L stability matches
  const profit = evaluateProfitStability(entries);
  assert.equal(profit.netProfit, 11000);

  // Check credit-score expense discipline matches P&L ratio (2000 / 13000 = 15%)
  const expDisc = evaluateExpenseDiscipline(entries);
  assert.equal(expDisc.expenseRatioPct, Math.round((2000 / 13000) * 100));

  // Check Cash flow time series: cashIn = 10000 + 30000 = 40000; cashOut = 2000 + 20000 + 5000 + 4000 = 31000; net = 9000
  const series = generateCashFlowTimeSeries(entries, 'weekly', { referenceTimestamp: now });
  const totalCashIn = series.reduce((s, p) => s + p.income, 0);
  const totalCashOut = series.reduce((s, p) => s + p.expense, 0);
  assert.equal(totalCashIn, 40000);
  assert.equal(totalCashOut, 31000);

  // Check full dashboard availableCash = 40000 - 31000 = 9000
  const dash = calculateFullDashboardMetrics(entries, 'weekly', { referenceTimestamp: now });
  assert.equal(dash.runway.availableCash, 9000);
  assert.equal(dash.pnl.totalIncome, 13000);
  assert.equal(dash.pnl.totalExpenses, 2000);

  // Direct helper sanity
  assert.equal(entryAffectsPnL(entries[2]), false);
  assert.equal(entryAffectsCash(entries[2]), true);
  assert.equal(entryAffectsPnL(entries[6]), true);
  assert.equal(entryAffectsCash(entries[6]), false);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
