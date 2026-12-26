import assert from 'node:assert/strict';
import {
  applyComparisonCardToPlan,
  type ComparisonOptionInput,
  type ComparisonResponseInput,
} from '../lib/export/plan-sync';
import { generateUnifiedBusinessPlan, type UnifiedBusinessPlan } from '../lib/finance/plan';

function makePoisonedPlan(category: string, location = 'Warangal'): UnifiedBusinessPlan {
  const base = generateUnifiedBusinessPlan({
    entrepreneurName: 'Test Entrepreneur',
    businessName: `${category} (Draft Plan)`,
    location,
    category,
    gender: 'female',
    socialCategory: 'OBC',
    isNewEnterprise: true,
    marginCapital: 112500,
    loanAmount: 133000,
    projectCost: 140000,
    monthlyRevenueEstimate: 45000,
    monthlyExpenseEstimate: 25000,
    language: 'en',
  });

  const poisonedEmi = 5218;
  const poisonedAnnualDebt = 62616;

  return {
    ...base,
    selectedSchemeId: 'pm-vishwakarma',
    selectedSchemeName: 'PM Vishwakarma Yojana',
    selectedSchemeNameTe: 'PM Vishwakarma Yojana',
    executiveSummary:
      'Under PM Vishwakarma Yojana, this unit requires 5% promoter equity ₹7,000.00 and a subsidized loan of ₹133,000.00 at 5.0% interest with monthly EMI ₹5,218 and annual repayment ₹62,616.',
    totalProjectCost: 140000,
    promoterMargin: 7000,
    promoterMarginPercent: 5,
    requestedLoanAmount: 133000,
    interestRateAnnual: 5.0,
    subsidyPercent: 15,
    subsidyAmount: 21000,
    tenureYears: 5,
    moratoriumMonths: 6,
    monthlyEmi: poisonedEmi,
    quarterlyEmi: poisonedEmi * 3,
    dscr: {
      ...base.dscr,
      annualDebtService: poisonedAnnualDebt,
      dscrValue: 1.9,
      interpretation: 'Old poisoned EMI 5,218 and annual debt service 62,616.',
    },
    cashFlowForecast: base.cashFlowForecast.map((m) => ({
      ...m,
      debtService: poisonedEmi,
      netCashFlow: m.netOperatingIncome - poisonedEmi,
    })),
    multiYearProjections: base.multiYearProjections
      ? {
          ...base.multiYearProjections,
          years: base.multiYearProjections.years.map((y) => ({
            ...y,
            totalDebtService: poisonedAnnualDebt,
            netCashFlow: y.netOperatingIncome - poisonedAnnualDebt,
          })),
        }
      : undefined,
    scenarioAnalysis: base.scenarioAnalysis
      ? {
          ...base.scenarioAnalysis,
          base: {
            ...base.scenarioAnalysis.base,
            quarterlyEmi: poisonedEmi * 3,
            annualDebtService: poisonedAnnualDebt,
            netAnnualCashFlow:
              base.scenarioAnalysis.base.annualNetOperatingIncome - poisonedAnnualDebt,
          },
          conservative: {
            ...base.scenarioAnalysis.conservative,
            quarterlyEmi: poisonedEmi * 3,
            annualDebtService: poisonedAnnualDebt,
            netAnnualCashFlow:
              base.scenarioAnalysis.conservative.annualNetOperatingIncome - poisonedAnnualDebt,
          },
          optimistic: {
            ...base.scenarioAnalysis.optimistic,
            quarterlyEmi: poisonedEmi * 3,
            annualDebtService: poisonedAnnualDebt,
            netAnnualCashFlow:
              base.scenarioAnalysis.optimistic.annualNetOperatingIncome - poisonedAnnualDebt,
          },
        }
      : undefined,
  };
}

const POISONED_STRINGS = ['7,000', '133,000', '5,218', '62,616'];

function assertNoPoisonedFigures(label: string, value: unknown) {
  const serialized = JSON.stringify(value);
  for (const forbidden of POISONED_STRINGS) {
    assert.ok(
      !serialized.includes(forbidden),
      `[${label}] Found leftover poisoned figure "${forbidden}" in: ${serialized}`
    );
  }
}

const sharedResponse: ComparisonResponseInput = {
  margin_capital_paise: 15000000, // Rs 1,50,000
  emergency_reserve_paise: 3750000, // Rs 37,500
  reserve_assumption: 'Keep 25% of margin capital (Rs. 37,500) as emergency reserve.',
  assumed_interest_rate_percent: 10.0,
  assumed_tenure_months: 60,
  is_existing_business: false,
};

const cases: Array<{
  name: string;
  category: string;
  option: ComparisonOptionInput;
  expected: {
    startup: number;
    own: number;
    loan: number;
    emi: number;
    moneyLeft: number;
    reserve: number;
    rate: number;
    tenureYears: number;
  };
}> = [
  {
    name: 'Tailoring & Garments',
    category: 'Tailoring',
    option: {
      domain: 'tailoring_garments',
      name: 'Tailoring & Garments',
      startup_cost_paise: 14000000,
      own_money_used_paise: 11250000,
      margin_used_paise: 11250000,
      loan_needed_paise: 2750000,
      money_left_after_starting_paise: 3750000,
      emergency_reserve_paise: 3750000,
      monthly_emi_paise: 58100,
      interest_rate_annual_percent: 10.0,
      tenure_months: 60,
    },
    expected: {
      startup: 140000,
      own: 112500,
      loan: 27500,
      emi: 581,
      moneyLeft: 37500,
      reserve: 37500,
      rate: 10.0,
      tenureYears: 5,
    },
  },
  {
    name: 'Rural Grocery / Kirana',
    category: 'Kirana',
    option: {
      domain: 'retail_shop',
      name: 'Rural Grocery / Kirana',
      startup_cost_paise: 20000000,
      own_money_used_paise: 11250000,
      margin_used_paise: 11250000,
      loan_needed_paise: 8750000,
      money_left_after_starting_paise: 3750000,
      emergency_reserve_paise: 3750000,
      monthly_emi_paise: 184800,
      interest_rate_annual_percent: 10.0,
      tenure_months: 60,
    },
    expected: {
      startup: 200000,
      own: 112500,
      loan: 87500,
      emi: 1848,
      moneyLeft: 37500,
      reserve: 37500,
      rate: 10.0,
      tenureYears: 5,
    },
  },
];

for (const tc of cases) {
  const poisoned = makePoisonedPlan(tc.category);
  const synced = applyComparisonCardToPlan(poisoned, tc.option, sharedResponse);
  const expectedAnnual = tc.expected.emi * 12;

  // 1. Core locked financing terms
  assert.equal(synced.totalProjectCost, tc.expected.startup, `${tc.name}: totalProjectCost`);
  assert.equal(synced.promoterMargin, tc.expected.own, `${tc.name}: promoterMargin`);
  assert.equal(
    synced.promoterMarginPercent,
    Math.round((tc.expected.own / tc.expected.startup) * 100),
    `${tc.name}: promoterMarginPercent`
  );
  assert.equal(synced.requestedLoanAmount, tc.expected.loan, `${tc.name}: requestedLoanAmount`);
  assert.equal(synced.interestRateAnnual, tc.expected.rate, `${tc.name}: interestRateAnnual`);
  assert.equal(synced.tenureYears, tc.expected.tenureYears, `${tc.name}: tenureYears`);
  assert.equal(synced.monthlyEmi, tc.expected.emi, `${tc.name}: monthlyEmi`);
  assert.equal(synced.quarterlyEmi, tc.expected.emi * 3, `${tc.name}: quarterlyEmi`);
  assert.equal(synced.annualDebtService, expectedAnnual, `${tc.name}: annualDebtService`);
  assert.equal(synced.moratoriumMonths, 0, `${tc.name}: moratoriumMonths`);
  assert.equal(synced.subsidyPercent, null, `${tc.name}: subsidyPercent cleared`);
  assert.equal(synced.subsidyAmount, null, `${tc.name}: subsidyAmount cleared`);
  assert.equal(synced.moneyLeftAfterStarting, tc.expected.moneyLeft, `${tc.name}: moneyLeftAfterStarting`);
  assert.equal(synced.emergencyReserveKept, tc.expected.reserve, `${tc.name}: emergencyReserveKept`);

  // 2. DSCR matches annualDebtService = monthlyEmi * 12
  assert.equal(synced.dscr.annualDebtService, expectedAnnual, `${tc.name}: dscr.annualDebtService`);
  assertNoPoisonedFigures(`${tc.name}: dscr`, synced.dscr);

  // 3. Executive summary clean, uses Rs., no raw rupee glyph, no poisoned figures
  assert.ok(!synced.executiveSummary.includes('₹'), `${tc.name}: executiveSummary has no raw ₹`);
  assertNoPoisonedFigures(`${tc.name}: executiveSummary`, synced.executiveSummary);
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.startup.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Project Cost`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.own.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Own Money Used`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.loan.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Loan Needed`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.emi.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Monthly EMI`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${expectedAnnual.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Yearly Repayment`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.moneyLeft.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Money left after starting`
  );
  assert.ok(
    synced.executiveSummary.includes(`Rs. ${tc.expected.reserve.toLocaleString('en-IN')}`),
    `${tc.name}: executiveSummary includes Emergency reserve kept`
  );

  // 4. Separate scheme note with NO mixed numbers
  assert.ok(synced.schemeToCheckSeparately, `${tc.name}: schemeToCheckSeparately populated`);
  assert.ok(
    synced.schemeToCheckSeparately.includes('PM Vishwakarma'),
    `${tc.name}: schemeToCheckSeparately names original scheme`
  );
  assertNoPoisonedFigures(`${tc.name}: schemeToCheckSeparately`, synced.schemeToCheckSeparately);

  // 5. 12-month cash flow statement rows match exact monthlyEmi
  assert.equal(synced.cashFlowForecast.length, 12, `${tc.name}: 12 cash flow rows`);
  let expectedRunningCash = tc.expected.moneyLeft;
  for (const row of synced.cashFlowForecast) {
    assert.equal(row.debtService, tc.expected.emi, `${tc.name}: month ${row.month} debtService`);
    assert.equal(
      row.netCashFlow,
      row.netOperatingIncome - tc.expected.emi,
      `${tc.name}: month ${row.month} netCashFlow`
    );
    expectedRunningCash += row.netCashFlow;
    assert.equal(
      row.closingCashBalance,
      expectedRunningCash,
      `${tc.name}: month ${row.month} closingCashBalance`
    );
  }
  assertNoPoisonedFigures(`${tc.name}: cashFlowForecast`, synced.cashFlowForecast);

  // 6. 5-year projection rows match exact annualDebtService = monthlyEmi * 12
  assert.ok(synced.multiYearProjections, `${tc.name}: multiYearProjections present`);
  let expectedYearCash = tc.expected.moneyLeft;
  for (const row of synced.multiYearProjections.years) {
    assert.equal(
      row.totalDebtService,
      expectedAnnual,
      `${tc.name}: year ${row.year} totalDebtService`
    );
    assert.equal(
      row.netCashFlow,
      row.netOperatingIncome - expectedAnnual,
      `${tc.name}: year ${row.year} netCashFlow`
    );
    expectedYearCash += row.netCashFlow;
    assert.equal(
      row.closingCashBalance,
      expectedYearCash,
      `${tc.name}: year ${row.year} closingCashBalance`
    );
    const expectedDscr = Math.round((row.netOperatingIncome / expectedAnnual) * 100) / 100;
    assert.equal(row.dscr, expectedDscr, `${tc.name}: year ${row.year} dscr`);
  }
  assertNoPoisonedFigures(`${tc.name}: multiYearProjections`, synced.multiYearProjections);

  // 7. Scenario analysis matches exact quarterlyEmi & annualDebtService
  const scenarios = synced.scenarioAnalysis;
  assert.ok(scenarios, `${tc.name}: scenarioAnalysis present`);
  for (const key of ['base', 'conservative', 'optimistic'] as const) {
    const scenario: {
      quarterlyEmi: number;
      annualDebtService: number;
      netAnnualCashFlow: number;
      annualNetOperatingIncome: number;
    } = scenarios[key];
    assert.equal(scenario.quarterlyEmi, tc.expected.emi * 3, `${tc.name}: scenario ${key} quarterlyEmi`);
    assert.equal(scenario.annualDebtService, expectedAnnual, `${tc.name}: scenario ${key} annualDebtService`);
    assert.equal(
      scenario.netAnnualCashFlow,
      scenario.annualNetOperatingIncome - expectedAnnual,
      `${tc.name}: scenario ${key} netAnnualCashFlow`
    );
  }
  assertNoPoisonedFigures(`${tc.name}: scenarioAnalysis`, scenarios);

  // 8. Capital allocations sum to locked totalProjectCost
  const allocSum = synced.capitalAllocations.reduce((sum, item) => sum + item.amount, 0);
  assert.equal(allocSum, tc.expected.startup, `${tc.name}: capitalAllocations sum`);

  console.log(`PASS: ${tc.name} (startup=${tc.expected.startup}, own=${tc.expected.own}, loan=${tc.expected.loan}, emi=${tc.expected.emi}, annual=${expectedAnnual})`);
}

console.log('ALL business_plan_card_sync tests passed.');
