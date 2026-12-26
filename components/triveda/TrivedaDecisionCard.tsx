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

export function TrivedaDecisionCard({ compact = false, mode = 'overview' }: TrivedaDecisionCardProps) {
  const { entries, language, retryLoadUserData, refreshBackendData } = useApp();
  const isAlertsMode = mode === 'alerts';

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
      setValidationNote('Enter a valid non-negative rupee amount for Counted Drawer Cash.');
      return;
    }

    const billPaise = billDueInput.trim() === '' ? 0 : parseRupeesToPaise(billDueInput);
    if (billDueInput.trim() !== '' && billPaise === null) {
      setValidationNote('Enter a valid non-negative rupee amount for Bill Due.');
      return;
    }

    const priorPaise = priorPaymentInput.trim() === '' ? 0 : parseRupeesToPaise(priorPaymentInput);
    if (priorPaymentInput.trim() !== '' && priorPaise === null) {
      setValidationNote('Enter a valid non-negative rupee amount for Possible Prior Payment.');
      return;
    }

    if ((priorPaise ?? 0) > (billPaise ?? 0)) {
      setValidationNote('Possible Prior Payment cannot exceed Bill Due.');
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
      setApiFallbackNote(
        'TriVeda decision backend is currently offline. Your existing screen data remains intact; try again when the server is running.'
      );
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
      setApiFallbackNote('Unable to reach backend to record clarification. No assumption was made.');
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
      setDraftErrorMsg('Evidence backend is offline. Draft was not saved.');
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
            ? 'Already confirmed earlier (duplicate suppressed).'
            : 'Confirmed and saved to ledger.'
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
      setDraftErrorMsg('Evidence backend is offline. Nothing was committed.');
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
                {isAlertsMode ? 'TriVeda Cash-Safety Decision Gate' : 'Cash-Safety Check'}
              </h3>
              {verdictMeta && VerdictIcon && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold tracking-wide ${verdictMeta.badgeClass}`}
                >
                  <VerdictIcon className="size-3.5" />
                  {verdictMeta.label}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Exact paise reconciliation • Expected ledger net:{' '}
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
            <span>telemetry offline</span>
          )}
        </div>
      </div>

      {/* Inputs Row */}
      <div className={`mt-4 grid gap-3 ${compact ? 'sm:grid-cols-4' : 'md:grid-cols-4'} items-end`}>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Counted Drawer Cash (₹)
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={countedCashInput}
            onChange={(e) => setCountedCashInput(e.target.value)}
            placeholder="e.g. 5000"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Bill Due (₹) <span className="font-normal opacity-75">(optional)</span>
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={billDueInput}
            onChange={(e) => setBillDueInput(e.target.value)}
            placeholder="e.g. 6000"
            className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
            Possible Prior Payment (₹) <span className="font-normal opacity-75">(optional)</span>
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={priorPaymentInput}
            onChange={(e) => setPriorPaymentInput(e.target.value)}
            placeholder="e.g. 2000"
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
              Checking...
            </>
          ) : (
            'Run Cash-Safety Check'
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
              {reconcileResult.status}
            </span>
            <span className="text-muted-foreground">{reconcileResult.message}</span>
          </div>
          {typeof reconcileResult.residual_paise === 'number' && (
            <span className="font-bold text-foreground tabular-nums">
              Diff: {formatPaiseINR(reconcileResult.residual_paise)}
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
                  {verdictMeta.label}
                </span>
                {decisionResult.branches_kept_open && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                    Both branches kept open
                  </span>
                )}
              </div>
              <p className="text-xs text-foreground leading-relaxed">{decisionResult.summary}</p>
            </div>

            {decisionResult.simulation &&
              typeof decisionResult.simulation.worst_min_balance_paise === 'number' && (
                <div className="text-right text-[11px]">
                  <p className="text-muted-foreground">Worst-case balance</p>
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
                    Single Decision-Changing Question
                  </p>
                  <p className="text-xs font-semibold text-foreground leading-relaxed">
                    {decisionResult.question.question}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSpeakQuestion}
                  title={speaking ? 'Stop reading' : 'Read question aloud'}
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
                  Yes, Paid
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={clarifying}
                  onClick={() => handleClarify('no')}
                  className="rounded-lg text-xs font-semibold border-rose-300 text-rose-800 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  No, Not Paid
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={clarifying}
                  onClick={() => handleClarify('unsure')}
                  className="rounded-lg text-xs font-semibold border-slate-300 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Unsure (Keep Both Open)
                </Button>
              </div>
            </div>
          )}

          {/* Ranked Feasible Actions (3-5) */}
          {actions.length > 0 && (
            <div className="pt-2 border-t border-border/50 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Ranked Feasible Actions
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
                      <span className="text-[11px] text-muted-foreground">Worst shortage:</span>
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
              Action recommendations are deferred while verdict is ABSTAIN.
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
            Draft Evidence Confirmation
            <span className="text-[10px] font-normal text-muted-foreground">
              (never auto-commits)
            </span>
          </span>
          {draftOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>

        {draftOpen && (
          <div className="mt-3 rounded-xl border border-border/70 bg-muted/20 p-3.5 space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  Amount (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draftAmountInput}
                  onChange={(e) => setDraftAmountInput(e.target.value)}
                  placeholder="e.g. 1250"
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  Date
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
                  Counterparty
                </label>
                <input
                  type="text"
                  value={draftCounterparty}
                  onChange={(e) => setDraftCounterparty(e.target.value)}
                  placeholder="Supplier / Customer"
                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs text-foreground"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                  Entry Type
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
                {draftLoading ? 'Validating...' : 'Validate Draft'}
              </Button>

              {draftResult && draftResult.status === 'DRAFT' && (
                <Button
                  type="button"
                  size="sm"
                  disabled={confirmLoading || !draftResult.can_confirm}
                  onClick={handleConfirmDraft}
                  className="rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  {confirmLoading ? 'Saving...' : 'Confirm & Save'}
                </Button>
              )}
            </div>

            {draftResult?.duplicate_warning && (
              <div className="rounded-lg border border-amber-300/80 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>Duplicate warning: matching record already exists in drafts or confirmed ledger.</span>
              </div>
            )}

            {draftResult?.blocking_flags && draftResult.blocking_flags.length > 0 && (
              <div className="rounded-lg border border-rose-300/80 bg-rose-50/70 dark:bg-rose-950/20 px-3 py-2 text-[11px] text-rose-800 dark:text-rose-200">
                <span className="font-semibold">Blocking flags: </span>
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
