import { formatDisplayDateToIso } from '@/lib/utils/date';

export type RiskType =
  | 'active_loan_multiple'
  | 'negative_cash_flow'
  | 'downward_profit_trend';

export type RiskSeverity = 'warning' | 'alert';

export interface DetectedRisk {
  riskType: RiskType;
  severity: RiskSeverity;
  title: string;
  titleTe: string;
  reason: string;
  reasonTe: string;
  ruleCode: string;
  metrics: {
    totalIncome?: number;
    totalExpenses?: number;
    netCashFlow?: number;
    previousNetCashFlow?: number;
    hasActiveLoan?: boolean;
    simulatingSecondLoan?: boolean;
    previousNet?: number;
    currentNet?: number;
    dropPercentage?: number;
    deficit?: number;
    [key: string]: any;
  };
}

export interface RiskEvaluationInput {
  hasActiveLoan: boolean;
  simulatingSecondLoan: boolean;
  totalIncome: number;
  totalExpenses: number;
  netCashFlow: number;
  currentPeriodNetCashFlow?: number;
  previousNetCashFlow?: number;
}

export interface PeriodCashFlowSummary {
  currentPeriodNetCashFlow: number;
  previousNetCashFlow?: number;
  currentPeriodIncome: number;
  currentPeriodExpenses: number;
  previousPeriodIncome: number;
  previousPeriodExpenses: number;
  hasPreviousHistory: boolean;
}

export interface RiskHandoffNumber {
  label: string;
  labelTe: string;
  value: string;
}

export interface RiskHandoffPayload {
  id: string;
  triggeredAt: number;
  risks: DetectedRisk[];
  primaryRisk: DetectedRisk;
  title: string;
  titleTe: string;
  cause: string;
  causeTe: string;
  numbers: RiskHandoffNumber[];
  recommendedAction: string;
  recommendedActionTe: string;
  triggerEntry?: {
    amount: number;
    type: 'income' | 'expense';
    category: string;
    note: string;
    date: string;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveEntryTimestampMs(entry: { timestamp?: number; date?: string }): number {
  if (typeof entry.timestamp === 'number' && !isNaN(entry.timestamp) && entry.timestamp > 0) {
    return entry.timestamp;
  }
  if (typeof entry.date === 'string' && entry.date.trim()) {
    const parsed = new Date(formatDisplayDateToIso(entry.date)).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

/**
 * Computes current 30-day (days 0–30 ago) and previous 30-day (days 31–60 ago)
 * net cash flows from logbook entries. Returns `previousNetCashFlow: undefined`
 * when there are no entries in the previous 30-day window so RULE_3 does not fire
 * without historical data.
 */
export function computePeriodCashFlows(
  entries: Array<{ amount: number; type: 'income' | 'expense'; timestamp?: number; date?: string }>,
  nowMs: number = Date.now()
): PeriodCashFlowSummary {
  const thirtyDaysAgoMs = nowMs - 30 * DAY_MS;
  const sixtyDaysAgoMs = nowMs - 60 * DAY_MS;
  const upperBoundMs = nowMs + DAY_MS;

  let currentPeriodIncome = 0;
  let currentPeriodExpenses = 0;
  let previousPeriodIncome = 0;
  let previousPeriodExpenses = 0;
  let previousCount = 0;

  for (const entry of entries) {
    const ts = resolveEntryTimestampMs(entry);
    if (ts <= 0) continue;

    if (ts >= thirtyDaysAgoMs && ts <= upperBoundMs) {
      if (entry.type === 'income') currentPeriodIncome += entry.amount;
      if (entry.type === 'expense') currentPeriodExpenses += entry.amount;
    } else if (ts >= sixtyDaysAgoMs && ts < thirtyDaysAgoMs) {
      previousCount += 1;
      if (entry.type === 'income') previousPeriodIncome += entry.amount;
      if (entry.type === 'expense') previousPeriodExpenses += entry.amount;
    }
  }

  return {
    currentPeriodNetCashFlow: currentPeriodIncome - currentPeriodExpenses,
    previousNetCashFlow: previousCount > 0 ? previousPeriodIncome - previousPeriodExpenses : undefined,
    currentPeriodIncome,
    currentPeriodExpenses,
    previousPeriodIncome,
    previousPeriodExpenses,
    hasPreviousHistory: previousCount > 0,
  };
}

/**
 * Deterministic Risk Engine.
 * Evaluates three strict financial invariant rules:
 * Rule 1: User has an active loan AND requests/simulates a second loan.
 * Rule 2: Net cash flow is negative (Expenses > Income).
 * Rule 3: Net cash flow is trending downward (Current net cash flow < Previous net cash flow).
 */
export function evaluateFinancialRisks(input: RiskEvaluationInput): DetectedRisk[] {
  const risks: DetectedRisk[] = [];

  // Rule 1: Active loan + second loan simulation
  if (input.hasActiveLoan && input.simulatingSecondLoan) {
    risks.push({
      riskType: 'active_loan_multiple',
      severity: 'alert',
      ruleCode: 'RULE_1',
      title: 'Active Loan & Over-Leverage Risk',
      titleTe: 'ఇప్పటికే రుణం ఉన్నందున అధిక అప్పుల రిస్క్',
      reason:
        'You have an existing active loan while simulating a new loan. Servicing dual debt obligations may severely constrain working capital.',
      reasonTe:
        'మీకు ఇప్పటికే ఒక క్రియాశీల రుణం ఉంది. రెండవ రుణం తీసుకోవడం వల్ల నెలవారీ వాయిదాలు పెరిగి వ్యాపార నిర్వహణకు ఇబ్బంది కలుగుతుంది.',
      metrics: {
        hasActiveLoan: true,
        simulatingSecondLoan: true,
      },
    });
  }

  // Rule 2: Net cash flow is negative
  if (input.netCashFlow < 0 || (input.totalIncome > 0 && input.totalExpenses > input.totalIncome)) {
    risks.push({
      riskType: 'negative_cash_flow',
      severity: 'alert',
      ruleCode: 'RULE_2',
      title: 'Negative Cash Flow Alert',
      titleTe: 'ప్రతికూల నగదు ప్రవాహం',
      reason: `Recorded operating expenses (₹${Math.abs(input.totalExpenses).toLocaleString('en-IN')}) exceed total revenue (₹${Math.abs(input.totalIncome).toLocaleString('en-IN')}) resulting in a deficit of ₹${Math.abs(input.netCashFlow).toLocaleString('en-IN')}.`,
      reasonTe: `మీ వ్యాపార ఆదాయం కంటే ఖర్చులు ఎక్కువగా ఉన్నాయి. నికర లోటు ₹${Math.abs(input.netCashFlow).toLocaleString('en-IN')} గా నమోదైంది.`,
      metrics: {
        totalIncome: input.totalIncome,
        totalExpenses: input.totalExpenses,
        netCashFlow: input.netCashFlow,
      },
    });
  }

  // Rule 3: Downward Net Cash Flow Trend (>30% drop from prior cycle)
  const currentNet =
    typeof input.currentPeriodNetCashFlow === 'number'
      ? input.currentPeriodNetCashFlow
      : input.netCashFlow;

  if (
    typeof input.previousNetCashFlow === 'number' &&
    input.previousNetCashFlow > 0 &&
    currentNet < input.previousNetCashFlow * 0.70
  ) {
    const dropPct = Math.round(
      ((input.previousNetCashFlow - currentNet) / input.previousNetCashFlow) * 100
    );
    risks.push({
      riskType: 'downward_profit_trend',
      severity: 'warning',
      ruleCode: 'RULE_3',
      title: 'Downward Cash Flow Trend',
      titleTe: 'నగదు ప్రవాహం క్షీణత (Rule 3)',
      reason: `Net monthly cash flow dropped by ${dropPct}% compared to prior interval (from ₹${input.previousNetCashFlow.toLocaleString('en-IN')} to ₹${currentNet.toLocaleString('en-IN')}).`,
      reasonTe: `గత నెలతో పోలిస్తే నికర నగదు ప్రవాహం ${dropPct}% తగ్గింది (₹${input.previousNetCashFlow.toLocaleString('en-IN')} నుండి ₹${currentNet.toLocaleString('en-IN')} కు).`,
      metrics: {
        previousNet: input.previousNetCashFlow,
        currentNet,
        dropPercentage: dropPct,
      },
    });
  }

  return risks;
}

/**
 * Builds a deterministic, rule-based Finance Advisor handoff payload
 * containing the cause, key numbers, and recommended action with zero AI calls.
 */
export function buildRiskAdvisorHandoff(
  risks: DetectedRisk[],
  triggerEntry?: {
    amount: number;
    type: 'income' | 'expense';
    category: string;
    note: string;
    date: string;
  },
  stats?: {
    currentPeriodNetCashFlow: number;
    previousNetCashFlow?: number;
    totalIncome: number;
    totalExpenses: number;
    netCashFlow: number;
  }
): RiskHandoffPayload {
  const primaryRisk =
    risks.find((r) => r.ruleCode === 'RULE_2') ||
    risks.find((r) => r.ruleCode === 'RULE_3') ||
    risks[0];

  const entryPrefix = triggerEntry
    ? `Triggered by ${triggerEntry.type} of ₹${triggerEntry.amount.toLocaleString('en-IN')} (${triggerEntry.category}${triggerEntry.note ? ` — ${triggerEntry.note}` : ''}). `
    : '';
  const entryPrefixTe = triggerEntry
    ? `₹${triggerEntry.amount.toLocaleString('en-IN')} (${triggerEntry.category}) నమోదు చేసిన తర్వాత గుర్తించబడింది. `
    : '';

  const numbers: RiskHandoffNumber[] = [];
  if (triggerEntry) {
    numbers.push({
      label: triggerEntry.type === 'expense' ? 'New Expense' : 'New Entry',
      labelTe: triggerEntry.type === 'expense' ? 'కొత్త ఖర్చు' : 'కొత్త నమోదు',
      value: `₹${triggerEntry.amount.toLocaleString('en-IN')}`,
    });
  }

  let recommendedAction = '';
  let recommendedActionTe = '';

  if (primaryRisk.ruleCode === 'RULE_3') {
    const prevNet = primaryRisk.metrics.previousNet ?? stats?.previousNetCashFlow ?? 0;
    const currNet = primaryRisk.metrics.currentNet ?? stats?.currentPeriodNetCashFlow ?? 0;
    const dropPct = primaryRisk.metrics.dropPercentage ?? 0;
    const safeThreshold = Math.round(prevNet * 0.7);

    numbers.push(
      {
        label: 'Previous 30d Net',
        labelTe: 'గత 30 రోజుల నికర',
        value: `₹${prevNet.toLocaleString('en-IN')}`,
      },
      {
        label: 'Current 30d Net',
        labelTe: 'ప్రస్తుత 30 రోజుల నికర',
        value: `₹${currNet.toLocaleString('en-IN')}`,
      },
      {
        label: 'Cash Flow Drop',
        labelTe: 'నగదు తగ్గుదల',
        value: `${dropPct}% (>30% limit)`,
      }
    );

    recommendedAction = `Pause non-essential outlays for the next 2–3 weeks and collect overdue customer credit (Khata) to bring 30-day net cash flow back above ₹${safeThreshold.toLocaleString('en-IN')}. Review your Working Capital vs. Capex split before committing to new loan EMIs.`;
    recommendedActionTe = `తదుపరి 2–3 వారాల పాటు అనవసర ఖర్చులను నిలిపివేయండి మరియు మీ 30 రోజుల నికర నగదు ప్రవాహాన్ని ₹${safeThreshold.toLocaleString('en-IN')} కంటే ఎక్కువకు పెంచడానికి పెండింగ్ ఖాతా బకాయిలను వసూలు చేయండి.`;
  } else if (primaryRisk.ruleCode === 'RULE_2') {
    const inc = primaryRisk.metrics.totalIncome ?? stats?.totalIncome ?? 0;
    const exp = primaryRisk.metrics.totalExpenses ?? stats?.totalExpenses ?? 0;
    const net = primaryRisk.metrics.netCashFlow ?? stats?.netCashFlow ?? 0;
    const deficit = Math.abs(net);

    numbers.push(
      {
        label: 'Total Income',
        labelTe: 'మొత్తం ఆదాయం',
        value: `₹${inc.toLocaleString('en-IN')}`,
      },
      {
        label: 'Total Expenses',
        labelTe: 'మొత్తం ఖర్చులు',
        value: `₹${exp.toLocaleString('en-IN')}`,
      },
      {
        label: 'Cash Deficit',
        labelTe: 'నగదు లోటు',
        value: `-₹${deficit.toLocaleString('en-IN')}`,
      }
    );

    recommendedAction = `Freeze discretionary capital expenditure immediately, recover pending customer receivables to cover the ₹${deficit.toLocaleString('en-IN')} deficit, and prioritize a working-capital buffer or seasonal moratorium before taking on any debt.`;
    recommendedActionTe = `కొత్త స్థిర ఆస్తుల కొనుగోళ్లను తక్షణమే నిలిపివేయండి, ₹${deficit.toLocaleString('en-IN')} లోటును పూడ్చడానికి కస్టమర్ బకాయిలను వసూలు చేయండి మరియు కొత్త రుణం తీసుకునే ముందు వర్కింగ్ క్యాపిటల్ రక్షణను నిర్ధారించండి.`;
  } else {
    const net = stats?.netCashFlow ?? 0;
    numbers.push(
      {
        label: 'Active Loan',
        labelTe: 'ప్రస్తుత రుణం',
        value: 'Yes',
      },
      {
        label: '2nd Loan Status',
        labelTe: 'రెండవ రుణం',
        value: 'Simulating',
      },
      {
        label: 'Net Cash Flow',
        labelTe: 'నికర నగదు',
        value: `₹${net.toLocaleString('en-IN')}`,
      }
    );

    recommendedAction =
      'Avoid taking a second loan while servicing an active credit line. Focus on repaying existing obligations or extending tenure/moratorium to protect your Debt Service Coverage Ratio (DSCR).';
    recommendedActionTe =
      'ఇప్పటికే ఒక రుణం నడుస్తున్నందున రెండవ రుణం తీసుకోవద్దు. మీ DSCR ను కాపాడుకోవడానికి ముందుగా ప్రస్తుత రుణాన్ని తగ్గించడంపై దృష్టి పెట్టండి.';
  }

  return {
    id: `risk-handoff-${Date.now()}`,
    triggeredAt: Date.now(),
    risks,
    primaryRisk,
    title: primaryRisk.title,
    titleTe: primaryRisk.titleTe,
    cause: `${entryPrefix}${primaryRisk.reason}`,
    causeTe: `${entryPrefixTe}${primaryRisk.reasonTe}`,
    numbers,
    recommendedAction,
    recommendedActionTe,
    triggerEntry,
  };
}
