import { NextRequest, NextResponse } from 'next/server';
import { callGeminiApi } from '@/lib/ai/gemini';

type OcrMode = 'single_slip' | 'ledger_rows';

type OcrTxType =
  | 'sale'
  | 'expense'
  | 'supplier_payment'
  | 'supplier_advance'
  | 'money_lent'
  | 'loan_received'
  | 'repayment'
  | 'credit_sale'
  | 'unknown';

type OcrCashDirection = 'in' | 'out' | 'none' | 'unknown';
type OcrEntryType = 'income' | 'expense' | 'unknown';

interface OcrParsedEntry {
  amount: number | null;
  date: string | null;
  party: string;
  description: string;
  txType: OcrTxType;
  cashDirection: OcrCashDirection;
  type: OcrEntryType;
  category: string;
  confidence: number;
  unreadableFields: string[];
}

const ALLOWED_TX_TYPES = new Set<OcrTxType>([
  'sale',
  'expense',
  'supplier_payment',
  'supplier_advance',
  'money_lent',
  'loan_received',
  'repayment',
  'credit_sale',
  'unknown',
]);

const ALLOWED_CASH_DIRECTIONS = new Set<OcrCashDirection>([
  'in',
  'out',
  'none',
  'unknown',
]);

const ALLOWED_TYPES = new Set<OcrEntryType>(['income', 'expense', 'unknown']);

function extractImagePayload(
  rawImage: string,
  providedMime?: unknown
): { mimeType: string; dataBase64: string } {
  const trimmed = rawImage.trim();
  const dataUrlMatch = trimmed.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  const cleanProvided =
    typeof providedMime === 'string' && providedMime.trim()
      ? providedMime.trim().toLowerCase()
      : '';

  if (dataUrlMatch) {
    const detectedMime = dataUrlMatch[1].trim().toLowerCase();
    return {
      mimeType: detectedMime || cleanProvided || 'image/jpeg',
      dataBase64: dataUrlMatch[2].replace(/\s+/g, ''),
    };
  }

  const withoutPrefix = trimmed.includes(',') ? trimmed.split(',', 2)[1] : trimmed;
  return {
    mimeType: cleanProvided || 'image/jpeg',
    dataBase64: withoutPrefix.replace(/\s+/g, ''),
  };
}

function normalizeIndicDigits(input: string): string {
  return input
    // Telugu digits ౦-౯ (U+0C66 - U+0C6F)
    .replace(/[\u0C66-\u0C6F]/g, (ch) => String(ch.charCodeAt(0) - 0x0c66))
    // Devanagari digits ०-९ (U+0966 - U+096F)
    .replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

function sanitizeAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
  }
  if (typeof value === 'string') {
    const normalized = normalizeIndicDigits(value)
      .replace(/[₹$,\s]/g, '')
      .replace(/^(rs\.?|inr)/i, '')
      .trim();
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;
  }
  return null;
}

function sanitizeDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = normalizeIndicDigits(value).trim();
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function sanitizeConfidence(value: unknown): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(num)) return 0;
  if (num < 0) return 0;
  if (num > 1) return 1;
  return Math.round(num * 100) / 100;
}

function sanitizeUnreadableFields(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function sanitizeEntry(raw: any): OcrParsedEntry {
  const obj = raw && typeof raw === 'object' ? raw : {};

  const rawTxType = typeof obj.txType === 'string' ? obj.txType.trim().toLowerCase() : '';
  const txType: OcrTxType = ALLOWED_TX_TYPES.has(rawTxType as OcrTxType)
    ? (rawTxType as OcrTxType)
    : 'unknown';

  const rawCashDirection =
    typeof obj.cashDirection === 'string' ? obj.cashDirection.trim().toLowerCase() : '';
  const cashDirection: OcrCashDirection = ALLOWED_CASH_DIRECTIONS.has(
    rawCashDirection as OcrCashDirection
  )
    ? (rawCashDirection as OcrCashDirection)
    : 'unknown';

  const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  const type: OcrEntryType = ALLOWED_TYPES.has(rawType as OcrEntryType)
    ? (rawType as OcrEntryType)
    : 'unknown';

  const party = typeof obj.party === 'string' ? obj.party.trim() : '';
  const description = typeof obj.description === 'string' ? obj.description.trim() : '';
  const category = typeof obj.category === 'string' ? obj.category.trim() : '';

  return {
    amount: sanitizeAmount(obj.amount),
    date: sanitizeDate(obj.date),
    party,
    description,
    txType,
    cashDirection,
    type,
    category,
    confidence: sanitizeConfidence(obj.confidence),
    unreadableFields: sanitizeUnreadableFields(obj.unreadableFields),
  };
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { imageBase64, mimeType, ocrText, language = 'en' } = body ?? {};

    const hasImage = typeof imageBase64 === 'string' && imageBase64.trim().length > 0;
    const hasOcrText = typeof ocrText === 'string' && ocrText.trim().length > 0;

    if (!hasImage && !hasOcrText) {
      return NextResponse.json(
        { success: false, fallback: true, error: 'ocrText or imageBase64 is required' },
        { status: 400 }
      );
    }

    if (!process.env.GEMINI_API_KEY?.trim()) {
      return NextResponse.json({
        success: false,
        fallback: true,
        error: 'GEMINI_API_KEY is not configured. Falling back to offline OCR.',
      });
    }

    const langDesc =
      language === 'te'
        ? 'Telugu (and English/mixed)'
        : language === 'hi'
          ? 'Hindi (and English/mixed)'
          : 'English, Telugu, Hindi, or mixed Indian languages';

    const systemPrompt = `You are the RuralCred Advisor vision receipt and ledger parser.
Read BOTH printed and handwritten text from the image (and/or OCR text) from rural Indian enterprises (shops, dairy farmers, weavers, farmers, poultry units).
Text may be in English, Telugu, Hindi, or mixed speech/scripts.

Handle Indian formats accurately:
- Currency symbol ₹, Rs., INR
- Indian comma grouping (e.g., "13,50,000" -> 1350000)
- Telugu digits (౦-౯) and Devanagari digits (०-९) converted to standard numeric values
- Never treat a 10-digit phone number (starting with 6-9), GSTIN, invoice ID, or PIN code as the amount.

Determine the mode:
- "single_slip": A single invoice, receipt, note, mandi slip, milk slip, or bill.
- "ledger_rows": A handwritten or printed paper ledger page with multiple transaction rows.

Allowed enum values (STRICT — use ONLY these exact strings):
- txType: "sale" | "expense" | "supplier_payment" | "supplier_advance" | "money_lent" | "loan_received" | "repayment" | "credit_sale" | "unknown"
- cashDirection: "in" | "out" | "none" | "unknown"
- type: "income" | "expense" | "unknown"

STRICT EXTRACTION RULES:
- amount: number or null. NEVER guess, hallucinate, or default to 0 if unreadable/missing.
- date: "YYYY-MM-DD" or null. If missing or unreadable, return null.
- party: string or "". Leave blank ("") if no party/vendor/customer name is clearly written (for example, "₹1000 – MILK Sold" MUST have party: "").
- description: concise summary string (e.g., "MILK Sold" or "Milk sales").
- "Sold" and Telugu/Hindi equivalents (అమ్మాను / అమ్మకం / విక్రయం / बेचा / बिक्री) -> type: "income", txType: "sale", cashDirection: "in".
- "Bought / Paid / Bill / ఖర్చు / కొన్నాను / చెల్లించాను / खरीदा / भुगतान / बिल" -> type: "expense", txType: "expense" (or "supplier_payment" if paying a supplier), cashDirection: "out".
- category: concise string or "". Use e.g. "Sales" or "Milk Sales" for milk sold. NEVER default to "Feed / Supplies" when unknown; use "" if unclear.
- confidence: honest number between 0 and 1 (low when blurred, faint, cropped, or unreadable).
- unreadableFields: array of field names that are missing/unclear/unreadable (e.g. ["date", "party"]).

Output strictly valid JSON matching this exact schema:
{
  "mode": "single_slip" | "ledger_rows",
  "single": {
    "amount": number | null,
    "date": "YYYY-MM-DD" | null,
    "party": string,
    "description": string,
    "txType": string,
    "cashDirection": string,
    "type": string,
    "category": string,
    "confidence": number,
    "unreadableFields": string[]
  } | null,
  "rows": [
    {
      "amount": number | null,
      "date": "YYYY-MM-DD" | null,
      "party": string,
      "description": string,
      "txType": string,
      "cashDirection": string,
      "type": string,
      "category": string,
      "confidence": number,
      "unreadableFields": string[]
    }
  ],
  "confidence": number
}`;

    const userPrompt = hasImage
      ? `Language hint: ${langDesc}. Inspect the attached image directly and extract all transaction fields into the strict JSON schema.${hasOcrText ? `\n\nSupplemental OCR text (may contain errors — trust the image first):\n"""\n${ocrText.trim()}\n"""` : ''}`
      : `Language hint: ${langDesc}.\nRAW OCR TEXT:\n"""\n${ocrText.trim()}\n"""`;

    const geminiParams: Parameters<typeof callGeminiApi>[0] = {
      systemInstruction: systemPrompt,
      userPrompt,
      responseMimeType: 'application/json',
      temperature: 0.1,
      timeoutMs: 25000,
    };

    if (hasImage) {
      geminiParams.audioInline = extractImagePayload(imageBase64, mimeType);
    }

    const res = await callGeminiApi(geminiParams);

    if (!res.success || !res.text) {
      return NextResponse.json({
        success: false,
        fallback: true,
        error: res.error || 'Vision OCR extraction failed. Falling back to offline OCR.',
      });
    }

    // Never accept a text-only fallback provider as having read an image without OCR text.
    if (hasImage && !hasOcrText && res.provider !== 'gemini') {
      return NextResponse.json({
        success: false,
        fallback: true,
        error: 'Gemini Vision unavailable for image-only OCR. Falling back to offline OCR.',
      });
    }

    try {
      const cleanJson = res.text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleanJson);

      const rawMode = typeof parsed?.mode === 'string' ? parsed.mode.trim().toLowerCase() : '';
      let mode: OcrMode =
        rawMode === 'ledger_rows' || rawMode === 'multi_entry_ledger'
          ? 'ledger_rows'
          : 'single_slip';

      const rawRows = Array.isArray(parsed?.rows)
        ? parsed.rows
        : Array.isArray(parsed?.ledgerRows)
          ? parsed.ledgerRows
          : [];
      const rows: OcrParsedEntry[] = rawRows.map(sanitizeEntry);

      const rawSingle = parsed?.single ?? parsed?.singleSlip ?? (mode === 'single_slip' ? parsed : null);
      let single: OcrParsedEntry | null =
        rawSingle && typeof rawSingle === 'object' ? sanitizeEntry(rawSingle) : null;

      if (mode === 'ledger_rows' && rows.length === 0 && single) {
        mode = 'single_slip';
      } else if (mode === 'single_slip' && !single && rows.length > 0) {
        mode = 'ledger_rows';
      }

      if (mode === 'single_slip' && !single) {
        single = sanitizeEntry({});
      }

      const overallConfidence = sanitizeConfidence(
        parsed?.confidence ?? (mode === 'single_slip' ? single?.confidence : rows[0]?.confidence)
      );

      return NextResponse.json({
        success: true,
        mode,
        single: mode === 'single_slip' ? single : null,
        rows: mode === 'ledger_rows' ? rows : [],
        provider: res.provider || 'gemini',
        model: res.model,
        confidence: overallConfidence,
      });
    } catch (parseErr: any) {
      console.warn('[OCR AI Parser] Failed to parse structured JSON:', parseErr?.message || parseErr);
      return NextResponse.json({
        success: false,
        fallback: true,
        error: 'Vision OCR returned invalid JSON. Falling back to offline OCR.',
      });
    }
  } catch (error: any) {
    console.error('Error in /api/ai/ocr-parse:', error);
    return NextResponse.json({
      success: false,
      fallback: true,
      error: error?.message || 'Failed to parse OCR input.',
    });
  }
}
