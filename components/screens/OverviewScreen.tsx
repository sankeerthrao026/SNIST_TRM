'use client';

import React, { useMemo, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { formatINR } from '@/lib/utils/currency';
import { calculateFinancialHealthScore } from '@/lib/finance/engine';
import { computeOverviewTimeframeSummary, OverviewTimeframe, parseEntryTimestamp } from '@/lib/finance/metrics';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { TrivedaDecisionCard } from '@/components/triveda/TrivedaDecisionCard';
import { useIsMobileView } from '@/components/mobile/PhonePreviewFrame';
import { VoiceFirstMobileHome } from '@/components/mobile/VoiceFirstMobileHome';
import {
  ArrowUpRight,
  ArrowDownRight,
  ChevronRight,
  TrendingUp,
  FileText,
  AlertTriangle,
  ShieldCheck,
  Calendar,
  Layers,
  CheckCircle2,
  ExternalLink,
  MapPin,
  Briefcase,
  BadgePercent,
  Wallet,
  Building2,
  Sliders,
  DollarSign,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';

const DAY_MS = 86400000;

function startOfDayPreserving(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function OverviewScreen({ setActive }: { setActive: (value: string) => void }) {
  const {
    profile,
    finance,
    activeScheme,
    userAvailableCapital,
    requiredMargin,
    marginShortfall,
    healthScore,
    detectedRisks,
    entries,
    language,
    dictionary,
    theme,
  } = useApp();

  const { user, isDemo } = useAuth();
  const isMobileView = useIsMobileView();
  const isTe = language === 'te';
  const isHi = language === 'hi';
  const tr = (en: string, te: string, hi: string) => (isTe ? te : isHi ? hi : en);
  const [timeframe, setTimeframe] = useState<OverviewTimeframe>('30d');

  const timeframeSummary = useMemo(
    () => computeOverviewTimeframeSummary(entries, timeframe),
    [entries, timeframe]
  );

  const timeframeLabel = timeframe === '7d'
    ? tr('Last 7 Days', 'గత 7 రోజులు', 'पिछले 7 दिन')
    : timeframe === '30d'
    ? tr('Last 30 Days', 'గత 30 రోజులు', 'पिछले 30 दिन')
    : tr('Last 3 Months', 'గత 3 నెలలు', 'पिछले 3 महीने');

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return tr('Good morning', 'శుభోదయం', 'सुप्रभात');
    if (hour < 17) return tr('Good afternoon', 'శుభ మధ్యాహ్నం', 'नमस्कार');
    return tr('Good evening', 'శుభ సాయంత్రం', 'शुभ संध्या');
  };

  const displayName = profile.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur');

  // Real chart data bucketed from logged entries
  const chartDatasets = useMemo(() => {
    const today = startOfDayPreserving(Date.now());
    const empty = () => ({ Income: 0, Expense: 0, Net: 0 });

    const dayBuckets = Array.from({ length: 7 }, (_, i) => ({
      period: new Date(today - (6 - i) * DAY_MS).toLocaleDateString(isTe ? 'te-IN' : isHi ? 'hi-IN' : 'en-US', { weekday: 'short' }),
      start: today - (6 - i) * DAY_MS,
    }));

    const weekBuckets = Array.from({ length: 4 }, (_, i) => ({
      period: tr(`Week ${i + 1}`, `వారం ${i + 1}`, `सप्ताह ${i + 1}`),
      start: today - (3 - i) * 7 * DAY_MS - 6 * DAY_MS,
    }));

    const monthBuckets = Array.from({ length: 3 }, (_, i) => {
      const d = new Date(today);
      const monthStart = new Date(d.getFullYear(), d.getMonth() - (2 - i), 1).getTime();
      return {
        period: new Date(monthStart).toLocaleDateString(isTe ? 'te-IN' : isHi ? 'hi-IN' : 'en-US', { month: 'short' }),
        start: monthStart,
      };
    });

    const datasets = {
      '7d': dayBuckets.map((b) => ({ period: b.period, ...empty() })),
      '30d': weekBuckets.map((b) => ({ period: b.period, ...empty() })),
      '3m': monthBuckets.map((b) => ({ period: b.period, ...empty() })),
    };

    const nowMs = Date.now();
    const thirtyDaysAgoMs = nowMs - 30 * DAY_MS;
    const upperBoundMs = nowMs + DAY_MS;

    for (const e of entries) {
      const ts = parseEntryTimestamp(e);
      const dayStart = startOfDayPreserving(ts);
      const dayOffset = (today - dayStart) / DAY_MS;
      if (dayOffset >= 0 && dayOffset < 7) {
        const b = datasets['7d'][6 - Math.floor(dayOffset)];
        if (e.type === 'income') b.Income += e.amount;
        else b.Expense += e.amount;
      }
      if (ts >= thirtyDaysAgoMs && ts <= upperBoundMs) {
        const elapsedRatio = Math.max(0, Math.min(0.9999, (ts - thirtyDaysAgoMs) / (30 * DAY_MS)));
        const weekIdx = Math.min(3, Math.floor(elapsedRatio * 4));
        const b = datasets['30d'][weekIdx];
        if (e.type === 'income') b.Income += e.amount;
        else b.Expense += e.amount;
      }
      const d = new Date(dayStart);
      const now = new Date(today);
      const monthIdx = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
      if (monthIdx >= 0 && monthIdx < 3) {
        const b = datasets['3m'][2 - monthIdx];
        if (e.type === 'income') b.Income += e.amount;
        else b.Expense += e.amount;
      }
    }

    for (const arr of Object.values(datasets)) {
      for (const p of arr) p.Net = p.Income - p.Expense;
    }

    return datasets;
  }, [entries, isTe, isHi]);

  // Real health-score delta
  const healthDelta = useMemo(() => {
    if (entries.length < 2) return null;
    const sorted = [...entries].sort((a, b) => a.timestamp - b.timestamp);
    if (sorted[sorted.length - 1].timestamp === sorted[0].timestamp) return null;
    const mid = Math.floor(sorted.length / 2);
    const scoreHalf = (group: typeof sorted) => {
      let income = 0;
      let expense = 0;
      for (const e of group) {
        if (e.type === 'income') income += e.amount;
        else expense += e.amount;
      }
      return calculateFinancialHealthScore({
        totalIncome: income,
        totalExpenses: expense,
        entryCount: group.length,
        hasDownwardTrend: income - expense < 15000 && income > 0,
      }).score;
    };
    return scoreHalf(sorted.slice(mid)) - scoreHalf(sorted.slice(0, mid));
  }, [entries]);

  const activeChartData = chartDatasets[timeframe];

  if (isMobileView) {
    return <VoiceFirstMobileHome setActive={setActive} />;
  }

  return (
    <div className="flex flex-col gap-6">
      {/* ========================================================================= */}
      {/* 1. HERO / WELCOME BANNER (Modern Dark Fintech Card)                       */}
      {/* ========================================================================= */}
      <section className="hero-dark-card rounded-3xl p-6 sm:p-8 text-white relative overflow-hidden transition-all duration-300">
        <div className="absolute top-0 right-0 w-96 h-96 bg-primary/20 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20" />
        <div className="absolute bottom-0 right-1/4 w-64 h-64 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md text-[11px] font-semibold tracking-wide text-white border border-white/15">
                <MapPin className="size-3 text-amber-400" />
                {profile.location || 'Warangal, Telangana'}
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 backdrop-blur-md text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
                <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {profile.category || 'Dairy Farming'}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold font-sora tracking-tight text-white">
              {getGreeting()}, {displayName}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {tr(
                'Here is your current enterprise financial position, credit-readiness status, and actionable business outlook.',
                'మీ గ్రామీణ వ్యాపార ఆర్థిక స్థితి, రుణ అర్హత మరియు AI ఆధారిత వ్యాపార మార్గదర్శకత్వ సమాచారం.',
                'यहाँ आपकी वर्तमान व्यापार वित्तीय स्थिति, ऋण तैयारी और उपयोगी व्यापार मार्गदर्शन है।'
              )}
            </p>
          </div>

          {/* Quick Context Summary Badges */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-white/5 backdrop-blur-md p-4 rounded-2xl border border-white/10 shrink-0">
            <div className="space-y-0.5">
              <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                {tr(
                  `Required Margin (${finance.marginPercentage}%)`,
                  `అవసరమైన మార్జిన్ (${finance.marginPercentage}%)`,
                  `आवश्यक मार्जिन (${finance.marginPercentage}%)`
                )}
              </p>
              <p className="text-sm font-bold font-sora text-white">
                {formatINR(requiredMargin)}
              </p>
              {marginShortfall > 0 && (
                <p className="text-[10px] font-semibold text-amber-300">
                  {tr(
                    `Shortfall: ${formatINR(marginShortfall)} (Have ${formatINR(userAvailableCapital)})`,
                    `లోటు: ${formatINR(marginShortfall)} (మీ వద్ద ${formatINR(userAvailableCapital)})`,
                    `कमी: ${formatINR(marginShortfall)} (उपलब्ध ${formatINR(userAvailableCapital)})`
                  )}
                </p>
              )}
            </div>
            <div className="space-y-0.5">
              <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                {tr('Estimated Loan', 'రుణ అర్హత', 'अनुमानित ऋण')}
              </p>
              <p className="text-sm font-bold font-sora text-emerald-300">
                {formatINR(finance.loanAmount)}
              </p>
              <p className="text-[10px] text-slate-300 truncate max-w-40">
                {isTe ? activeScheme.schemeNameTe : activeScheme.schemeName}
              </p>
            </div>
            <div className="space-y-0.5 col-span-2 sm:col-span-1">
              <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                {tr('Readiness Score', 'క్రెడిట్ హెల్త్', 'तैयारी स्कोर')}
              </p>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold font-sora text-amber-300">
                  {healthScore.score}/100
                </span>
                <span className="text-[10px] font-semibold text-slate-300">
                  ({healthScore.status.split(' ')[0]})
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 1B. TRIVEDA CASH-SAFETY CHECK (Compact Deterministic Gate)                */}
      {/* ========================================================================= */}
      <TrivedaDecisionCard compact />

      {/* ========================================================================= */}
      {/* 2. CASH FLOW TRAJECTORY (Full-Width Fintech Line/Area Chart)              */}
      {/* ========================================================================= */}
      <section className="stagger-1 rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-6 shadow-xs flex flex-col justify-between hover-lift transition-all">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold font-sora text-base text-foreground">
                {tr('Cash Flow Trajectory', 'నగదు ప్రవాహ విశ్లేషణ', 'नकदी प्रवाह विश्लेषण')}
              </h2>
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                {tr('Interactive', 'ఇంటరాక్టివ్', 'इंटरैक्टिव')}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr(
                'Historical inflow, operational expenses, and net surplus',
                'ఆదాయం, ఖర్చులు మరియు నికర నగదు ప్రవాహం',
                'आय, परिचालन व्यय और शुद्ध अधिशेष'
              )}
            </p>
          </div>

          {/* Timeframe Switcher */}
          <div className="flex items-center rounded-xl border bg-muted/40 p-0.5 text-xs font-semibold self-start sm:self-auto">
            <button
              onClick={() => setTimeframe('7d')}
              className={`rounded-lg px-2.5 py-1 transition-all duration-150 cursor-pointer ${
                timeframe === '7d' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tr('7 Days', '7 రోజులు', '7 दिन')}
            </button>
            <button
              onClick={() => setTimeframe('30d')}
              className={`rounded-lg px-2.5 py-1 transition-all duration-150 cursor-pointer ${
                timeframe === '30d' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tr('30 Days', '30 రోజులు', '30 दिन')}
            </button>
            <button
              onClick={() => setTimeframe('3m')}
              className={`rounded-lg px-2.5 py-1 transition-all duration-150 cursor-pointer ${
                timeframe === '3m' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tr('3 Months', '3 నెలలు', '3 महीने')}
            </button>
          </div>
        </div>

        {/* Recharts Area / Line Chart */}
        <div className="mt-6 h-64 sm:h-72 w-full relative isolate [&_.recharts-surface]:overflow-hidden">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={activeChartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="incomeArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={theme === 'dark' ? '#34D399' : '#10B981'} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={theme === 'dark' ? '#34D399' : '#10B981'} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="expenseArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={theme === 'dark' ? '#FBBF24' : '#F59E0B'} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={theme === 'dark' ? '#FBBF24' : '#F59E0B'} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke={theme === 'dark' ? 'rgba(255,255,255,0.08)' : '#E2E8F0'}
              />
              <XAxis
                dataKey="period"
                tick={{ fontSize: 11, fill: theme === 'dark' ? '#94A3B8' : '#64748B' }}
                stroke={theme === 'dark' ? 'rgba(255,255,255,0.1)' : '#CBD5E1'}
              />
              <YAxis
                tick={{ fontSize: 10, fill: theme === 'dark' ? '#94A3B8' : '#64748B' }}
                stroke={theme === 'dark' ? 'rgba(255,255,255,0.1)' : '#CBD5E1'}
                tickFormatter={(v) => `₹${v / 1000}k`}
              />
              <Tooltip
                cursor={{
                  stroke: theme === 'dark' ? '#64748B' : '#94A3B8',
                  strokeWidth: 1.5,
                  strokeDasharray: '4 4',
                }}
                formatter={(val: any, name: any) => [formatINR(Number(val)), name]}
                contentStyle={{
                  borderRadius: '12px',
                  border: theme === 'dark' ? '1px solid rgba(255,255,255,0.15)' : '1px solid #CBD5E1',
                  backgroundColor: theme === 'dark' ? '#1E293B' : '#FFFFFF',
                  color: theme === 'dark' ? '#F8FAFC' : '#0F172A',
                  fontSize: '12px',
                  boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                }}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
              <Area
                type="monotone"
                dataKey="Income"
                name={tr('Income', 'ఆదాయం', 'आय')}
                stroke={theme === 'dark' ? '#34D399' : '#10B981'}
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#incomeArea)"
                activeDot={{
                  r: 6,
                  fill: theme === 'dark' ? '#34D399' : '#10B981',
                  stroke: theme === 'dark' ? '#FFFFFF' : '#0F172A',
                  strokeWidth: 2.5,
                }}
              />
              <Area
                type="monotone"
                dataKey="Expense"
                name={tr('Expense', 'ఖర్చులు', 'खर्च')}
                stroke={theme === 'dark' ? '#FBBF24' : '#F59E0B'}
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#expenseArea)"
                activeDot={{
                  r: 6,
                  fill: theme === 'dark' ? '#FBBF24' : '#F59E0B',
                  stroke: theme === 'dark' ? '#FFFFFF' : '#0F172A',
                  strokeWidth: 2.5,
                }}
              />
              <Line
                type="monotone"
                dataKey="Net"
                name={tr('Net Surplus', 'నికర మిగులు', 'शुद्ध अधिशेष')}
                stroke={theme === 'dark' ? '#60A5FA' : '#3B82F6'}
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={false}
                activeDot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <span>{tr('Net Margin', 'నికర లాభం', 'शुद्ध मार्जिन')}: <strong className="text-foreground">{timeframeSummary.marginPct}%</strong></span>
            <span>{tr('Transactions', 'లావాదేవీలు', 'लेन-देन')} ({timeframeLabel}): <strong className="text-foreground">{timeframeSummary.transactionCount}</strong></span>
          </div>
          <button
            onClick={() => setActive('Cash Flow')}
            className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer transition-transform active:scale-[0.98]"
          >
            <span>{tr('Detailed Cash Flow', 'వివరణాత్మక నగదు ప్రవాహం', 'विस्तृत नकदी प्रवाह')}</span>
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. KEY FINANCIAL METRIC CARDS (Inflow, Outflow, Surplus, Loan)            */}
      {/* ========================================================================= */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: TOTAL INFLOW */}
        <div className="stagger-2 hover-lift rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-5 shadow-xs flex flex-col justify-between transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {tr('TOTAL INFLOW', 'మొత్తం రాబడి', 'कुल आय')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
              <ArrowUpRight className="size-3" />
              {timeframeSummary.incomeCount} {tr('inflows', 'ఎంట్రీలు', 'प्रविष्टियाँ')}
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold font-sora tracking-tight text-foreground">
              <AnimatedNumber value={timeframeSummary.totalIncome} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {timeframeSummary.transactionCount > 0
                ? `${timeframeLabel} • ${tr('Recorded enterprise income', 'ధృవీకరించబడిన రాబడి', 'दर्ज की गई आय')}`
                : `${timeframeLabel} • ${tr('No entries in this window', 'ఎంట్రీలు నమోదు కాలేదు', 'इस अवधि में कोई एंट्री नहीं')}`}
            </p>
          </div>
        </div>

        {/* Card 2: TOTAL OUTFLOW */}
        <div className="stagger-3 hover-lift rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-5 shadow-xs flex flex-col justify-between transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {tr('TOTAL OUTFLOW', 'మొత్తం ఖర్చులు', 'कुल खर्च')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-400">
              <ArrowDownRight className="size-3" />
              {timeframeSummary.expenseCount} {tr('outflows', 'ఖర్చులు', 'खर्च')}
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold font-sora tracking-tight text-foreground">
              <AnimatedNumber value={timeframeSummary.totalExpenses} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {timeframeSummary.transactionCount > 0
                ? `${timeframeLabel} • ${tr('Operational & input overhead', 'నిర్వహణ ఖర్చులు', 'संचालन खर्च')}`
                : `${timeframeLabel} • ${tr('No recorded expenses', 'ఖర్చుల రికార్డులు లేవు', 'कोई खर्च दर्ज नहीं')}`}
            </p>
          </div>
        </div>

        {/* Card 3: NET CASH SURPLUS */}
        <div className="stagger-4 hover-lift rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-5 shadow-xs flex flex-col justify-between transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {tr('NET CASH SURPLUS', 'నికర మిగులు', 'शुद्ध अधिशेष')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
              {timeframeSummary.marginPct}% {tr('Margin', 'మార్జిన్', 'मार्जिन')}
            </span>
          </div>
          <div className="mt-3">
            <p className={`text-2xl font-bold font-sora tracking-tight ${timeframeSummary.netCashFlow >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`}>
              <AnimatedNumber value={timeframeSummary.netCashFlow} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {timeframeSummary.transactionCount > 0
                ? `${timeframeLabel} • ${tr('Debt servicing cash cushion', 'రుణ చెల్లింపు సామర్థ్యం', 'ऋण भुगतान क्षमता')}`
                : `${timeframeLabel} • ${tr('Awaiting logbook entries', 'లాగ్‌బుక్‌లో రికార్డు చేయండి', 'लॉगबुक प्रविष्टि की प्रतीक्षा')}`}
            </p>
          </div>
        </div>

        {/* Card 4: LOAN REQUIREMENT */}
        <div className="stagger-5 hover-lift rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-5 shadow-xs flex flex-col justify-between transition-all">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {tr('LOAN REQUIREMENT', 'రుణ అవసరం', 'ऋण आवश्यकता')}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
              {finance.loanPercentage}% {tr('Credit', 'రుణం', 'ऋण')}
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold font-sora tracking-tight text-foreground">
              <AnimatedNumber value={finance.loanAmount} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground truncate">
              {isTe ? finance.scheme.nameTe : finance.scheme.name}
            </p>
            {marginShortfall > 0 && (
              <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                {tr(
                  `Margin shortfall: ${formatINR(marginShortfall)}`,
                  `మార్జిన్ లోటు: ${formatINR(marginShortfall)}`,
                  `मार्जिन कमी: ${formatINR(marginShortfall)}`
                )}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. CREDIT READINESS & RECENT LOGBOOK ENTRIES (Side-by-Side Dual Grid)     */}
      {/* ========================================================================= */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Credit-Readiness Score Card (lg:col-span-5) */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-6 shadow-xs flex flex-col justify-between hover-lift transition-all">
          <div>
            <div className="flex items-center justify-between pb-3 border-b">
              <div>
                <h2 className="font-semibold font-sora text-base text-foreground">
                  {tr('Readiness Score', 'క్రెడిట్ సంసిద్ధత స్కోరు', 'ऋण तैयारी स्कोर')}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tr('Transparent deterministic scoring', 'పారదర్శక 3-పారామితుల స్కోరు', 'पारदर्शी 3-बिंदु स्कोरिंग')}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 shadow-2xs">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {isTe ? healthScore.statusTe : healthScore.status}
              </span>
            </div>

            {/* Circular Gauge + Score Details */}
            <div className="my-5 flex items-center gap-5 bg-muted/30 rounded-2xl p-4 transition-colors">
              <div className="relative size-24 shrink-0 flex items-center justify-center">
                <svg className="size-full -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    className="stroke-muted"
                    strokeWidth="8"
                    fill="transparent"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    className="stroke-emerald-600 dark:stroke-emerald-400 transition-all duration-1000 ease-out"
                    strokeWidth="8"
                    fill="transparent"
                    strokeDasharray={2 * Math.PI * 40}
                    strokeDashoffset={2 * Math.PI * 40 * (1 - Math.min(100, Math.max(0, healthScore.score)) / 100)}
                    strokeLinecap="round"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xl font-extrabold font-sora text-foreground">
                    {healthScore.score}
                  </span>
                  <span className="text-[9px] font-semibold text-muted-foreground uppercase">
                    / 100
                  </span>
                </div>
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {isTe ? 'రుణ సంసిద్ధత' : 'Credit Readiness'}
                </p>
                <p className="text-sm font-semibold text-foreground mt-0.5">
                  {isTe ? healthScore.statusTe : healthScore.status}
                </p>
                <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2">
                  {isTe ? healthScore.summaryTe : healthScore.summary}
                </p>
              </div>
            </div>

            {/* 3 Progress Bars */}
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-muted-foreground">{tr('Logging Consistency', 'లాగ్‌బుక్ స్థిరత్వం', 'लॉगबुक नियमितता')}</span>
                  <span className="font-semibold text-foreground">{healthScore.loggingScore}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div className="h-full rounded-full bg-primary transition-all duration-700 ease-out" style={{ width: `${healthScore.loggingScore}%` }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-muted-foreground">{tr('Profit Trend', 'లాభాల సరళి', 'लाभ का रुझान')}</span>
                  <span className="font-semibold text-foreground">{healthScore.profitTrendScore}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div className="h-full rounded-full bg-emerald-600 transition-all duration-700 ease-out" style={{ width: `${healthScore.profitTrendScore}%` }} />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium text-muted-foreground">{tr('Expense Control', 'వ్యయ నియంత్రణ', 'खर्च नियंत्रण')}</span>
                  <span className="font-semibold text-foreground">{healthScore.expenseRatioScore}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div className="h-full rounded-full bg-amber-500 transition-all duration-700 ease-out" style={{ width: `${healthScore.expenseRatioScore}%` }} />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t mt-4">
            <button
              onClick={() => setActive('Credit Score')}
              className="w-full text-center text-xs font-semibold text-primary hover:underline cursor-pointer transition-transform active:scale-[0.99]"
            >
              {tr('View Full Credit Health Breakdown →', 'పూర్తి క్రెడిట్ హెల్త్ నివేదిక చూడండి →', 'पूरा क्रेडिट स्वास्थ्य विवरण देखें →')}
            </button>
          </div>
        </section>

        {/* Right: Recent Logbook Entries Table (lg:col-span-7) */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card p-6 shadow-xs flex flex-col justify-between hover-lift transition-all">
          <div>
            <div className="flex items-center justify-between pb-3 border-b">
              <div>
                <h2 className="font-semibold font-sora text-base text-foreground">
                  {tr('Recent Logbook Entries', 'ఇటీవలి లాగ్‌బుక్ రికార్డులు', 'हाल की लॉगबुक प्रविष्टियाँ')}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tr('Your latest recorded sales and operating expenses', 'మీ తాజా లాగ్‌బుక్ రికార్డులు', 'आपकी ताज़ा बिक्री और खर्च की प्रविष्टियाँ')}
                </p>
              </div>
              <button
                onClick={() => setActive('Digital Logbook')}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer transition-transform active:scale-[0.98]"
              >
                {tr('Open Logbook →', 'లాగ్‌బుక్ తెరవండి →', 'लॉगबुक खोलें →')}
              </button>
            </div>

            {entries.length === 0 ? (
              <div className="py-8 text-center flex flex-col items-center">
                <p className="text-xs font-semibold text-foreground">
                  {isTe ? 'ఇటీవలి లావాదేవీలు ఏవీ లేవు' : 'No Recent Transactions'}
                </p>
                <p className="text-[11px] text-muted-foreground mt-1 max-w-xs">
                  {isTe
                    ? 'మీ రోజువారీ అమ్మకాలు లేదా ఖర్చులను రికార్డ్ చేయడానికి లాగ్‌బుక్‌ను తెరవండి.'
                    : 'Start by logging your daily sales or costs in the Digital Logbook.'}
                </p>
                <button
                  onClick={() => setActive('Digital Logbook')}
                  className="mt-3 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-all cursor-pointer shadow-xs"
                >
                  + {isTe ? 'లావాదేవీ నమోదు చేయండి' : 'Record Transaction'}
                </button>
              </div>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground border-b">
                    <tr>
                      <th className="pb-2 font-medium">{tr('Date', 'తేదీ', 'तिथि')}</th>
                      <th className="pb-2 font-medium">{tr('Description', 'వివరణ', 'विवरण')}</th>
                      <th className="pb-2 font-medium">{tr('Category', 'వర్గం', 'श्रेणी')}</th>
                      <th className="pb-2 text-right font-medium">{tr('Amount', 'మొత్తం', 'राशि')}</th>
                      <th className="pb-2 text-right font-medium">{tr('Type', 'రకం', 'प्रकार')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {entries.slice(0, 5).map((row) => (
                      <tr key={row.id} className="hover:bg-muted/40 transition-colors duration-150">
                        <td className="py-3 text-muted-foreground whitespace-nowrap">{row.date}</td>
                        <td className="py-3 font-medium text-foreground truncate max-w-40">{row.note}</td>
                        <td className="py-3 text-muted-foreground">
                          <span className="px-2 py-0.5 rounded-md bg-muted text-[10px] font-medium">
                            {row.category}
                          </span>
                        </td>
                        <td className={`py-3 text-right font-bold tabular-nums ${
                          row.type === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}>
                          {row.type === 'income' ? `+${formatINR(row.amount)}` : `-${formatINR(row.amount)}`}
                        </td>
                        <td className="py-3 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            row.type === 'income'
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                          }`}>
                            {row.type === 'income' ? (isTe ? 'ఆదాయం' : 'Inflow') : (isTe ? 'ఖర్చు' : 'Outflow')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="pt-3 border-t mt-4 flex items-center justify-between text-xs text-muted-foreground">
            <span>{tr('Total recorded', 'మొత్తం రికార్డులు', 'कुल प्रविष्टियाँ')}: <strong className="text-foreground">{entries.length}</strong></span>
            <button
              onClick={() => setActive('Digital Logbook')}
              className="text-xs font-semibold text-primary hover:underline cursor-pointer"
            >
              {tr('View all transactions →', 'అన్ని లావాదేవీలు చూడండి →', 'सभी लेन-देन देखें →')}
            </button>
          </div>
        </section>
      </div>

      {/* ========================================================================= */}
      {/* 4. OPPORTUNITIES & RISK ALERTS (Side-by-Side Dual Panels)                  */}
      {/* ========================================================================= */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Government Scheme Opportunities Card */}
        <section className="stagger-6 rounded-2xl border border-border/80 bg-card p-6 shadow-xs flex flex-col justify-between hover-lift transition-all">
          <div>
            <div className="flex items-center justify-between pb-3 border-b">
              <div className="flex items-center gap-2">
                <div className="grid size-7 place-items-center rounded-lg bg-emerald-500/10 text-emerald-700">
                  <Building2 className="size-4" />
                </div>
                <h2 className="font-semibold font-sora text-base text-foreground">
                  {tr('Eligible Credit Schemes', 'ప్రభుత్వ పథకాల అవకాశాలు', 'पात्र सरकारी ऋण योजनाएं')}
                </h2>
              </div>
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
                {tr('Top Match', 'టాప్ మ్యాచ్', 'शीर्ष मिलान')}
              </span>
            </div>

            <div className="mt-4 p-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/5">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    {isTe ? finance.scheme.nameTe : finance.scheme.name}
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {isTe ? 'రాయితీ మరియు రుణ పరిమితి' : 'Statutory interest rate & loan facility'}
                  </p>
                </div>
                <span className="text-xs font-extrabold font-sora text-emerald-700 bg-emerald-500/15 px-2 py-0.5 rounded-md">
                  {finance.scheme.interestRateAnnual}% p.a.
                </span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-xs border-t border-emerald-500/15 pt-2.5">
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase">{isTe ? 'రుణ మొత్తం' : 'Estimated Loan'}</span>
                  <p className="font-bold text-foreground">{formatINR(finance.loanAmount)}</p>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase">{isTe ? `అవసరమైన మార్జిన్ (${finance.marginPercentage}%)` : `Req. Margin (${finance.marginPercentage}%)`}</span>
                  <p className="font-bold text-foreground">{formatINR(requiredMargin)}</p>
                </div>
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase">{isTe ? 'మారటోరియం' : 'Moratorium'}</span>
                  <p className="font-bold text-foreground">{finance.scheme.moratoriumMonths} {isTe ? 'నెలలు' : 'months'}</p>
                </div>
              </div>
              {marginShortfall > 0 && (
                <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 font-medium">
                  {isTe
                    ? `మార్జిన్ లోటు: ${formatINR(marginShortfall)} (${activeScheme.schemeNameTe} కోసం ${formatINR(requiredMargin)} అవసరం, మీ వద్ద ${formatINR(userAvailableCapital)} ఉంది)`
                    : `Margin Shortfall: ${formatINR(marginShortfall)} (${activeScheme.schemeName} requires ${formatINR(requiredMargin)}, available capital ${formatINR(userAvailableCapital)})`}
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t mt-4 flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              MUDRA • PM Vishwakarma • NBCFDC
            </span>
            <button
              onClick={() => setActive('Scheme Matching')}
              className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer transition-transform active:scale-[0.98]"
            >
              <span>{isTe ? 'అన్ని పథకాలు సరిపోల్చండి' : 'Compare All Schemes'}</span>
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        </section>

        {/* Operational Risk Monitor Card */}
        <section className="stagger-6 rounded-2xl border border-border/80 bg-card p-6 shadow-xs flex flex-col justify-between hover-lift transition-all">
          <div>
            <div className="flex items-center justify-between pb-3 border-b">
              <div className="flex items-center gap-2">
                <AlertTriangle className={`size-4 ${detectedRisks.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
                <h2 className="font-semibold font-sora text-base text-foreground">
                  {tr('Operational Risk Safeguards', 'రిస్క్ అలర్ట్స్ & సేఫ్‌గార్డ్స్', 'जोखिम चेतावनी और सुरक्षा')}
                </h2>
              </div>
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                detectedRisks.length > 0 ? 'bg-rose-500/10 text-rose-700' : 'bg-emerald-500/10 text-emerald-700'
              }`}>
                {detectedRisks.length > 0 ? tr(`${detectedRisks.length} Detected`, `${detectedRisks.length} కనుగొనబడ్డాయి`, `${detectedRisks.length} पाए गए`) : tr('All Safe', 'సురక్షితం', 'सुरक्षित')}
              </span>
            </div>

            {detectedRisks.length === 0 ? (
              <div className="py-6 flex flex-col items-center text-center">
                <div className="grid size-11 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-700 mb-2 transition-transform duration-200 hover:scale-105">
                  <ShieldCheck className="size-6" />
                </div>
                <p className="text-xs font-semibold text-foreground">
                  {isTe ? 'రిస్క్ హెచ్చరికలు ఏవీ లేవు' : 'Zero Operational Risks Detected'}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground max-w-xs">
                  {isTe
                    ? 'రుణ భారం లేదా నగదు కొరత సూచనలు ఏవీ లేవు. మీ వ్యాపారం స్థిరంగా ఉంది.'
                    : 'Zero over-leverage or negative cash-flow pressure identified. Invariant rules pass.'}
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-2.5">
                {detectedRisks.map((risk) => (
                  <div key={risk.ruleCode || risk.riskType} className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 transition-all hover:bg-amber-500/10">
                    <div className="flex items-start justify-between">
                      <p className="text-xs font-bold text-amber-950 dark:text-amber-200">
                        {isTe ? risk.titleTe : risk.title}
                      </p>
                      <span className="text-[10px] uppercase font-bold text-amber-700 bg-amber-500/15 px-2 py-0.5 rounded">
                        {risk.severity}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                      {isTe ? risk.reasonTe : risk.reason}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-4 border-t mt-4 flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">{isTe ? 'నియమాధారిత రక్షణలు' : 'Deterministic Guardrails'}</span>
            <button
              onClick={() => setActive('Risk Alerts')}
              className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1 cursor-pointer transition-transform active:scale-[0.98]"
            >
              <span>{isTe ? 'అన్ని నిబంధనలు చూడండి' : 'Inspect Risk Safeguards'}</span>
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default OverviewScreen;
