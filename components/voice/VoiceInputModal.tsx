'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  Square,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Languages,
  X,
  RefreshCw,
} from 'lucide-react';
import {
  VoiceLanguage,
  isSpeechRecognitionSupported,
  isMediaRecordingSupported,
  startSpeechListening,
  startAudioRecordingFallback,
  getSpeechErrorMessage,
  parseSpokenTransaction,
  parseSpokenTransactionWithFallback,
  extractCleanNote,
  SpokenTransactionResult,
} from '@/lib/voice/speech';
import {
  KNOWN_TRANSACTION_TYPES,
  TRANSACTION_TYPE_MAP,
  TransactionType,
  CashDirection,
  isKnownTxType,
  sanitizeTxType,
  sanitizeCashDirection,
  getLegacyTypeForTxType,
  buildTxTags,
} from '@/lib/voice/transaction-types';
import { en as enDict, te as teDict, hi as hiDict } from '@/lib/i18n';
import { formatINR } from '@/lib/utils/currency';

interface VoiceInputModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: VoiceLanguage;
  onLanguageChange?: (lang: VoiceLanguage) => void;
  onExtracted: (result: SpokenTransactionResult) => void;
}

type RecordingState = 'idle' | 'recording' | 'processing' | 'success' | 'error';

// Maximum recording duration guard (prevents the mic running forever).
const MAX_RECORDING_SECONDS = 60;

const LANGUAGE_LABELS: Record<VoiceLanguage, string> = {
  en: 'English',
  te: 'తెలుగు',
  hi: 'हिन्दी',
};

export function VoiceInputModal({
  isOpen,
  onClose,
  language,
  onLanguageChange,
  onExtracted,
}: VoiceInputModalProps) {
  const [activeLang, setActiveLang] = useState<VoiceLanguage>(language);
  const [state, setState] = useState<RecordingState>('idle');
  const [transcript, setTranscript] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [extractedResult, setExtractedResult] = useState<SpokenTransactionResult | null>(null);
  const [editTxType, setEditTxType] = useState<TransactionType>('unknown');
  const [editCashDirection, setEditCashDirection] = useState<CashDirection>('unknown');
  const [editCategory, setEditCategory] = useState<string>('');
  const [editDate, setEditDate] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  const syncEditableFields = (result: SpokenTransactionResult) => {
    setExtractedResult(result);
    setEditTxType(result.txType || 'unknown');
    setEditCashDirection(result.cashDirection || 'unknown');
    setEditCategory(result.category || '');
    setEditDate(result.date || new Date().toISOString().slice(0, 10));
    setEditNote(result.note || '');
  };

  const activeListenerRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const isClosedRef = useRef(!isOpen);
  const hasWebSpeech = isSpeechRecognitionSupported();
  const hasMediaRecorder = isMediaRecordingSupported();

  const dict = activeLang === 'te' ? teDict : activeLang === 'hi' ? hiDict : enDict;
  const t = dict.voice;

  // Mirror the prop language into the modal whenever it changes externally.
  useEffect(() => {
    setActiveLang(language);
  }, [language]);

  // Reset session state whenever the modal opens.
  useEffect(() => {
    if (isOpen) {
      isClosedRef.current = false;
      setState('idle');
      setTranscript('');
      setErrorMessage('');
      setExtractedResult(null);
      setRecordingSeconds(0);
    }
  }, [isOpen]);

  // Clean up on close and on unmount. Closing must ABORT rather than gracefully
  // stop so recognition/MediaRecorder sessions are torn down immediately and
  // any pending microphone stream is released (no background mic leak).
  useEffect(() => {
    if (!isOpen) {
      isClosedRef.current = true;
      stopTimer();
      const listener = activeListenerRef.current;
      activeListenerRef.current = null;
      if (listener) {
        if (listener.abort) {
          listener.abort();
        } else {
          listener.stop();
        }
      }
      setState('idle');
      setTranscript('');
      setErrorMessage('');
      setExtractedResult(null);
      setRecordingSeconds(0);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      isClosedRef.current = true;
      stopTimer();
      const listener = activeListenerRef.current;
      activeListenerRef.current = null;
      if (listener) {
        if (listener.abort) {
          listener.abort();
        } else {
          listener.stop();
        }
      }
    };
  }, []);

  const startTimer = () => {
    setRecordingSeconds(0);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setRecordingSeconds((prev) => {
        const next = prev + 1;
        // Hard maximum recording duration — auto-stop so the mic can never
        // stay hot indefinitely.
        if (next >= MAX_RECORDING_SECONDS) {
          stopRecording();
        }
        return next;
      });
    }, 1000);
  };

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleStartListening = async () => {
    if (isClosedRef.current) return;
    setErrorMessage('');
    setTranscript('');
    setExtractedResult(null);
    setState('recording');
    startTimer();

    const startBrowserSpeechFallback = () => {
      if (!isSpeechRecognitionSupported()) {
        stopTimer();
        setErrorMessage(getSpeechErrorMessage('unsupported', activeLang));
        setState('error');
        return;
      }

      const listener = startSpeechListening({
        language: activeLang,
        onInterim: (interim) => {
          if (isClosedRef.current) return;
          setTranscript(interim);
        },
        onResult: async (finalText, isFinal) => {
          if (isClosedRef.current) return;
          if (isFinal) {
            stopTimer();
            setTranscript(finalText);
            setState('processing');
            try {
              const parsed = await parseSpokenTransactionWithFallback(finalText, activeLang);
              if (isClosedRef.current) return;
              syncEditableFields(parsed);
              setState('success');
            } catch (err: any) {
              if (isClosedRef.current) return;
              setErrorMessage(err?.message || 'Failed to analyze speech with AI.');
              setState('error');
            }
          }
        },
        onError: (_code, message) => {
          if (isClosedRef.current) return;
          stopTimer();
          setErrorMessage(message);
          setState('error');
        },
        onEnd: () => {
          if (isClosedRef.current) return;
          setState((prev) => (prev === 'recording' ? 'idle' : prev));
          stopTimer();
        },
      });

      activeListenerRef.current = listener;
    };

    // 1. Primary: MediaRecorder -> /api/voice/transcribe (ElevenLabs -> Sarvam AI)
    if (isMediaRecordingSupported()) {
      try {
        const fallbackRecorder = await startAudioRecordingFallback({
          language: activeLang,
          isCancelled: () => isClosedRef.current,
          onProcessing: () => {
            if (isClosedRef.current) return;
            setState('processing');
          },
          onResult: async (transcribedText: string, structured?: any) => {
            if (isClosedRef.current) return;
            stopTimer();
            setTranscript(transcribedText);
            setState('processing');

            if (structured && structured.amount) {
              const localCheck = parseSpokenTransaction(transcribedText);
              const txType = structured.txType
                ? sanitizeTxType(structured.txType)
                : localCheck.txType;
              const cashDirection = structured.cashDirection
                ? sanitizeCashDirection(structured.cashDirection)
                : isKnownTxType(txType)
                ? TRANSACTION_TYPE_MAP[txType].defaultDirection
                : localCheck.cashDirection;
              const needsClarification =
                Boolean(structured.needsClarification) ||
                txType === 'unknown' ||
                cashDirection === 'unknown' ||
                Boolean(localCheck.needsClarification && localCheck.txType === 'unknown');
              syncEditableFields({
                amount: structured.amount,
                txType,
                type: getLegacyTypeForTxType(
                  txType,
                  cashDirection,
                  structured.type === 'expense' ? 'expense' : 'income'
                ),
                cashDirection,
                category:
                  structured.category ||
                  (isKnownTxType(txType) ? TRANSACTION_TYPE_MAP[txType].defaultCategory : 'Other'),
                date: structured.date || localCheck.date,
                note:
                  structured.note !== undefined && structured.note !== null
                    ? structured.note
                    : extractCleanNote(transcribedText, structured.amount),
                confidence: typeof structured.confidence === 'number' ? structured.confidence : 0.9,
                needsClarification,
                clarificationQuestion:
                  structured.clarificationQuestion || localCheck.clarificationQuestion,
                provider: structured.provider || 'transcribe',
                tags: buildTxTags(txType, cashDirection),
              });
              setState('success');
            } else {
              const parsed = await parseSpokenTransactionWithFallback(transcribedText, activeLang);
              if (isClosedRef.current) return;
              syncEditableFields(parsed);
              setState('success');
            }
          },
          onError: (err: any) => {
            if (isClosedRef.current) return;
            const code = err?.code || '';
            const msg = String(err?.message || '');
            // Show explicit message for tiny/silent audio or denied mic permission.
            if (code === 'no-speech' || /denied|not-allowed|permission/i.test(msg)) {
              stopTimer();
              setErrorMessage(code === 'no-speech' ? getSpeechErrorMessage('no-speech', activeLang) : msg);
              setState('error');
              return;
            }
            // Fall back to Browser Web Speech API when server STT is unavailable.
            if (isSpeechRecognitionSupported()) {
              startBrowserSpeechFallback();
              return;
            }
            stopTimer();
            setErrorMessage(msg || 'Server voice transcription failed.');
            setState('error');
          },
        });

        activeListenerRef.current = fallbackRecorder;
        return;
      } catch (err: any) {
        if (isClosedRef.current) return;
        const msg = String(err?.message || '');
        if (/denied|not-allowed|permission/i.test(msg)) {
          stopTimer();
          setErrorMessage(msg);
          setState('error');
          return;
        }
        // Fall through to Web Speech API fallback
      }
    }

    // 2. Fallback: Browser Web Speech API
    startBrowserSpeechFallback();
  };

  const handleReparseTranscript = async () => {
    const cleaned = transcript.trim();
    if (!cleaned) {
      setErrorMessage(getSpeechErrorMessage('no-speech', activeLang));
      setState('error');
      return;
    }
    setErrorMessage('');
    setState('processing');
    try {
      const parsed = await parseSpokenTransactionWithFallback(cleaned, activeLang, { useAi: true });
      if (isClosedRef.current) return;
      syncEditableFields(parsed);
      setState('success');
    } catch (err: any) {
      if (isClosedRef.current) return;
      setErrorMessage(err?.message || 'Failed to analyze transcript.');
      setState('error');
    }
  };

  // Graceful stop is only used when the user intentionally finishes speaking.
  // Closing the modal always goes through the abort path (see effect above).
  const stopRecording = () => {
    stopTimer();
    if (activeListenerRef.current) {
      const listener = activeListenerRef.current;
      activeListenerRef.current = null;
      listener.stop();
    }
  };

  const isTxSelectionComplete =
    isKnownTxType(editTxType) &&
    (editCashDirection === 'in' || editCashDirection === 'out' || editCashDirection === 'none');

  const showClarificationBanner =
    Boolean(extractedResult) &&
    (!isTxSelectionComplete ||
      (Boolean(extractedResult?.needsClarification) && !isTxSelectionComplete));

  const handleTxTypeChange = (nextType: TransactionType) => {
    setEditTxType(nextType);
    if (isKnownTxType(nextType)) {
      const meta = TRANSACTION_TYPE_MAP[nextType];
      setEditCashDirection(meta.defaultDirection);
      setEditCategory(meta.defaultCategory);
    } else {
      setEditCashDirection('unknown');
    }
  };

  const handleApply = () => {
    if (!extractedResult || !isTxSelectionComplete) return;
    const legacyType = getLegacyTypeForTxType(editTxType, editCashDirection, extractedResult.type);
    const resolvedCategory =
      editCategory.trim() ||
      (isKnownTxType(editTxType) ? TRANSACTION_TYPE_MAP[editTxType].defaultCategory : 'Other');
    const tags = buildTxTags(editTxType, editCashDirection, extractedResult.tags);

    onExtracted({
      ...extractedResult,
      txType: editTxType,
      type: legacyType,
      cashDirection: editCashDirection,
      category: resolvedCategory,
      date: editDate || extractedResult.date,
      note: editNote.trim(),
      needsClarification: false,
      clarificationQuestion: undefined,
      tags,
    });
    onClose();
  };

  if (!isOpen) return null;

  const formatSeconds = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg rounded-2xl border bg-card p-6 shadow-2xl modal-enter">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b">
          <div className="flex items-center gap-2">
            <div className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <Mic className="size-5" />
            </div>
            <div>
              <h3 className="font-semibold text-base">{t.title}</h3>
              <p className="text-xs text-muted-foreground">
                {hasMediaRecorder
                  ? 'ElevenLabs / Sarvam AI • Browser Fallback'
                  : hasWebSpeech
                  ? 'Web Speech API • Real-Time STT'
                  : 'Server-Side Voice Recognition'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Language Selector Pills */}
        <div className="mt-4 flex items-center justify-between gap-2 p-2 rounded-xl bg-muted/50 border">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground pl-1">
            <Languages className="size-3.5 text-primary" />
            {t.languageLabel}
          </span>
          <div className="flex items-center gap-1">
            {(Object.keys(LANGUAGE_LABELS) as VoiceLanguage[]).map((lang) => (
              <button
                key={lang}
                type="button"
                disabled={state === 'recording' || state === 'processing'}
                onClick={() => {
                  setActiveLang(lang);
                  onLanguageChange?.(lang);
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  activeLang === lang
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-background hover:bg-muted text-muted-foreground'
                }`}
              >
                {LANGUAGE_LABELS[lang]}
              </button>
            ))}
          </div>
        </div>

        {/* Central Visualizer & Recording Controls */}
        <div className="my-6 flex flex-col items-center justify-center text-center">
          {/* Visual Waveform / Pulsing Ring */}
          <div className="relative flex items-center justify-center">
            {state === 'recording' && (
              <>
                <div className="absolute size-28 rounded-full bg-rose-500/20 animate-ping" />
                <div className="absolute size-24 rounded-full bg-rose-500/30 animate-pulse" />
              </>
            )}
            {state === 'processing' && (
              <div className="absolute size-24 rounded-full border-2 border-primary/30 border-t-primary animate-spin" />
            )}

            <button
              type="button"
              onClick={state === 'recording' ? stopRecording : handleStartListening}
              disabled={state === 'processing'}
              className={`relative z-10 grid size-20 place-items-center rounded-full transition-all shadow-lg cursor-pointer ${
                state === 'recording'
                  ? 'bg-rose-600 text-white hover:bg-rose-700 ring-4 ring-rose-300 dark:ring-rose-900/50 scale-105'
                  : state === 'processing'
                  ? 'bg-muted text-muted-foreground cursor-wait'
                  : 'bg-primary text-primary-foreground hover:scale-105 hover:bg-primary/90'
              }`}
            >
              {state === 'recording' ? (
                <Square className="size-7 fill-white" />
              ) : state === 'processing' ? (
                <RefreshCw className="size-7 animate-spin" />
              ) : (
                <Mic className="size-8" />
              )}
            </button>
          </div>

          {/* Dynamic Audio Visualizer Bars when Recording */}
          {state === 'recording' && (
            <div className="mt-4 flex items-center justify-center gap-1 h-8">
              {[40, 70, 90, 60, 100, 75, 45, 85, 65, 95, 50, 80].map((h, i) => (
                <span
                  key={i}
                  className="w-1 rounded-full bg-rose-500 animate-pulse"
                  style={{
                    height: `${Math.max(12, (h * (i % 2 === 0 ? 0.9 : 0.6)))}%`,
                    animationDelay: `${i * 0.08}s`,
                    animationDuration: '0.6s',
                  }}
                />
              ))}
            </div>
          )}

          {/* Status Message */}
          <div className="mt-4">
            {state === 'idle' && (
              <p className="text-sm font-medium text-muted-foreground">{t.idleStatus}</p>
            )}
            {state === 'recording' && (
              <div>
                <p className="text-sm font-semibold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-2">
                  <span className="size-2 rounded-full bg-rose-600 animate-pulse" />
                  {t.listeningStatus}
                  <span className="text-xs font-mono font-normal opacity-80">
                    ({formatSeconds(recordingSeconds)})
                  </span>
                </p>
                <p className="text-xs text-muted-foreground mt-1">{t.stopHint}</p>
              </div>
            )}
            {state === 'processing' && (
              <p className="text-sm font-medium text-primary flex items-center justify-center gap-2">
                <Sparkles className="size-4 animate-spin text-amber-500" />
                {t.processingStatus}
              </p>
            )}
          </div>
        </div>

        {/* Editable Transcript Display */}
        {transcript && (
          <div className="mb-4 rounded-xl border bg-muted/30 p-3 text-left">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="voice-editable-transcript"
                className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider"
              >
                {t.transcriptLabel}
              </label>
              {state !== 'recording' && state !== 'processing' && (
                <button
                  type="button"
                  onClick={handleReparseTranscript}
                  className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                >
                  {activeLang === 'te' ? 'మళ్ళీ విశ్లేషించు' : activeLang === 'hi' ? 'फिर से विश्लेषण करें' : 'Re-parse'}
                </button>
              )}
            </div>
            <textarea
              id="voice-editable-transcript"
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              disabled={state === 'recording' || state === 'processing'}
              rows={2}
              className="w-full resize-none rounded-lg border bg-background px-2.5 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-70"
            />
          </div>
        )}

        {/* Error State Display */}
        {state === 'error' && errorMessage && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-300 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/40 p-3 text-left">
            <AlertCircle className="size-4.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1 text-xs">
              <p className="font-semibold text-rose-800 dark:text-rose-300">{t.errorTitle}</p>
              <p className="mt-0.5 text-rose-700 dark:text-rose-400">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Extracted Result Preview & Apply Action */}
        {state === 'success' && extractedResult && (
          <div className="mb-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30 p-4 text-left">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="size-4 text-emerald-600" />
                <span>{t.extractedTitle}</span>
                {extractedResult.provider && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground uppercase">
                    {extractedResult.provider}
                  </span>
                )}
              </div>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full uppercase ${
                !isTxSelectionComplete
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                  : editCashDirection === 'in'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                  : editCashDirection === 'none'
                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300'
                  : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-300'
              }`}>
                {!isTxSelectionComplete
                  ? 'Clarify'
                  : editCashDirection === 'in'
                  ? 'Cash In'
                  : editCashDirection === 'none'
                  ? 'No Cash'
                  : 'Cash Out'}
              </span>
            </div>

            {/* Clarifying Question Banner */}
            {(extractedResult.needsClarification || !isTxSelectionComplete) && (
              <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                <AlertCircle className="size-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <p>
                  {extractedResult.clarificationQuestion ||
                    'Please select the transaction type and cash direction before applying.'}
                </p>
              </div>
            )}

            {/* Amount summary */}
            <div className="mb-3 rounded-lg bg-card p-2.5 border flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{t.amountLabel}</span>
              <p className="text-base font-bold font-sora text-foreground">
                {extractedResult.amount ? formatINR(extractedResult.amount) : t.notSpecified}
              </p>
            </div>

            {/* Editable Fields Before Saving */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                  Transaction Type
                </label>
                <select
                  value={editTxType}
                  onChange={(e) => handleTxTypeChange(sanitizeTxType(e.target.value))}
                  className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  <option value="unknown">Select transaction type...</option>
                  {KNOWN_TRANSACTION_TYPES.map((txKey) => (
                    <option key={txKey} value={txKey}>
                      {TRANSACTION_TYPE_MAP[txKey].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                  Cash Direction
                </label>
                <select
                  value={editCashDirection}
                  onChange={(e) => setEditCashDirection(sanitizeCashDirection(e.target.value))}
                  className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                >
                  <option value="unknown">Select direction...</option>
                  <option value="in">Cash In (+)</option>
                  <option value="out">Cash Out (−)</option>
                  <option value="none">No Cash (Credit / Non-cash)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                  {t.categoryLabel}
                </label>
                <input
                  type="text"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  placeholder="Category"
                  className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>
            </div>

            <div className="mt-2.5 text-xs">
              <label className="block text-[11px] font-medium text-muted-foreground mb-1">
                {t.noteLabel}
              </label>
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="Description or purpose"
                className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>

            {extractedResult.parseMessage && !extractedResult.amount && (
              <p className="mt-2.5 text-xs text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/40 rounded-lg p-2.5">
                {extractedResult.parseMessage}
              </p>
            )}

            <button
              type="button"
              onClick={handleApply}
              disabled={!isTxSelectionComplete}
              className="mt-3.5 w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed text-white font-semibold text-xs transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="size-3.5" />
              {t.applyBtn}
            </button>
            {showClarificationBanner && (
              <p className="mt-1.5 text-[11px] text-center text-amber-700 dark:text-amber-400">
                Choose a transaction type and cash direction above to enable Apply.
              </p>
            )}
          </div>
        )}

        {/* Suggested Examples */}
        {state === 'idle' && (
          <div className="mt-2 rounded-xl bg-muted/40 p-3 text-left">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
              {t.examplesLabel}
            </p>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {t.examplePhrases.map((phrase, idx) => (
                <li key={idx} className="flex items-center gap-1.5">
                  <span className="size-1 rounded-full bg-primary/60" />
                  <span className="italic">"{phrase}"</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}