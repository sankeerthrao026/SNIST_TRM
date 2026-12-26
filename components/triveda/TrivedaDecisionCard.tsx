'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { speakTextWithGeminiFallback, stopActiveTtsPlayback } from '@/lib/voice/tts';
import { Button } from '@/components/ui/button';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FilePlus2,
  HelpCircle,
  Loader2,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Volume2,
  VolumeX,
} from 'lucide-react';

type Verdict = 'WARN' | 'ASK' | 'INFORM' | 'ABSTAIN';
type EntryType = 'CASH' | 'UPI' | 'CREDIT' | 'BILL';

interface ReconcileResponse {
  id?: string;
  counted_cash_paise?: number | null;
  counted_cash_display?: string;
  expected_ledger_paise?: number;
  expected_ledger_display?: string;
  residual_paise?: number | null;
  residual_display?: string;
  status?: 'MATCHED' | 'UNEXPLAINED_MISMATCH' | 'RECOUNT_REQUIRED' | string;
  message?: string;
}

interface DecisionQuestion {
  uncertainty_id: string;
  label: string;
  question: string;
  due_date?: string | null;
  impact_paise?: number;
  impact_display?: string;
}

interface EvaluatedAction {
  id: string;
  label: string;
  rank: number;
  delta_paise: number;
  worst_min_balance_paise: number;
  worst_shortage_paise: number;
  covers_all_branches: boolean;
  operational_penalty?: number;
}

interface ActionEvaluation {
  verdict: Verdict;
  deferred: boolean;
  reason: string;
  actions: EvaluatedAction[];
  recommended_action?: EvaluatedAction | null;
}

interface DecisionResponse {
  decision_id: string;
  verdict: Verdict;
  reason?: string;
  summary?: string;
  question?: DecisionQuestion | null;
  branches_kept_open?: boolean;
  action_evaluation?: ActionEvaluation;
  simulation?: {
    worst_min_balance_paise?: number;
    best_min_balance_paise?: number;
    path_count?: number;
    exceeds_cap?: boolean;
  } | null;
}

interface EvidenceDraftResponse {
  draft_id: string;
  status: string;
  committed?: boolean;
  replay?: boolean;
  duplicate_warning?: boolean;
  duplicate_match_ids?: string[];
  blocking_flags?: string[];
  can_confirm?: boolean;
  draft?: {
    amount_paise?: number | null;
    date?: string;
    counterparty?: string;
    entry_type?: string;
    idempotency_key?: string;
  };
  record?: {
    idempotency_key?: string;
    amount_paise?: number;
  };
}

interface MonitoringSummary {
  errors: number;
  fallbacks: number;
  mismatches: number;
  duplicate_suppressions?: number;
  internal_p95_ms: number;
  p95_ms?: number;
  status?: string;
}

export interface TrivedaDecisionCardProps {
  compact?: boolean;
  mode?: 'overview' | 'alerts';
}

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

function formatPaiseINR(paise: number | null | undefined): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return '—';
  const sign = paise < 0 ? '-' : '';
  const absPaise = Math.abs(Math.round(paise));
  const rupees = Math.floor(absPaise / 100);
  const rem = absPaise % 100;
  const formattedRupees = rupees.toLocaleString('en-IN');
  return `${sign}₹${formattedRupees}.${String(rem).padStart(2, '0')}`;
}

function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val < 0) return null;
  return Math.round(val * 100);
}

const VERDICT_META: Record<
  Verdict,
  { label: string; badgeClass: string; borderClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  WARN: {
    label: 'WARN',
    badgeClass: 'bg-rose-500/15 text-rose-800 dark:text-rose-200 border-rose-500/40',
    borderClass: 'border-rose-300/80 dark:border-rose-800/70 bg-rose-50/40 dark:bg-rose-950/20',
    icon: ShieldAlert,
  },
  ASK: {
    label: 'ASK',
    badgeClass: 'bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-500/40',
    borderClass: 'border-amber-300/80 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20',
    icon: HelpCircle,
  },
  INFORM: {
    label: 'INFORM',
    badgeClass: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border-emerald-500/40',
    borderClass: 'border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20',
    icon: ShieldCheck,
  },
  ABSTAIN: {
    label: 'ABSTAIN',
    badgeClass: 'bg-slate-500/15 text-slate-800 dark:text-slate-200 border-slate-400/50',
    borderClass: 'border-slate-300/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40',
    icon: ShieldQuestion,
  },
};

const CARD_COPY = {
  en: {
    titleAlerts: 'TriVeda Cash-Safety Decision Gate',
    titleOverview: 'Cash-Safety Check',
    subtitle: 'Exact paise reconciliation • Expected ledger net:',
    telemetryOffline: 'telemetry offline',
    countedCash: 'Counted Drawer Cash (₹)',
    countedCashPh: 'e.g. 5000',
    billDue: 'Bill Due (₹)',
    billDuePh: 'e.g. 6000',
    priorPayment: 'Possible Prior Payment (₹)',
    priorPaymentPh: 'e.g. 2000',
    optional: '(optional)',
    runCheck: 'Run Cash-Safety Check',
    checking: 'Checking...',
    validCounted: 'Enter a valid non-negative rupee amount for Counted Drawer Cash.',
    validBill: 'Enter a valid non-negative rupee amount for Bill Due.',
    validPrior: 'Enter a valid non-negative rupee amount for Possible Prior Payment.',
    priorExceedsBill: 'Possible Prior Payment cannot exceed Bill Due.',
    backendOffline:
      'TriVeda decision backend is currently offline. Your existing screen data remains intact; try again when the server is running.',
    diff: 'Diff:',
    bothBranchesOpen: 'Both branches kept open',
    worstCaseBalance: 'Worst-case balance',
    singleQuestionTitle: 'Single Decision-Changing Question',
    yesPaid: 'Yes, Paid',
    noNotPaid: 'No, Not Paid',
    unsureKeepBoth: 'Unsure (Keep Both Open)',
    stopReading: 'Stop reading',
    readAloud: 'Read question aloud',
    rankedActions: 'Ranked Feasible Actions',
    worstShortage: 'Worst shortage:',
    abstainDeferred: 'Action recommendations are deferred while verdict is ABSTAIN.',
    draftTitle: 'Draft Evidence Confirmation',
    neverAutoCommits: '(never auto-commits)',
    amountLabel: 'Amount (₹)',
    amountPh: 'e.g. 1250',
    dateLabel: 'Date',
    counterpartyLabel: 'Counterparty',
    counterpartyPh: 'Supplier / Customer',
    entryTypeLabel: 'Entry Type',
    validateDraft: 'Validate Draft',
    validating: 'Validating...',
    confirmSave: 'Confirm & Save',
    saving: 'Saving...',
    duplicateWarning: 'Duplicate warning: matching record already exists in drafts or confirmed ledger.',
    blockingFlags: 'Blocking flags:',
    confirmedReplay: 'Already confirmed earlier (duplicate suppressed).',
    confirmedSaved: 'Confirmed and saved to ledger.',
    evidenceOfflineDraft: 'Evidence backend is offline. Draft was not saved.',
    evidenceOfflineConfirm: 'Evidence backend is offline. Nothing was committed.',
    clarifyOffline: 'Unable to reach backend to record clarification. No assumption was made.',
    verdicts: {
      WARN: 'WARN',
      ASK: 'ASK',
      INFORM: 'INFORM',
      ABSTAIN: 'ABSTAIN',
    },
    reconcileStatus: {
      MATCHED: 'MATCHED',
      UNEXPLAINED_MISMATCH: 'UNEXPLAINED_MISMATCH',
      RECOUNT_REQUIRED: 'RECOUNT_REQUIRED',
    } as Record<string, string>,
  },
  te: {
    titleAlerts: 'త్రివేద నగదు-భద్రత నిర్ణయ ద్వారం',
    titleOverview: 'నగదు-భద్రత తనిఖీ',
    subtitle: 'ఖచ్చితమైన పైసా సరిపోలిక • అంచనా లెడ్జర్ నికర మొత్తం:',
    telemetryOffline: 'టెలిమెట్రీ ఆఫ్‌లైన్',
    countedCash: 'లెక్కించిన డ్రాయర్ నగదు (₹)',
    countedCashPh: 'ఉదా. 5000',
    billDue: 'చెల్లించాల్సిన బిల్లు (₹)',
    billDuePh: 'ఉదా. 6000',
    priorPayment: 'ముందుగా చెల్లించి ఉండవచ్చా? (₹)',
    priorPaymentPh: 'ఉదా. 2000',
    optional: '(ఐచ్ఛికం)',
    runCheck: 'నగదు-భద్రత తనిఖీ చేయండి',
    checking: 'తనిఖీ జరుగుతోంది...',
    validCounted: 'లెక్కించిన డ్రాయర్ నగదుకు సరైన మొత్తాన్ని నమోదు చేయండి.',
    validBill: 'చెల్లించాల్సిన బిల్లుకు సరైన మొత్తాన్ని నమోదు చేయండి.',
    validPrior: 'ముందు చెల్లింపుకు సరైన మొత్తాన్ని నమోదు చేయండి.',
    priorExceedsBill: 'ముందు చెల్లింపు బిల్లు మొత్తాన్ని మించకూడదు.',
    backendOffline:
      'త్రివేద బ్యాకెండ్ ప్రస్తుతం ఆఫ్‌లైన్‌లో ఉంది. మీ స్క్రీన్ డేటా సురక్షితంగా ఉంది; సర్వర్ అందుబాటులోకి వచ్చాక మళ్ళీ ప్రయత్నించండి.',
    diff: 'తేడా:',
    bothBranchesOpen: 'రెండు అవకాశాలు తెరిచి ఉంచబడ్డాయి',
    worstCaseBalance: 'కనీస (రిస్క్) నిల్వ',
    singleQuestionTitle: 'నిర్ణయాన్ని మార్చే ముఖ్య ప్రశ్న',
    yesPaid: 'అవును, చెల్లించాము',
    noNotPaid: 'కాదు, చెల్లించలేదు',
    unsureKeepBoth: 'తెలియదు (రెండూ ఉంచండి)',
    stopReading: 'చదవడం ఆపండి',
    readAloud: 'ప్రశ్నను బిగ్గరగా చదవండి',
    rankedActions: 'అనుకూల చర్యల క్రమం',
    worstShortage: 'అత్యధిక లోటు:',
    abstainDeferred: 'తీర్పు ABSTAIN గా ఉన్నందున చర్యల సిఫార్సులు నిలిపివేయబడ్డాయి.',
    draftTitle: 'డ్రాఫ్ట్ ఆధార నిర్ధారణ',
    neverAutoCommits: '(స్వయంగా సేవ్ కాదు)',
    amountLabel: 'మొత్తం (₹)',
    amountPh: 'ఉదా. 1250',
    dateLabel: 'తేదీ',
    counterpartyLabel: 'వ్యాపారి / కస్టమర్',
    counterpartyPh: 'సరఫరాదారు / కస్టమర్',
    entryTypeLabel: 'ఎంట్రీ రకం',
    validateDraft: 'డ్రాఫ్ట్ తనిఖీ చేయండి',
    validating: 'తనిఖీ అవుతోంది...',
    confirmSave: 'నిర్ధారించి సేవ్ చేయండి',
    saving: 'సేవ్ అవుతోంది...',
    duplicateWarning: 'నకిలీ హెచ్చరిక: ఇదే రికార్డ్ ఇప్పటికే డ్రాఫ్ట్ లేదా లెడ్జర్‌లో ఉంది.',
    blockingFlags: 'అడ్డుకునే సూచనలు:',
    confirmedReplay: 'ఇప్పటికే నిర్ధారించబడింది (నకిలీ నిరోధించబడింది).',
    confirmedSaved: 'నిర్ధారించి లెడ్జర్‌లో సేవ్ చేయబడింది.',
    evidenceOfflineDraft: 'ఆధారాల బ్యాకెండ్ ఆఫ్‌లైన్‌లో ఉంది. డ్రాఫ్ట్ సేవ్ కాలేదు.',
    evidenceOfflineConfirm: 'ఆధారాల బ్యాకెండ్ ఆఫ్‌లైన్‌లో ఉంది. ఏదీ నమోదు కాలేదు.',
    clarifyOffline: 'సమాధానం నమోదు చేయడానికి బ్యాకెండ్ అందుబాటులో లేదు. ఎటువంటి ఊహ చేయబడలేదు.',
    verdicts: {
      WARN: 'హెచ్చరిక (WARN)',
      ASK: 'ప్రశ్న (ASK)',
      INFORM: 'సమాచారం (INFORM)',
      ABSTAIN: 'నిలిపివేత (ABSTAIN)',
    },
    reconcileStatus: {
      MATCHED: 'సరిపోయింది',
      UNEXPLAINED_MISMATCH: 'వివరించని తేడా',
      RECOUNT_REQUIRED: 'మళ్ళీ లెక్కించండి',
    } as Record<string, string>,
  },
  hi: {
    titleAlerts: 'त्रिवेद नकद-सुरक्षा निर्णय गेट',
    titleOverview: 'नकद-सुरक्षा जांच',
    subtitle: 'सटीक पैसा मिलान • अपेक्षित खाता शुद्ध राशि:',
    telemetryOffline: 'टेलीमेट्री ऑफ़लाइन',
    countedCash: 'गिनी गई दराज नकदी (₹)',
    countedCashPh: 'जैसे 5000',
    billDue: 'बकाया बिल (₹)',
    billDuePh: 'जैसे 6000',
    priorPayment: 'संभावित पूर्व भुगतान (₹)',
    priorPaymentPh: 'जैसे 2000',
    optional: '(वैकल्पिक)',
    runCheck: 'नकद-सुरक्षा जांच करें',
    checking: 'जांच हो रही है...',
    validCounted: 'गिनी गई दराज नकदी के लिए सही राशि दर्ज करें।',
    validBill: 'बकाया बिल के लिए सही राशि दर्ज करें।',
    validPrior: 'संभावित पूर्व भुगतान के लिए सही राशि दर्ज करें।',
    priorExceedsBill: 'पूर्व भुगतान बकाया बिल से अधिक नहीं हो सकता।',
    backendOffline:
      'त्रिवेद निर्णय बैकएंड अभी ऑफ़लाइन है। आपका मौजूदा डेटा सुरक्षित है; सर्वर चालू होने पर फिर प्रयास करें।',
    diff: 'अंतर:',
    bothBranchesOpen: 'दोनों स्थितियां खुली रखी गईं',
    worstCaseBalance: 'सबसे कम (जोखिम) शेष',
    singleQuestionTitle: 'निर्णय बदलने वाला मुख्य प्रश्न',
    yesPaid: 'हाँ, भुगतान किया',
    noNotPaid: 'नहीं, भुगतान नहीं हुआ',
    unsureKeepBoth: 'पक्का नहीं (दोनों खुले रखें)',
    stopReading: 'पढ़ना रोकें',
    readAloud: 'प्रश्न सुनें',
    rankedActions: 'अनुशंसित कार्य (क्रम में)',
    worstShortage: 'अधिकतम कमी:',
    abstainDeferred: 'निर्णय ABSTAIN होने के कारण कार्य सुझाव रोके गए हैं।',
    draftTitle: 'ड्राफ्ट प्रमाण पुष्टि',
    neverAutoCommits: '(अपने आप सेव नहीं होता)',
    amountLabel: 'राशि (₹)',
    amountPh: 'जैसे 1250',
    dateLabel: 'तिथि',
    counterpartyLabel: 'लेन-देन पक्ष',
    counterpartyPh: 'आपूर्तिकर्ता / ग्राहक',
    entryTypeLabel: 'एंट्री प्रकार',
    validateDraft: 'ड्राफ्ट जांचें',
    validating: 'जांच हो रही है...',
    confirmSave: 'पुष्टि करें और सहेजें',
    saving: 'सहेजा जा रहा है...',
    duplicateWarning: 'डुप्लीकेट चेतावनी: मिलता-जुलता रिकॉर्ड पहले से मौजूद है।',
    blockingFlags: 'रुकावट कारण:',
    confirmedReplay: 'पहले ही पुष्टि की जा चुकी है (डुप्लीकेट रोका गया)।',
    confirmedSaved: 'पुष्टि कर खाते में सहेजा गया।',
    evidenceOfflineDraft: 'प्रमाण बैकएंड ऑफ़लाइन है। ड्राफ्ट सहेजा नहीं गया।',
    evidenceOfflineConfirm: 'प्रमाण बैकएंड ऑफ़लाइन है। कुछ भी दर्ज नहीं हुआ।',
    clarifyOffline: 'स्पष्टीकरण दर्ज करने हेतु बैकएंड उपलब्ध नहीं है। कोई अनुमान नहीं लगाया गया।',
    verdicts: {
      WARN: 'चेतावनी (WARN)',
      ASK: 'पूछें (ASK)',
      INFORM: 'सूचना (INFORM)',
      ABSTAIN: 'स्थगित (ABSTAIN)',
    },
    reconcileStatus: {
      MATCHED: 'मिलान हुआ',
      UNEXPLAINED_MISMATCH: 'अस्पष्ट अंतर',
      RECOUNT_REQUIRED: 'फिर से गिनें',
    } as Record<string, string>,
  },
} as const;

export function TrivedaDecisionCard({ compact = false, mode = 'overview' }: TrivedaDecisionCardProps) {
  const { entries, language, retryLoadUserData, refreshBackendData } = useApp();
  const isAlertsMode = mode === 'alerts';
  const copy = language === 'te' ? CARD_COPY.te : language === 'hi' ? CARD_COPY.hi : CARD_COPY.en;

  const expectedLedgerPaise = useMemo(() => {
    let netRupees = 0;
    for (const e of entries) {
      if (e.type === 'income') netRupees += e.amount;
      else netRupees -= e.amount;
    }
    return Math.round(netRupees * 100);
  }, [entries]);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // Cash-safety check inputs
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [billDueInput, setBillDueInput] = useState<string>('');
  const [priorPaymentInput, setPriorPaymentInput] = useState<string>('');
  const [checking, setChecking] = useState<boolean>(false);
  const [clarifying, setClarifying] = useState<boolean>(false);
  const [apiFallbackNote, setApiFallbackNote] = useState<string | null>(null);
  const [validationNote, setValidationNote] = useState<string | null>(null);

  // Server responses
  const [reconcileResult, setReconcileResult] = useState<ReconcileResponse | null>(null);
  const [decisionResult, setDecisionResult] = useState<DecisionResponse | null>(null);
  const [monitoring, setMonitoring] = useState<MonitoringSummary | null>(null);

  // Voice playback state for ASK question
  const [speaking, setSpeaking] = useState<boolean>(false);
  const stopSpeechRef = useRef<(() => void) | null>(null);

  // Collapsible Evidence Draft Gate state
  const [draftOpen, setDraftOpen] = useState<boolean>(false);
  const [draftAmountInput, setDraftAmountInput] = useState<string>('');
  const [draftDate, setDraftDate] = useState<string>(todayIso);
  const [draftCounterparty, setDraftCounterparty] = useState<string>('');
  const [draftEntryType, setDraftEntryType] = useState<EntryType>('CASH');
  const [draftLoading, setDraftLoading] = useState<boolean>(false);
  const [confirmLoading, setConfirmLoading] = useState<boolean>(false);
  const [draftResult, setDraftResult] = useState<EvidenceDraftResponse | null>(null);
  const [draftStatusMsg, setDraftStatusMsg] = useState<string | null>(null);
  const [draftErrorMsg, setDraftErrorMsg] = useState<string | null>(null);

  const apiBase = useMemo(() => resolveApiBase(), []);

  const fetchMonitoring = useCallback(async () => {
    try {
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/monitoring/summary`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) return;
      const data = (await res.json()) as MonitoringSummary;
      setMonitoring(data);
    } catch {
      // Offline / backend unavailable — keep card clean without errors
    }
  }, [apiBase]);

  useEffect(() => {
    fetchMonitoring();
    return () => {
      stopActiveTtsPlayback();
    };
  }, [fetchMonitoring]);

  const handleRunCashSafetyCheck = async () => {
    setValidationNote(null);
    setApiFallbackNote(null);

    const countedPaise = countedCashInput.trim() === '' ? null : parseRupeesToPaise(countedCashInput);
    if (countedCashInput.trim() !== '' && countedPaise === null) {
      setValidationNote(copy.validCounted);
      return;
    }

    const billPaise = billDueInput.trim() === '' ? 0 : parseRupeesToPaise(billDueInput);
    if (billDueInput.trim() !== '' && billPaise === null) {
      setValidationNote(copy.validBill);
      return;
    }

    const priorPaise = priorPaymentInput.trim() === '' ? 0 : parseRupeesToPaise(priorPaymentInput);
    if (priorPaymentInput.trim() !== '' && priorPaise === null) {
      setValidationNote(copy.validPrior);
      return;
    }

    if ((priorPaise ?? 0) > (billPaise ?? 0)) {
      setValidationNote(copy.priorExceedsBill);
      return;
    }

    const obligations: Array<Record<string, unknown>> = [];
    const uncertainties: Array<Record<string, unknown>> = [];

    if ((billPaise ?? 0) > 0 && (priorPaise ?? 0) > 0) {
      uncertainties.push({
        id: 'prior_payment_check',
        label: 'Bill Prior Payment',
        kind: 'prior_payment',
        bill_paise: billPaise,
        prior_payment_paise: priorPaise,
        due_date: todayIso,
        question: `Was the prior payment of ${formatPaiseINR(priorPaise)} toward the ${formatPaiseINR(billPaise)} bill already paid from outside the counted drawer cash?`,
      });
    } else if ((billPaise ?? 0) > 0) {
      obligations.push({
        id: 'bill_due_1',
        label: 'Bill Due',
        type: 'bill',
        amount_paise: billPaise,
        due_date: todayIso,
      });
    }

    setChecking(true);
    try {
      const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
      const [recRes, decRes] = await Promise.all([
        fetch(`${apiBase}/reconcile`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            counted_cash_paise: countedPaise,
            expected_ledger_paise: expectedLedgerPaise,
            reliability: countedPaise === null ? 'unreliable' : 'verified',
            verified_by: 'owner',
          }),
        }),
        fetch(`${apiBase}/decision/assess`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            counted_cash_paise: countedPaise,
            reliability: countedPaise === null ? 'unreliable' : 'verified',
            conflicting_evidence: false,
            obligations,
            uncertainties,
            fixed_assignments: {},
            candidate_actions: [],
          }),
        }),
      ]);

      if (!recRes.ok || !decRes.ok) {
        setApiFallbackNote(
          `Cash-safety backend returned HTTP ${!recRes.ok ? recRes.status : decRes.status}. Showing no estimated numbers — please retry when the API is reachable.`
        );
        return;
      }

      const [recData, decData] = await Promise.all([
        recRes.json() as Promise<ReconcileResponse>,
        decRes.json() as Promise<DecisionResponse>,
      ]);

      setReconcileResult(recData);
      setDecisionResult(decData);
      fetchMonitoring();
    } catch {
      setApiFallbackNote(copy.backendOffline);
    } finally {
      setChecking(false);
    }
  };

  const handleClarify = async (answer: 'yes' | 'no' | 'unsure') => {
    if (!decisionResult?.decision_id) return;
    setClarifying(true);
    setApiFallbackNote(null);
    try {
      const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
      const res = await fetch(`${apiBase}/decision/clarify`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          decision_id: decisionResult.decision_id,
          answer,
          candidate_actions: [],
        }),
      });
      if (!res.ok) {
        setApiFallbackNote(`Could not submit answer (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as DecisionResponse;
      setDecisionResult(data);
      fetchMonitoring();
    } catch {
      setApiFallbackNote(copy.clarifyOffline);
    } finally {
      setClarifying(false);
    }
  };

  const handleSpeakQuestion = async () => {
    const qText = decisionResult?.question?.question;
    if (!qText) return;
    if (speaking) {
      stopSpeechRef.current?.();
      stopActiveTtsPlayback();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      const headers = await getClientAuthHeaders();
      const result = await speakTextWithGeminiFallback({
        text: qText,
        language,
        headers,
        onEnd: () => setSpeaking(false),
      });
      stopSpeechRef.current = result.stop;
    } catch {
      setSpeaking(false);
    }
  };

  const handleCreateDraft = async () => {
    setDraftErrorMsg(null);
    setDraftStatusMsg(null);
    setDraftResult(null);

    const amountPaise = draftAmountInput.trim() === '' ? null : parseRupeesToPaise(draftAmountInput);
    setDraftLoading(true);
    try {
      const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
      const res = await fetch(`${apiBase}/evidence/draft`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount_paise: amountPaise,
          date: draftDate.trim() || null,
          counterparty: draftCounterparty.trim() || null,
          entry_type: draftEntryType,
          direction: draftEntryType === 'BILL' ? 'outflow' : 'outflow',
          source: 'manual',
        }),
      });
      if (!res.ok) {
        setDraftErrorMsg(`Draft validation failed (HTTP ${res.status}). Backend may be offline.`);
        return;
      }
      const data = (await res.json()) as EvidenceDraftResponse;
      setDraftResult(data);
      fetchMonitoring();
    } catch {
      setDraftErrorMsg(copy.evidenceOfflineDraft);
    } finally {
      setDraftLoading(false);
    }
  };

  const handleConfirmDraft = async () => {
    if (!draftResult?.draft_id) return;
    const idemKey =
      draftResult.draft?.idempotency_key ||
      draftResult.record?.idempotency_key ||
      `idem-${draftResult.draft_id}`;

    setConfirmLoading(true);
    setDraftErrorMsg(null);
    setDraftStatusMsg(null);
    try {
      const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
      const res = await fetch(`${apiBase}/evidence/confirm`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          draft_id: draftResult.draft_id,
          confirmed_by_human: true,
          idempotency_key: idemKey,
          commit_to_logbook: true,
        }),
      });
      if (!res.ok) {
        setDraftErrorMsg(`Confirmation rejected (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as EvidenceDraftResponse;
      setDraftResult(data);
      if (data.status === 'CONFIRMED') {
        setDraftStatusMsg(
          data.replay
            ? copy.confirmedReplay
            : copy.confirmedSaved
        );
        if (!data.replay) {
          try {
            await retryLoadUserData();
            await refreshBackendData();
          } catch {
            // Confirm already succeeded on the server; UI will reflect it on next sync.
          }
        }
      } else if (data.blocking_flags && data.blocking_flags.length > 0) {
        setDraftErrorMsg(`Blocked: ${data.blocking_flags.join(', ')}`);
      }
      fetchMonitoring();
    } catch {
      setDraftErrorMsg(copy.evidenceOfflineConfirm);
    } finally {
      setConfirmLoading(false);
    }
  };

  const verdict = decisionResult?.verdict;
  const verdictMeta = verdict ? VERDICT_META[verdict] : null;
  const VerdictIcon = verdictMeta?.icon;
  const actions = decisionResult?.action_evaluation?.actions ?? [];

  return (
    <section
      className={`rounded-2xl border border-slate-200/80 dark:border-border/80 bg-white dark:bg-card shadow-xs transition-all ${
        compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
      }`}
    >
      {/* Header + Monitoring Badge */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-border/60">
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-xl bg-primary/10 text-primary shrink-0">
            <Scale className="size-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold font-sora text-sm sm:text-base text-foreground">
                {isAlertsMode ? copy.titleAlerts : copy.titleOverview}
              </h3>
              {verdictMeta && VerdictIcon && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold tracking-wide ${verdictMeta.badgeClass}`}
                >
                  <VerdictIcon className="size-3.5" />
                  {verdict ? copy.verdicts[verdict] : verdictMeta.label}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {copy.subtitle}{' '}
              <span className="font-semibold text-foreground tabular-nums">
                {formatPaiseINR(expectedLedgerPaise)}
              </span>
            </p>
          </div>
        </div>

        {/* Monitoring Telemetry Badge */}
        <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[10px] font-medium text-muted-foreground self-start sm:self-auto">
          <Activity className="size-3 text-primary shrink-0" />
          {monitoring ? (
            <>
              <span>
                err <strong className="text-foreground tabular-nums">{monitoring.errors}</strong>
              </span>
              <span>•</span>
              <span>
                fb <strong className="text-foreground tabular-nums">{monitoring.fallbacks}</strong>
              </span>
              <span>•</span>
              <span>
                mis <strong className="text-foreground tabular-nums">{monitoring.mismatches}</strong>
              </span>
              <span>•</span>
              <span>
                p95{' '}
                <strong className="text-foreground tabular-nums">
                  {Number(monitoring.internal_p95_ms ?? monitoring.p95_ms ?? 0).toFixed(1)}ms
                </strong>
              </span>
            </>
          ) : (
            <span>{copy.telemetryOffline}</span>
          )}
        </div>
      </div>

      {/* Inputs Row */}
      <div className={`mt-4 grid gap-3 ${compact ? 'sm:grid-cols-4' : 'md:grid-cols-4'} items-end`}>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            {copy.countedCash}
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={countedCashInput}
            onChange={(e) => setCountedCashInput(e.target.value)}
            placeholder={copy.countedCashPh}
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            {copy.billDue} <span className="font-normal opacity-75">{copy.optional}</span>
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={billDueInput}
            onChange={(e) => setBillDueInput(e.target.value)}
            placeholder={copy.billDuePh}
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            {copy.priorPayment} <span className="font-normal opacity-75">{copy.optional}</span>
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={priorPaymentInput}
            onChange={(e) => setPriorPaymentInput(e.target.value)}
            placeholder={copy.priorPaymentPh}
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 tabular-nums"
          />
        </div>

        <Button
          type="button"
          onClick={handleRunCashSafetyCheck}
          disabled={checking}
          className="h-[34px] rounded-xl text-xs font-semibold cursor-pointer"
        >
          {checking ? (
            <>
              <Loader2 className="size-3.5 animate-spin mr-1.5" />
              {copy.checking}
            </>
          ) : (
            copy.runCheck
          )}
        </Button>
      </div>

      {/* Inline Validation / Offline Fallback Notes */}
      {validationNote && (
        <div className="mt-3 rounded-xl border border-amber-300/70 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="size-3.5 shrink-0" />
          <span>{validationNote}</span>
        </div>
      )}

      {apiFallbackNote && (
        <div className="mt-3 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/50 px-3 py-2 text-[11px] text-slate-700 dark:text-slate-300 flex items-center gap-2">
          <ShieldQuestion className="size-3.5 shrink-0" />
          <span>{apiFallbackNote}</span>
        </div>
      )}

      {/* Reconciliation Summary */}
      {reconcileResult && (
        <div className="mt-4 rounded-xl border border-border/70 bg-muted/30 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                reconcileResult.status === 'MATCHED'
                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                  : reconcileResult.status === 'RECOUNT_REQUIRED'
                  ? 'bg-slate-500/15 text-slate-800 dark:text-slate-200'
                  : 'bg-amber-500/15 text-amber-900 dark:text-amber-200'
              }`}
            >
              {(reconcileResult.status && copy.reconcileStatus[reconcileResult.status]) || reconcileResult.status}
            </span>
            <span className="text-muted-foreground">{reconcileResult.message}</span>
          </div>
          {typeof reconcileResult.residual_paise === 'number' && (
            <span className="font-bold text-foreground tabular-nums">
              {copy.diff} {formatPaiseINR(reconcileResult.residual_paise)}
            </span>
          )}
        </div>
      )}

      {/* Decision Verdict Card */}
      {decisionResult && verdictMeta && (
        <div className={`mt-4 rounded-xl border p-4 space-y-3 ${verdictMeta.borderClass}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${verdictMeta.badgeClass}`}>
                  {verdict ? copy.verdicts[verdict] : verdictMeta.label}
                </span>
                {decisionResult.branches_kept_open && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                    {copy.bothBranchesOpen}
                  </span>
                )}
              </div>
              <p className="text-xs text-foreground leading-relaxed">{decisionResult.summary}</p>
            </div>

            {decisionResult.simulation &&
              typeof decisionResult.simulation.worst_min_balance_paise === 'number' && (
                <div className="text-right text-[11px]">
                  <p className="text-muted-foreground">{copy.worstCaseBalance}</p>
                  <p
                    className={`font-bold font-sora tabular-nums ${
                      decisionResult.simulation.worst_min_balance_paise < 0
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {formatPaiseINR(decisionResult.simulation.worst_min_balance_paise)}
                  </p>
                </div>
              )}
          </div>

          {/* Single Decision-Changing Question (ASK state) */}
          {decisionResult.verdict === 'ASK' && decisionResult.question && (
            <div className="rounded-xl border border-amber-400/50 bg-white/80 dark:bg-card/80 p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    {copy.singleQuestionTitle}
                  </p>
                  <p className="text-xs font-semibold text-foreground leading-relaxed">
                    {decisionResult.question.question}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSpeakQuestion}
                  title={speaking ? copy.stopReading : copy.readAloud}
                  className="grid size-8 place-items-center rounded-lg border border-amber-300/70 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 shrink-0 cursor-pointer"
                >
                  {speaking ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={clarifying}
                  onClick={() => handleClarify('yes')}
                  className="rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  {copy.yesPaid}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={clarifying}
                  onClick={() => handleClarify('no')}
                  className="rounded-lg text-xs font-semibold border-rose-300 text-rose-800 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  {copy.noNotPaid}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={clarifying}
                  onClick={() => handleClarify('unsure')}
                  className="rounded-lg text-xs font-semibold border-slate-300 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {copy.unsureKeepBoth}
                </Button>
              </div>
            </div>
          )}

          {/* Ranked Feasible Actions (3-5) */}
          {actions.length > 0 && (
            <div className="pt-2 border-t border-border/50 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {copy.rankedActions}
              </p>
              <div className="space-y-1.5">
                {actions.map((action) => (
                  <div
                    key={action.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-white/80 dark:bg-card/80 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="grid size-5 place-items-center rounded-full bg-primary/10 text-primary text-[10px] font-bold shrink-0">
                        {action.rank}
                      </span>
                      <span className="font-medium text-foreground truncate">{action.label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="text-[11px] text-muted-foreground">{copy.worstShortage}</span>
                      <span
                        className={`font-bold ${
                          action.worst_shortage_paise > 0
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {formatPaiseINR(action.worst_shortage_paise)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {decisionResult.action_evaluation?.deferred && decisionResult.verdict === 'ABSTAIN' && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 italic">
              {copy.abstainDeferred}
            </p>
          )}
        </div>
      )}

      {/* Compact Collapsible Draft Evidence Confirmation Gate */}
      <div className="mt-4 border-t border-border/60 pt-3">
        <button
          type="button"
          onClick={() => setDraftOpen((prev) => !prev)}
          className="w-full flex items-center justify-between text-xs font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <FilePlus2 className="size-3.5 text-primary" />
            {copy.draftTitle}
            <span className="text-[10px] font-normal text-muted-foreground">
              {copy.neverAutoCommits}
            </span>
          </span>
          {draftOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>

        {draftOpen && (
          <div className="mt-3 rounded-xl border border-border/70 bg-muted/20 p-3.5 space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  {copy.amountLabel}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftAmountInput}
                  onChange={(e) => setDraftAmountInput(e.target.value)}
                  placeholder={copy.amountPh}
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  {copy.dateLabel}
                </label>
                <input
                  type="date"
                  value={draftDate}
                  onChange={(e) => setDraftDate(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  {copy.counterpartyLabel}
                </label>
                <input
                  type="text"
                  value={draftCounterparty}
                  onChange={(e) => setDraftCounterparty(e.target.value)}
                  placeholder={copy.counterpartyPh}
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  {copy.entryTypeLabel}
                </label>
                <select
                  value={draftEntryType}
                  onChange={(e) => setDraftEntryType(e.target.value as EntryType)}
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                >
                  <option value="CASH">CASH</option>
                  <option value="UPI">UPI</option>
                  <option value="CREDIT">CREDIT</option>
                  <option value="BILL">BILL</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={draftLoading}
                onClick={handleCreateDraft}
                className="rounded-lg text-xs font-semibold cursor-pointer"
              >
                {draftLoading ? copy.validating : copy.validateDraft}
              </Button>

              {draftResult && draftResult.status === 'DRAFT' && (
                <Button
                  type="button"
                  size="sm"
                  disabled={confirmLoading || !draftResult.can_confirm}
                  onClick={handleConfirmDraft}
                  className="rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  {confirmLoading ? copy.saving : copy.confirmSave}
                </Button>
              )}
            </div>

            {draftResult?.duplicate_warning && (
              <div className="rounded-lg border border-amber-300/80 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{copy.duplicateWarning}</span>
              </div>
            )}

            {draftResult?.blocking_flags && draftResult.blocking_flags.length > 0 && (
              <div className="rounded-lg border border-rose-300/80 bg-rose-50/70 dark:bg-rose-950/20 px-3 py-2 text-[11px] text-rose-800 dark:text-rose-200">
                <span className="font-semibold">{copy.blockingFlags} </span>
                {draftResult.blocking_flags.join(', ')}
              </div>
            )}

            {draftErrorMsg && (
              <div className="rounded-lg border border-rose-300/80 bg-rose-50/70 dark:bg-rose-950/20 px-3 py-2 text-[11px] text-rose-800 dark:text-rose-200">
                {draftErrorMsg}
              </div>
            )}

            {draftStatusMsg && (
              <div className="rounded-lg border border-emerald-300/80 bg-emerald-50/70 dark:bg-emerald-950/20 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span>{draftStatusMsg}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default TrivedaDecisionCard;
