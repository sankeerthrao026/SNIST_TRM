export type AppLanguage = 'en' | 'te' | 'hi';

const TELUGU_SCRIPT_RE = /[\u0C00-\u0C7F]/;
const DEVANAGARI_SCRIPT_RE = /[\u0900-\u097F]/;

const EXPLICIT_TELUGU_RE =
  /\b(?:in\s+telugu|telugu\s+lo|reply\s+in\s+telugu|answer\s+in\s+telugu|speak\s+in\s+telugu)\b|తెలుగులో|తెలుగు\s+లో/i;
const EXPLICIT_HINDI_RE =
  /\b(?:in\s+hindi|hindi\s+mein|hindi\s+me|reply\s+in\s+hindi|answer\s+in\s+hindi|speak\s+in\s+hindi)\b|हिंदी\s*में|हिन्दी\s*में|हिंदी\s*मे|हिन्दी\s*मे/i;
const EXPLICIT_ENGLISH_RE =
  /\b(?:in\s+english|english\s+lo|english\s+mein|reply\s+in\s+english|answer\s+in\s+english|speak\s+in\s+english)\b|ఇంగ్లీష్\s*లో|ఇంగ్లీషులో|अंग्रेजी\s*में|अंग्रेज़ी\s*में|इंग्लिश\s*में/i;

const LEAKED_RULE_LINE_RE =
  /(?:CRITICAL\s+MANDATORY\s+LANGUAGE\s+RULE|The\s+selected\s+active\s+application\s+language\s+is|Do\s+not\s+include\s+Telugu,\s*Hindi|Do\s+not\s+provide\s+bilingual\s+terminology|Respond\s+entirely\s+in\s+(?:English|Telugu|Hindi)\b|MANDATORY:\s*Output\s+all\s+text\s+values\s+in|Use\s+(?:Telugu|Hindi|English)\s+as\s+the\s+primary\s+language\s+throughout)/i;

const EXPLAIN_PLAN_RE =
  /\b(?:explain\s+(?:my|the|this|whole|full|entire)\s+(?:business\s+)?plan|walk\s+(?:me\s+)?through\s+(?:my|the)\s+(?:business\s+)?plan|summarize\s+(?:my|the)\s+(?:business\s+)?plan)\b|(?:నా|మొత్తం|పూర్తి)\s*(?:బిజినెస్\s*)?ప్లాన్\s*వివరించ|ప్లాన్\s*మొత్తం\s*వివరించ|(?:मेरी|पूरा|संपूर्ण)\s*(?:व्यापार\s*|बिजनेस\s*)?(?:योजना|प्लान)\s*(?:समझा|बता)/i;

/**
 * Normalizes any raw language code to a supported AppLanguage ('en' | 'te' | 'hi').
 */
export function normalizeLanguage(raw?: string): AppLanguage {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'te' || val.startsWith('te-') || val === 'telugu') return 'te';
  if (val === 'hi' || val.startsWith('hi-') || val === 'hindi') return 'hi';
  return 'en';
}

/**
 * Resolves the language the assistant must reply in using strict priority:
 * 1. Explicit language request inside the user's message
 * 2. Script of the user's question (Telugu / Devanagari)
 * 3. Current app language setting
 */
export function resolveReplyLanguage(query?: string, appLanguage?: string): AppLanguage {
  const text = String(query || '').trim();
  if (text) {
    if (EXPLICIT_TELUGU_RE.test(text)) return 'te';
    if (EXPLICIT_HINDI_RE.test(text)) return 'hi';
    if (EXPLICIT_ENGLISH_RE.test(text)) return 'en';

    if (TELUGU_SCRIPT_RE.test(text)) return 'te';
    if (DEVANAGARI_SCRIPT_RE.test(text)) return 'hi';
  }
  return normalizeLanguage(appLanguage);
}

/**
 * Strips any accidentally echoed internal language-rule instructions from LLM replies.
 */
export function stripLeakedLanguageRules(text: string): string {
  if (!text) return '';
  const cleaned = text
    .split(/\r?\n/)
    .filter((line) => !LEAKED_RULE_LINE_RE.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned;
}

/**
 * Detects whether the user is asking the advisor to explain the entire business plan.
 */
export function isExplainPlanQuery(text?: string): boolean {
  if (!text) return false;
  return EXPLAIN_PLAN_RE.test(text.trim());
}
