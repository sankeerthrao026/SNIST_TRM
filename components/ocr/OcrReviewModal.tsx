'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  Upload,
  Sparkles,
  FileText,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  Trash2,
  Plus,
  Languages,
  Layers,
} from 'lucide-react';
import {
  OcrLanguage,
  performTesseractOcr,
  parseReceiptOrLedgerWithAiFallback,
  ParsedSlipResult,
  ParsedLedgerRow,
  ParsedOcrPayload,
} from '@/lib/ocr/parser';
import {
  TransactionType,
  CashDirection,
  KNOWN_TRANSACTION_TYPES,
  TRANSACTION_TYPE_MAP,
  isKnownTxType,
  getLegacyTypeForTxType,
  buildTxTags,
} from '@/lib/voice/transaction-types';

export interface OcrSavedEntry {
  date: string;
  amount: number;
  type: 'income' | 'expense';
  category: string;
  note: string;
  txType?: TransactionType;
  cashDirection?: CashDirection;
  party?: string;
  tags?: string[];
}

interface OcrReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: 'en' | 'te' | 'hi';
  onSaveSingle: (entry: OcrSavedEntry) => void;
  onSaveBatch: (entries: OcrSavedEntry[]) => void;
}

type ScanStatus = 'idle' | 'processing' | 'review' | 'error';

const CATEGORY_OPTIONS = [
  'Sales',
  'Cooperative Payout',
  'Subsidy',
  'Credit Sale',
  'Feed / Supplies',
  'Raw Material',
  'Supplier Payment',
  'Supplier Advance',
  'Money Lent',
  'Loan Received',
  'Debt Repayment',
  'Veterinary',
  'Wages',
  'Transport',
  'Rent & Power',
  'Other Income',
  'Other Expense',
  'Other',
];

function buildPartyAndTxTags(
  txType: TransactionType,
  cashDirection: CashDirection,
  party?: string
): string[] {
  const cleanParty = (party || '').trim();
  const extra = cleanParty ? [`#party:${cleanParty.replace(/\s+/g, '_')}`] : undefined;
  return buildTxTags(txType, cashDirection, extra);
}

function appendTagsToNote(note: string, tags: string[]): string {
  const base = (note || '').trim();
  const missing = tags.filter((t) => !base.toLowerCase().includes(t.toLowerCase()));
  if (missing.length === 0) return base;
  return base ? `${base} ${missing.join(' ')}` : missing.join(' ');
}

function isSlipValidForSave(slip: ParsedSlipResult | null): boolean {
  if (!slip) return false;
  return (
    typeof slip.totalAmount === 'number' &&
    Number.isFinite(slip.totalAmount) &&
    slip.totalAmount > 0 &&
    isKnownTxType(slip.txType) &&
    slip.cashDirection !== 'unknown'
  );
}

function isRowValidForSave(row: ParsedLedgerRow): boolean {
  return (
    typeof row.amount === 'number' &&
    Number.isFinite(row.amount) &&
    row.amount > 0 &&
    isKnownTxType(row.txType) &&
    row.cashDirection !== 'unknown'
  );
}

function getMissingFieldsLabel(
  amount: number | undefined,
  txType: TransactionType,
  cashDirection: CashDirection,
  extraUnreadable?: string[]
): string[] {
  const fields = new Set<string>(extraUnreadable || []);
  if (!amount || amount <= 0) fields.add('Amount');
  if (!isKnownTxType(txType)) fields.add('Transaction Type');
  if (cashDirection === 'unknown') fields.add('Cash Direction');
  return Array.from(fields).map((f) => {
    if (f === 'amount') return 'Amount';
    if (f === 'txType') return 'Transaction Type';
    if (f === 'cashDirection') return 'Cash Direction';
    return f;
  });
}

export function OcrReviewModal({
  isOpen,
  onClose,
  language,
  onSaveSingle,
  onSaveBatch,
}: OcrReviewModalProps) {
  const [ocrLang, setOcrLang] = useState<OcrLanguage>(
    language === 'te' ? 'eng+tel' : language === 'hi' ? 'eng+hin' : 'eng'
  );
  const [status, setStatus] = useState<ScanStatus>('idle');
  const [progressMsg, setProgressMsg] = useState<string>('');
  const [progressPct, setProgressPct] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Mode and Data
  const [mode, setMode] = useState<'single_slip' | 'multi_entry_ledger'>('single_slip');
  const [source, setSource] = useState<'local_parser' | 'gemini_ai'>('local_parser');
  const [singleData, setSingleData] = useState<ParsedSlipResult | null>(null);
  const [ledgerRows, setLedgerRows] = useState<ParsedLedgerRow[]>([]);
  const [rawText, setRawText] = useState<string>('');
  const [showRawText, setShowRawText] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const isTe = language === 'te';
  const isHi = language === 'hi';

  const revokePreviewUrl = () => {
    if (previewUrlRef.current) {
      try {
        URL.revokeObjectURL(previewUrlRef.current);
      } catch {}
      previewUrlRef.current = null;
    }
    setImagePreview(null);
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        try {
          URL.revokeObjectURL(previewUrlRef.current);
        } catch {}
        previewUrlRef.current = null;
      }
    };
  }, []);

  if (!isOpen) return null;

  const handleClose = () => {
    revokePreviewUrl();
    setStatus('idle');
    setErrorMsg('');
    setRawText('');
    onClose();
  };

  const handleScanAnother = () => {
    revokePreviewUrl();
    setStatus('idle');
    setErrorMsg('');
    setRawText('');
    setSingleData(null);
    setLedgerRows([]);
  };

  const handleFileProcess = async (file: File) => {
    setStatus('processing');
    setErrorMsg('');
    setProgressPct(5);
    setProgressMsg(isTe ? 'రశీదు చిత్రాన్ని లోడ్ చేస్తున్నాము...' : 'Loading receipt image...');

    // Revoke any previous preview URL to avoid memory leaks
    revokePreviewUrl();
    const previewUrl = URL.createObjectURL(file);
    previewUrlRef.current = previewUrl;
    setImagePreview(previewUrl);

    const fileMimeType = file.type || 'image/jpeg';

    const reader = new FileReader();
    reader.onerror = () => {
      setErrorMsg('Failed to read the selected image file.');
      setStatus('error');
    };
    reader.onloadend = async () => {
      const base64Img = typeof reader.result === 'string' ? reader.result : '';
      let text = '';

      try {
        // 1. Run Tesseract OCR locally (best-effort; NEVER abort before Vision!)
        setProgressPct(15);
        setProgressMsg(isTe ? `అక్షరాలను గుర్తిస్తున్నాము [${ocrLang}]...` : `Running OCR [${ocrLang}]...`);

        try {
          text = await performTesseractOcr(file, ocrLang, (pct, msg) => {
            setProgressPct(Math.min(75, Math.max(15, Math.round(pct * 0.75))));
            setProgressMsg(msg);
          });
        } catch (tessErr) {
          console.warn('[OCR Modal] Local Tesseract failed; continuing to Vision AI:', tessErr);
          text = '';
        }

        setRawText(text);

        // 2. Always call Vision AI first when imageBase64 is present (even if Tesseract returned < 5 chars!)
        setProgressPct(82);
        setProgressMsg(
          isTe
            ? 'AI విజన్‌తో ఖాతా వివరాలను విశ్లేషిస్తున్నాము...'
            : 'Extracting receipt & ledger fields with Vision AI...'
        );

        const result: ParsedOcrPayload = await parseReceiptOrLedgerWithAiFallback(
          text,
          language,
          base64Img || undefined,
          fileMimeType
        );

        setMode(result.mode);
        setSource(result.source);
        setSingleData(result.singleSlip);
        setLedgerRows(result.ledgerRows);

        setProgressPct(100);
        setStatus('review');
      } catch (err: any) {
        console.error('OCR Processing error:', err);
        setErrorMsg(err?.message || 'Failed to scan image.');
        setStatus('error');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCameraChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleFileProcess(file);
  };

  const handleGalleryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleFileProcess(file);
  };

  const handleTxTypeChangeSingle = (txType: TransactionType) => {
    if (!singleData) return;
    if (isKnownTxType(txType)) {
      const meta = TRANSACTION_TYPE_MAP[txType];
      setSingleData({
        ...singleData,
        txType,
        cashDirection: meta.defaultDirection,
        type: meta.legacyType,
        category: singleData.category || meta.defaultCategory,
      });
    } else {
      setSingleData({
        ...singleData,
        txType: 'unknown',
        cashDirection: 'unknown',
      });
    }
  };

  const handleCashDirectionChangeSingle = (cashDirection: CashDirection) => {
    if (!singleData) return;
    setSingleData({
      ...singleData,
      cashDirection,
      type: getLegacyTypeForTxType(singleData.txType, cashDirection, singleData.type),
    });
  };

  const handleSaveSingle = () => {
    if (!singleData || !isSlipValidForSave(singleData)) return;
    const party = singleData.vendor.trim();
    const tags = buildPartyAndTxTags(singleData.txType, singleData.cashDirection, party);
    const noteWithTags = appendTagsToNote(singleData.note || party, tags);

    onSaveSingle({
      date: singleData.date || new Date().toISOString().split('T')[0],
      amount: singleData.totalAmount!,
      type: getLegacyTypeForTxType(singleData.txType, singleData.cashDirection, singleData.type),
      category:
        singleData.category ||
        (isKnownTxType(singleData.txType) ? TRANSACTION_TYPE_MAP[singleData.txType].defaultCategory : 'Other'),
      note: noteWithTags,
      txType: singleData.txType,
      cashDirection: singleData.cashDirection,
      party,
      tags,
    });
    handleClose();
  };

  const handleSaveBatch = () => {
    if (ledgerRows.length === 0 || !ledgerRows.every(isRowValidForSave)) return;
    const entries: OcrSavedEntry[] = ledgerRows.map((r) => {
      const party = (r.party || '').trim();
      const tags = buildPartyAndTxTags(r.txType, r.cashDirection, party);
      return {
        date: r.date,
        amount: r.amount,
        type: getLegacyTypeForTxType(r.txType, r.cashDirection, r.type),
        category:
          r.category ||
          (isKnownTxType(r.txType) ? TRANSACTION_TYPE_MAP[r.txType].defaultCategory : 'Other'),
        note: appendTagsToNote(r.note, tags),
        txType: r.txType,
        cashDirection: r.cashDirection,
        party,
        tags,
      };
    });
    onSaveBatch(entries);
    handleClose();
  };

  const removeLedgerRow = (id: string) => {
    setLedgerRows((prev) => prev.filter((r) => r.id !== id));
  };

  const updateLedgerRow = (id: string, updates: Partial<ParsedLedgerRow>) => {
    setLedgerRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, ...updates } : r))
    );
  };

  const addEmptyLedgerRow = () => {
    setLedgerRows((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}`,
        date: new Date().toISOString().split('T')[0],
        note: '',
        amount: 0,
        type: 'expense',
        txType: 'unknown',
        cashDirection: 'unknown',
        category: '',
        party: '',
        confidence: 0,
        needsClarification: true,
        unreadableFields: ['amount', 'txType', 'cashDirection'],
      },
    ]);
  };

  // Single-slip verification status (honest — NEVER hardcoded!)
  const singleValid = isSlipValidForSave(singleData);
  const singleVerified =
    Boolean(singleData) &&
    singleValid &&
    (singleData?.confidence ?? 0) >= 0.7;
  const singleUnreadable = !singleData?.totalAmount || singleData.totalAmount <= 0;
  const singleMissingFields = singleData
    ? getMissingFieldsLabel(
        singleData.totalAmount,
        singleData.txType,
        singleData.cashDirection,
        singleData.unreadableFields
      )
    : [];

  const allLedgerRowsValid = ledgerRows.length > 0 && ledgerRows.every(isRowValidForSave);
  const invalidLedgerRowCount = ledgerRows.filter((r) => !isRowValidForSave(r)).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border bg-card shadow-2xl overflow-hidden modal-enter">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-5 border-b shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
              <FileText className="size-5" />
            </div>
            <div>
              <h3 className="font-semibold text-base">
                {isTe ? 'స్మార్ట్ రశీదు & లెడ్జర్ OCR' : isHi ? 'स्मार्ट रसीद एवं खाता बही OCR' : 'Smart Receipt & Ledger OCR'}
              </h3>
              <p className="text-xs text-muted-foreground">
                {isTe
                  ? 'రశీదు లేదా చేతితో రాసిన ఖాతా కాగితాన్ని స్కాన్ చేయండి'
                  : isHi
                  ? 'रसीद या हस्तलिखित खाता बही पृष्ठ स्कैन करें'
                  : 'Scan printed slips, mandi receipts, or handwritten ledger pages'}
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Language Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-muted/40 border">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Languages className="size-3.5 text-primary" />
              OCR Language Script:
            </span>
            <div className="flex items-center gap-1">
              {[
                { code: 'eng', label: 'English' },
                { code: 'eng+tel', label: 'తెలుగు (Telugu)' },
                { code: 'eng+hin', label: 'हिन्दी (Hindi)' },
                { code: 'eng+tel+hin', label: 'All (Multi)' },
              ].map((item) => (
                <button
                  key={item.code}
                  type="button"
                  disabled={status === 'processing'}
                  onClick={() => setOcrLang(item.code as OcrLanguage)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                    ocrLang === item.code
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'bg-background hover:bg-muted text-muted-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Idle Mode: Upload Buttons */}
          {status === 'idle' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Native Back-Camera Capture */}
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2.5 p-6 rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 transition-all cursor-pointer group"
                >
                  <div className="grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm group-hover:scale-105 transition-transform">
                    <Camera className="size-6" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-bold text-foreground">
                      {isTe ? 'కెమెరాతో ఫోటో తీయండి' : isHi ? 'कैमरा से फोटो लें' : 'Take Photo with Camera'}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Direct device camera capture (capture="environment")
                    </p>
                  </div>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={handleCameraChange}
                  />
                </button>

                {/* Gallery File Upload */}
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex flex-col items-center justify-center gap-2.5 p-6 rounded-2xl border-2 border-dashed hover:border-primary/40 bg-muted/20 hover:bg-muted/40 transition-all cursor-pointer group"
                >
                  <div className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground group-hover:text-primary transition-colors">
                    <Upload className="size-6" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-bold text-foreground">
                      {isTe ? 'గ్యాలరీ నుండి అప్‌లోడ్ చేయండి' : isHi ? 'गैलरी से अपलोड करें' : 'Upload from Device'}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      JPG, PNG, or scanned receipts
                    </p>
                  </div>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleGalleryChange}
                  />
                </button>
              </div>

              {/* Informative Guidance */}
              <div className="rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground flex items-center gap-1.5">
                  <Sparkles className="size-3.5 text-amber-500" />
                  What can you scan?
                </p>
                <p>• <strong>Single Slips:</strong> Mandi receipts, cooperative milk payouts, feed bills, fertilizer invoices.</p>
                <p>• <strong>Handwritten Ledgers:</strong> Full paper notebook pages with daily income/expense rows.</p>
              </div>
            </div>
          )}

          {/* Processing State */}
          {status === 'processing' && (
            <div className="flex flex-col items-center justify-center py-10 space-y-4 text-center">
              <div className="relative">
                <div className="size-16 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
                <Sparkles className="size-6 text-amber-500 absolute inset-0 m-auto animate-pulse" />
              </div>
              <div>
                <p className="text-sm font-bold text-foreground">{progressMsg}</p>
                <div className="w-56 h-2 rounded-full bg-muted mt-3 mx-auto overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300 rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Running OCR & Vision extraction...
                </p>
              </div>
            </div>
          )}

          {/* Error State */}
          {status === 'error' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40">
                <AlertCircle className="size-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-bold text-rose-800 dark:text-rose-300">Scan Error</p>
                  <p className="text-rose-700 dark:text-rose-400">{errorMsg}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleScanAnother}
                className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold text-xs transition-colors cursor-pointer"
              >
                Try Again
              </button>
            </div>
          )}

          {/* Review & Confirm State */}
          {status === 'review' && (
            <div className="space-y-4">
              {/* Uploaded Image Thumbnail Preview */}
              {imagePreview && (
                <div className="flex items-center gap-3 p-2.5 rounded-xl border bg-muted/20">
                  <img
                    src={imagePreview}
                    alt="Uploaded receipt preview"
                    className="h-16 w-16 rounded-lg object-cover border bg-background shrink-0"
                  />
                  <div className="min-w-0 text-xs space-y-0.5">
                    <p className="font-semibold text-foreground">Scanned Receipt Image</p>
                    <p className="text-[11px] text-muted-foreground">
                      Source: {source === 'gemini_ai' ? 'Gemini Vision AI' : 'Local OCR Fallback'}
                    </p>
                  </div>
                </div>
              )}

              {/* Mode Toggle Switcher */}
              <div className="flex items-center justify-between border-b pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">Detected Mode:</span>
                  <div className="inline-flex rounded-lg border p-0.5 bg-muted text-xs">
                    <button
                      type="button"
                      onClick={() => setMode('single_slip')}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                        mode === 'single_slip'
                          ? 'bg-card text-foreground shadow-2xs'
                          : 'text-muted-foreground'
                      }`}
                    >
                      Single Slip
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('multi_entry_ledger')}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                        mode === 'multi_entry_ledger'
                          ? 'bg-card text-foreground shadow-2xs'
                          : 'text-muted-foreground'
                      }`}
                    >
                      Multi-Row Ledger ({ledgerRows.length})
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowRawText(!showRawText)}
                  className="text-xs text-primary hover:underline cursor-pointer flex items-center gap-1"
                >
                  <FileText className="size-3" />
                  {showRawText ? 'Hide OCR text' : 'View OCR text'}
                </button>
              </div>

              {/* Raw OCR Text Collapsible */}
              {showRawText && (
                <div className="p-3 rounded-xl bg-muted/50 border text-xs font-mono max-h-32 overflow-y-auto whitespace-pre-wrap">
                  {rawText || '(No text extracted by local Tesseract)'}
                </div>
              )}

              {/* MODE 1: SINGLE SLIP CONFIRMATION FORM */}
              {mode === 'single_slip' && singleData && (
                <div className="space-y-4 rounded-xl border bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      {singleVerified ? (
                        <CheckCircle2 className="size-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="size-4 text-amber-600" />
                      )}
                      Receipt Details Confirmation
                    </span>

                    {singleVerified ? (
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded">
                        Verified
                      </span>
                    ) : singleUnreadable ? (
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 rounded">
                        Unreadable
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 rounded">
                        Needs Review
                      </span>
                    )}
                  </div>

                  {/* Missing / Unreadable Warning Banner */}
                  {(singleMissingFields.length > 0 || singleData.needsClarification) && (
                    <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs">
                      <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-semibold text-amber-900 dark:text-amber-200">
                          Please verify missing or unclear fields before saving
                        </p>
                        {singleMissingFields.length > 0 && (
                          <p className="text-amber-800 dark:text-amber-300">
                            Missing / unreadable: <strong>{singleMissingFields.join(', ')}</strong>
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="text-muted-foreground font-medium">Total Amount (₹) *</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="Enter amount"
                        value={singleData.totalAmount && singleData.totalAmount > 0 ? singleData.totalAmount : ''}
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          setSingleData({
                            ...singleData,
                            totalAmount: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
                          });
                        }}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-bold text-base text-foreground font-sora"
                      />
                    </div>

                    <div>
                      <label className="text-muted-foreground font-medium">Transaction Date</label>
                      <input
                        type="date"
                        value={singleData.date}
                        onChange={(e) => setSingleData({ ...singleData, date: e.target.value })}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-medium"
                      />
                    </div>

                    <div>
                      <label className="text-muted-foreground font-medium">Transaction Type *</label>
                      <select
                        value={singleData.txType}
                        onChange={(e) => handleTxTypeChangeSingle(e.target.value as TransactionType)}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-medium"
                      >
                        <option value="unknown">Select transaction type...</option>
                        {KNOWN_TRANSACTION_TYPES.map((tx) => (
                          <option key={tx} value={tx}>
                            {TRANSACTION_TYPE_MAP[tx].label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-muted-foreground font-medium">Cash Direction *</label>
                      <select
                        value={singleData.cashDirection}
                        onChange={(e) => handleCashDirectionChangeSingle(e.target.value as CashDirection)}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-medium"
                      >
                        <option value="unknown">Select cash direction...</option>
                        <option value="in">Cash In (Received)</option>
                        <option value="out">Cash Out (Paid)</option>
                        <option value="none">No Cash Moved (Credit)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-muted-foreground font-medium">Party / Vendor Name</label>
                      <input
                        type="text"
                        placeholder="Optional (leave blank if none)"
                        value={singleData.vendor}
                        onChange={(e) => setSingleData({ ...singleData, vendor: e.target.value })}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-medium"
                      />
                    </div>

                    <div>
                      <label className="text-muted-foreground font-medium">Category</label>
                      <select
                        value={singleData.category}
                        onChange={(e) => setSingleData({ ...singleData, category: e.target.value })}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background font-medium"
                      >
                        <option value="">Select category...</option>
                        {CATEGORY_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="text-muted-foreground font-medium">Description / Note</label>
                      <input
                        type="text"
                        placeholder="Enter description"
                        value={singleData.note}
                        onChange={(e) => setSingleData({ ...singleData, note: e.target.value })}
                        className="mt-1 w-full rounded-lg border px-3 py-2 bg-background"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!singleValid}
                    onClick={handleSaveSingle}
                    className="w-full mt-2 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed text-white font-semibold text-xs transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="size-4" />
                    Confirm & Add Entry to Logbook
                  </button>
                </div>
              )}

              {/* MODE 2: MULTI-ENTRY LEDGER BATCH TABLE */}
              {mode === 'multi_entry_ledger' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <Layers className="size-4 text-primary" />
                      Extracted Ledger Rows ({ledgerRows.length})
                    </span>
                    <button
                      type="button"
                      onClick={addEmptyLedgerRow}
                      className="text-xs text-primary font-semibold hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="size-3" />
                      Add Row
                    </button>
                  </div>

                  {invalidLedgerRowCount > 0 && (
                    <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs">
                      <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-amber-800 dark:text-amber-300">
                        <strong>{invalidLedgerRowCount}</strong> row(s) are missing an amount, transaction type, or cash direction. Please complete them before saving.
                      </p>
                    </div>
                  )}

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {ledgerRows.map((row, idx) => {
                      const rowValid = isRowValidForSave(row);
                      return (
                        <div
                          key={row.id}
                          className={`p-3 rounded-xl border bg-card transition-colors space-y-2 ${
                            rowValid ? 'hover:border-primary/40' : 'border-amber-400/70'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-muted-foreground flex items-center gap-1.5">
                              Row #{idx + 1}
                              {rowValid ? (
                                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded">
                                  {(row.confidence ?? 0) >= 0.7 ? 'Verified' : 'Needs Review'}
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
                                  Needs Review
                                </span>
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeLedgerRow(row.id)}
                              className="p-1 text-muted-foreground hover:text-rose-600 transition-colors cursor-pointer"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                            <div>
                              <span className="text-[10px] text-muted-foreground">Date</span>
                              <input
                                type="date"
                                value={row.date}
                                onChange={(e) => updateLedgerRow(row.id, { date: e.target.value })}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              />
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">Amount (₹) *</span>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={row.amount > 0 ? row.amount : ''}
                                placeholder="Amount"
                                onChange={(e) =>
                                  updateLedgerRow(row.id, { amount: parseFloat(e.target.value) || 0 })
                                }
                                className="w-full rounded border px-2 py-1 bg-background font-bold text-xs"
                              />
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">Party / Vendor</span>
                              <input
                                type="text"
                                value={row.party || ''}
                                placeholder="Optional"
                                onChange={(e) => updateLedgerRow(row.id, { party: e.target.value })}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              />
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">Type *</span>
                              <select
                                value={row.txType}
                                onChange={(e) => {
                                  const nextTx = e.target.value as TransactionType;
                                  if (isKnownTxType(nextTx)) {
                                    const meta = TRANSACTION_TYPE_MAP[nextTx];
                                    updateLedgerRow(row.id, {
                                      txType: nextTx,
                                      cashDirection: meta.defaultDirection,
                                      type: meta.legacyType,
                                      category: row.category || meta.defaultCategory,
                                    });
                                  } else {
                                    updateLedgerRow(row.id, {
                                      txType: 'unknown',
                                      cashDirection: 'unknown',
                                    });
                                  }
                                }}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              >
                                <option value="unknown">Select type...</option>
                                {KNOWN_TRANSACTION_TYPES.map((tx) => (
                                  <option key={tx} value={tx}>
                                    {TRANSACTION_TYPE_MAP[tx].label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">Cash Dir *</span>
                              <select
                                value={row.cashDirection}
                                onChange={(e) => {
                                  const nextDir = e.target.value as CashDirection;
                                  updateLedgerRow(row.id, {
                                    cashDirection: nextDir,
                                    type: getLegacyTypeForTxType(row.txType, nextDir, row.type),
                                  });
                                }}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              >
                                <option value="unknown">Select...</option>
                                <option value="in">In</option>
                                <option value="out">Out</option>
                                <option value="none">None</option>
                              </select>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">Category</span>
                              <select
                                value={row.category}
                                onChange={(e) => updateLedgerRow(row.id, { category: e.target.value })}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              >
                                <option value="">Select...</option>
                                {CATEGORY_OPTIONS.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="col-span-2 sm:col-span-3">
                              <span className="text-[10px] text-muted-foreground">Description</span>
                              <input
                                type="text"
                                value={row.note}
                                onChange={(e) => updateLedgerRow(row.id, { note: e.target.value })}
                                className="w-full rounded border px-2 py-1 bg-background text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {ledgerRows.length === 0 && (
                      <div className="text-center py-6 border border-dashed rounded-xl text-xs text-muted-foreground">
                        No rows detected. Click "Add Row" or switch to Single Slip mode.
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!allLedgerRowsValid}
                    onClick={handleSaveBatch}
                    className="w-full py-2.5 rounded-xl bg-primary hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed text-primary-foreground font-semibold text-xs transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="size-4" />
                    Save All {ledgerRows.length} Ledger Entries to Logbook
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleScanAnother}
                className="w-full py-2 rounded-xl border bg-muted/40 hover:bg-muted text-xs font-semibold transition-colors cursor-pointer"
              >
                Scan Another Receipt / Image
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
