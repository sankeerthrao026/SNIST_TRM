'use client';

import React, { useState, useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';

export interface SimpleAdvisorReplyProps {
  text: string;
  providerLabel?: string;
  isOffline?: boolean;
  language: 'en' | 'te' | 'hi' | string;
  nextStep?: string;
}

const LABELS = {
  en: {
    offlineAnswer: 'Offline answer',
    offlineHint: 'Using saved local rules because live advice is unavailable.',
    nextStep: 'Next step',
    seeDetails: 'See details',
    hideDetails: 'Hide details',
    fullReply: 'Full response',
    sourceLabel: 'Source / system',
  },
  te: {
    offlineAnswer: 'ఆఫ్‌లైన్ సమాధానం',
    offlineHint: 'లైవ్ సలహా అందుబాటులో లేనందున స్థానిక నియమాలు ఉపయోగించబడ్డాయి.',
    nextStep: 'తదుపరి చర్య',
    seeDetails: 'వివరాలు చూడండి',
    hideDetails: 'వివరాలు దాచండి',
    fullReply: 'పూర్తి సమాధానం',
    sourceLabel: 'మూలం / సిస్టమ్',
  },
  hi: {
    offlineAnswer: 'ऑफ़लाइन उत्तर',
    offlineHint: 'लाइव सलाह उपलब्ध न होने के कारण स्थानीय नियमों का उपयोग किया गया।',
    nextStep: 'अगला कदम',
    seeDetails: 'विवरण देखें',
    hideDetails: 'विवरण छिपाएं',
    fullReply: 'पूरा उत्तर',
    sourceLabel: 'स्रोत / सिस्टम',
  },
};

function sanitizeJargon(input: string): string {
  return input
    .replace(/\bChromaDB\b/gi, 'local records')
    .replace(/\bRAG\b/g, 'local records')
    .replace(/\bTelemetry\b/gi, 'system health')
    .replace(/\bDSCR\b/g, 'repayment capacity');
}

function stripInlineMarkdown(input: string): string {
  return input
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

export function isOfflineProvider(providerLabel?: string): boolean {
  if (!providerLabel) return false;
  return /offline|fallback|rules/i.test(providerLabel);
}

interface ParsedReply {
  summary: string;
  bullets: string[];
  nextStep: string | null;
}

function parseAdvisorReply(rawText: string, explicitNextStep?: string): ParsedReply {
  const cleaned = sanitizeJargon(rawText || '').trim();
  if (!cleaned) {
    return { summary: '', bullets: [], nextStep: explicitNextStep || null };
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const bulletLines: string[] = [];
  const proseLines: string[] = [];
  let detectedNextStep: string | null = null;

  for (const line of lines) {
    const bulletMatch = line.match(/^(?:[-•*]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const item = stripInlineMarkdown(bulletMatch[1]);
      if (item) bulletLines.push(item);
      continue;
    }

    const nextStepMatch = line.match(
      /^(?:\*{0,2}(?:recommended\s+action|next\s+step|action\s+step|తదుపరి\s+చర్య|సిఫార్సు\s+చేసిన\s+చర్య|अगला\s+कदम|सुझाया\s+गया\s+कदम)\*{0,2}\s*[:：]\s*)(.*)$/i
    );
    if (nextStepMatch && nextStepMatch[1]?.trim()) {
      detectedNextStep = stripInlineMarkdown(nextStepMatch[1]);
      continue;
    }

    proseLines.push(stripInlineMarkdown(line));
  }

  const combinedProse = proseLines.join(' ');
  const sentences = combinedProse
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const summary = sentences.slice(0, 2).join(' ') || proseLines[0] || bulletLines[0] || cleaned;
  let bullets = bulletLines.slice(0, 4);

  // If no explicit bullets were found and there are more sentences, promote up to 4 concise bullets
  if (bullets.length === 0 && sentences.length > 2) {
    bullets = sentences.slice(2, 6);
  }

  const remainingProse =
    bulletLines.length === 0 && sentences.length > 6
      ? sentences[sentences.length - 1]
      : null;

  const finalNextStep = explicitNextStep
    ? stripInlineMarkdown(sanitizeJargon(explicitNextStep))
    : detectedNextStep || remainingProse || null;

  return {
    summary,
    bullets,
    nextStep: finalNextStep,
  };
}

export function SimpleAdvisorReply({
  text,
  providerLabel,
  isOffline,
  language,
  nextStep,
}: SimpleAdvisorReplyProps) {
  const [expanded, setExpanded] = useState(false);

  const langKey: 'en' | 'te' | 'hi' =
    language === 'te' ? 'te' : language === 'hi' ? 'hi' : 'en';
  const copy = LABELS[langKey];

  const offline = Boolean(isOffline) || isOfflineProvider(providerLabel);

  const parsed = useMemo(() => parseAdvisorReply(text, nextStep), [text, nextStep]);

  return (
    <div className="space-y-2.5 text-xs sm:text-sm leading-relaxed text-foreground">
      {/* Offline warning badge — ALWAYS visible outside the toggle */}
      {offline && (
        <div
          role="status"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{copy.offlineAnswer}</span>
          <span className="font-normal text-amber-800/90 dark:text-amber-300/90 hidden sm:inline">
            • {copy.offlineHint}
          </span>
        </div>
      )}

      {/* Short summary (1-2 sentences) */}
      {parsed.summary && (
        <p className="font-medium text-foreground leading-relaxed">{parsed.summary}</p>
      )}

      {/* Up to 4 concise bullets */}
      {parsed.bullets.length > 0 && (
        <ul className="space-y-1.5 pl-1">
          {parsed.bullets.map((bullet, idx) => (
            <li key={idx} className="flex items-start gap-2 text-xs sm:text-[13px] text-foreground/90">
              <span className="mt-1.5 size-1.5 rounded-full bg-primary shrink-0" />
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
      )}

      {/* 1 clear next step */}
      {parsed.nextStep && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs flex items-start gap-2">
          <ArrowRight className="size-3.5 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
          <p className="text-emerald-950 dark:text-emerald-100 leading-relaxed">
            <span className="font-bold">{copy.nextStep}: </span>
            {parsed.nextStep}
          </p>
        </div>
      )}

      {/* Expandable raw details + technical provider/model label */}
      <div className="pt-1">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10 transition-colors cursor-pointer"
        >
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          <span>{expanded ? copy.hideDetails : copy.seeDetails}</span>
        </button>

        {expanded && (
          <div className="mt-2 rounded-xl border border-border/60 bg-muted/30 p-3 space-y-2 text-xs">
            {providerLabel && (
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground pb-1.5 border-b border-border/50">
                <Info className="size-3 text-primary shrink-0" />
                <span className="font-semibold text-foreground">{copy.sourceLabel}:</span>
                <span className="font-mono text-[10px] break-all">{providerLabel}</span>
              </div>
            )}
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                {copy.fullReply}
              </p>
              <p className="whitespace-pre-wrap text-foreground/90 leading-relaxed">{text}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default SimpleAdvisorReply;
