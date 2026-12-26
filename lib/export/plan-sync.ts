import {
  calculateDscrAnalysis,
  type CapitalAllocationItem,
  type MonthlyCashFlowItem,
  type UnifiedBusinessPlan,
} from '@/lib/finance/plan';
import type {
  MultiYearProjectionResult,
  MultiYearProjectionYear,
} from '@/lib/finance/engine';
import type {
  ScenarioSimulationResult,
  ScenarioSuiteComparison,
} from '@/lib/finance/scenarios';

export interface ComparisonOptionInput {
  domain: string;
  name: string;
  scale_label?: string;
  startup_cost_paise: number;
  emergency_reserve_paise?: number;
  deployable_capital_paise?: number;
  reserve_assumption?: string;
  own_money_used_paise?: number;
  margin_used_paise: number;
  loan_needed_paise: number;
  money_left_after_starting_paise?: number;
  monthly_emi_paise: number;
  interest_rate_annual_percent: number;
  tenure_months: number;
}

export interface ComparisonResponseInput {
  margin_capital_paise?: number;
  emergency_reserve_paise?: number;
  reserve_assumption?: string;
  assumed_interest_rate_percent?: number;
  assumed_tenure_months?: number;
  is_existing_business?: boolean;
  requested_option?: { name: string } | null;
}

export interface SyncedBusinessPlan extends UnifiedBusinessPlan {
  annualDebtService: number;
  schemeToCheckSeparately?: string;
  moneyLeftAfterStarting: number;
  emergencyReserveKept: number;
  emergencyReserveAssumption: string;
}

function formatRs(amount: number): string {
  return `Rs. ${Math.round(amount).toLocaleString('en-IN')}`;
}

function scaleCapitalAllocations(
  items: CapitalAllocationItem[],
  targetTotal: number
): CapitalAllocationItem[] {
  if (!items || items.length === 0 || targetTotal <= 0) {
    return items || [];
  }
  const sourceTotal = items.reduce((sum, item) => sum + item.amount, 0);
  if (sourceTotal <= 0) {
    return items;
  }

  const scaled = items.map((item) => {
    const rawAmount = (item.amount / sourceTotal) * targetTotal;
    const amount = Math.round(rawAmount);
    return {
      ...item,
      amount,
      percentage: Math.round((amount / targetTotal) * 100),
    };
  });

  const roundedSum = scaled.reduce((sum, item) => sum + item.amount, 0);
  const diff = targetTotal - roundedSum;
  if (diff !== 0) {
    let largestIdx = 0;
    for (let i = 1; i < scaled.length; i++) {
      if (scaled[i].amount > scaled[largestIdx].amount) {
        largestIdx = i;
      }
    }
    scaled[largestIdx].amount = Math.max(0, scaled[largestIdx].amount + diff);
    scaled[largestIdx].percentage = Math.round(
      (scaled[largestIdx].amount / targetTotal) * 100
    );
  }

  return scaled;
}

function recalculateCashFlowForecast(
  forecast: MonthlyCashFlowItem[],
  monthlyEmi: number,
  openingCashBalance: number
): MonthlyCashFlowItem[] {
  let runningCash = Math.round(openingCashBalance);
  return forecast.map((m) => {
    const debtService = monthlyEmi;
    const netCashFlow = m.netOperatingIncome - debtService;
    runningCash += netCashFlow;
    return {
      ...m,
      debtService,
      netCashFlow,
      closingCashBalance: runningCash,
    };
  });
}

function recalculateMultiYearProjections(
  base: MultiYearProjectionResult,
  params: {
    projectCost: number;
    marginCapital: number;
    loanAmount: number;
    interestRateAnnual: number;
    tenureYears: number;
    tenureMonths: number;
    monthlyEmi: number;
    openingCashBalance: number;
  }
): MultiYearProjectionResult {
  const {
    projectCost,
    marginCapital,
    loanAmount,
    interestRateAnnual,
    tenureYears,
    tenureMonths,
    monthlyEmi,
    openingCashBalance,
  } = params;

  const monthlyRate = interestRateAnnual / 100 / 12;
  let remainingBalance = Math.max(0, loanAmount);
  let cumulativeCash = Math.round(openingCashBalance);
  let totalInterestPaid = 0;
  let dscrSum = 0;
  let minDscr = Number.POSITIVE_INFINITY;

  const years: MultiYearProjectionYear[] = base.years.map((y) => {
    const monthsInYear = Math.max(
      0,
      Math.min(12, tenureMonths - (y.year - 1) * 12)
    );
    const totalDebtService = monthsInYear * monthlyEmi;

    let yearInterest = 0;
    let yearPrincipal = 0;
    for (let m = 0; m < monthsInYear; m++) {
      if (remainingBalance <= 0) break;
      const interest = Math.round(remainingBalance * monthlyRate);
      const principal = Math.min(
        remainingBalance,
        Math.max(0, monthlyEmi - interest)
      );
      yearInterest += interest;
      yearPrincipal += principal;
      remainingBalance = Math.max(0, remainingBalance - principal);
    }

    totalInterestPaid += yearInterest;
    const netCashFlow = y.netOperatingIncome - totalDebtService;
    cumulativeCash += netCashFlow;

    const dscr =
      totalDebtService > 0
        ? Math.round((y.netOperatingIncome / totalDebtService) * 100) / 100
        : y.netOperatingIncome >= 0
          ? 3.5
          : 0;

    if (dscr < minDscr) minDscr = dscr;
    dscrSum += dscr;

    return {
      ...y,
      interestPaid: yearInterest,
      principalRepaid: yearPrincipal,
      totalDebtService,
      netCashFlow,
      closingCashBalance: cumulativeCash,
      closingLoanBalance: remainingBalance,
      dscr,
      isDscrHealthy: dscr >= 1.25,
    };
  });

  const count = years.length || 1;
  const averageDscr = Math.round((dscrSum / count) * 100) / 100;
  const resolvedMinDscr = Number.isFinite(minDscr) ? minDscr : 0;
  const isBankable = resolvedMinDscr >= 1.25 && cumulativeCash > 0;

  return {
    ...base,
    assumptions: {
      ...base.assumptions,
      projectCost,
      marginCapital,
      loanAmount,
      interestRateAnnual,
      tenureYears,
      moratoriumMonths: 0,
    },
    years,
    averageDscr,
    minDscr: resolvedMinDscr,
    totalFiveYearNetCashFlow: cumulativeCash,
    totalInterestPaid,
    isBankable,
    bankabilitySummary: isBankable
      ? `Strong multi-year debt service sustainability. Average DSCR of ${averageDscr.toFixed(2)}x remains above the 1.25x benchmark across all ${years.length} years.`
      : `Tight debt service coverage. Minimum DSCR is ${resolvedMinDscr.toFixed(2)}x (below the 1.25x comfort benchmark). Consider lowering loan size or extending tenure.`,
    bankabilitySummaryTe: isBankable
      ? `బలమైన బహుళ-వార్షిక రుణ చెల్లింపు సామర్థ్యం. సగటు DSCR ${averageDscr.toFixed(2)}x గా ఉండి, బెంచ్‌మార్క్ 1.25x కంటే సురక్షితంగా ఉంది.`
      : `రుణ చెల్లింపు నిష్పత్తి (DSCR) కనిష్టంగా ${resolvedMinDscr.toFixed(2)}x గా నమోదైంది. రుణ భారాన్ని తగ్గించుకోవడం మంచిది.`,
  };
}

function recalculateScenario(
  s: ScenarioSimulationResult,
  params: {
    projectCost: number;
    marginCapital: number;
    loanAmount: number;
    interestRateAnnual: number;
    monthlyEmi: number;
  }
): ScenarioSimulationResult {
  const { projectCost, marginCapital, loanAmount, interestRateAnnual, monthlyEmi } =
    params;
  const quarterlyEmi = monthlyEmi * 3;
  const annualDebtService = monthlyEmi * 12;
  const netAnnualCashFlow = s.annualNetOperatingIncome - annualDebtService;
  const dscr =
    annualDebtService > 0
      ? Math.round((s.annualNetOperatingIncome / annualDebtService) * 100) / 100
      : 2.5;
  const isDscrHealthy = dscr >= 1.25;

  return {
    ...s,
    projectCost,
    marginCapital,
    loanAmount,
    interestRateAnnual,
    quarterlyEmi,
    annualDebtService,
    netAnnualCashFlow,
    dscr,
    isDscrHealthy,
  };
}

function recalculateScenarioAnalysis(
  base: ScenarioSuiteComparison,
  params: {
    projectCost: number;
    marginCapital: number;
    loanAmount: number;
    interestRateAnnual: number;
    monthlyEmi: number;
  }
): ScenarioSuiteComparison {
  return {
    ...base,
    base: recalculateScenario(base.base, params),
    conservative: recalculateScenario(base.conservative, params),
    optimistic: recalculateScenario(base.optimistic, params),
    ...(base.custom ? { custom: recalculateScenario(base.custom, params) } : {}),
  };
}

export function applyComparisonCardToPlan(
  basePlan: UnifiedBusinessPlan,
  option: ComparisonOptionInput,
  response?: ComparisonResponseInput | null
): SyncedBusinessPlan {
  const totalProjectCost = Math.round(option.startup_cost_paise / 100);
  const promoterMargin = Math.round(
    (option.own_money_used_paise ?? option.margin_used_paise) / 100
  );
  const promoterMarginPercent =
    totalProjectCost > 0
      ? Math.round((promoterMargin / totalProjectCost) * 100)
      : 0;
  const requestedLoanAmount = Math.round(option.loan_needed_paise / 100);

  const interestRateAnnual =
    typeof option.interest_rate_annual_percent === 'number' &&
    Number.isFinite(option.interest_rate_annual_percent)
      ? option.interest_rate_annual_percent
      : typeof response?.assumed_interest_rate_percent === 'number' &&
          Number.isFinite(response.assumed_interest_rate_percent)
        ? response.assumed_interest_rate_percent
        : basePlan.interestRateAnnual;

  const tenureMonths =
    typeof option.tenure_months === 'number' && option.tenure_months > 0
      ? Math.round(option.tenure_months)
      : typeof response?.assumed_tenure_months === 'number' &&
          response.assumed_tenure_months > 0
        ? Math.round(response.assumed_tenure_months)
        : Math.max(12, Math.round(basePlan.tenureYears * 12));

  const tenureYears = Math.round((tenureMonths / 12) * 100) / 100;
  const monthlyEmi = Math.round(option.monthly_emi_paise / 100);
  const quarterlyEmi = monthlyEmi * 3;
  const annualDebtService = monthlyEmi * 12;

  const totalMarginPaise =
    response?.margin_capital_paise ??
    Math.round((basePlan.userAvailableCapital ?? promoterMargin) * 100);
  const userAvailableCapital = Math.round(totalMarginPaise / 100);
  const marginShortfall = Math.max(
    0,
    totalProjectCost - promoterMargin - requestedLoanAmount
  );

  const moneyLeftPaise =
    option.money_left_after_starting_paise ??
    Math.max(
      0,
      totalMarginPaise - (option.own_money_used_paise ?? option.margin_used_paise)
    );
  const moneyLeftAfterStarting = Math.round(moneyLeftPaise / 100);

  const reservePaise =
    option.emergency_reserve_paise ?? response?.emergency_reserve_paise ?? 0;
  const emergencyReserveKept = Math.round(reservePaise / 100);
  const emergencyReserveAssumption = (
    option.reserve_assumption ??
    response?.reserve_assumption ??
    'Assumption: keep 25% of margin capital (min Rs. 25,000) as emergency reserve before investing.'
  ).replace(/₹/g, 'Rs. ');

  const originalSchemeName = (basePlan.selectedSchemeName || '').trim();
  const isAlreadyComparisonLabel =
    !originalSchemeName ||
    originalSchemeName.toLowerCase().startsWith('comparison estimate');
  const schemeToCheckSeparately = isAlreadyComparisonLabel
    ? undefined
    : `Scheme option to check separately: ${originalSchemeName} (eligibility, subsidy, margin, and interest rate must be verified separately with the bank; all figures in this plan use only the selected comparison card).`;

  const framingClause = response?.is_existing_business
    ? ` Framed as an addition or optional side-business (not a replacement for ${response.requested_option?.name || basePlan.category}).`
    : '';

  const executiveSummary =
    `Draft plan for ${option.name} in ${basePlan.location} using locked comparison card figures (assumption-based estimates, not guaranteed). ` +
    `Project Cost: ${formatRs(totalProjectCost)}; ` +
    `Own Money Used: ${formatRs(promoterMargin)} (${promoterMarginPercent}%); ` +
    `Loan Needed: ${formatRs(requestedLoanAmount)}; ` +
    `Rate: ${interestRateAnnual.toFixed(1)}% p.a.; ` +
    `Tenure: ${tenureYears} ${tenureYears === 1 ? 'year' : 'years'} (${tenureMonths} months); ` +
    `Monthly EMI: ${formatRs(monthlyEmi)}/mo; ` +
    `Yearly Repayment: ${formatRs(annualDebtService)}/yr; ` +
    `Money left after starting: ${formatRs(moneyLeftAfterStarting)}; ` +
    `Emergency reserve kept (assumption): ${formatRs(emergencyReserveKept)}.` +
    framingClause +
    (schemeToCheckSeparately ? ` ${schemeToCheckSeparately}` : '');

  const capitalAllocations = scaleCapitalAllocations(
    basePlan.capitalAllocations,
    totalProjectCost
  );

  const cashFlowForecast = recalculateCashFlowForecast(
    basePlan.cashFlowForecast || [],
    monthlyEmi,
    moneyLeftAfterStarting
  );

  const dscr = calculateDscrAnalysis(cashFlowForecast, monthlyEmi);
  // Ensure exact annualDebtService = monthlyEmi * 12 (never stale or fallback 1)
  const lockedDscr = {
    ...dscr,
    annualDebtService,
  };

  const multiYearProjections = basePlan.multiYearProjections
    ? recalculateMultiYearProjections(basePlan.multiYearProjections, {
        projectCost: totalProjectCost,
        marginCapital: promoterMargin,
        loanAmount: requestedLoanAmount,
        interestRateAnnual,
        tenureYears,
        tenureMonths,
        monthlyEmi,
        openingCashBalance: moneyLeftAfterStarting,
      })
    : undefined;

  const scenarioAnalysis = basePlan.scenarioAnalysis
    ? recalculateScenarioAnalysis(basePlan.scenarioAnalysis, {
        projectCost: totalProjectCost,
        marginCapital: promoterMargin,
        loanAmount: requestedLoanAmount,
        interestRateAnnual,
        monthlyEmi,
      })
    : undefined;

  const riskMitigations = [
    `Emergency reserve kept (assumption): ${formatRs(emergencyReserveKept)} (${emergencyReserveAssumption}). Money left after starting: ${formatRs(moneyLeftAfterStarting)}.`,
    ...(schemeToCheckSeparately ? [schemeToCheckSeparately] : []),
    ...(basePlan.riskMitigations || []),
  ];

  return {
    ...basePlan,
    selectedSchemeName: `Comparison Estimate (${option.name})`,
    selectedSchemeNameTe: `పోలిక అంచనా (${option.name})`,
    executiveSummary,
    executiveSummaryTe: undefined,
    totalProjectCost,
    promoterMargin,
    promoterMarginPercent,
    userAvailableCapital,
    marginShortfall,
    requestedLoanAmount,
    interestRateAnnual,
    subsidyPercent: null,
    subsidyAmount: null,
    tenureYears,
    moratoriumMonths: 0,
    monthlyEmi,
    quarterlyEmi,
    annualDebtService,
    capitalAllocations,
    cashFlowForecast,
    dscr: lockedDscr,
    multiYearProjections,
    scenarioAnalysis,
    riskMitigations,
    moneyLeftAfterStarting,
    emergencyReserveKept,
    emergencyReserveAssumption,
    ...(schemeToCheckSeparately ? { schemeToCheckSeparately } : {}),
  };
}
