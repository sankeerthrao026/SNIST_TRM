import { NextRequest, NextResponse } from 'next/server';
import {
  ALLOWED_TRANSACTION_TYPES,
  ALLOWED_CASH_DIRECTIONS,
  TRANSACTION_TYPE_MAP,
  TransactionType,
  CashDirection,
  sanitizeTxType,
  sanitizeCashDirection,
  isKnownTxType,
  getLegacyTypeForTxType,
  buildTxTags,
} from '@/lib/voice/transaction-types';
import { parseSpokenTransaction, resolveSpokenDate } from '@/lib/voice/speech';

const PRESERVED_SEMANTIC_TERMS = [
  'lent',
  'lend',
  'advance',
  'borrowed',
  'repaid',
  'repayment',
  'credit',
  'udhaar',
  'udhar',
  'baki',
] as const;

interface ValidatedVoiceParseResult {
  amount: number | null;
  txType: TransactionType;
  type: 'income' | 'expense';
  cashDirection: CashDirection;
  category: string;
  date: string;
  note: string;
  confidence: number;
  needsClarification: boolean;
  clarificationQuestion: string | null;
  provider: 'gemini' | 'nvidia' | 'rules';
  tags: string[];
}

function ensurePreservedSemanticTerms(note: string, transcript: string): string {
  const lowerTranscript = transcript.toLowerCase();
  const lowerNote = (note || '').toLowerCase();
  const missing: string[] = [];

  for (const term of PRESERVED_SEMANTIC_TERMS) {
    const wordRegex = new RegExp(`\\b${term}\\b`, 'i');
    if (wordRegex.test(lowerTranscript) && !wordRegex.test(lowerNote)) {
      missing.push(term);
    }
  }

  const trimmed = (note || '').trim();
  if (missing.length === 0) return trimmed;
  if (!trimmed) {
    const first = missing[0];
    return `${first.charAt(0).toUpperCase()}${first.slice(1)}${missing.length > 1 ? ` (${missing.slice(1).join(', ')})` : ''}`;
  }
  return `${trimmed} (${missing.join(', ')})`;
}

function validateAndNormalizeResult(
  raw: Record<string, any> | null | undefined,
  transcript: string,
  provider: 'gemini' | 'nvidia' | 'rules'
): ValidatedVoiceParseResult {
  const localFallback = parseSpokenTransaction(transcript);
  const { date: resolvedDate, isFuture } = resolveSpokenDate(transcript);

  const rawAmt = raw?.amount;
  let amount: number | null = null;
  if (typeof rawAmt === 'number' && Number.isFinite(rawAmt) && rawAmt > 0) {
    amount = rawAmt;
  } else if (typeof rawAmt === 'string') {
    const cleaned = Number(rawAmt.replace(/,/g, '').trim());
    if (Number.isFinite(cleaned) && cleaned > 0) {
      amount = cleaned;
    }
  }
  if (amount === null && typeof localFallback.amount === 'number' && localFallback.amount > 0) {
    amount = localFallback.amount;
  }

  const txType = sanitizeTxType(raw?.txType);
  let cashDirection = sanitizeCashDirection(raw?.cashDirection);
  if (cashDirection === 'unknown' && isKnownTxType(txType)) {
    cashDirection = TRANSACTION_TYPE_MAP[txType].defaultDirection;
  }

  const type = getLegacyTypeForTxType(
    txType,
    cashDirection,
    raw?.type === 'income' ? 'income' : raw?.type === 'expense' ? 'expense' : localFallback.type
  );

  const defaultCategory = isKnownTxType(txType)
    ? TRANSACTION_TYPE_MAP[txType].defaultCategory
    : 'Other';
  const category =
    typeof raw?.category === 'string' && raw.category.trim().length > 0
      ? raw.category.trim()
      : defaultCategory;

  const rawDate = typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date.trim())
    ? raw.date.trim()
    : resolvedDate;

  const baseNote =
    raw?.note !== undefined && raw?.note !== null
      ? String(raw.note).trim()
      : localFallback.note;
  const note = ensurePreservedSemanticTerms(baseNote, transcript);

  const rawConfidence = typeof raw?.confidence === 'number' && Number.isFinite(raw.confidence)
    ? Math.min(1, Math.max(0, raw.confidence))
    : 0.7;

  const isNegativeAmount = typeof rawAmt === 'number' && rawAmt < 0;
  let needsClarification =
    Boolean(raw?.needsClarification) ||
    Boolean(localFallback.needsClarification && isNegativeAmount) ||
    txType === 'unknown' ||
    cashDirection === 'unknown' ||
    amount === null ||
    isFuture;

  let clarificationQuestion: string | null =
    typeof raw?.clarificationQuestion === 'string' && raw.clarificationQuestion.trim().length > 0
      ? raw.clarificationQuestion.trim()
      : null;

  if (needsClarification && !clarificationQuestion) {
    if (localFallback.clarificationQuestion) {
      clarificationQuestion = localFallback.clarificationQuestion;
    } else if (txType === 'unknown' || cashDirection === 'unknown') {
      clarificationQuestion =
        'What type of transaction is this (Sale, Expense, Money Lent, Supplier Advance, Loan Received, Repayment, or Credit Sale)?';
    } else if (amount === null) {
      clarificationQuestion = 'What is the exact transaction amount in rupees?';
    } else {
      clarificationQuestion = 'Please confirm the transaction type, cash direction, and date.';
    }
  }
  if (!needsClarification) {
    clarificationQuestion = null;
  }

  return {
    amount,
    txType,
    type,
    cashDirection,
    category,
    date: rawDate,
    note,
    confidence: needsClarification ? Math.min(rawConfidence, 0.6) : rawConfidence,
    needsClarification,
    clarificationQuestion,
    provider,
    tags: buildTxTags(txType, cashDirection),
  };
}

function buildSystemPrompt(langName: string, todayIso: string): string {
  return `You are the RuralCred Advisor multilingual transaction extractor.
The user spoke a sentence in ${langName} (or a mix of Indian English, Telugu, and Hindi) to record a business logbook entry.
Today's date is ${todayIso}.

Allowed "txType" values: ${ALLOWED_TRANSACTION_TYPES.join(', ')}
Allowed "cashDirection" values: ${ALLOWED_CASH_DIRECTIONS.join(', ')}

Strict classification rules:
1. "sale" -> legacy type "income", cashDirection "in", category "Sales" (or "Cooperative Payout" / "Subsidy").
2. "expense" -> legacy type "expense", cashDirection "out", category e.g. "Feed / Supplies", "Raw Materials", "Transport", "Wages", "Rent & Power", "Healthcare / Veterinary", "Other".
3. "supplier_payment" -> legacy type "expense", cashDirection "out", category "Supplier Payment" (paying supplier bill for goods).
4. "supplier_advance" -> legacy type "expense", cashDirection "out", category "Supplier Advance" (advance/prepaid/booking amount to supplier).
5. "money_lent" -> legacy type "expense", cashDirection "out", category "Money Lent" (e.g. "20000 were lent for suppliers" MUST be "money_lent", NOT "sale" or "expense"!).
6. "loan_received" -> legacy type "income", cashDirection "in", category "Loan Received" (borrowed money / took loan).
7. "repayment" -> legacy type "expense", cashDirection "out", category "Debt Repayment" (EMI / paid back / repaid loan).
8. "credit_sale" -> legacy type "income", cashDirection "none", category "Credit Sale" (sold on credit / udhaar / baki — NO cash moved yet).
9. "unknown" -> when you cannot tell what kind of transaction it is. NEVER silently default unknown phrases to "sale" or "income".

Additional rules:
- "amount": positive number in INR (e.g. "1.5 lakh" -> 150000, "రెండు వేలు" -> 2000). Set null if missing or ambiguous.
- Negative/cancelled/unpaid cues (e.g. "-5000", "not paid", "didn't pay", "cancelled") -> set needsClarification: true and ask ONE short clarifying question.
- Future tense ("tomorrow", "will pay", "next week") -> set needsClarification: true and resolve the date.
- "date": ISO YYYY-MM-DD (resolve "yesterday", "today", "tomorrow", "next week" relative to ${todayIso}).
- "note": MUST preserve semantic words like "lent", "advance", "borrowed", "repaid", "credit" whenever present in the transcript.
- If txType or cashDirection is "unknown", set needsClarification: true and provide ONE short clarifyingQuestion.

Output ONLY valid JSON matching:
{
  "amount": number | null,
  "txType": "${ALLOWED_TRANSACTION_TYPES.join('" | "')}",
  "type": "income" | "expense",
  "cashDirection": "${ALLOWED_CASH_DIRECTIONS.join('" | "')}",
  "category": string,
  "date": "YYYY-MM-DD",
  "note": string,
  "confidence": number,
  "needsClarification": boolean,
  "clarificationQuestion": string | null
}`;
}

async function tryGeminiParse(
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, any> | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) return null;

  const candidateModels = Array.from(
    new Set(
      [process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.8-flash'].filter(
        (m): m is string => Boolean(m && m.trim())
      )
    )
  );

  for (const model of candidateModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        console.warn(`[Voice AI Parser] Gemini (${model}) failed with HTTP ${res.status}`);
        if (res.status === 401 || res.status === 403 || res.status === 429) break;
        continue;
      }

      const json = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts;
      const rawText = Array.isArray(parts)
        ? parts.map((p: any) => p?.text || '').join('').trim()
        : '';
      if (!rawText) continue;

      const cleanText = rawText.replace(/```(?:json)?/g, '').trim();
      const parsed = JSON.parse(cleanText);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch (err) {
      console.warn(`[Voice AI Parser] Gemini (${model}) error:`, (err as any)?.message || err);
    }
  }

  return null;
}

async function tryNvidiaParse(
  systemPrompt: string,
  userPrompt: string
): Promise<Record<string, any> | null> {
  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();
  if (!nvidiaKey) return null;

  const baseUrl = (process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, '');
  const chatUrl = `${baseUrl}/chat/completions`;
  const model = process.env.NVIDIA_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b';

  try {
    const res = await fetch(chatUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${nvidiaKey}`,
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.1,
        max_tokens: 1024,
        response_format: { type: 'json_object' },
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: AbortSignal.timeout(18000),
    });

    if (!res.ok) {
      console.warn(`[Voice AI Parser] NVIDIA (${model}) failed with HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    const rawText = json?.choices?.[0]?.message?.content;
    if (!rawText || typeof rawText !== 'string') return null;

    const cleanText = rawText.replace(/```(?:json)?/g, '').trim();
    const parsed = JSON.parse(cleanText);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    console.warn(`[Voice AI Parser] NVIDIA (${model}) error:`, (err as any)?.message || err);
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { transcript, language } = body;

    if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
      return NextResponse.json({ error: 'Transcript string is required' }, { status: 400 });
    }

    const langName = language === 'te' ? 'Telugu' : language === 'hi' ? 'Hindi' : 'English';
    const todayIso = resolveSpokenDate('today').date;
    const systemPrompt = buildSystemPrompt(langName, todayIso);
    const userPrompt = `Spoken transcript: "${transcript.trim()}"`;

    // 1. Primary: Google Gemini
    const geminiRaw = await tryGeminiParse(systemPrompt, userPrompt);
    if (geminiRaw) {
      const normalized = validateAndNormalizeResult(geminiRaw, transcript, 'gemini');
      return NextResponse.json({
        success: true,
        ...normalized,
        extracted: normalized,
      });
    }

    // 2. Fallback: NVIDIA Nemotron (enable_thinking: false)
    const nvidiaRaw = await tryNvidiaParse(systemPrompt, userPrompt);
    if (nvidiaRaw) {
      const normalized = validateAndNormalizeResult(nvidiaRaw, transcript, 'nvidia');
      return NextResponse.json({
        success: true,
        ...normalized,
        extracted: normalized,
      });
    }

    // 3. Offline Fallback: Improved deterministic rules parser
    const localParsed = parseSpokenTransaction(transcript);
    const normalized = validateAndNormalizeResult(localParsed, transcript, 'rules');
    return NextResponse.json({
      success: true,
      ...normalized,
      extracted: normalized,
    });
  } catch (error: any) {
    console.error('Error in /api/voice/parse:', error);
    return NextResponse.json({ error: error?.message || 'Failed to parse voice transcript' }, { status: 500 });
  }
}
