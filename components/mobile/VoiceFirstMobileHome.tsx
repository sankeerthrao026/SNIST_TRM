'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Loader2,
  Volume2,
  VolumeX,
  RotateCcw,
  Eye,
  EyeOff,
  WalletCards,
  PlusCircle,
  MessageSquare,
  FileText,
  Send,
  CheckCircle2,
  XCircle,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  Sparkles,
  Keyboard,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { formatINR } from '@/lib/utils/currency';
import { formatIsoToDisplayDate, getTodayDisplayDate } from '@/lib/utils/date';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import {
  resolveReplyLanguage,
  stripLeakedLanguageRules,
  isExplainPlanQuery,
} from '@/lib/voice/detect-language';
import {
  startSpeechListening,
  startAudioRecordingFallback,
  isSpeechRecognitionSupported,
  isMediaRecordingSupported,
  stopActiveSpeechRecognition,
  getSpeechErrorMessage,
  parseSpokenTransactionWithFallback,
  type SpeechController,
  type SpokenTransactionResult,
} from '@/lib/voice/speech';
import {
  speakTextWithGeminiFallback,
  stopActiveTtsPlayback,
  type SpeakTextResult,
  type TtsPlaybackState,
} from '@/lib/voice/tts';
import {
  TRANSACTION_TYPE_MAP,
  isKnownTxType,
  buildTxTags,
  getLegacyTypeForTxType,
  type KnownTransactionType,
  type TransactionType,
  type CashDirection,
} from '@/lib/voice/transaction-types';

type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking';
type ClassifiedKind = 'none' | 'money_entry' | 'question';

interface PendingEntryDraft {
  submissionId: string;
  amount: number;
  txType: TransactionType;
  type: 'income' | 'expense';
  cashDirection: CashDirection;
  category: string;
  date: string; // display date DD MMM YYYY
  note: string;
  rawTranscript: string;
}

interface StatusToast {
  kind: 'saved' | 'cancelled' | 'error';
  message: string;
}

const AUTO_SEND_SECONDS = 2.5;
const AUTO_SEND_TICK_MS = 100;

const QUESTION_CUE_RE =
  /[?？]|\b(?:how|what|why|when|where|which|who|can\s+i|should\s+i|could\s+i|would\s+i|is\s+it|am\s+i|afford|explain|tell\s+me|suggest|advice|advisor|recommend|scheme|schemes|loan|emi|subsidy|interest|moratorium|profit|margin|risk|credit\s+score|business\s+plan)\b|(?:ఎలా|ఏమిటి|ఏం|ఎందుకు|ఎంత|ఎప్పుడు|ఎక్కడ|వివరించండి|వివరించు|చెప్పండి|సలహా|పథకం|పథకాలు|రుణం|వడ్డీ|ప్లాన్|రిస్క్|లాభం|తీసుకోవచ్చా)|(?:कैसे|क्या|क्यों|कितना|कितने|कितनी|कब|कहाँ|समझाएं|समझाओ|बताएं|बताओ|सलाह|योजना|लोन|कर्ज|ब्याज|रिस्क|मुनाफा|किस्त)/i;

const EXPLICIT_QUESTION_RE =
  /[?？]\s*$|\b(?:can\s+i|should\s+i|could\s+i|would\s+i|will\s+i|is\s+it|am\s+i|do\s+i|afford|eligibility|eligible)\b|(?:తీసుకోవచ్చా|ఇవ్వచ్చా|వస్తుందా|సరిపోతుందా|సాధ్యమా)|(?:क्या\s+मैं|ले\s+सकता|ले\s+सकती|दे\s+सकता|दे\s+सकती|मिलेगा|सही\s+होगा)/i;

const MONEY_ACTION_CUE_RE =
  /\b(?:sold|sale|sales|spent|spend|paid|pay|bought|buy|purchase|received|earned|income|expense|expenses|lent|lend|advance|borrowed|repaid|repayment|emi\s+paid|credit\s+sale|udhaar|udhar|baki|add|added|record|log)\b|(?:అమ్మాను|అమ్మకం|అమ్మకాలు|ఖర్చు|కొన్నాను|చెల్లించా|చెల్లించాను|వచ్చింది|వచ్చాయి|వచ్చిన|అప్పు\s*ఇచ్చా|అడ్వాన్స్|తిరిగి\s*చెల్లించా|ఆదాయం|సేల్స్|రూపాయలు|రూపాయల|వేలు|వంద)|(?:बेचा|बिक्री|खर्च|खरीदा|दिया|दिए|मिले|मिला|आमदनी|कमाई|उधार\s*दिया|एडवांस|चुकाया|वापस\s*दिया|सेल्स|रुपये|रुपया|हजार|हज़ार|सौ)/i;

function getTxTypeLabel(txType: TransactionType, lang: 'en' | 'te' | 'hi'): string {
  const labels: Record<TransactionType, { en: string; te: string; hi: string }> = {
    sale: { en: 'Sale / Income', te: 'అమ్మకం / ఆదాయం', hi: 'बिक्री / आय' },
    expense: { en: 'Expense', te: 'ఖర్చు', hi: 'खर्च' },
    supplier_payment: { en: 'Supplier Payment', te: 'సప్లయర్ చెల్లింపు', hi: 'सप्लायर भुगतान' },
    supplier_advance: { en: 'Supplier Advance', te: 'సప్లయర్ అడ్వాన్స్', hi: 'सप्लायर एडवांस' },
    money_lent: { en: 'Money Lent', te: 'అప్పు ఇచ్చినది', hi: 'उधार दिया' },
    loan_received: { en: 'Loan Received', te: 'తీసుకున్న రుణం', hi: 'ऋण प्राप्त' },
    repayment: { en: 'Loan Repayment', te: 'రుణ చెల్లింపు', hi: 'ऋण वापसी' },
    credit_sale: { en: 'Credit Sale (Due)', te: 'ఉధార్ అమ్మకం (బాకీ)', hi: 'उधार बिक्री (बाकी)' },
    unknown: { en: 'Money Entry', te: 'డబ్బు నమోదు', hi: 'पैसे की एंट्री' },
  };
  return labels[txType]?.[lang] || labels.unknown[lang];
}

function getDirectionLabel(dir: CashDirection, lang: 'en' | 'te' | 'hi'): string {
  if (dir === 'in') return lang === 'te' ? 'డబ్బు లోపలికి' : lang === 'hi' ? 'पैसा आया' : 'Cash In';
  if (dir === 'out') return lang === 'te' ? 'డబ్బు బయటకు' : lang === 'hi' ? 'पैसा गया' : 'Cash Out';
  if (dir === 'none') return lang === 'te' ? 'నగదు రహితం (బాకీ)' : lang === 'hi' ? 'उधार (बाकी)' : 'No Cash Yet';
  return lang === 'te' ? 'దిశ నిర్ధారించండి' : lang === 'hi' ? 'दिशा चुनें' : 'Confirm direction';
}

function hasLikelyNumber(text: string): boolean {
  if (/\d/.test(text)) return true;
  return /\b(?:hundred|thousand|lakh|crore|fifty|twenty|thirty|forty|sixty|seventy|eighty|ninety|ten|five|two|three|four|one)\b|(?:వంద|వేలు|వేల|లక్ష|కోటి|యాభై|ఇరవై|ముప్పై|నలభై|పది|ఐదు|రెండు|మూడు|నాలుగు)|(?:सौ|हजार|हज़ार|लाख|करोड़|पचास|बीस|तीस|चालीस|दस|पांच|पाँच|दो|तीन|चार)/i.test(
    text
  );
}

function generateSubmissionId(): string {
  return `vm-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function VoiceFirstMobileHome({ setActive }: { setActive: (value: string) => void }) {
  const {
    language,
    profile,
    entries,
    khataEntries,
    addNewEntry,
    finance,
    totalIncome,
    totalExpenses,
    netCashFlow,
    isOnline,
  } = useApp();
  const { user, isDemo } = useAuth();

  const lang: 'en' | 'te' | 'hi' = language === 'te' ? 'te' : language === 'hi' ? 'hi' : 'en';
  const isTe = lang === 'te';
  const isHi = lang === 'hi';
  const tr = useCallback((en: string, te: string, hi: string) => (isTe ? te : isHi ? hi : en), [isTe, isHi]);

  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [transcript, setTranscript] = useState('');
  const [typedInput, setTypedInput] = useState('');
  const [showTextBox, setShowTextBox] = useState(false);
  const [entryModeHint, setEntryModeHint] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusToast, setStatusToast] = useState<StatusToast | null>(null);

  const [classifiedKind, setClassifiedKind] = useState<ClassifiedKind>('none');
  const [pendingEntry, setPendingEntry] = useState<PendingEntryDraft | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Question auto-send countdown
  const [countdownMs, setCountdownMs] = useState<number>(0);
  const [countdownActive, setCountdownActive] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState('');

  // Advisor answer + TTS controls
  const [advisorAnswer, setAdvisorAnswer] = useState('');
  const [advisorLang, setAdvisorLang] = useState<'en' | 'te' | 'hi'>(lang);
  const [showFullAnswer, setShowFullAnswer] = useState(false);
  const [ttsState, setTtsState] = useState<TtsPlaybackState>('idle');
  const [ttsMessage, setTtsMessage] = useState<string | null>(null);

  const speechControllerRef = useRef<SpeechController | null>(null);
  const activeRecorderKindRef = useRef<'media' | 'speech' | null>(null);
  const liveTranscriptRef = useRef('');
  const cancelledRecordingRef = useRef(false);
  const ttsControllerRef = useRef<SpeakTextResult | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const savingRef = useRef(false);
  const savedSubmissionIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const displayName = useMemo(() => {
    const raw =
      profile?.name ||
      user?.name ||
      user?.email?.split('@')[0] ||
      (isDemo ? 'Anita Sharma' : tr('Friend', 'మిత్రమా', 'मित्र'));
    return raw.split(' ')[0];
  }, [profile?.name, user?.name, user?.email, isDemo, tr]);

  const showToast = useCallback((kind: StatusToast['kind'], message: string) => {
    setStatusToast({ kind, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setStatusToast(null);
    }, 4500);
  }, []);

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownActive(false);
    setCountdownMs(0);
  }, []);

  const stopTts = useCallback(() => {
    stopActiveTtsPlayback();
    if (ttsControllerRef.current) {
      try {
        ttsControllerRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      ttsControllerRef.current = null;
    }
    setTtsState('idle');
    setTtsMessage(null);
    setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const playSpokenText = useCallback(
    async (text: string, targetLang: 'en' | 'te' | 'hi') => {
      if (!text.trim()) return;
      stopTts();
      setPhase('speaking');
      setTtsMessage(null);
      try {
        const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
        const controller = await speakTextWithGeminiFallback({
          text,
          language: targetLang,
          headers,
          onStateChange: (state, detail) => {
            setTtsState(state);
            if (state === 'playing' || state === 'loading') {
              setPhase('speaking');
            } else if (state === 'idle' || state === 'paused') {
              setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
            } else if (state === 'autoplay_blocked' || state === 'no_voice' || state === 'error') {
              setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
              if (detail) setTtsMessage(detail);
            }
          },
          onEnd: () => {
            setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
          },
        });
        ttsControllerRef.current = controller;
      } catch {
        setTtsState('error');
        setPhase((prev) => (prev === 'speaking' ? 'idle' : prev));
      }
    },
    [stopTts]
  );

  const handleReplayTts = useCallback(async () => {
    if (ttsControllerRef.current) {
      setPhase('speaking');
      try {
        await ttsControllerRef.current.replay();
      } catch {
        setTtsState('error');
        setPhase('idle');
      }
      return;
    }
    if (advisorAnswer.trim()) {
      await playSpokenText(advisorAnswer, advisorLang);
    }
  }, [advisorAnswer, advisorLang, playSpokenText]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cancelledRecordingRef.current = true;
      clearCountdown();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (speechControllerRef.current) {
        try {
          speechControllerRef.current.abort();
        } catch {
          // Ignore
        }
      }
      stopActiveSpeechRecognition();
      stopActiveTtsPlayback();
    };
  }, [clearCountdown]);

  const sendQuestionToAdvisor = useCallback(
    async (questionText: string) => {
      const cleaned = questionText.trim();
      if (!cleaned) return;
      clearCountdown();
      setErrorMessage(null);
      setPendingEntry(null);
      setClassifiedKind('question');
      setPhase('thinking');

      const resolvedLang = resolveReplyLanguage(cleaned, lang);
      setAdvisorLang(resolvedLang);

      if (isExplainPlanQuery(cleaned)) {
        setPhase('idle');
        setActive('Business Plan');
        return;
      }

      if (!isOnline) {
        setPhase('idle');
        setErrorMessage(
          tr(
            'No internet connection. You can still add sales or expenses by typing below.',
            'ఇంటర్నెట్ కనెక్షన్ లేదు. మీరు క్రింద టైప్ చేసి అమ్మకాలు లేదా ఖర్చులను జోడించవచ్చు.',
            'इंटरनेट कनेक्शन नहीं है। आप नीचे टाइप करके बिक्री या खर्च जोड़ सकते हैं।'
          )
        );
        setShowTextBox(true);
        return;
      }

      try {
        const headers = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
        const response = await fetch('/api/ai/finance-advisor', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            marginCapital: Number(profile?.marginCapital) || 100000,
            loanAmount: Number(finance?.loanAmount) || 900000,
            projectCost: Number(finance?.projectCost) || 1000000,
            quarterlyEmi: Number(finance?.quarterlyEmi) || 42000,
            category: profile?.category || 'Dairy Farming',
            gender: profile?.gender || 'female',
            socialCategory: profile?.socialCategory || 'OBC',
            location: profile?.location || 'Warangal, Telangana',
            userQuery: cleaned,
            language: resolvedLang,
            profile,
            logbookEntries: entries.slice(0, 40),
            khataEntries: khataEntries.slice(0, 30),
            aggregates: {
              totalIncome,
              totalExpenses,
              netCashFlow,
            },
          }),
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        const rawReply =
          (resolvedLang === 'te' && data?.replyTe ? data.replyTe : data?.reply) ||
          data?.loanExplanation ||
          '';
        const cleanReply = stripLeakedLanguageRules(String(rawReply)).trim();

        if (!cleanReply) {
          throw new Error('Empty advisor reply');
        }

        setAdvisorAnswer(cleanReply);
        setShowFullAnswer(false);
        await playSpokenText(cleanReply, resolvedLang);
      } catch {
        setPhase('idle');
        setErrorMessage(
          tr(
            'Could not reach the advisor right now. Check internet or try again.',
            'ప్రస్తుతం సలహాదారుని చేరుకోలేకపోయాము. ఇంటర్నెట్ తనిఖీ చేసి మళ్ళీ ప్రయత్నించండి.',
            'अभी सलाहकार से संपर्क नहीं हो पाया। इंटरनेट जांचें और फिर कोशिश करें।'
          )
        );
        setShowTextBox(true);
      }
    },
    [
      clearCountdown,
      lang,
      isOnline,
      tr,
      setActive,
      profile,
      finance,
      entries,
      khataEntries,
      totalIncome,
      totalExpenses,
      netCashFlow,
      playSpokenText,
    ]
  );

  const startQuestionCountdown = useCallback(
    (questionText: string) => {
      clearCountdown();
      setPendingQuestion(questionText);
      const totalMs = AUTO_SEND_SECONDS * 1000;
      setCountdownMs(totalMs);
      setCountdownActive(true);
      const startTime = Date.now();

      countdownTimerRef.current = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const remaining = Math.max(0, totalMs - elapsed);
        setCountdownMs(remaining);
        if (remaining <= 0) {
          clearCountdown();
          void sendQuestionToAdvisor(questionText);
        }
      }, AUTO_SEND_TICK_MS);
    },
    [clearCountdown, sendQuestionToAdvisor]
  );

  const classifyAndRoute = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      clearCountdown();
      stopTts();
      setErrorMessage(null);
      setAdvisorAnswer('');
      setTranscript(text);
      setTypedInput(text);
      setEntryModeHint(false);
      setPhase('thinking');

      const hasQuestionCue = QUESTION_CUE_RE.test(text);
      const isExplicitQuestion = EXPLICIT_QUESTION_RE.test(text);
      const hasMoneyCue = MONEY_ACTION_CUE_RE.test(text);
      const hasNum = hasLikelyNumber(text);

      // Question fast-path: explicit questions (e.g. "Can I afford a 50000 loan?") OR question cue without a number
      if (isExplicitQuestion || (hasQuestionCue && !hasNum)) {
        setClassifiedKind('question');
        setPendingEntry(null);
        setPhase('idle');
        startQuestionCountdown(text);
        return;
      }

      // Check if it parses as a money entry via existing parser (+ /api/voice/parse fallback)
      let parsed: SpokenTransactionResult | null = null;
      if (hasMoneyCue || hasNum) {
        try {
          parsed = await parseSpokenTransactionWithFallback(text, lang);
        } catch {
          parsed = null;
        }
      }

      const isStrongMoneyEntry =
        Boolean(parsed) &&
        typeof parsed?.amount === 'number' &&
        parsed.amount > 0 &&
        (parsed.txType !== 'unknown' || hasMoneyCue);

      if (isStrongMoneyEntry && parsed && parsed.amount) {
        const effectiveTxType: TransactionType =
          parsed.txType !== 'unknown' ? parsed.txType : parsed.type === 'income' ? 'sale' : 'expense';
        const effectiveDirection: CashDirection =
          parsed.cashDirection !== 'unknown'
            ? parsed.cashDirection
            : isKnownTxType(effectiveTxType)
              ? TRANSACTION_TYPE_MAP[effectiveTxType].defaultDirection
              : parsed.type === 'income'
                ? 'in'
                : 'out';

        const draft: PendingEntryDraft = {
          submissionId: generateSubmissionId(),
          amount: Math.round(parsed.amount),
          txType: effectiveTxType,
          type: getLegacyTypeForTxType(effectiveTxType, effectiveDirection, parsed.type),
          cashDirection: effectiveDirection,
          category:
            parsed.category ||
            (isKnownTxType(effectiveTxType) ? TRANSACTION_TYPE_MAP[effectiveTxType].defaultCategory : 'Other'),
          date: parsed.date ? formatIsoToDisplayDate(parsed.date) : getTodayDisplayDate(),
          note: parsed.note || '',
          rawTranscript: text,
        };

        setClassifiedKind('money_entry');
        setPendingEntry(draft);
        setAmountInput(String(draft.amount));
        setNoteInput(draft.note);

        // Read back aloud — NEVER save automatically
        const formattedAmt = formatINR(draft.amount);
        const typeLabel = getTxTypeLabel(draft.txType, lang);
        const notePart = draft.note ? ` (${draft.note})` : '';
        const confirmSpeech = tr(
          `I heard ${formattedAmt} for ${typeLabel}${notePart}. Should I save this? Tap Yes, save or No, cancel.`,
          `${typeLabel} కోసం ${formattedAmt}${notePart} విన్నాను. దీన్ని సేవ్ చేయమంటారా? అవును, సేవ్ చేయండి లేదా కాదు, రద్దు చేయండి నొక్కండి.`,
          `${typeLabel} के लिए ${formattedAmt}${notePart} सुना है। क्या इसे सेव करूँ? हाँ, सेव करें या नहीं, रद्द करें दबाएं।`
        );
        await playSpokenText(confirmSpeech, lang);
        return;
      }

      // Otherwise treat as a question with 2.5s auto-send countdown
      setClassifiedKind('question');
      setPendingEntry(null);
      setPhase('idle');
      startQuestionCountdown(text);
    },
    [clearCountdown, stopTts, lang, startQuestionCountdown, tr, playSpokenText]
  );

  const stopListening = useCallback(() => {
    const controller = speechControllerRef.current;
    speechControllerRef.current = null;
    activeRecorderKindRef.current = null;
    if (controller) {
      try {
        controller.stop();
      } catch {
        // Ignore
      }
    }
    stopActiveSpeechRecognition();
  }, []);

  const handleMicPress = useCallback(async () => {
    setErrorMessage(null);
    clearCountdown();
    stopTts();

    // If currently listening, stop and process what was captured
    if (phase === 'listening') {
      if (activeRecorderKindRef.current === 'media' && speechControllerRef.current) {
        const controller = speechControllerRef.current;
        setPhase('thinking');
        try {
          controller.stop();
        } catch {
          speechControllerRef.current = null;
          activeRecorderKindRef.current = null;
          setPhase('idle');
        }
        return;
      }

      const captured = liveTranscriptRef.current.trim();
      stopListening();
      if (captured) {
        await classifyAndRoute(captured);
      } else {
        setPhase('idle');
      }
      return;
    }

    // Start listening
    cancelledRecordingRef.current = false;
    liveTranscriptRef.current = '';
    setTranscript('');
    setPendingEntry(null);
    setAdvisorAnswer('');
    setClassifiedKind('none');

    const canUseSpeechApi = isSpeechRecognitionSupported();
    const canUseMediaRecorder = isMediaRecordingSupported();

    if (!canUseSpeechApi && !canUseMediaRecorder) {
      setShowTextBox(true);
      setErrorMessage(
        tr(
          'Microphone is not supported on this browser. Please type below.',
          'ఈ బ్రౌజర్‌లో మైక్రోఫోన్ సపోర్ట్ లేదు. దయచేసి క్రింద టైప్ చేయండి.',
          'इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है। कृपया नीचे टाइप करें।'
        )
      );
      setTimeout(() => textInputRef.current?.focus(), 60);
      return;
    }

    const startBrowserSpeechFallback = () => {
      if (!isSpeechRecognitionSupported()) {
        activeRecorderKindRef.current = null;
        setPhase('idle');
        setShowTextBox(true);
        setErrorMessage(getSpeechErrorMessage('unsupported', lang));
        setTimeout(() => textInputRef.current?.focus(), 60);
        return;
      }

      setPhase('listening');
      activeRecorderKindRef.current = 'speech';
      const controller = startSpeechListening({
        language: lang,
        onResult: (text) => {
          liveTranscriptRef.current = text;
          setTranscript(text);
        },
        onError: (code, msg) => {
          speechControllerRef.current = null;
          activeRecorderKindRef.current = null;
          setPhase('idle');
          setShowTextBox(true);
          setErrorMessage(msg || getSpeechErrorMessage(code, lang));
          setTimeout(() => textInputRef.current?.focus(), 60);
        },
        onEnd: () => {
          speechControllerRef.current = null;
          activeRecorderKindRef.current = null;
          const captured = liveTranscriptRef.current.trim();
          if (captured && !cancelledRecordingRef.current) {
            void classifyAndRoute(captured);
          } else {
            setPhase((prev) => (prev === 'listening' ? 'idle' : prev));
          }
        },
      });
      if (controller) {
        speechControllerRef.current = controller;
      } else {
        activeRecorderKindRef.current = null;
        setPhase('idle');
        setShowTextBox(true);
        setErrorMessage(getSpeechErrorMessage('unsupported', lang));
        setTimeout(() => textInputRef.current?.focus(), 60);
      }
    };

    const isPermissionError = (err: any): boolean => {
      const errMsg = String(err?.message || '');
      return (
        err?.name === 'NotAllowedError' ||
        err?.name === 'PermissionDeniedError' ||
        err?.code === 'permission-denied' ||
        err?.code === 'not-allowed' ||
        /denied|not-allowed|permission/i.test(errMsg)
      );
    };

    // 1. Primary: Browser MediaRecorder -> /api/voice/transcribe (Groq Whisper)
    if (canUseMediaRecorder) {
      try {
        setPhase('listening');
        activeRecorderKindRef.current = 'media';
        const recorder = await startAudioRecordingFallback({
          language: lang,
          isCancelled: () => cancelledRecordingRef.current,
          onProcessing: () => {
            setPhase('thinking');
          },
          onResult: (transcribedText) => {
            speechControllerRef.current = null;
            activeRecorderKindRef.current = null;
            liveTranscriptRef.current = transcribedText;
            setTranscript(transcribedText);
            void classifyAndRoute(transcribedText);
          },
          onError: (err) => {
            speechControllerRef.current = null;
            activeRecorderKindRef.current = null;
            if (isPermissionError(err)) {
              setPhase('idle');
              setShowTextBox(true);
              setErrorMessage(getSpeechErrorMessage('not-allowed', lang));
              setTimeout(() => textInputRef.current?.focus(), 60);
            } else if (isSpeechRecognitionSupported()) {
              startBrowserSpeechFallback();
            } else {
              setPhase('idle');
              setShowTextBox(true);
              setErrorMessage(
                err?.code === 'no-speech'
                  ? getSpeechErrorMessage('no-speech', lang)
                  : tr(
                      'Could not hear you clearly. Please try again or type below.',
                      'స్పష్టంగా వినబడలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి లేదా క్రింద టైప్ చేయండి.',
                      'आवाज़ साफ़ नहीं आई। कृपया फिर से बोलें या नीचे टाइप करें।'
                    )
              );
              setTimeout(() => textInputRef.current?.focus(), 60);
            }
          },
        });
        speechControllerRef.current = recorder;
        return;
      } catch (e: any) {
        speechControllerRef.current = null;
        activeRecorderKindRef.current = null;
        if (isPermissionError(e)) {
          setPhase('idle');
          setShowTextBox(true);
          setErrorMessage(getSpeechErrorMessage('not-allowed', lang));
          setTimeout(() => textInputRef.current?.focus(), 60);
          return;
        }
        // Fall through to browser SpeechRecognition fallback
      }
    }

    // 2. Fallback: Browser SpeechRecognition
    startBrowserSpeechFallback();
  }, [phase, lang, tr, clearCountdown, stopTts, stopListening, classifyAndRoute]);

  const handleConfirmSave = useCallback(async () => {
    if (!pendingEntry) return;
    // Duplicate-save guard
    if (savingRef.current || savedSubmissionIdsRef.current.has(pendingEntry.submissionId)) {
      return;
    }

    const parsedAmount = Number(amountInput.replace(/[^\d.]/g, ''));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage(
        tr(
          'Please enter a valid amount in rupees.',
          'దయచేసి సరైన మొత్తాన్ని రూపాయలలో నమోదు చేయండి.',
          'कृपया रुपये में सही रकम दर्ज करें।'
        )
      );
      return;
    }

    savingRef.current = true;
    savedSubmissionIdsRef.current.add(pendingEntry.submissionId);
    setIsSaving(true);
    setErrorMessage(null);
    stopTts();

    try {
      const tags = buildTxTags(pendingEntry.txType, pendingEntry.cashDirection);
      const legacyType = getLegacyTypeForTxType(
        pendingEntry.txType,
        pendingEntry.cashDirection,
        pendingEntry.type
      );

      await addNewEntry({
        date: pendingEntry.date || getTodayDisplayDate(),
        amount: Math.round(parsedAmount),
        type: legacyType,
        category: pendingEntry.category || 'Other',
        note: noteInput.trim() || getTxTypeLabel(pendingEntry.txType, 'en'),
        tags,
      });

      const savedAmountStr = formatINR(Math.round(parsedAmount));
      setPendingEntry(null);
      setClassifiedKind('none');
      setTranscript('');
      setTypedInput('');
      setAmountInput('');
      setNoteInput('');
      showToast(
        'saved',
        tr(
          `Saved once — ${savedAmountStr}`,
          `ఒకసారి సేవ్ చేయబడింది — ${savedAmountStr}`,
          `एक बार सेव हो गया — ${savedAmountStr}`
        )
      );
    } catch {
      savedSubmissionIdsRef.current.delete(pendingEntry.submissionId);
      setErrorMessage(
        tr(
          'Could not save right now. Please try again.',
          'ప్రస్తుతం సేవ్ చేయలేకపోయాము. దయచేసి మళ్ళీ ప్రయత్నించండి.',
          'अभी सेव नहीं हो पाया। कृपया फिर कोशिश करें।'
        )
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, [pendingEntry, amountInput, noteInput, addNewEntry, stopTts, showToast, tr]);

  const handleCancelEntry = useCallback(() => {
    stopTts();
    setPendingEntry(null);
    setClassifiedKind('none');
    setAmountInput('');
    setNoteInput('');
    showToast(
      'cancelled',
      tr(
        'Cancelled — nothing saved',
        'రద్దు చేయబడింది — ఏదీ సేవ్ కాలేదు',
        'रद्द किया गया — कुछ भी सेव नहीं हुआ'
      )
    );
  }, [stopTts, showToast, tr]);

  const handleCancelQuestion = useCallback(() => {
    clearCountdown();
    setClassifiedKind('none');
    setPendingQuestion('');
  }, [clearCountdown]);

  const handleTypedSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const text = typedInput.trim();
      if (!text) return;
      await classifyAndRoute(text);
    },
    [typedInput, classifyAndRoute]
  );

  const handleEntryButtonClick = useCallback(() => {
    clearCountdown();
    stopTts();
    setErrorMessage(null);
    setPendingEntry(null);
    setAdvisorAnswer('');
    setClassifiedKind('none');
    setEntryModeHint(true);
    setShowTextBox(true);
    setTimeout(() => textInputRef.current?.focus(), 60);
  }, [clearCountdown, stopTts]);

  const handleSwitchDraftType = useCallback((nextTxType: KnownTransactionType) => {
    setPendingEntry((prev) => {
      if (!prev) return null;
      const meta = TRANSACTION_TYPE_MAP[nextTxType];
      return {
        ...prev,
        txType: nextTxType,
        type: meta.legacyType,
        cashDirection: meta.defaultDirection,
        category: meta.defaultCategory,
      };
    });
  }, []);

  const micStatusText =
    phase === 'listening'
      ? tr('Listening... Tap to stop', 'వింటున్నాము... ఆపడానికి నొక్కండి', 'सुन रहे हैं... रोकने के लिए टैप करें')
      : phase === 'thinking'
        ? tr('Understanding...', 'అర్థం చేసుకుంటున్నాము...', 'समझ रहे हैं...')
        : phase === 'speaking'
          ? tr('Speaking... Tap mic to ask again', 'చెబుతున్నాము... మళ్ళీ అడగడానికి నొక్కండి', 'बोल रहे हैं... फिर पूछने के लिए टैप करें')
          : tr('Tap and speak', 'నొక్కి మాట్లాడండి', 'टैप करें और बोलें');

  const countdownSecDisplay = (countdownMs / 1000).toFixed(1);
  const countdownProgress = Math.max(0, Math.min(100, (countdownMs / (AUTO_SEND_SECONDS * 1000)) * 100));

  const shortAnswerPreview = useMemo(() => {
    if (!advisorAnswer) return '';
    if (advisorAnswer.length <= 200) return advisorAnswer;
    return `${advisorAnswer.slice(0, 200).trim()}...`;
  }, [advisorAnswer]);

  return (
    <div className="w-full max-w-full overflow-x-hidden flex flex-col gap-5 pb-6">
      {/* Compact Greeting & Money Summary */}
      <div className="rounded-2xl border border-border bg-card px-4 py-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground truncate">
              {tr('Namaste', 'నమస్కారం', 'नमस्ते')}, {displayName}
            </p>
            <h1 className="text-lg font-bold font-sora text-foreground truncate">
              {profile?.businessName || tr('My Business', 'నా వ్యాపారం', 'मेरा व्यापार')}
            </h1>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[11px] font-medium text-muted-foreground">
              {tr('Net Cash', 'నికర నగదు', 'शुद्ध नकदी')}
            </p>
            <p
              className={`text-base font-bold font-sora tabular-nums ${
                netCashFlow >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatINR(netCashFlow)}
            </p>
          </div>
        </div>
      </div>

      {/* Saved / Cancelled Status Toast */}
      {statusToast && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3.5 text-sm font-semibold shadow-xs ${
            statusToast.kind === 'saved'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : statusToast.kind === 'cancelled'
                ? 'border-border bg-muted text-foreground'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
          }`}
        >
          {statusToast.kind === 'saved' ? (
            <CheckCircle2 className="size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <XCircle className="size-5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 break-words">{statusToast.message}</span>
        </div>
      )}

      {/* Centre Large Mic Button */}
      <section className="overflow-hidden flex flex-col items-center justify-center rounded-3xl border border-border bg-gradient-to-b from-card to-muted/30 px-4 py-7 text-center shadow-xs">
        <div className="relative flex items-center justify-center">
          {phase === 'listening' && (
            <>
              <span className="absolute size-40 rounded-full bg-rose-500/20 animate-ping" />
              <span className="absolute size-36 rounded-full border-2 border-rose-500/40 animate-pulse" />
            </>
          )}
          {phase === 'speaking' && (
            <span className="absolute size-36 rounded-full border-2 border-primary/50 animate-pulse" />
          )}
          <button
            type="button"
            onClick={handleMicPress}
            disabled={phase === 'thinking'}
            aria-label={micStatusText}
            className={`relative z-10 flex size-32 min-h-[128px] min-w-[128px] flex-col items-center justify-center rounded-full shadow-lg transition-all duration-200 active:scale-95 cursor-pointer disabled:opacity-80 ${
              phase === 'listening'
                ? 'bg-rose-600 text-white shadow-rose-500/30'
                : phase === 'thinking'
                  ? 'bg-amber-500 text-white shadow-amber-500/30'
                  : phase === 'speaking'
                    ? 'bg-emerald-600 text-white shadow-emerald-500/30'
                    : 'bg-primary text-primary-foreground shadow-primary/30 hover:brightness-110'
            }`}
          >
            {phase === 'listening' ? (
              <Square className="size-11 fill-current" />
            ) : phase === 'thinking' ? (
              <Loader2 className="size-12 animate-spin" />
            ) : phase === 'speaking' ? (
              <Volume2 className="size-12" />
            ) : (
              <Mic className="size-12" />
            )}
          </button>
        </div>

        <p className="mt-5 text-lg font-bold font-sora text-foreground">{micStatusText}</p>
        <p className="mt-1 text-xs text-muted-foreground max-w-[280px]">
          {entryModeHint
            ? tr(
                'Say or type like: "Sold milk for 1500" or "Feed expense 400"',
                'ఇలా చెప్పండి లేదా టైప్ చేయండి: "పాలు 1500 అమ్మాను" లేదా "మేత ఖర్చు 400"',
                'ऐसे बोलें या टाइप करें: "दूध 1500 बेचा" या "चारा खर्च 400"'
              )
            : tr(
                'Record a sale or expense, or ask any money question',
                'అమ్మకం లేదా ఖర్చు నమోదు చేయండి, లేదా ఏదైనా ప్రశ్న అడగండి',
                'बिक्री या खर्च लिखें, या कोई भी पैसा से जुड़ा सवाल पूछें'
              )}
        </p>

        {/* Toggle Typing Button */}
        {!showTextBox && (
          <button
            type="button"
            onClick={() => {
              setShowTextBox(true);
              setTimeout(() => textInputRef.current?.focus(), 60);
            }}
            className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-border bg-background px-5 py-2.5 text-xs font-semibold text-foreground shadow-2xs active:scale-95 cursor-pointer"
          >
            <Keyboard className="size-3.5 text-primary" />
            <span>{tr('Or type here', 'లేదా ఇక్కడ టైప్ చేయండి', 'या यहाँ टाइप करें')}</span>
          </button>
        )}

        {/* Always-available Text Input Fallback */}
        {showTextBox && (
          <form
            onSubmit={handleTypedSubmit}
            className="mt-4 flex w-full max-w-full items-center gap-2"
          >
            <input
              ref={textInputRef}
              type="text"
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              placeholder={tr(
                'Type sale, expense, or question...',
                'అమ్మకం, ఖర్చు లేదా ప్రశ్న టైప్ చేయండి...',
                'बिक्री, खर्च या सवाल टाइप करें...'
              )}
              className="min-w-0 flex-1 rounded-xl border border-border bg-background px-3.5 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            <button
              type="submit"
              disabled={!typedInput.trim() || phase === 'thinking'}
              aria-label={tr('Send', 'పంపండి', 'भेजें')}
              className="inline-flex h-12 shrink-0 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-xs disabled:opacity-50 active:scale-95 cursor-pointer"
            >
              <Send className="size-4" />
            </button>
          </form>
        )}
      </section>

      {/* Friendly Error Banner (always leaves typing open) */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertCircle className="size-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <p className="min-w-0 break-words leading-snug">{errorMessage}</p>
        </div>
      )}

      {/* Live / Editable Transcript */}
      {transcript && !pendingEntry && (
        <div className="rounded-2xl border border-border bg-card p-3.5 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            {tr('What I heard', 'నేను విన్నది', 'मैंने जो सुना')}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="text"
              value={transcript}
              onChange={(e) => {
                setTranscript(e.target.value);
                setTypedInput(e.target.value);
              }}
              aria-label={tr('Edit what was heard', 'విన్న దాన్ని మార్చండి', 'सुना हुआ टेक्स्ट बदलें')}
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
            />
            {phase !== 'listening' && (
              <button
                type="button"
                onClick={() => void classifyAndRoute(transcript)}
                className="shrink-0 min-h-[44px] min-w-[44px] rounded-lg bg-primary/10 px-3.5 py-2 text-xs font-bold text-primary cursor-pointer active:scale-95"
              >
                {tr('Go', 'వెళ్ళు', 'भेजें')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* QUESTION: 2.5s Auto-send Countdown */}
      {classifiedKind === 'question' && countdownActive && (
        <div className="rounded-2xl border border-primary/40 bg-primary/5 p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="size-4 shrink-0 text-primary" />
              <p className="text-sm font-bold text-foreground truncate">
                {tr(
                  `Asking advisor in ${countdownSecDisplay}s...`,
                  `${countdownSecDisplay} సెకన్లలో సలహాదారుని అడుగుతున్నాము...`,
                  `${countdownSecDisplay} सेकंड में सलाहकार से पूछ रहे हैं...`
                )}
              </p>
            </div>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-primary/15">
            <div
              className="h-full bg-primary transition-all duration-100 ease-linear"
              style={{ width: `${countdownProgress}%` }}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCancelQuestion}
              className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 text-sm font-bold text-foreground active:scale-95 cursor-pointer"
            >
              <XCircle className="size-4" />
              <span>{tr('Cancel', 'రద్దు చేయండి', 'रद्द करें')}</span>
            </button>
            <button
              type="button"
              onClick={() => void sendQuestionToAdvisor(pendingQuestion)}
              className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground active:scale-95 cursor-pointer"
            >
              <Send className="size-4" />
              <span>{tr('Send now', 'ఇప్పుడే పంపండి', 'अभी भेजें')}</span>
            </button>
          </div>
        </div>
      )}

      {/* ADVISOR ANSWER CARD + TTS CONTROLS */}
      {advisorAnswer && (
        <div className="rounded-2xl border border-emerald-500/30 bg-card p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-bold text-foreground">
                {tr('Advisor Answer', 'సలహాదారు సమాధానం', 'सलाहकार का जवाब')}
              </h2>
            </div>
            {(ttsState === 'playing' || ttsState === 'loading') && (
              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                {ttsState === 'loading'
                  ? tr('Loading audio...', 'ఆడియో లోడ్ అవుతోంది...', 'ऑडियो लोड हो रहा है...')
                  : tr('Speaking...', 'వినిపిస్తున్నాము...', 'बोल रहा है...')}
              </span>
            )}
          </div>

          <p className="text-sm leading-relaxed text-foreground whitespace-pre-line break-words">
            {showFullAnswer ? advisorAnswer : shortAnswerPreview}
          </p>

          {ttsMessage && (
            <p className="text-xs text-amber-700 dark:text-amber-300">{ttsMessage}</p>
          )}

          {/* Stop / Replay / Read Toggle */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={stopTts}
              disabled={ttsState !== 'playing' && ttsState !== 'loading'}
              className="flex min-w-0 min-h-[46px] items-center justify-center gap-1 rounded-xl border border-border bg-background px-1.5 text-xs font-bold text-foreground leading-tight text-center disabled:opacity-40 active:scale-95 cursor-pointer"
            >
              <VolumeX className="size-4 shrink-0" />
              <span className="truncate">{tr('Stop', 'ఆపండి', 'रोकें')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleReplayTts()}
              className="flex min-w-0 min-h-[46px] items-center justify-center gap-1 rounded-xl bg-primary/10 px-1.5 text-xs font-bold text-primary leading-tight text-center active:scale-95 cursor-pointer"
            >
              <RotateCcw className="size-4 shrink-0" />
              <span className="truncate">{tr('Replay', 'మళ్ళీ వినండి', 'फिर सुनें')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFullAnswer((prev) => !prev)}
              className="flex min-w-0 min-h-[46px] items-center justify-center gap-1 rounded-xl border border-border bg-background px-1.5 text-xs font-bold text-foreground leading-tight text-center active:scale-95 cursor-pointer"
            >
              {showFullAnswer ? <EyeOff className="size-4 shrink-0" /> : <Eye className="size-4 shrink-0" />}
              <span className="truncate">
                {showFullAnswer
                  ? tr('Hide', 'దాచండి', 'छुपाएं')
                  : tr('Read', 'చదవండి', 'पढ़ें')}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* MONEY ENTRY CONFIRMATION CARD (NEVER AUTO-SAVES) */}
      {classifiedKind === 'money_entry' && pendingEntry && (
        <div className="rounded-2xl border-2 border-amber-500/50 bg-card p-4 shadow-md space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold font-sora text-foreground">
              {tr('Confirm before saving', 'సేవ్ చేసే ముందు నిర్ధారించండి', 'सेव करने से पहले पुष्टि करें')}
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold shrink-0 ${
                pendingEntry.cashDirection === 'in'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : pendingEntry.cashDirection === 'out'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
              }`}
            >
              {pendingEntry.cashDirection === 'in' ? (
                <ArrowDownLeft className="size-3.5" />
              ) : pendingEntry.cashDirection === 'out' ? (
                <ArrowUpRight className="size-3.5" />
              ) : (
                <ArrowRightLeft className="size-3.5" />
              )}
              <span>{getDirectionLabel(pendingEntry.cashDirection, lang)}</span>
            </span>
          </div>

          {/* Amount */}
          <div className="rounded-xl bg-muted/50 p-3">
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {tr('Amount (₹)', 'మొత్తం (₹)', 'रकम (₹)')}
            </label>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-2xl font-bold text-foreground">₹</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="w-full min-w-0 bg-transparent text-2xl font-bold font-sora text-foreground focus:outline-none tabular-nums"
              />
            </div>
          </div>

          {/* Type & Quick Switch */}
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
              {tr('Type', 'రకం', 'प्रकार')}:{' '}
              <span className="text-foreground normal-case text-sm">
                {getTxTypeLabel(pendingEntry.txType, lang)}
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(['sale', 'expense', 'money_lent', 'supplier_advance', 'loan_received', 'repayment'] as KnownTransactionType[]).map(
                (t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleSwitchDraftType(t)}
                    className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                      pendingEntry.txType === t
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {getTxTypeLabel(t, lang)}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Name / Note / Party */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {tr('Name / Note', 'పేరు / వివరణ', 'नाम / विवरण')}
            </label>
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder={tr('e.g. Milk sale, Feed, Ramesh', 'ఉదా. పాలు, మేత, రమేష్', 'जैसे दूध बिक्री, चारा, रमेश')}
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </div>

          {/* Large Yes, save / No, cancel buttons */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={handleCancelEntry}
              disabled={isSaving}
              className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border-2 border-border bg-background px-3 text-sm font-bold text-foreground active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <XCircle className="size-5 text-rose-500 shrink-0" />
              <span className="leading-tight">{tr('No, cancel', 'కాదు, రద్దు చేయండి', 'नहीं, रद्द करें')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmSave()}
              disabled={isSaving}
              className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-3 text-sm font-bold text-white shadow-md active:scale-95 cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="size-5 animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="size-5 shrink-0" />
              )}
              <span className="leading-tight">{tr('Yes, save', 'అవును, సేవ్ చేయండి', 'हाँ, सेव करें')}</span>
            </button>
          </div>
        </div>
      )}

      {/* 4 LARGE ACTION BUTTONS */}
      <section className="grid grid-cols-2 gap-3 w-full max-w-full">
        <button
          type="button"
          onClick={() => setActive('money-trail')}
          className="flex min-h-[84px] w-full flex-col items-start justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-xs transition-transform active:scale-[0.98] cursor-pointer"
        >
          <div className="grid size-10 place-items-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <WalletCards className="size-5" />
          </div>
          <span className="mt-2 text-sm font-bold text-foreground leading-tight">
            {tr('My money', 'నా డబ్బు', 'मेरा पैसा')}
          </span>
        </button>

        <button
          type="button"
          onClick={handleEntryButtonClick}
          className="flex min-h-[84px] w-full flex-col items-start justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-xs transition-transform active:scale-[0.98] cursor-pointer"
        >
          <div className="grid size-10 place-items-center rounded-xl bg-primary/15 text-primary">
            <PlusCircle className="size-5" />
          </div>
          <span className="mt-2 text-sm font-bold text-foreground leading-tight">
            {tr('Add sale or expense', 'అమ్మకం లేదా ఖర్చు జోడించండి', 'बिक्री या खर्च जोड़ें')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActive('Finance Advisor')}
          className="flex min-h-[84px] w-full flex-col items-start justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-xs transition-transform active:scale-[0.98] cursor-pointer"
        >
          <div className="grid size-10 place-items-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
            <MessageSquare className="size-5" />
          </div>
          <span className="mt-2 text-sm font-bold text-foreground leading-tight">
            {tr('Ask advisor', 'సలహాదారుని అడగండి', 'सलाहकार से पूछें')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActive('Business Plan')}
          className="flex min-h-[84px] w-full flex-col items-start justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-xs transition-transform active:scale-[0.98] cursor-pointer"
        >
          <div className="grid size-10 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <FileText className="size-5" />
          </div>
          <span className="mt-2 text-sm font-bold text-foreground leading-tight">
            {tr('Explain my plan', 'నా ప్లాన్ వివరించండి', 'मेरी योजना समझाएं')}
          </span>
        </button>
      </section>
    </div>
  );
}

export default VoiceFirstMobileHome;
