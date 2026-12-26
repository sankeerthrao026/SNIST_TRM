'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { Language } from '@/lib/i18n';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { Button } from '@/components/ui/button';

type DatePreset = 'all' | '7d' | '30d' | 'custom';
type CashDirection = 'in' | 'out' | 'none' | 'unknown';
type PaymentMethodKey = 'cash' | 'upi' | 'credit' | 'bill' | 'unknown';
type VerdictCode = 'INFORM' | 'WARN' | 'ASK' | 'ABSTAIN';

interface MoneyTrailEntry {
  id: string;
  date: string;
  amount_paise: number;
  direction: CashDirection;
  category: string;
  party: string; // Always "Unknown" if missing
  payment_method: PaymentMethodKey;
  raw_payment_method: string; // Always "Unknown" if missing
  tx_type: string;
  note: string;
  tags: string[];
}

interface CategoryRow {
  key: string;
  category: string;
  direction: CashDirection;
  total_paise: number;
  count: number;
  entries: MoneyTrailEntry[];
}

interface PaymentMethodRow {
  method: PaymentMethodKey;
  total_paise: number;
  in_paise: number;
  out_paise: number;
  count: number;
  entries: MoneyTrailEntry[];
}

interface MoneyTrailSummary {
  total_in_paise: number;
  total_out_paise: number;
  non_cash_paise: number;
  expected_drawer_cash_paise: number;
  entry_count: number;
  sources: CategoryRow[];
  spending: CategoryRow[];
  by_payment_method: PaymentMethodRow[];
  entries: MoneyTrailEntry[];
}

interface DuplicateCheckResult {
  is_duplicate: boolean;
  matching_ids: string[];
  message: string;
}

interface ReconcileVerdictResult {
  expected_paise: number | null;
  counted_paise: number | null;
  residual_paise: number | null;
  verdict: VerdictCode;
  status: string;
  message: string;
  question: string | null;
  warning: string | null;
}

interface DrilldownSelection {
  title: string;
  subtitle: string;
  entries: MoneyTrailEntry[];
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const COPY: Record<
  Language,
  {
    subtitle: string;
    refresh: string;
    refreshing: string;
    offlineBanner: string;
    errorTitle: string;
    retry: string;
    loading: string;
    emptyTitle: string;
    emptyDesc: string;
    filterAll: string;
    filter7d: string;
    filter30d: string;
    filterFrom: string;
    filterTo: string;
    filterApply: string;
    totalIn: string;
    totalOut: string;
    nonCash: string;
    nonCashNote: string;
    expectedCash: string;
    expectedCashNote: string;
    sourcesTitle: string;
    spendingTitle: string;
    noSources: string;
    noSpending: string;
    byMethodTitle: string;
    clickToInspect: string;
    entriesLabel: string;
    unknownLabel: string;
    methodCash: string;
    methodUpi: string;
    methodCredit: string;
    methodBill: string;
    methodUnknown: string;
    dirIn: string;
    dirOut: string;
    dirNone: string;
    dirUnknown: string;
    colDate: string;
    colParty: string;
    colMethod: string;
    colDirection: string;
    colAmount: string;
    colCategory: string;
    colNote: string;
    close: string;
    addEntryTitle: string;
    addEntryDesc: string;
    fieldAmount: string;
    fieldDirection: string;
    fieldCategory: string;
    fieldParty: string;
    fieldPartyPlaceholder: string;
    fieldMethod: string;
    fieldDate: string;
    fieldNote: string;
    fieldNotePlaceholder: string;
    checkAndSave: string;
    checking: string;
    duplicateBlockedTitle: string;
    duplicateBlockedDesc: string;
    matchingIdsLabel: string;
    overrideAndSave: string;
    cancel: string;
    entrySaved: string;
    entryInvalidAmount: string;
    entryOfflineCheck: string;
    reconcileTitle: string;
    reconcileDesc: string;
    countedCashLabel: string;
    billDueLabel: string;
    optionalLabel: string;
    checkVerdictBtn: string;
    checkingVerdict: string;
    verdictExpected: string;
    verdictCounted: string;
    verdictResidual: string;
    verdictMismatchNote: string;
    reconcileInvalidCount: string;
    reconcileOffline: string;
    verdictInform: string;
    verdictWarn: string;
    verdictAsk: string;
    verdictAbstain: string;
    totalEntriesBadge: string;
  }
> = {
  en: {
    subtitle: 'Track every rupee in and out, separated honestly by cash, UPI, credit, and bills.',
    refresh: 'Refresh',
    refreshing: 'Refreshing...',
    offlineBanner: 'You are offline. Showing last available state; server checks require a connection.',
    errorTitle: 'Could not load Money Trail summary',
    retry: 'Retry',
    loading: 'Loading Money Trail...',
    emptyTitle: 'No transactions in this range',
    emptyDesc: 'Try switching to "All" or add a duplicate-protected entry below.',
    filterAll: 'All',
    filter7d: 'Last 7 Days',
    filter30d: 'Last 30 Days',
    filterFrom: 'From',
    filterTo: 'To',
    filterApply: 'Apply',
    totalIn: 'Total In',
    totalOut: 'Total Out',
    nonCash: 'Non-Cash (Credit/Bill)',
    nonCashNote: 'Credit & bill entries',
    expectedCash: 'Expected Drawer Cash',
    expectedCashNote: 'Cash only — UPI/credit excluded',
    sourcesTitle: 'Sources (Money In by Category)',
    spendingTitle: 'Spending (Money Out by Category)',
    noSources: 'No money-in categories in this period.',
    noSpending: 'No money-out categories in this period.',
    byMethodTitle: 'Breakdown by Payment Method',
    clickToInspect: 'Tap any row or card to inspect exact entries',
    entriesLabel: 'entries',
    unknownLabel: 'Unknown',
    methodCash: 'Cash',
    methodUpi: 'UPI',
    methodCredit: 'Credit',
    methodBill: 'Bill',
    methodUnknown: 'Unknown',
    dirIn: 'In',
    dirOut: 'Out',
    dirNone: 'Non-Cash',
    dirUnknown: 'Unknown',
    colDate: 'Date',
    colParty: 'Party',
    colMethod: 'Method',
    colDirection: 'Direction',
    colAmount: 'Amount',
    colCategory: 'Category',
    colNote: 'Note',
    close: 'Close',
    addEntryTitle: 'Quick Add Entry (Duplicate-Protected)',
    addEntryDesc: 'Checks the server for duplicates before saving to your Digital Logbook.',
    fieldAmount: 'Amount (₹)',
    fieldDirection: 'Direction',
    fieldCategory: 'Category',
    fieldParty: 'Party (Who from / to)',
    fieldPartyPlaceholder: 'e.g. Ramesh Dairy or Sri Lakshmi Store',
    fieldMethod: 'Payment Method',
    fieldDate: 'Date',
    fieldNote: 'Note',
    fieldNotePlaceholder: 'Optional note about this transaction',
    checkAndSave: 'Check & Save Entry',
    checking: 'Checking...',
    duplicateBlockedTitle: 'Duplicate Detected — Save Blocked',
    duplicateBlockedDesc: 'A matching transaction already exists. Review the IDs below before saving again.',
    matchingIdsLabel: 'Matching IDs',
    overrideAndSave: 'Override Duplicate & Save',
    cancel: 'Cancel',
    entrySaved: 'Entry saved to Digital Logbook with tagged metadata.',
    entryInvalidAmount: 'Enter a valid amount greater than 0.',
    entryOfflineCheck: 'Cannot run duplicate check while offline. Connect to save safely.',
    reconcileTitle: 'Cash Reconciliation Check',
    reconcileDesc: 'Compare counted physical drawer cash against expected cash without guessing causes.',
    countedCashLabel: 'Counted Drawer Cash (₹)',
    billDueLabel: 'Bill Due (₹)',
    optionalLabel: 'optional',
    checkVerdictBtn: 'Check Verdict',
    checkingVerdict: 'Checking...',
    verdictExpected: 'Expected Cash',
    verdictCounted: 'Counted Cash',
    verdictResidual: 'Residual',
    verdictMismatchNote: 'Mismatch is recorded honestly without guessing causes (theft, unrecorded bill, etc.).',
    reconcileInvalidCount: 'Enter a valid counted cash amount (0 or higher).',
    reconcileOffline: 'Reconciliation check requires an internet connection.',
    verdictInform: 'INFORM',
    verdictWarn: 'WARN',
    verdictAsk: 'ASK',
    verdictAbstain: 'ABSTAIN',
    totalEntriesBadge: 'entries',
  },
  te: {
    subtitle: 'ప్రతి రూపాయి రాక మరియు పోకను నగదు, UPI, అప్పు, బిల్లులుగా వేర్వేరుగా స్పష్టంగా చూడండి.',
    refresh: 'రిఫ్రెష్',
    refreshing: 'రిఫ్రెష్ అవుతోంది...',
    offlineBanner: 'మీరు ఆఫ్‌లైన్‌లో ఉన్నారు. సర్వర్ తనిఖీలకు ఇంటర్నెట్ కనెక్షన్ అవసరం.',
    errorTitle: 'మనీ ట్రెయిల్ సారాంశం లోడ్ కాలేదు',
    retry: 'మళ్లీ ప్రయత్నించండి',
    loading: 'మనీ ట్రెయిల్ లోడ్ అవుతోంది...',
    emptyTitle: 'ఈ తేదీలలో లావాదేవీలు లేవు',
    emptyDesc: '"అన్నీ" ఎంచుకోండి లేదా క్రింద కొత్త ఎంట్రీ జోడించండి.',
    filterAll: 'అన్నీ',
    filter7d: 'గత 7 రోజులు',
    filter30d: 'గత 30 రోజులు',
    filterFrom: 'నుండి',
    filterTo: 'వరకు',
    filterApply: 'అమలు చేయండి',
    totalIn: 'మొత్తం రాబడి',
    totalOut: 'మొత్తం వ్యయం',
    nonCash: 'నగదు కానివి (అప్పు/బిల్లు)',
    nonCashNote: 'అప్పు & బిల్లు ఎంట్రీలు',
    expectedCash: 'అంచనా డ్రాయర్ నగదు',
    expectedCashNote: 'నగదు మాత్రమే — UPI/అప్పు మినహాయించబడింది',
    sourcesTitle: 'ఆదాయ వనరులు (వర్గం వారీగా)',
    spendingTitle: 'ఖర్చులు (వర్గం వారీగా)',
    noSources: 'ఈ కాలంలో ఆదాయ వర్గాలు లేవు.',
    noSpending: 'ఈ కాలంలో ఖర్చు వర్గాలు లేవు.',
    byMethodTitle: 'చెల్లింపు విధానం వారీగా విభజన',
    clickToInspect: 'ఖచ్చితమైన ఎంట్రీలను చూడటానికి ఏదైనా వరుసను నొక్కండి',
    entriesLabel: 'ఎంట్రీలు',
    unknownLabel: 'Unknown',
    methodCash: 'నగదు',
    methodUpi: 'UPI',
    methodCredit: 'అప్పు',
    methodBill: 'బిల్లు',
    methodUnknown: 'Unknown',
    dirIn: 'రాబడి',
    dirOut: 'వ్యయం',
    dirNone: 'నగదు కాదు',
    dirUnknown: 'Unknown',
    colDate: 'తేదీ',
    colParty: 'వ్యక్తి / సంస్థ',
    colMethod: 'విధానం',
    colDirection: 'దిశ',
    colAmount: 'మొత్తం',
    colCategory: 'వర్గం',
    colNote: 'గమనిక',
    close: 'మూసివేయి',
    addEntryTitle: 'త్వరిత ఎంట్రీ జోడించండి (డూప్లికేట్ రక్షణతో)',
    addEntryDesc: 'డిజిటల్ లాగ్‌బుక్‌లో సేవ్ చేసే ముందు సర్వర్‌లో డూప్లికేట్ తనిఖీ చేస్తుంది.',
    fieldAmount: 'మొత్తం (₹)',
    fieldDirection: 'దిశ',
    fieldCategory: 'వర్గం',
    fieldParty: 'వ్యక్తి / సంస్థ (ఎవరి నుండి / ఎవరికి)',
    fieldPartyPlaceholder: 'ఉదా. రమేష్ డెయిరీ లేదా శ్రీ లక్ష్మి స్టోర్',
    fieldMethod: 'చెల్లింపు విధానం',
    fieldDate: 'తేదీ',
    fieldNote: 'గమనిక',
    fieldNotePlaceholder: 'ఐచ్ఛిక గమనిక',
    checkAndSave: 'తనిఖీ చేసి సేవ్ చేయండి',
    checking: 'తనిఖీ అవుతోంది...',
    duplicateBlockedTitle: 'డూప్లికేట్ గుర్తించబడింది — సేవ్ నిలిపివేయబడింది',
    duplicateBlockedDesc: 'సరిపోలే లావాదేవీ ఇప్పటికే ఉంది. మళ్లీ సేవ్ చేసే ముందు దిగువ ID లను తనిఖీ చేయండి.',
    matchingIdsLabel: 'సరిపోలే ID లు',
    overrideAndSave: 'డూప్లికేట్‌ను అధిగమించి సేవ్ చేయండి',
    cancel: 'రద్దు చేయండి',
    entrySaved: 'ట్యాగ్ చేసిన వివరాలతో ఎంట్రీ డిజిటల్ లాగ్‌బుక్‌లో సేవ్ అయింది.',
    entryInvalidAmount: '0 కంటే ఎక్కువ సరైన మొత్తాన్ని నమోదు చేయండి.',
    entryOfflineCheck: 'ఆఫ్‌లైన్‌లో డూప్లికేట్ తనిఖీ చేయలేరు. దయచేసి కనెక్ట్ అవ్వండి.',
    reconcileTitle: 'నగదు సరిపోలిక తనిఖీ',
    reconcileDesc: 'కారణాలను ఊహించకుండా లెక్కించిన నగదును అంచనా నగదుతో పోల్చండి.',
    countedCashLabel: 'లెక్కించిన డ్రాయర్ నగదు (₹)',
    billDueLabel: 'చెల్లించాల్సిన బిల్లు (₹)',
    optionalLabel: 'ఐచ్ఛికం',
    checkVerdictBtn: 'తీర్పు తనిఖీ చేయండి',
    checkingVerdict: 'తనిఖీ అవుతోంది...',
    verdictExpected: 'అంచనా నగదు',
    verdictCounted: 'లెక్కించిన నగదు',
    verdictResidual: 'వ్యత్యాసం',
    verdictMismatchNote: 'వ్యత్యాసానికి కారణాలను ఊహించకుండా నిజాయితీగా నమోదు చేయబడుతుంది.',
    reconcileInvalidCount: 'సరైన నగదు మొత్తాన్ని నమోదు చేయండి (0 లేదా ఎక్కువ).',
    reconcileOffline: 'నగదు సరిపోలిక తనిఖీకి ఇంటర్నెట్ కనెక్షన్ అవసరం.',
    verdictInform: 'INFORM',
    verdictWarn: 'WARN',
    verdictAsk: 'ASK',
    verdictAbstain: 'ABSTAIN',
    totalEntriesBadge: 'ఎంట్రీలు',
  },
  hi: {
    subtitle: 'हर रुपये की आवक और जावक को नकद, UPI, उधार और बिल के हिसाब से साफ-साफ देखें।',
    refresh: 'रीफ़्रेश',
    refreshing: 'रीफ़्रेश हो रहा है...',
    offlineBanner: 'आप ऑफ़लाइन हैं। सर्वर जाँच के लिए इंटरनेट कनेक्शन आवश्यक है।',
    errorTitle: 'मनी ट्रेल सारांश लोड नहीं हो सका',
    retry: 'पुनः प्रयास करें',
    loading: 'मनी ट्रेल लोड हो रहा है...',
    emptyTitle: 'इस अवधि में कोई लेनदेन नहीं मिला',
    emptyDesc: '"सभी" चुनें या नीचे डुप्लिकेट-सुरक्षित प्रविष्टि जोड़ें।',
    filterAll: 'सभी',
    filter7d: 'पिछले 7 दिन',
    filter30d: 'पिछले 30 दिन',
    filterFrom: 'से',
    filterTo: 'तक',
    filterApply: 'लागू करें',
    totalIn: 'कुल आवक',
    totalOut: 'कुल खर्च',
    nonCash: 'गैर-नकद (उधार/बिल)',
    nonCashNote: 'उधार व बिल प्रविष्टियाँ',
    expectedCash: 'अपेक्षित गल्ला नकद',
    expectedCashNote: 'केवल नकद — UPI/उधार शामिल नहीं',
    sourcesTitle: 'स्रोत (श्रेणी अनुसार आवक)',
    spendingTitle: 'खर्च (श्रेणी अनुसार जावक)',
    noSources: 'इस अवधि में कोई आवक श्रेणी नहीं है।',
    noSpending: 'इस अवधि में कोई खर्च श्रेणी नहीं है।',
    byMethodTitle: 'भुगतान माध्यम के अनुसार विभाजन',
    clickToInspect: 'सटीक प्रविष्टियाँ देखने के लिए किसी भी पंक्ति पर टैप करें',
    entriesLabel: 'प्रविष्टियाँ',
    unknownLabel: 'Unknown',
    methodCash: 'नकद',
    methodUpi: 'UPI',
    methodCredit: 'उधार',
    methodBill: 'बिल',
    methodUnknown: 'Unknown',
    dirIn: 'आवक',
    dirOut: 'जावक',
    dirNone: 'गैर-नकद',
    dirUnknown: 'Unknown',
    colDate: 'तारीख़',
    colParty: 'पार्टी',
    colMethod: 'माध्यम',
    colDirection: 'दिशा',
    colAmount: 'राशि',
    colCategory: 'श्रेणी',
    colNote: 'नोट',
    close: 'बंद करें',
    addEntryTitle: 'त्वरित प्रविष्टि जोड़ें (डुप्लिकेट सुरक्षा)',
    addEntryDesc: 'डिजिटल लॉगबुक में सेव करने से पहले सर्वर पर डुप्लिकेट की जाँच करता है।',
    fieldAmount: 'राशि (₹)',
    fieldDirection: 'दिशा',
    fieldCategory: 'श्रेणी',
    fieldParty: 'पार्टी (किससे / किसे)',
    fieldPartyPlaceholder: 'जैसे रमेश डेयरी या श्री लक्ष्मी स्टोर',
    fieldMethod: 'भुगतान माध्यम',
    fieldDate: 'तारीख़',
    fieldNote: 'नोट',
    fieldNotePlaceholder: 'वैकल्पिक नोट',
    checkAndSave: 'जाँचें और सेव करें',
    checking: 'जाँच हो रही है...',
    duplicateBlockedTitle: 'डुप्लिकेट मिला — सेव रोका गया',
    duplicateBlockedDesc: 'मिलता-जुलता लेनदेन पहले से मौजूद है। दोबारा सेव करने से पहले नीचे ID देखें।',
    matchingIdsLabel: 'मिलती ID',
    overrideAndSave: 'डुप्लिकेट ओवरराइड करें और सेव करें',
    cancel: 'रद्द करें',
    entrySaved: 'प्रविष्टि टैग किए गए विवरण के साथ डिजिटल लॉगबुक में सेव हो गई।',
    entryInvalidAmount: '0 से अधिक सही राशि दर्ज करें।',
    entryOfflineCheck: 'ऑफ़लाइन होने पर डुप्लिकेट जाँच संभव नहीं। सुरक्षित सेव के लिए कनेक्ट करें।',
    reconcileTitle: 'नकद मिलान जाँच',
    reconcileDesc: 'कारणों का अनुमान लगाए बिना गिनी गई नकदी की तुलना अपेक्षित नकदी से करें।',
    countedCashLabel: 'गिने हुए गल्ला नकद (₹)',
    billDueLabel: 'देय बिल (₹)',
    optionalLabel: 'वैकल्पिक',
    checkVerdictBtn: 'निर्णय जाँचें',
    checkingVerdict: 'जाँच हो रही है...',
    verdictExpected: 'अपेक्षित नकद',
    verdictCounted: 'गिना गया नकद',
    verdictResidual: 'अंतर',
    verdictMismatchNote: 'अंतर का कारण अनुमानित नहीं किया जाता (चोरी, छूटा बिल आदि)।',
    reconcileInvalidCount: 'सही नकद राशि दर्ज करें (0 या अधिक)।',
    reconcileOffline: 'नकद मिलान जाँच के लिए इंटरनेट कनेक्शन आवश्यक है।',
    verdictInform: 'INFORM',
    verdictWarn: 'WARN',
    verdictAsk: 'ASK',
    verdictAbstain: 'ABSTAIN',
    totalEntriesBadge: 'प्रविष्टियाँ',
  },
};

function resolveApiBase(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (envUrl && envUrl.trim()) {
    const normalized = envUrl.trim().replace(/\/+$/, '');
    return normalized.endsWith('/api') ? normalized : `${normalized}/api`;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.protocol}//${window.location.hostname}:8000/api`;
  }
  return 'http://127.0.0.1:8000/api';
}

function formatIndianGroup(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(',')},${last3}`;
}

function formatPaiseInr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return '—';
  const rounded = Math.round(paise);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const grouped = formatIndianGroup(String(rupees));
  return rem === 0 ? `${sign}₹${grouped}` : `${sign}₹${grouped}.${String(rem).padStart(2, '0')}`;
}

function toPaise(rupeesVal: unknown, paiseVal: unknown): number {
  if (typeof paiseVal === 'number' && Number.isFinite(paiseVal)) {
    return Math.round(paiseVal);
  }
  if (typeof rupeesVal === 'number' && Number.isFinite(rupeesVal)) {
    return Math.round(rupeesVal * 100);
  }
  if (typeof rupeesVal === 'string' && rupeesVal.trim() !== '') {
    const parsed = Number(rupeesVal.replace(/[₹,\s]/g, ''));
    if (Number.isFinite(parsed)) return Math.round(parsed * 100);
  }
  return 0;
}

function rupeesInputToPaise(input: string): number | null {
  const cleaned = input.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isoToDisplayDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return iso;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = match[3];
  const mon = MONTH_ABBR[monthIdx] ?? 'Jan';
  return `${day} ${mon} ${year}`;
}

function normalizeDirection(val: unknown): CashDirection {
  const raw = String(val ?? '').trim().toLowerCase();
  if (raw === 'in' || raw === 'income') return 'in';
  if (raw === 'out' || raw === 'expense') return 'out';
  if (raw === 'none' || raw === 'non_cash' || raw === 'non-cash') return 'none';
  return 'unknown';
}

function normalizeMethodKey(val: unknown): PaymentMethodKey {
  const raw = String(val ?? '').trim().toLowerCase();
  if (raw === 'cash') return 'cash';
  if (raw === 'upi' || raw === 'online' || raw === 'gpay' || raw === 'phonepe' || raw === 'paytm') {
    return 'upi';
  }
  if (raw === 'credit' || raw === 'udhar' || raw === 'khata') return 'credit';
  if (raw === 'bill' || raw === 'invoice') return 'bill';
  return 'unknown';
}

function parseEntry(raw: any, index: number): MoneyTrailEntry {
  const tags: string[] = Array.isArray(raw?.tags) ? raw.tags.map(String) : [];

  const tagParty = tags.find((tg) => tg.toLowerCase().startsWith('#party:'))?.slice(7)?.trim();
  const rawParty = typeof raw?.party === 'string' ? raw.party.trim() : '';
  const party =
    rawParty && rawParty.toLowerCase() !== 'null' && rawParty.toLowerCase() !== 'none'
      ? rawParty
      : tagParty && tagParty.toLowerCase() !== 'unknown'
        ? tagParty.replace(/_/g, ' ')
        : 'Unknown';

  const tagPay = tags.find((tg) => tg.toLowerCase().startsWith('#pay:'))?.slice(5)?.trim();
  const rawMethodStr =
    typeof raw?.payment_method === 'string' && raw.payment_method.trim()
      ? raw.payment_method.trim()
      : tagPay || '';
  const methodKey = normalizeMethodKey(rawMethodStr);
  const rawPaymentDisplay = methodKey === 'unknown' ? 'Unknown' : rawMethodStr;

  const tagDir = tags.find((tg) => tg.toLowerCase().startsWith('#dir:'))?.slice(5)?.trim();
  const direction = normalizeDirection(raw?.direction ?? tagDir ?? raw?.cash_direction);

  const tagTx = tags.find((tg) => tg.toLowerCase().startsWith('#tx:'))?.slice(4)?.trim();

  const amountPaise = toPaise(raw?.amount, raw?.amount_paise);

  return {
    id: String(raw?.id ?? `entry-${index}`),
    date: String(raw?.date ?? ''),
    amount_paise: amountPaise,
    direction,
    category: String(raw?.category ?? '').trim() || 'Uncategorized',
    party,
    payment_method: methodKey,
    raw_payment_method: rawPaymentDisplay,
    tx_type: String(raw?.tx_type ?? tagTx ?? 'unknown'),
    note: String(raw?.note ?? ''),
    tags,
  };
}

function normalizeSummary(data: any): MoneyTrailSummary {
  const totals = data?.totals ?? data ?? {};

  const rawEntries = Array.isArray(data?.entries) ? data.entries : [];
  const entries: MoneyTrailEntry[] = rawEntries.map((item: any, idx: number) => parseEntry(item, idx));
  const entryById = new Map<string, MoneyTrailEntry>();
  for (const e of entries) entryById.set(e.id, e);

  const resolveEntriesList = (rawList: any): MoneyTrailEntry[] => {
    if (!Array.isArray(rawList)) return [];
    return rawList.map((item: any, idx: number) => {
      if (typeof item === 'string') {
        return entryById.get(item) ?? parseEntry({ id: item }, idx);
      }
      return parseEntry(item, idx);
    });
  };

  // Parse category rows for sources & spending
  const parseCategoryRows = (rawBucket: any, fallbackDir: CashDirection): CategoryRow[] => {
    if (!rawBucket) return [];
    if (Array.isArray(rawBucket)) {
      return rawBucket.map((row: any, idx: number) => {
        const cat = String(row?.category ?? row?.name ?? row?.label ?? 'Uncategorized').trim() || 'Uncategorized';
        const dir = normalizeDirection(row?.direction ?? fallbackDir);
        const rowEntries = resolveEntriesList(row?.entries);
        const matchedEntries =
          rowEntries.length > 0
            ? rowEntries
            : entries.filter((e) => e.category === cat && (dir === 'unknown' || e.direction === dir));
        return {
          key: `${dir}-${cat}-${idx}`,
          category: cat,
          direction: dir,
          total_paise: toPaise(row?.total ?? row?.amount, row?.total_paise ?? row?.amount_paise),
          count: typeof row?.count === 'number' ? row.count : matchedEntries.length,
          entries: matchedEntries,
        };
      });
    }
    if (typeof rawBucket === 'object') {
      return Object.entries(rawBucket).map(([cat, val]: [string, any], idx: number) => {
        if (typeof val === 'number') {
          const matchedEntries = entries.filter(
            (e) => e.category === cat && (fallbackDir === 'unknown' || e.direction === fallbackDir)
          );
          return {
            key: `${fallbackDir}-${cat}-${idx}`,
            category: cat,
            direction: fallbackDir,
            total_paise: Math.round(val),
            count: matchedEntries.length,
            entries: matchedEntries,
          };
        }
        const rowEntries = resolveEntriesList(val?.entries);
        const matchedEntries =
          rowEntries.length > 0
            ? rowEntries
            : entries.filter(
                (e) => e.category === cat && (fallbackDir === 'unknown' || e.direction === fallbackDir)
              );
        return {
          key: `${fallbackDir}-${cat}-${idx}`,
          category: cat,
          direction: normalizeDirection(val?.direction ?? fallbackDir),
          total_paise: toPaise(val?.total ?? val?.amount, val?.total_paise ?? val?.amount_paise),
          count: typeof val?.count === 'number' ? val.count : matchedEntries.length,
          entries: matchedEntries,
        };
      });
    }
    return [];
  };

  let sources: CategoryRow[] = parseCategoryRows(data?.sources ?? data?.sources_by_category, 'in');
  let spending: CategoryRow[] = parseCategoryRows(data?.spending ?? data?.spending_by_category, 'out');

  if (sources.length === 0 && spending.length === 0 && data?.by_category) {
    const combined = parseCategoryRows(data.by_category, 'unknown');
    sources = combined.filter((r) => r.direction === 'in');
    spending = combined.filter((r) => r.direction === 'out');
    if (sources.length === 0 && spending.length === 0 && entries.length > 0) {
      const srcMap = new Map<string, MoneyTrailEntry[]>();
      const spdMap = new Map<string, MoneyTrailEntry[]>();
      for (const e of entries) {
        if (e.direction === 'in') {
          srcMap.set(e.category, [...(srcMap.get(e.category) ?? []), e]);
        } else if (e.direction === 'out') {
          spdMap.set(e.category, [...(spdMap.get(e.category) ?? []), e]);
        }
      }
      sources = Array.from(srcMap.entries()).map(([cat, list], idx) => ({
        key: `in-${cat}-${idx}`,
        category: cat,
        direction: 'in',
        total_paise: list.reduce((s, e) => s + e.amount_paise, 0),
        count: list.length,
        entries: list,
      }));
      spending = Array.from(spdMap.entries()).map(([cat, list], idx) => ({
        key: `out-${cat}-${idx}`,
        category: cat,
        direction: 'out',
        total_paise: list.reduce((s, e) => s + e.amount_paise, 0),
        count: list.length,
        entries: list,
      }));
    }
  } else if (sources.length === 0 && spending.length === 0 && entries.length > 0) {
    const srcMap = new Map<string, MoneyTrailEntry[]>();
    const spdMap = new Map<string, MoneyTrailEntry[]>();
    for (const e of entries) {
      if (e.direction === 'in') {
        srcMap.set(e.category, [...(srcMap.get(e.category) ?? []), e]);
      } else if (e.direction === 'out') {
        spdMap.set(e.category, [...(spdMap.get(e.category) ?? []), e]);
      }
    }
    sources = Array.from(srcMap.entries()).map(([cat, list], idx) => ({
      key: `in-${cat}-${idx}`,
      category: cat,
      direction: 'in',
      total_paise: list.reduce((s, e) => s + e.amount_paise, 0),
      count: list.length,
      entries: list,
    }));
    spending = Array.from(spdMap.entries()).map(([cat, list], idx) => ({
      key: `out-${cat}-${idx}`,
      category: cat,
      direction: 'out',
      total_paise: list.reduce((s, e) => s + e.amount_paise, 0),
      count: list.length,
      entries: list,
    }));
  }

  sources.sort((a, b) => b.total_paise - a.total_paise);
  spending.sort((a, b) => b.total_paise - a.total_paise);

  // Payment method breakdown always covers the 5 canonical buckets
  const methodOrder: PaymentMethodKey[] = ['cash', 'upi', 'credit', 'bill', 'unknown'];
  const methodMap = new Map<PaymentMethodKey, PaymentMethodRow>();
  for (const m of methodOrder) {
    methodMap.set(m, { method: m, total_paise: 0, in_paise: 0, out_paise: 0, count: 0, entries: [] });
  }

  const rawPm = data?.by_payment_method;
  if (Array.isArray(rawPm)) {
    for (const row of rawPm) {
      const key = normalizeMethodKey(row?.payment_method ?? row?.method);
      const rowEntries = resolveEntriesList(row?.entries);
      const matched = rowEntries.length > 0 ? rowEntries : entries.filter((e) => e.payment_method === key);
      methodMap.set(key, {
        method: key,
        total_paise: toPaise(row?.total ?? row?.amount, row?.total_paise ?? row?.amount_paise),
        in_paise: toPaise(row?.in, row?.in_paise),
        out_paise: toPaise(row?.out, row?.out_paise),
        count: typeof row?.count === 'number' ? row.count : matched.length,
        entries: matched,
      });
    }
  } else if (rawPm && typeof rawPm === 'object') {
    for (const [k, val] of Object.entries(rawPm) as Array<[string, any]>) {
      const key = normalizeMethodKey(k);
      if (typeof val === 'number') {
        const matched = entries.filter((e) => e.payment_method === key);
        const existing = methodMap.get(key)!;
        methodMap.set(key, {
          ...existing,
          total_paise: existing.total_paise + Math.round(val),
          count: matched.length,
          entries: matched,
        });
      } else {
        const rowEntries = resolveEntriesList(val?.entries);
        const matched = rowEntries.length > 0 ? rowEntries : entries.filter((e) => e.payment_method === key);
        methodMap.set(key, {
          method: key,
          total_paise: toPaise(val?.total ?? val?.amount, val?.total_paise ?? val?.amount_paise),
          in_paise: toPaise(val?.in, val?.in_paise),
          out_paise: toPaise(val?.out, val?.out_paise),
          count: typeof val?.count === 'number' ? val.count : matched.length,
          entries: matched,
        });
      }
    }
  } else if (entries.length > 0) {
    for (const e of entries) {
      const bucket = methodMap.get(e.payment_method)!;
      bucket.entries.push(e);
      bucket.count += 1;
      bucket.total_paise += e.amount_paise;
      if (e.direction === 'in') bucket.in_paise += e.amount_paise;
      if (e.direction === 'out') bucket.out_paise += e.amount_paise;
    }
  }

  return {
    total_in_paise: toPaise(totals?.total_in, totals?.total_in_paise ?? totals?.in_paise),
    total_out_paise: toPaise(totals?.total_out, totals?.total_out_paise ?? totals?.out_paise),
    non_cash_paise: toPaise(
      totals?.non_cash,
      totals?.non_cash_paise ?? totals?.credit_or_bill_paise ?? totals?.non_cash_total_paise
    ),
    expected_drawer_cash_paise: toPaise(
      totals?.expected_drawer_cash ?? totals?.expected_cash,
      totals?.expected_drawer_cash_paise ??
        totals?.expected_cash_paise ??
        totals?.drawer_cash_paise
    ),
    entry_count:
      typeof data?.entry_count === 'number'
        ? data.entry_count
        : typeof totals?.entry_count === 'number'
          ? totals.entry_count
          : entries.length,
    sources,
    spending,
    by_payment_method: methodOrder.map((m) => methodMap.get(m)!),
    entries,
  };
}

function normalizeVerdict(raw: any): VerdictCode {
  const s = String(raw ?? 'ABSTAIN').trim().toUpperCase();
  if (s === 'INFORM' || s === 'WARN' || s === 'ASK' || s === 'ABSTAIN') return s;
  return 'ABSTAIN';
}

function normalizeReconcileResponse(data: any): ReconcileVerdictResult {
  const rec = data?.reconciliation ?? data?.cash_count ?? {};
  const expectedRaw =
    data?.expected_drawer_cash_paise ??
    data?.expected_cash_paise ??
    data?.expected_ledger_paise ??
    data?.expected_paise ??
    rec?.expected_ledger_paise ??
    rec?.expected_cash_paise;
  const countedRaw =
    data?.counted_cash_paise ?? data?.counted_paise ?? rec?.counted_cash_paise;
  const residualRaw =
    data?.residual_paise ?? rec?.residual_paise;

  const status = String(data?.status ?? rec?.status ?? '').trim().toUpperCase();
  const verdict = normalizeVerdict(data?.verdict ?? data?.decision?.verdict);
  const message = String(
    data?.message ?? rec?.message ?? data?.explanation ?? data?.decision?.message ?? ''
  ).trim();
  const question =
    typeof data?.question === 'string'
      ? data.question
      : typeof data?.decision?.question?.question === 'string'
        ? data.decision.question.question
        : null;
  const warning =
    typeof data?.warning === 'string'
      ? data.warning
      : status === 'UNEXPLAINED_MISMATCH' || status === 'RECOUNT_REQUIRED'
        ? message || null
        : null;

  return {
    expected_paise: typeof expectedRaw === 'number' && Number.isFinite(expectedRaw) ? Math.round(expectedRaw) : null,
    counted_paise: typeof countedRaw === 'number' && Number.isFinite(countedRaw) ? Math.round(countedRaw) : null,
    residual_paise: typeof residualRaw === 'number' && Number.isFinite(residualRaw) ? Math.round(residualRaw) : null,
    verdict,
    status,
    message,
    question,
    warning,
  };
}

export function MoneyTrailScreen() {
  const { language, addNewEntry, isOnline: appIsOnline } = useApp();
  const t = COPY[language] ?? COPY.en;

  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const isOnline = appIsOnline && browserOnline;

  useEffect(() => {
    const onUp = () => setBrowserOnline(true);
    const onDown = () => setBrowserOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // Date filter state
  const [preset, setPreset] = useState<DatePreset>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [appliedStart, setAppliedStart] = useState<string>('');
  const [appliedEnd, setAppliedEnd] = useState<string>('');

  // Summary data state
  const [summary, setSummary] = useState<MoneyTrailSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Drilldown modal state
  const [drilldown, setDrilldown] = useState<DrilldownSelection | null>(null);

  // Quick add entry state (collapsible)
  const [entryFormOpen, setEntryFormOpen] = useState<boolean>(false);
  const [entryAmount, setEntryAmount] = useState<string>('');
  const [entryDirection, setEntryDirection] = useState<'in' | 'out' | 'none'>('in');
  const [entryCategory, setEntryCategory] = useState<string>('Sales');
  const [entryParty, setEntryParty] = useState<string>('');
  const [entryMethod, setEntryMethod] = useState<'cash' | 'upi' | 'credit' | 'bill'>('cash');
  const [entryDate, setEntryDate] = useState<string>(() => toIsoDate(new Date()));
  const [entryNote, setEntryNote] = useState<string>('');
  const [checkingDup, setCheckingDup] = useState<boolean>(false);
  const [savingEntry, setSavingEntry] = useState<boolean>(false);
  const [dupResult, setDupResult] = useState<DuplicateCheckResult | null>(null);
  const [entryFeedback, setEntryFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Reconciliation check state
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [billDueInput, setBillDueInput] = useState<string>('');
  const [reconciling, setReconciling] = useState<boolean>(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<ReconcileVerdictResult | null>(null);

  const fetchSummary = useCallback(async (startStr: string, endStr: string) => {
    setLoading(true);
    setError(null);
    try {
      const apiBase = resolveApiBase();
      const params = new URLSearchParams();
      if (startStr) params.set('start_date', startStr);
      if (endStr) params.set('end_date', endStr);
      const qs = params.toString();
      const url = `${apiBase}/triveda/money-trail/summary${qs ? `?${qs}` : ''}`;
      const headers = await getClientAuthHeaders();
      const res = await fetch(url, { headers });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setSummary(normalizeSummary(data));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchSummary(appliedStart, appliedEnd);
  }, [fetchSummary, appliedStart, appliedEnd]);

  const handlePresetClick = (next: DatePreset) => {
    setPreset(next);
    if (next === 'all') {
      setFromDate('');
      setToDate('');
      setAppliedStart('');
      setAppliedEnd('');
      return;
    }
    const today = new Date();
    const endIso = toIsoDate(today);
    if (next === '7d') {
      const start = new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000);
      const startIso = toIsoDate(start);
      setFromDate(startIso);
      setToDate(endIso);
      setAppliedStart(startIso);
      setAppliedEnd(endIso);
      return;
    }
    if (next === '30d') {
      const start = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000);
      const startIso = toIsoDate(start);
      setFromDate(startIso);
      setToDate(endIso);
      setAppliedStart(startIso);
      setAppliedEnd(endIso);
    }
  };

  const handleApplyCustomDates = () => {
    setPreset('custom');
    setAppliedStart(fromDate);
    setAppliedEnd(toDate);
  };

  const methodMeta = useMemo(
    () => ({
      cash: {
        label: t.methodCash,
        icon: Banknote,
        tone: 'border-emerald-500/25 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300',
        badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      },
      upi: {
        label: t.methodUpi,
        icon: Smartphone,
        tone: 'border-sky-500/25 bg-sky-500/5 text-sky-700 dark:text-sky-300',
        badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      },
      credit: {
        label: t.methodCredit,
        icon: CreditCard,
        tone: 'border-amber-500/25 bg-amber-500/5 text-amber-700 dark:text-amber-300',
        badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      },
      bill: {
        label: t.methodBill,
        icon: FileSpreadsheet,
        tone: 'border-violet-500/25 bg-violet-500/5 text-violet-700 dark:text-violet-300',
        badge: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
      },
      unknown: {
        label: t.methodUnknown,
        icon: HelpCircle,
        tone: 'border-border bg-muted/40 text-muted-foreground',
        badge: 'bg-muted text-muted-foreground',
      },
    }),
    [t]
  );

  const directionLabel = (dir: CashDirection): string => {
    if (dir === 'in') return t.dirIn;
    if (dir === 'out') return t.dirOut;
    if (dir === 'none') return t.dirNone;
    return t.dirUnknown;
  };

  const persistEntryToLogbook = async () => {
    const amountPaise = rupeesInputToPaise(entryAmount);
    if (!amountPaise || amountPaise <= 0) {
      setEntryFeedback({ type: 'err', text: t.entryInvalidAmount });
      return;
    }
    setSavingEntry(true);
    setEntryFeedback(null);
    try {
      const sanitizedParty = entryParty.trim().replace(/\s+/g, '_');
      const txType =
        entryDirection === 'in'
          ? 'sale'
          : entryDirection === 'out'
            ? 'expense'
            : entryMethod === 'credit'
              ? 'credit_sale'
              : 'expense';

      const tags: string[] = [`#tx:${txType}`, `#dir:${entryDirection}`, `#pay:${entryMethod}`];
      if (sanitizedParty) {
        tags.push(`#party:${sanitizedParty}`);
      }

      const legacyType: 'income' | 'expense' =
        entryDirection === 'out' ? 'expense' : 'income';

      const amountRupees = amountPaise / 100;
      const cleanNote = entryNote.trim() || (entryParty.trim() ? `${entryCategory} - ${entryParty.trim()}` : entryCategory);

      await addNewEntry({
        date: isoToDisplayDate(entryDate),
        amount: amountRupees,
        type: legacyType,
        category: entryCategory.trim() || (entryDirection === 'out' ? 'Other' : 'Sales'),
        note: cleanNote,
        tags,
      });

      setDupResult(null);
      setEntryAmount('');
      setEntryParty('');
      setEntryNote('');
      setEntryFeedback({ type: 'ok', text: t.entrySaved });
      void fetchSummary(appliedStart, appliedEnd);
    } catch (err) {
      setEntryFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save entry',
      });
    } finally {
      setSavingEntry(false);
    }
  };

  const handleCheckAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setEntryFeedback(null);
    setDupResult(null);

    const amountPaise = rupeesInputToPaise(entryAmount);
    if (!amountPaise || amountPaise <= 0) {
      setEntryFeedback({ type: 'err', text: t.entryInvalidAmount });
      return;
    }

    if (!isOnline) {
      setEntryFeedback({ type: 'err', text: t.entryOfflineCheck });
      return;
    }

    setCheckingDup(true);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders(undefined, {
        'Content-Type': 'application/json',
      });
      const res = await fetch(`${apiBase}/triveda/money-trail/check-duplicate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount_paise: amountPaise,
          amount: amountPaise / 100,
          direction: entryDirection,
          category: entryCategory.trim() || 'Other',
          party: entryParty.trim() || undefined,
          payment_method: entryMethod,
          date: entryDate,
          note: entryNote.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const matchIdsFromArray = Array.isArray(data?.matching_ids)
        ? data.matching_ids.map(String)
        : Array.isArray(data?.matches)
          ? data.matches.map((m: any) => String(m?.id ?? m)).filter(Boolean)
          : Array.isArray(data?.duplicates)
            ? data.duplicates.map((m: any) => String(m?.id ?? m)).filter(Boolean)
            : [];

      const isDup =
        data?.is_duplicate === true ||
        data?.duplicate === true ||
        matchIdsFromArray.length > 0;

      if (isDup) {
        setDupResult({
          is_duplicate: true,
          matching_ids: matchIdsFromArray,
          message: String(data?.message ?? t.duplicateBlockedDesc),
        });
        return; // STRICTLY BLOCK auto-save on duplicate
      }

      await persistEntryToLogbook();
    } catch (err) {
      setEntryFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Duplicate check failed',
      });
    } finally {
      setCheckingDup(false);
    }
  };

  const handleReconcileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReconcileError(null);
    setReconcileResult(null);

    const countedPaise = rupeesInputToPaise(countedCashInput);
    if (countedPaise === null) {
      setReconcileError(t.reconcileInvalidCount);
      return;
    }

    const billDuePaise = billDueInput.trim() ? rupeesInputToPaise(billDueInput) : 0;
    if (billDuePaise === null) {
      setReconcileError(t.reconcileInvalidCount);
      return;
    }

    if (!isOnline) {
      setReconcileError(t.reconcileOffline);
      return;
    }

    setReconciling(true);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders(undefined, {
        'Content-Type': 'application/json',
      });
      const res = await fetch(`${apiBase}/triveda/money-trail/reconcile-verdict`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          counted_cash_paise: countedPaise,
          bill_due_paise: billDuePaise,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setReconcileResult(normalizeReconcileResponse(data));
    } catch (err) {
      setReconcileError(err instanceof Error ? err.message : 'Reconciliation check failed');
    } finally {
      setReconciling(false);
    }
  };

  const verdictBadgeStyle = (verdict: VerdictCode): string => {
    switch (verdict) {
      case 'INFORM':
        return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
      case 'WARN':
        return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
      case 'ASK':
        return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30';
      default:
        return 'bg-muted text-muted-foreground border-border';
    }
  };

  const isEmpty = !loading && !error && summary !== null && summary.entry_count === 0;

  return (
    <div className="space-y-6 w-full max-w-full overflow-x-hidden">
      {/* Top Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">{t.subtitle}</p>
        <div className="flex items-center gap-2 shrink-0">
          {summary && (
            <span className="inline-flex items-center rounded-full border bg-muted/60 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
              {summary.entry_count} {t.totalEntriesBadge}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void fetchSummary(appliedStart, appliedEnd)}
            disabled={loading}
            className="h-8 text-xs gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? t.refreshing : t.refresh}</span>
          </Button>
        </div>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <WifiOff className="size-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <p className="leading-relaxed">{t.offlineBanner}</p>
        </div>
      )}

      {/* Date Filter Bar */}
      <div className="rounded-2xl border bg-card p-3 sm:p-4 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'all', label: t.filterAll },
              { id: '7d', label: t.filter7d },
              { id: '30d', label: t.filter30d },
            ] as const).map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handlePresetClick(item.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-primary text-primary-foreground shadow-2xs'
                      : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground min-w-0 flex-1 sm:flex-none">
              <span className="flex items-center gap-1">
                <Calendar className="size-3" />
                {t.filterFrom}
              </span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPreset('custom');
                }}
                className="h-8 w-full sm:w-36 rounded-lg border bg-background px-2 text-xs text-foreground"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground min-w-0 flex-1 sm:flex-none">
              <span className="flex items-center gap-1">
                <Calendar className="size-3" />
                {t.filterTo}
              </span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setPreset('custom');
                }}
                className="h-8 w-full sm:w-36 rounded-lg border bg-background px-2 text-xs text-foreground"
              />
            </label>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={handleApplyCustomDates}
              className="h-8 text-xs cursor-pointer"
            >
              {t.filterApply}
            </Button>
          </div>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div className="rounded-2xl border bg-card p-10 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="size-6 animate-spin text-primary" />
          <p className="text-xs font-medium">{t.loading}</p>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="size-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground">{t.errorTitle}</h3>
              <p className="mt-1 text-xs text-muted-foreground break-words">{error}</p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void fetchSummary(appliedStart, appliedEnd)}
            className="shrink-0 text-xs cursor-pointer"
          >
            <RefreshCw className="size-3.5 mr-1.5" />
            {t.retry}
          </Button>
        </div>
      )}

      {/* KPI Summary Strip */}
      {!loading && !error && summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-2xl border border-emerald-500/25 bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {t.totalIn}
              </span>
              <span className="grid size-7 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <ArrowDownLeft className="size-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold font-sora text-emerald-700 dark:text-emerald-400 break-words">
              {formatPaiseInr(summary.total_in_paise)}
            </p>
          </div>

          <div className="rounded-2xl border border-rose-500/25 bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                {t.totalOut}
              </span>
              <span className="grid size-7 place-items-center rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <ArrowUpRight className="size-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold font-sora text-rose-700 dark:text-rose-400 break-words">
              {formatPaiseInr(summary.total_out_paise)}
            </p>
          </div>

          <div className="rounded-2xl border border-amber-500/25 bg-card p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                {t.nonCash}
              </span>
              <span className="grid size-7 place-items-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <CreditCard className="size-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold font-sora text-amber-700 dark:text-amber-400 break-words">
              {formatPaiseInr(summary.non_cash_paise)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">{t.nonCashNote}</p>
          </div>

          <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                {t.expectedCash}
              </span>
              <span className="grid size-7 place-items-center rounded-lg bg-primary/15 text-primary">
                <Wallet className="size-4" />
              </span>
            </div>
            <p className="mt-2 text-2xl font-bold font-sora text-primary break-words">
              {formatPaiseInr(summary.expected_drawer_cash_paise)}
            </p>
            <p className="mt-1 text-[11px] font-medium text-muted-foreground">{t.expectedCashNote}</p>
          </div>
        </div>
      )}

      {/* Empty State */}
      {isEmpty && (
        <div className="rounded-2xl border bg-card p-8 text-center">
          <Wallet className="size-8 mx-auto text-muted-foreground/60" />
          <h3 className="mt-3 text-sm font-bold text-foreground">{t.emptyTitle}</h3>
          <p className="mt-1 text-xs text-muted-foreground max-w-md mx-auto">{t.emptyDesc}</p>
        </div>
      )}

      {/* Sources & Spending by Category */}
      {!loading && !error && summary && summary.entry_count > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs min-w-0">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-bold font-sora text-foreground">{t.sourcesTitle}</h2>
              <span className="text-[10px] text-muted-foreground hidden sm:inline">
                {t.clickToInspect}
              </span>
            </div>
            {summary.sources.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4">{t.noSources}</p>
            ) : (
              <div className="space-y-2">
                {summary.sources.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() =>
                      setDrilldown({
                        title: `${row.category} (${t.dirIn})`,
                        subtitle: `${formatPaiseInr(row.total_paise)} • ${row.count} ${t.entriesLabel}`,
                        entries: row.entries,
                      })
                    }
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/60 hover:bg-emerald-500/5 hover:border-emerald-500/40 px-3 py-2.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">{row.category}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {row.count} {t.entriesLabel}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {formatPaiseInr(row.total_paise)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs min-w-0">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-bold font-sora text-foreground">{t.spendingTitle}</h2>
              <span className="text-[10px] text-muted-foreground hidden sm:inline">
                {t.clickToInspect}
              </span>
            </div>
            {summary.spending.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4">{t.noSpending}</p>
            ) : (
              <div className="space-y-2">
                {summary.spending.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() =>
                      setDrilldown({
                        title: `${row.category} (${t.dirOut})`,
                        subtitle: `${formatPaiseInr(row.total_paise)} • ${row.count} ${t.entriesLabel}`,
                        entries: row.entries,
                      })
                    }
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/60 hover:bg-rose-500/5 hover:border-rose-500/40 px-3 py-2.5 text-left transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">{row.category}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {row.count} {t.entriesLabel}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-rose-700 dark:text-rose-400 shrink-0">
                      {formatPaiseInr(row.total_paise)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Breakdown by Payment Method */}
      {!loading && !error && summary && (
        <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-3">
            <h2 className="text-sm font-bold font-sora text-foreground">{t.byMethodTitle}</h2>
            <p className="text-[11px] text-muted-foreground">{t.clickToInspect}</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
            {summary.by_payment_method.map((pm) => {
              const meta = methodMeta[pm.method];
              const Icon = meta.icon;
              return (
                <button
                  key={pm.method}
                  type="button"
                  onClick={() =>
                    setDrilldown({
                      title: `${meta.label}`,
                      subtitle: `${formatPaiseInr(pm.total_paise)} • ${pm.count} ${t.entriesLabel}`,
                      entries: pm.entries,
                    })
                  }
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all hover:shadow-xs cursor-pointer min-w-0 ${meta.tone}`}
                >
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className="text-xs font-bold truncate">{meta.label}</span>
                    <Icon className="size-4 shrink-0" />
                  </div>
                  <p className="mt-2 text-base sm:text-lg font-bold font-sora text-foreground break-words">
                    {formatPaiseInr(pm.total_paise)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {pm.count} {t.entriesLabel}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Compact Lower Grid: Duplicate-Protected Add Entry + Reconciliation Check */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Quick Duplicate-Protected Add Entry Form (Collapsible) */}
        <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs min-w-0">
          <button
            type="button"
            onClick={() => setEntryFormOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="grid size-8 place-items-center rounded-xl bg-primary/10 text-primary shrink-0">
                <Plus className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-bold font-sora text-foreground truncate">
                  {t.addEntryTitle}
                </h2>
                <p className="text-[11px] text-muted-foreground">{t.addEntryDesc}</p>
              </div>
            </div>
            {entryFormOpen ? (
              <ChevronUp className="size-4 text-muted-foreground shrink-0" />
            ) : (
              <ChevronDown className="size-4 text-muted-foreground shrink-0" />
            )}
          </button>

          {entryFormOpen && (
            <form onSubmit={(e) => void handleCheckAndSave(e)} className="mt-4 pt-4 border-t space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldAmount}</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={entryAmount}
                    onChange={(e) => setEntryAmount(e.target.value)}
                    placeholder="500"
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldDirection}</span>
                  <select
                    value={entryDirection}
                    onChange={(e) => {
                      const dir = e.target.value as 'in' | 'out' | 'none';
                      setEntryDirection(dir);
                      if (dir === 'in' && entryCategory === 'Other') setEntryCategory('Sales');
                      if (dir === 'out' && entryCategory === 'Sales') setEntryCategory('Other');
                      if (dir === 'none') setEntryCategory('Credit Sale');
                    }}
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  >
                    <option value="in">{t.dirIn} (in)</option>
                    <option value="out">{t.dirOut} (out)</option>
                    <option value="none">{t.dirNone} (none)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldCategory}</span>
                  <input
                    type="text"
                    required
                    value={entryCategory}
                    onChange={(e) => setEntryCategory(e.target.value)}
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldMethod}</span>
                  <select
                    value={entryMethod}
                    onChange={(e) => setEntryMethod(e.target.value as 'cash' | 'upi' | 'credit' | 'bill')}
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  >
                    <option value="cash">{t.methodCash}</option>
                    <option value="upi">{t.methodUpi}</option>
                    <option value="credit">{t.methodCredit}</option>
                    <option value="bill">{t.methodBill}</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldParty}</span>
                  <input
                    type="text"
                    value={entryParty}
                    onChange={(e) => setEntryParty(e.target.value)}
                    placeholder={t.fieldPartyPlaceholder}
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                  <span>{t.fieldDate}</span>
                  <input
                    type="date"
                    required
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                <span>{t.fieldNote}</span>
                <input
                  type="text"
                  value={entryNote}
                  onChange={(e) => setEntryNote(e.target.value)}
                  placeholder={t.fieldNotePlaceholder}
                  className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                />
              </label>

              {/* Duplicate Warning — Strictly Blocks Auto-Save */}
              {dupResult && dupResult.is_duplicate && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="size-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-bold text-rose-800 dark:text-rose-200">
                        {t.duplicateBlockedTitle}
                      </p>
                      <p className="text-rose-700 dark:text-rose-300 mt-0.5">
                        {dupResult.message}
                      </p>
                      {dupResult.matching_ids.length > 0 && (
                        <p className="mt-1.5 font-mono text-[11px] break-all text-rose-900 dark:text-rose-100">
                          <strong>{t.matchingIdsLabel}:</strong>{' '}
                          {dupResult.matching_ids.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={savingEntry}
                      onClick={() => void persistEntryToLogbook()}
                      className="h-8 text-xs cursor-pointer"
                    >
                      {savingEntry ? (
                        <Loader2 className="size-3.5 animate-spin mr-1.5" />
                      ) : null}
                      {t.overrideAndSave}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setDupResult(null)}
                      className="h-8 text-xs cursor-pointer"
                    >
                      {t.cancel}
                    </Button>
                  </div>
                </div>
              )}

              {entryFeedback && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                    entryFeedback.type === 'ok'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {entryFeedback.type === 'ok' ? (
                    <CheckCircle2 className="size-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  )}
                  <span>{entryFeedback.text}</span>
                </div>
              )}

              <Button
                type="submit"
                size="sm"
                disabled={checkingDup || savingEntry}
                className="w-full sm:w-auto h-9 text-xs font-semibold cursor-pointer"
              >
                {checkingDup || savingEntry ? (
                  <Loader2 className="size-3.5 animate-spin mr-1.5" />
                ) : (
                  <ShieldCheck className="size-3.5 mr-1.5" />
                )}
                <span>{checkingDup ? t.checking : t.checkAndSave}</span>
              </Button>
            </form>
          )}
        </section>

        {/* Cash Reconciliation Check */}
        <section className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs min-w-0">
          <div className="flex items-center gap-2.5 mb-3">
            <span className="grid size-8 place-items-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">
              <Scale className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold font-sora text-foreground">{t.reconcileTitle}</h2>
              <p className="text-[11px] text-muted-foreground">{t.reconcileDesc}</p>
            </div>
          </div>

          <form onSubmit={(e) => void handleReconcileSubmit(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                <span>{t.countedCashLabel}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={countedCashInput}
                  onChange={(e) => setCountedCashInput(e.target.value)}
                  placeholder="0"
                  className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-foreground">
                <span>
                  {t.billDueLabel}{' '}
                  <span className="text-muted-foreground font-normal">({t.optionalLabel})</span>
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={billDueInput}
                  onChange={(e) => setBillDueInput(e.target.value)}
                  placeholder="0"
                  className="h-9 rounded-lg border bg-background px-3 text-xs text-foreground"
                />
              </label>
            </div>

            <Button
              type="submit"
              size="sm"
              disabled={reconciling}
              className="w-full sm:w-auto h-9 text-xs font-semibold cursor-pointer"
            >
              {reconciling ? (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              ) : (
                <Scale className="size-3.5 mr-1.5" />
              )}
              <span>{reconciling ? t.checkingVerdict : t.checkVerdictBtn}</span>
            </Button>
          </form>

          {reconcileError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              <AlertTriangle className="size-4 shrink-0 mt-0.5" />
              <span>{reconcileError}</span>
            </div>
          )}

          {reconcileResult && (
            <div className="mt-4 rounded-xl border bg-background/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${verdictBadgeStyle(
                    reconcileResult.verdict
                  )}`}
                >
                  {reconcileResult.verdict === 'INFORM'
                    ? t.verdictInform
                    : reconcileResult.verdict === 'WARN'
                      ? t.verdictWarn
                      : reconcileResult.verdict === 'ASK'
                        ? t.verdictAsk
                        : t.verdictAbstain}
                </span>
                {reconcileResult.status && (
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {reconcileResult.status}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border bg-card p-2">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {t.verdictExpected}
                  </p>
                  <p className="mt-0.5 text-xs sm:text-sm font-bold font-sora text-foreground break-words">
                    {formatPaiseInr(reconcileResult.expected_paise)}
                  </p>
                </div>
                <div className="rounded-lg border bg-card p-2">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {t.verdictCounted}
                  </p>
                  <p className="mt-0.5 text-xs sm:text-sm font-bold font-sora text-foreground break-words">
                    {formatPaiseInr(reconcileResult.counted_paise)}
                  </p>
                </div>
                <div className="rounded-lg border bg-card p-2">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {t.verdictResidual}
                  </p>
                  <p
                    className={`mt-0.5 text-xs sm:text-sm font-bold font-sora break-words ${
                      reconcileResult.residual_paise === 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatPaiseInr(reconcileResult.residual_paise)}
                  </p>
                </div>
              </div>

              {reconcileResult.warning && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p>{reconcileResult.warning}</p>
                    <p className="text-[11px] opacity-80">{t.verdictMismatchNote}</p>
                  </div>
                </div>
              )}

              {!reconcileResult.warning && reconcileResult.message && (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {reconcileResult.message}
                </p>
              )}

              {reconcileResult.question && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs font-medium text-foreground">
                  {reconcileResult.question}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Drilldown Modal for Inspecting Exact Underlying Entries */}
      {drilldown && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setDrilldown(null)}
        >
          <div
            className="w-full sm:max-w-2xl max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl border bg-card shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <h3 className="text-sm font-bold font-sora text-foreground truncate">
                  {drilldown.title}
                </h3>
                <p className="text-[11px] text-muted-foreground">{drilldown.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrilldown(null)}
                aria-label={t.close}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
              {drilldown.entries.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">{t.emptyTitle}</p>
              ) : (
                drilldown.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border bg-background/60 p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-foreground truncate">
                          {entry.party || t.unknownLabel}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {entry.date || '—'} • {entry.category}
                        </p>
                      </div>
                      <span
                        className={`text-sm font-bold font-sora shrink-0 ${
                          entry.direction === 'in'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : entry.direction === 'out'
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {formatPaiseInr(entry.amount_paise)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                      <span className={`rounded-md px-2 py-0.5 ${methodMeta[entry.payment_method].badge}`}>
                        {entry.raw_payment_method || t.unknownLabel}
                      </span>
                      <span className="rounded-md bg-muted px-2 py-0.5 text-muted-foreground">
                        {directionLabel(entry.direction)}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground truncate max-w-full">
                        {entry.id}
                      </span>
                    </div>

                    {entry.note && (
                      <p className="text-[11px] text-muted-foreground break-words">{entry.note}</p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="border-t px-4 py-3 sm:px-5 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDrilldown(null)}
                className="h-8 text-xs cursor-pointer"
              >
                {t.close}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
