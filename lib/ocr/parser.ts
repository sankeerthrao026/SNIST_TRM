/**
 * RuralCred Advisor — Multilingual OCR & Handwritten Ledger Parser.
 * Supports English (eng), Telugu (tel), Hindi (hin), and combined language packs.
 *
 * Capabilities:
 * 1. Tesseract.js client-side OCR with progress tracking and language pack selection.
 * 2. Gemini Vision AI extraction FIRST whenever an image is provided.
 * 3. Telugu/Devanagari digit normalization and Indian comma stripping.
 * 4. Honest local fallback reusing shared voice transaction classification rules
 *    (never guesses defaults like expense / Feed / Supplies or garbage vendor names).
 * 5. Multi-entry batch extraction for photos of handwritten ledger pages.
 */

export type OcrLanguage = 'eng' | 'tel' | 'hin' | 'eng+tel' | 'eng+hin' | 'eng+tel+hin';

import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import {
  TransactionType,
  CashDirection,
  TRANSACTION_TYPE_MAP,
  isKnownTxType,
  sanitizeTxType,
  sanitizeCashDirection,
  getLegacyTypeForTxType,
} from '@/lib/voice/transaction-types';
import { parseSpokenTransaction } from '@/lib/voice/speech';

export interface ParsedLineItem {
  description: string;
  amount: number;
}

export interface ParsedSlipResult {
  vendor: string;
  date: string;
  totalAmount?: number;
  type: 'income' | 'expense';
  txType: TransactionType;
  cashDirection: CashDirection;
  category: string;
  note: string;
  lineItems: ParsedLineItem[];
  confidence: number;
  rawText: string;
  needsClarification?: boolean;
  unreadableFields?: string[];
}

export interface ParsedLedgerRow {
  id: string;
  date: string;
  note: string;
  amount: number;
  type: 'income' | 'expense';
  txType: TransactionType;
  cashDirection: CashDirection;
  category: string;
  party?: string;
  confidence?: number;
  needsClarification?: boolean;
  unreadableFields?: string[];
}

export interface ParsedOcrPayload {
  mode: 'single_slip' | 'multi_entry_ledger';
  singleSlip: ParsedSlipResult;
  ledgerRows: ParsedLedgerRow[];
  source: 'local_parser' | 'gemini_ai';
  needsClarification?: boolean;
  unreadableFields?: string[];
}

/**
 * Converts Telugu (౦-९) and Devanagari (०-९) digits to ASCII 0-9,
 * and collapses Indian/Western grouped commas inside numbers
 * (e.g. "13,50,000" -> "1350000").
 */
export function normalizeIndicDigits(text: string): string {
  if (!text) return '';
  const ascii = text.replace(/[\u0C66-\u0C6F\u0966-\u096F]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0c66 && code <= 0x0c6f) return String(code - 0x0c66);
    if (code >= 0x0966 && code <= 0x096f) return String(code - 0x0966);
    return ch;
  });
  let out = ascii;
  while (/(\d),(\d)/.test(out)) {
    out = out.replace(/(\d),(\d)/g, '$1$2');
  }
  return out;
}

/**
 * Executes Tesseract OCR with chosen language pack(s) and progress reporting.
 */
export async function performTesseractOcr(
  imageSource: File | Blob | string,
  languages: OcrLanguage = 'eng',
  onProgress?: (progress: number, status: string) => void
): Promise<string> {
  const Tesseract = await import('tesseract.js');

  const result = await Tesseract.recognize(imageSource, languages, {
    logger: (m: any) => {
      if (m.status === 'recognizing text') {
        const pct = Math.round((m.progress || 0) * 100);
        onProgress?.(pct, `Reading text in [${languages}] (${pct}%)...`);
      } else if (m.status) {
        onProgress?.(20, `${m.status}...`);
      }
    },
  });

  return result?.data?.text || '';
}

/**
 * Normalizes date string into YYYY-MM-DD.
 */
function normalizeDate(rawDateStr: string): string {
  const normalized = normalizeIndicDigits(rawDateStr || '');
  try {
    // Already ISO YYYY-MM-DD
    const isoMatch = normalized.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }

    // DD/MM/YYYY or DD-MM-YYYY
    const dmyMatch = normalized.match(/(\d{1,2})[-/\.](\d{1,2})[-/\.](\d{2,4})/);
    if (dmyMatch) {
      let day = parseInt(dmyMatch[1], 10);
      let month = parseInt(dmyMatch[2], 10);
      let year = parseInt(dmyMatch[3], 10);

      if (year < 100) year += 2000;
      if (month > 12 && day <= 12) {
        const tmp = month;
        month = day;
        day = tmp;
      }

      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const mm = month.toString().padStart(2, '0');
        const dd = day.toString().padStart(2, '0');
        return `${year}-${mm}-${dd}`;
      }
    }
  } catch {}

  return new Date().toISOString().split('T')[0];
}

/**
 * Filter out numbers that represent phone numbers, PIN codes, GSTIN digits, or years.
 */
function isLikelyNonAmountNumber(num: number, rawStr: string): boolean {
  const str = Math.round(num).toString();
  // 10 digit phone number starting with 6, 7, 8, 9
  if (str.length === 10 && /^[6-9]/.test(str)) return true;
  // 6 digit PIN code starting with 5 (Telangana/Andhra: 500xxx, etc.)
  if (str.length === 6 && /^5\d{5}$/.test(str)) return true;
  // Standalone Year (e.g. 2020-2030)
  if (num >= 2020 && num <= 2030 && !rawStr.includes('.')) return true;
  // Negative, zero, or excessive values
  if (!Number.isFinite(num) || num <= 0 || num > 100000000) return true;
  return false;
}

const VENDOR_LABEL_REGEX =
  /^(?:from|to|party|customer|supplier|vendor|shop|store|billed\s*to|received\s*from|paid\s*to|m\/s\.?)\s*[:\-]\s*(.+)$/i;

const VENDOR_KEYWORD_REGEX =
  /\b(?:m\/s\.?|shop|dairy|store|stores|traders|trader|poultry|enterprises|enterprise|mart|agencies|agency|agro|feeds|cooperative|co-?op|society|mandi|fertilizers|seeds|medical|pharma|kirana|mill|farms|farm|depot|company|pvt\.?|ltd\.?)\b|డైరీ|స్టోర్స్|ట్రేడర్స్|సొసైటీ|ఎంటర్‌ప్రైజెస్|डेयरी|स्टोर|ट्रेडर्स|समिति|एंटरप्राइजेज/i;

/**
 * Extracts a plausible vendor/party name ONLY if the text contains an explicit
 * label (From:, To:, M/s) or a recognized business keyword.
 * Never returns noisy OCR garbage like "N Sa SN".
 */
function extractPlausibleVendor(lines: string[]): string {
  for (const rawLine of lines.slice(0, 6)) {
    const line = rawLine.trim();
    if (!line || line.length < 3 || line.length > 80) continue;

    // 1. Explicit label match
    const labelMatch = line.match(VENDOR_LABEL_REGEX);
    if (labelMatch && labelMatch[1]) {
      const candidate = labelMatch[1]
        .replace(/[^\w\s\u0C00-\u0C7F\u0900-\u097F&.,'-]/g, '')
        .trim();
      if (candidate.length >= 3 && candidate.replace(/[\d\s\W]/g, '').length >= 3) {
        return candidate;
      }
    }

    // 2. Business keyword match (reject lines that look like single-word transaction notes)
    if (VENDOR_KEYWORD_REGEX.test(line)) {
      const cleaned = line
        .replace(/[₹$€£]/g, '')
        .replace(/\b(?:rs\.?|inr)\s*\d+(?:\.\d+)?/gi, '')
        .replace(/\b\d+(?:\.\d+)?\s*(?:\/-|rs\.?|inr)?\b/gi, '')
        .replace(/^[\s–—\-:|]+|[\s–—\-:|]+$/g, '')
        .replace(/[^\w\s\u0C00-\u0C7F\u0900-\u097F&.,'-]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      // Skip if what remains is just a generic noun like "Dairy" or "MILK Sold"
      const alphaCount = cleaned.replace(/[\d\s\W]/g, '').length;
      const words = cleaned.split(/\s+/).filter(Boolean);
      if (alphaCount >= 4 && words.length >= 2) {
        return cleaned;
      }
    }
  }
  return '';
}

/**
 * Cleans OCR note text (strips stray leading/trailing dashes, currency symbols,
 * and resolved amount while preserving human-readable descriptions like "MILK Sold").
 */
function cleanOcrNote(text: string, resolvedAmount?: number): string {
  if (!text || !text.trim()) return '';
  let cleaned = normalizeIndicDigits(text).trim();

  // Replace common dashes/separators with spaces
  cleaned = cleaned.replace(/[–—|]+/g, ' ');
  // Remove currency symbols & words
  cleaned = cleaned.replace(/[₹$€£]/g, ' ');
  cleaned = cleaned.replace(/\b(?:rs\.?|inr|rupees?)\b/gi, ' ');
  cleaned = cleaned.replace(/\/-/g, ' ');

  if (resolvedAmount !== undefined && Number.isFinite(resolvedAmount) && resolvedAmount > 0) {
    const amtStr = String(resolvedAmount);
    const esc = amtStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`(^|\\s)${esc}(\\.0+)?($|\\s)`, 'g'), ' ');
  }

  cleaned = cleaned
    .replace(/^[\s\-:,.;]+|[\s\-:,.;]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

function collectUnreadableFields(
  amount: number | undefined,
  txType: TransactionType,
  cashDirection: CashDirection
): string[] {
  const missing: string[] = [];
  if (!amount || amount <= 0) missing.push('amount');
  if (!isKnownTxType(txType)) missing.push('txType');
  if (cashDirection === 'unknown') missing.push('cashDirection');
  return missing;
}

/**
 * Smart keyword & voice-rule parser for receipts and slips.
 * Never guesses defaults (no hardcoded 'expense' / 'Feed / Supplies' / garbage vendor).
 */
export function extractSmartSlipData(rawText: string): ParsedSlipResult {
  const normalizedText = normalizeIndicDigits(rawText || '');
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  // 1. Plausible Vendor / Party Name (blank if not plausibly a shop/party)
  const vendor = extractPlausibleVendor(lines);

  // 2. Date extraction
  let date = new Date().toISOString().split('T')[0];
  const dateRegex = /\b(\d{1,2}[-/\.]\d{1,2}[-/\.]\d{2,4}|\d{4}-\d{2}-\d{2})\b/;
  for (const line of lines) {
    const dMatch = line.match(dateRegex);
    if (dMatch && dMatch[1]) {
      date = normalizeDate(dMatch[1]);
      break;
    }
  }

  // 3. Amount extraction (supports ₹, Rs, INR, Indic digits, Indian commas)
  const totalKeywords = [
    // English
    'grand total', 'net total', 'net amount', 'total amount', 'total due',
    'balance due', 'amount paid', 'net payable', 'sub total', 'subtotal',
    'total', 'amount', 'balance', 'paid',
    // Telugu
    'మొత్తం', 'మొత్తము', 'చెల్లించవలసిన మొత్తం', 'నికర మొత్తం', 'బిల్లు మొత్తం', 'ఖర్చు', 'చెల్లింపు',
    // Hindi
    'कुल योग', 'कुल राशि', 'देय राशि', 'शुद्ध राशि', 'कुल', 'योग', 'राशि', 'भुगतान',
  ];

  let totalAmount: number | undefined;
  let amountConfidence = 0;

  // Pass 1: Total keyword line (or next line)
  for (let i = 0; i < lines.length; i++) {
    const lineLower = lines[i].toLowerCase();
    for (const kw of totalKeywords) {
      if (lineLower.includes(kw)) {
        const numMatches = lines[i].match(/\d+(?:\.\d+)?/g);
        if (numMatches) {
          for (const m of numMatches) {
            const val = parseFloat(m);
            if (!isNaN(val) && !isLikelyNonAmountNumber(val, m)) {
              totalAmount = val;
              amountConfidence = 0.85;
              break;
            }
          }
        }
        if (!totalAmount && i + 1 < lines.length) {
          const nextMatches = lines[i + 1].match(/\d+(?:\.\d+)?/g);
          if (nextMatches && nextMatches.length > 0) {
            const val = parseFloat(nextMatches[0]);
            if (!isNaN(val) && !isLikelyNonAmountNumber(val, nextMatches[0])) {
              totalAmount = val;
              amountConfidence = 0.75;
              break;
            }
          }
        }
        if (totalAmount) break;
      }
    }
    if (totalAmount) break;
  }

  // Pass 2: Explicit currency prefix/suffix (₹1000, Rs. 1000, INR 1000, 1000/-, రూ 1000, रु 1000)
  if (!totalAmount) {
    const currencyMatch = normalizedText.match(
      /(?:₹|rs\.?|inr|రూ\.?|रु\.?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:\/-|rs\.?|inr|rupees?)/i
    );
    const numStr = currencyMatch?.[1] || currencyMatch?.[2];
    if (numStr) {
      const val = parseFloat(numStr);
      if (!isNaN(val) && !isLikelyNonAmountNumber(val, numStr)) {
        totalAmount = val;
        amountConfidence = 0.8;
      }
    }
  }

  // Pass 3: Reuse parseSpokenTransaction for amount & classification
  const voiceParsed = parseSpokenTransaction(normalizedText);
  if (!totalAmount && voiceParsed.amount && !isLikelyNonAmountNumber(voiceParsed.amount, String(voiceParsed.amount))) {
    totalAmount = voiceParsed.amount;
    amountConfidence = voiceParsed.isAmbiguous ? 0.5 : 0.7;
  }

  // Pass 4: Loose fallback candidate (only if single/reasonable number exists)
  if (!totalAmount) {
    const validCandidates: number[] = [];
    for (const line of lines) {
      const matches = line.match(/\d+(?:\.\d+)?/g);
      if (matches) {
        for (const m of matches) {
          const val = parseFloat(m);
          if (!isNaN(val) && !isLikelyNonAmountNumber(val, m) && val >= 10 && val < 5000000) {
            validCandidates.push(val);
          }
        }
      }
    }
    if (validCandidates.length > 0) {
      totalAmount = Math.max(...validCandidates);
      amountConfidence = 0.5;
    }
  }

  // 4. Line Items Extraction
  const lineItems: ParsedLineItem[] = [];
  for (const line of lines) {
    const match = line.match(
      /^([a-zA-Z\u0C00-\u0C7F\u0900-\u097F\s]{3,})\s+(?:.*?\s+)?(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)$/i
    );
    if (match && match[1] && match[2]) {
      const desc = match[1].trim();
      const itemAmt = parseFloat(match[2]);
      if (!isLikelyNonAmountNumber(itemAmt, match[2]) && itemAmt > 0 && itemAmt < (totalAmount || 1000000)) {
        lineItems.push({ description: desc, amount: itemAmt });
      }
    }
  }

  // 5. Reuse shared voice transaction classification (NEVER default to expense / Feed / Supplies!)
  const txType: TransactionType = voiceParsed.txType;
  const cashDirection: CashDirection = voiceParsed.cashDirection;
  const legacyType = getLegacyTypeForTxType(txType, cashDirection, 'expense');
  const category = isKnownTxType(txType)
    ? voiceParsed.category || TRANSACTION_TYPE_MAP[txType].defaultCategory
    : '';

  // 6. Clean note preserving readable description (e.g. "MILK Sold")
  const directCleanNote =
    lines.length <= 2
      ? cleanOcrNote(normalizedText, totalAmount)
      : cleanOcrNote(voiceParsed.note || '', totalAmount);
  const note = directCleanNote || cleanOcrNote(voiceParsed.note || '', totalAmount) || vendor || '';

  // 7. Honest confidence & unreadable fields
  const unreadableFields = collectUnreadableFields(totalAmount, txType, cashDirection);
  const needsClarification = unreadableFields.length > 0 || Boolean(voiceParsed.needsClarification);

  let confidence = amountConfidence;
  if (needsClarification) {
    confidence = Math.min(confidence || 0.3, 0.45);
  } else if (amountConfidence > 0 && isKnownTxType(txType)) {
    confidence = Math.max(amountConfidence, 0.75);
  }

  return {
    vendor,
    date,
    totalAmount,
    type: legacyType,
    txType,
    cashDirection,
    category,
    note,
    lineItems,
    confidence,
    rawText,
    needsClarification,
    unreadableFields,
  };
}

/**
 * Multi-Entry Batch Extraction for Handwritten Paper Ledger Pages.
 * Reuses shared voice classification rules and never guesses missing txType/direction.
 */
export function extractLedgerRows(rawText: string): ParsedLedgerRow[] {
  const normalizedText = normalizeIndicDigits(rawText || '');
  const lines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const rows: ParsedLedgerRow[] = [];
  const dateRegex = /\b(\d{1,2}[-/\.]\d{1,2}(?:[-/\.]\d{2,4})?|\d{4}-\d{2}-\d{2})\b/;

  let lastKnownDate = new Date().toISOString().split('T')[0];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const dateMatch = line.match(dateRegex);
    if (dateMatch && dateMatch[1]) {
      lastKnownDate = normalizeDate(dateMatch[1]);
    }

    const lineWithoutDate = line.replace(dateRegex, ' ');
    const numbers = lineWithoutDate.match(/\d+(?:\.\d+)?/g);
    if (!numbers || numbers.length === 0) continue;

    const validRowNumbers = numbers
      .map((n) => parseFloat(n))
      .filter((n) => !isNaN(n) && !isLikelyNonAmountNumber(n, String(n)) && n >= 10 && n <= 5000000);

    if (validRowNumbers.length === 0) continue;

    const rowAmount = validRowNumbers[validRowNumbers.length - 1];
    const parsed = parseSpokenTransaction(lineWithoutDate);

    // Extra shorthand credit/debit markers common in paper ledgers
    let txType: TransactionType = parsed.txType;
    let cashDirection: CashDirection = parsed.cashDirection;
    const lowerRow = lineWithoutDate.toLowerCase();

    if (txType === 'unknown') {
      if (/\bcr\b/.test(lowerRow) || lowerRow.includes('ఆదాయం') || lowerRow.includes('जमा')) {
        txType = 'sale';
        cashDirection = 'in';
      } else if (/\bdr\b/.test(lowerRow) || lowerRow.includes('ఖర్చు') || lowerRow.includes('नामे')) {
        txType = 'expense';
        cashDirection = 'out';
      }
    }

    const rowType = getLegacyTypeForTxType(txType, cashDirection, 'expense');
    const rowCategory = isKnownTxType(txType)
      ? parsed.category || TRANSACTION_TYPE_MAP[txType].defaultCategory
      : '';

    const noteText = cleanOcrNote(lineWithoutDate, rowAmount);
    const unreadableFields = collectUnreadableFields(rowAmount, txType, cashDirection);
    const needsClarification = unreadableFields.length > 0;

    rows.push({
      id: `ledger-row-${Date.now()}-${rows.length}`,
      date: lastKnownDate,
      note: noteText,
      amount: rowAmount,
      type: rowType,
      txType,
      cashDirection,
      category: rowCategory,
      party: '',
      confidence: needsClarification ? 0.4 : 0.7,
      needsClarification,
      unreadableFields,
    });
  }

  return rows;
}

function clampConfidence(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.min(1, val));
  }
  return fallback;
}

function inferMimeTypeFromDataUrl(imageBase64?: string, explicitMimeType?: string): string {
  if (explicitMimeType && explicitMimeType.trim()) {
    return explicitMimeType.trim();
  }
  if (imageBase64) {
    const match = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/i);
    if (match && match[1]) return match[1];
  }
  return 'image/jpeg';
}

function buildPayloadFromAi(
  aiData: any,
  rawText: string,
  localFallback: ParsedSlipResult,
  localRows: ParsedLedgerRow[]
): ParsedOcrPayload | null {
  if (!aiData) return null;

  const topConfidence = clampConfidence(aiData.confidence, 0);

  if (aiData.mode === 'multi_entry_ledger' && Array.isArray(aiData.ledgerRows) && aiData.ledgerRows.length > 0) {
    const formattedRows: ParsedLedgerRow[] = aiData.ledgerRows.map((r: any, idx: number) => {
      const amount =
        typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0
          ? r.amount
          : Number(normalizeIndicDigits(String(r.amount || ''))) || 0;

      // Derive txType/direction honestly from AI fields (never guess!)
      const rawTxType = r.txType ?? (r.type === 'income' ? 'sale' : r.type === 'expense' ? 'expense' : 'unknown');
      const txType = sanitizeTxType(rawTxType);
      const rawDir =
        r.cashDirection ??
        (isKnownTxType(txType) ? TRANSACTION_TYPE_MAP[txType].defaultDirection : 'unknown');
      const cashDirection = sanitizeCashDirection(rawDir);
      const legacyType = getLegacyTypeForTxType(txType, cashDirection, 'expense');
      const rowConfidence = clampConfidence(r.confidence, topConfidence);
      const unreadableFields = Array.isArray(r.unreadableFields)
        ? r.unreadableFields.map(String)
        : collectUnreadableFields(amount > 0 ? amount : undefined, txType, cashDirection);

      return {
        id: `ai-row-${Date.now()}-${idx}`,
        date: r.date ? normalizeDate(r.date) : localFallback.date,
        note: typeof r.note === 'string' ? r.note.trim() : '',
        amount,
        type: legacyType,
        txType,
        cashDirection,
        category: typeof r.category === 'string' && r.category.trim()
          ? r.category.trim()
          : isKnownTxType(txType)
          ? TRANSACTION_TYPE_MAP[txType].defaultCategory
          : '',
        party: typeof r.party === 'string' ? r.party.trim() : '',
        confidence: rowConfidence,
        needsClarification: Boolean(r.needsClarification) || unreadableFields.length > 0,
        unreadableFields,
      };
    });

    const anyNeedsClarification = formattedRows.some((row) => row.needsClarification);
    const unreadableFields = Array.from(
      new Set(formattedRows.flatMap((row) => row.unreadableFields || []))
    );

    return {
      mode: 'multi_entry_ledger',
      singleSlip: localFallback,
      ledgerRows: formattedRows,
      source: 'gemini_ai',
      needsClarification: anyNeedsClarification,
      unreadableFields,
    };
  }

  if (aiData.singleSlip) {
    const s = aiData.singleSlip;
    const rawAmount =
      s.totalAmount !== null && s.totalAmount !== undefined && s.totalAmount !== ''
        ? Number(normalizeIndicDigits(String(s.totalAmount)))
        : undefined;
    const totalAmount =
      rawAmount !== undefined && Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : undefined;

    const rawTxType =
      s.txType ?? (s.type === 'income' ? 'sale' : s.type === 'expense' ? 'expense' : 'unknown');
    const txType = sanitizeTxType(rawTxType);
    const rawDir =
      s.cashDirection ??
      (isKnownTxType(txType) ? TRANSACTION_TYPE_MAP[txType].defaultDirection : 'unknown');
    const cashDirection = sanitizeCashDirection(rawDir);
    const legacyType = getLegacyTypeForTxType(txType, cashDirection, 'expense');
    const realConfidence = clampConfidence(s.confidence ?? aiData.confidence, 0);

    const aiUnreadable = Array.isArray(s.unreadableFields)
      ? s.unreadableFields.map(String)
      : Array.isArray(aiData.unreadableFields)
      ? aiData.unreadableFields.map(String)
      : [];
    const unreadableFields = Array.from(
      new Set([...aiUnreadable, ...collectUnreadableFields(totalAmount, txType, cashDirection)])
    );
    const needsClarification = Boolean(s.needsClarification || aiData.needsClarification) || unreadableFields.length > 0;

    return {
      mode: 'single_slip',
      singleSlip: {
        vendor: typeof s.vendor === 'string' ? s.vendor.trim() : typeof s.party === 'string' ? s.party.trim() : '',
        date: s.date ? normalizeDate(s.date) : localFallback.date,
        totalAmount,
        type: legacyType,
        txType,
        cashDirection,
        category: typeof s.category === 'string' && s.category.trim()
          ? s.category.trim()
          : isKnownTxType(txType)
          ? TRANSACTION_TYPE_MAP[txType].defaultCategory
          : '',
        note: typeof s.note === 'string' ? s.note.trim() : '',
        lineItems: Array.isArray(s.lineItems) ? s.lineItems : [],
        confidence: realConfidence,
        rawText,
        needsClarification,
        unreadableFields,
      },
      ledgerRows: localRows,
      source: 'gemini_ai',
      needsClarification,
      unreadableFields,
    };
  }

  return null;
}

/**
 * Full OCR & Ledger pipeline:
 * - Whenever `imageBase64` is provided, calls Gemini Vision (`/api/ai/ocr-parse`) FIRST
 *   so noisy Tesseract text never short-circuits Vision extraction.
 * - Falls back to honest local parsing ONLY when offline or AI fails / returns success: false.
 * - Never fabricates confidence (preserves real returned confidence).
 */
export async function parseReceiptOrLedgerWithAiFallback(
  rawText: string,
  language: string = 'en',
  imageBase64?: string,
  mimeType?: string
): Promise<ParsedOcrPayload> {
  const effectiveMimeType = inferMimeTypeFromDataUrl(imageBase64, mimeType);
  const localSlip = extractSmartSlipData(rawText);
  const localRows = extractLedgerRows(rawText);

  const tryAiExtraction = async (): Promise<ParsedOcrPayload | null> => {
    try {
      const authHeaders = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/ocr-parse', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          ocrText: rawText,
          imageBase64,
          mimeType: effectiveMimeType,
          language,
        }),
      });

      if (!res.ok) return null;
      const responseData = await res.json();
      if (!responseData?.success || !responseData?.data) return null;

      return buildPayloadFromAi(responseData.data, rawText, localSlip, localRows);
    } catch (aiErr) {
      console.warn('[OCR Engine] Gemini AI extraction failed; falling back to local parser:', aiErr);
      return null;
    }
  };

  // 1. Whenever an image is provided, try Gemini Vision FIRST!
  if (imageBase64) {
    const aiPayload = await tryAiExtraction();
    if (aiPayload) {
      return aiPayload;
    }
  } else {
    // Text-only path: if local parser is confident and unambiguous, return it
    if (localRows.length >= 3 && localRows.every((r) => !r.needsClarification)) {
      return {
        mode: 'multi_entry_ledger',
        singleSlip: localSlip,
        ledgerRows: localRows,
        source: 'local_parser',
        needsClarification: false,
        unreadableFields: [],
      };
    }

    if (
      localSlip.totalAmount &&
      localSlip.totalAmount > 0 &&
      isKnownTxType(localSlip.txType) &&
      localSlip.cashDirection !== 'unknown' &&
      localSlip.confidence >= 0.8
    ) {
      return {
        mode: 'single_slip',
        singleSlip: localSlip,
        ledgerRows: localRows,
        source: 'local_parser',
        needsClarification: false,
        unreadableFields: [],
      };
    }

    // Otherwise try AI text extraction
    const aiPayload = await tryAiExtraction();
    if (aiPayload) {
      return aiPayload;
    }
  }

  // 2. Fallback to honest local parser result
  const useMulti = localRows.length >= 2;
  const fallbackNeedsClarification = useMulti
    ? localRows.some((r) => r.needsClarification)
    : Boolean(localSlip.needsClarification);
  const fallbackUnreadable = useMulti
    ? Array.from(new Set(localRows.flatMap((r) => r.unreadableFields || [])))
    : localSlip.unreadableFields || [];

  return {
    mode: useMulti ? 'multi_entry_ledger' : 'single_slip',
    singleSlip: localSlip,
    ledgerRows: localRows,
    source: 'local_parser',
    needsClarification: fallbackNeedsClarification,
    unreadableFields: fallbackUnreadable,
  };
}
