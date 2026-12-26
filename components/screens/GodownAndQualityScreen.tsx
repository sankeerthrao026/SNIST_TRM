'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { Language } from '@/lib/i18n';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Loader2,
  Minus,
  Package,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Truck,
  WifiOff,
  FileWarning,
  Ban,
  MessageSquareText,
} from 'lucide-react';

interface GodownItem {
  item: string;
  qty: number;
  min_qty: number;
  unit: string;
  status: 'LOW_STOCK' | 'OK' | string;
  updated_at: string;
  synthetic?: boolean;
}

interface GodownSignal {
  agent: string;
  item: string;
  status: string;
  qty: number;
  min_qty: number;
  unit: string;
  shortfall: number;
  message: string;
  date: string;
  valid_until: string;
  source: string;
  synthetic?: boolean;
}

interface ExpiryBatch {
  lot_id: string;
  item: string;
  qty: number;
  expiry_date: string;
  days_remaining: number;
  urgency: 'CRITICAL' | 'SOON' | 'SAFE' | string;
  blocks_reorder: boolean;
  synthetic?: boolean;
}

interface ExpirySignal {
  agent: string;
  item: string;
  lot_id: string;
  urgency: string;
  blocks_reorder: boolean;
  days_remaining: number;
  message: string;
  date: string;
  valid_until: string;
  source: string;
  synthetic?: boolean;
}

interface SupplierComplaint {
  id: string;
  supplier: string;
  item: string;
  issue: string;
  severity: 'MINOR' | 'MAJOR' | string;
  date: string;
  synthetic?: boolean;
}

interface SupplierStatus {
  supplier: string;
  tier: 'TRUSTED' | 'WARN' | 'BLACKLIST' | string;
  complaint_count: number;
  minor_count: number;
  major_count: number;
  blocks_restock: boolean;
  whatsapp_draft: string | null;
  sent: boolean;
  synthetic?: boolean;
  complaints: SupplierComplaint[];
}

interface SupplierSignal {
  agent: string;
  item: string;
  supplier: string;
  tier: string;
  blocks_restock: boolean;
  whatsapp_draft: string | null;
  sent: boolean;
  message: string;
  date: string;
  valid_until: string;
  source: string;
  synthetic?: boolean;
}

interface ScreenCopy {
  badge: string;
  title: string;
  subtitle: string;
  refresh: string;
  refreshing: string;
  offlineBanner: string;
  syntheticBadge: string;
  sourceLabel: string;
  updatedLabel: string;
  dateLabel: string;
  loadingText: string;
  errorTitle: string;
  retry: string;
  emptyGodown: string;
  emptyExpiry: string;
  emptySuppliers: string;
  godownTitle: string;
  godownSubtitle: string;
  lowStock: string;
  inStockOk: string;
  minQtyLabel: string;
  stockSummaryLow: string;
  stockSummaryTotal: string;
  expiryTitle: string;
  expirySubtitle: string;
  urgencyCritical: string;
  urgencySoon: string;
  urgencySafe: string;
  blocksBulkReorder: string;
  clearancePrompt: string;
  daysRemaining: string;
  expiredDaysAgo: string;
  expiresToday: string;
  lotIdLabel: string;
  itemLabel: string;
  qtyLabel: string;
  expiryDateLabel: string;
  addBatchHeading: string;
  addBatchBtn: string;
  addingBatchBtn: string;
  suppliersTitle: string;
  suppliersSubtitle: string;
  tierTrusted: string;
  tierWarn: string;
  tierBlacklist: string;
  blockedFromRestock: string;
  complaintsLabel: string;
  minorLabel: string;
  majorLabel: string;
  draftOnlyBadge: string;
  copyDraft: string;
  copied: string;
  logComplaintHeading: string;
  supplierLabel: string;
  issueLabel: string;
  severityLabel: string;
  optionalDateLabel: string;
  submitComplaintBtn: string;
  submittingComplaintBtn: string;
  complaintSuccess: string;
  batchSuccess: string;
  stockUpdateFailed: string;
  colLot: string;
  colItem: string;
  colQty: string;
  colExpiry: string;
  colStatus: string;
  colSource: string;
}

const COPY: Record<Language, ScreenCopy> = {
  en: {
    badge: 'TriVeda Operations & Quality',
    title: 'Godown Stock, FEFO Expiry & Supplier Quality',
    subtitle:
      'Track physical back-room inventory, move earliest-expiring batches first, and manage supplier quality tiers with copyable WhatsApp drafts.',
    refresh: 'Refresh All',
    refreshing: 'Refreshing...',
    offlineBanner:
      'You are offline. Live updates are paused — reconnect to load or update godown, expiry, and supplier records.',
    syntheticBadge: 'Synthetic Demo Data',
    sourceLabel: 'Source',
    updatedLabel: 'Updated',
    dateLabel: 'Date',
    loadingText: 'Loading live records...',
    errorTitle: 'Could not load this section',
    retry: 'Retry',
    emptyGodown: 'No godown stock items found yet.',
    emptyExpiry: 'No expiry batches tracked yet. Add a batch below.',
    emptySuppliers: 'No supplier complaints logged. All suppliers start as TRUSTED.',
    godownTitle: 'Godown Stock',
    godownSubtitle: 'Physical back-room inventory with quick +/- adjustments.',
    lowStock: 'LOW_STOCK',
    inStockOk: 'OK',
    minQtyLabel: 'min',
    stockSummaryLow: 'low stock',
    stockSummaryTotal: 'items tracked',
    expiryTitle: 'FEFO Expiry Watch',
    expirySubtitle: 'First-Expired, First-Out — earliest batches appear first.',
    urgencyCritical: 'CRITICAL',
    urgencySoon: 'SOON',
    urgencySafe: 'SAFE',
    blocksBulkReorder: 'Blocks bulk reorder',
    clearancePrompt: 'Clearance prompt',
    daysRemaining: 'd left',
    expiredDaysAgo: 'd overdue',
    expiresToday: 'Expires today',
    lotIdLabel: 'Lot ID',
    itemLabel: 'Item',
    qtyLabel: 'Qty',
    expiryDateLabel: 'Expiry Date',
    addBatchHeading: 'Add / Update Batch',
    addBatchBtn: 'Add Batch',
    addingBatchBtn: 'Saving...',
    suppliersTitle: 'Supplier Quality & Blacklist',
    suppliersSubtitle: 'Automated tiers: TRUSTED (0), WARN (1 minor), BLACKLIST (≥2 or 1 major).',
    tierTrusted: 'TRUSTED',
    tierWarn: 'WARN',
    tierBlacklist: 'BLACKLIST',
    blockedFromRestock: 'Blocked from restock',
    complaintsLabel: 'complaint(s)',
    minorLabel: 'MINOR',
    majorLabel: 'MAJOR',
    draftOnlyBadge: 'Draft only — never sent',
    copyDraft: 'Copy Draft',
    copied: 'Copied!',
    logComplaintHeading: 'Log Supplier Complaint',
    supplierLabel: 'Supplier',
    issueLabel: 'Issue Description',
    severityLabel: 'Severity',
    optionalDateLabel: 'Date (optional)',
    submitComplaintBtn: 'Log Complaint',
    submittingComplaintBtn: 'Logging...',
    complaintSuccess: 'Complaint logged and supplier tier refreshed.',
    batchSuccess: 'Batch saved to FEFO expiry watch.',
    stockUpdateFailed: 'Failed to update stock quantity.',
    colLot: 'Lot ID',
    colItem: 'Item',
    colQty: 'Qty',
    colExpiry: 'Expiry Date',
    colStatus: 'Urgency & Action',
    colSource: 'Source / Data',
  },
  te: {
    badge: 'త్రివేద కార్యకలాపాలు & నాణ్యత',
    title: 'గోదాం నిల్వ, FEFO గడువు & సరఫరాదారు నాణ్యత',
    subtitle:
      'వెనుక గదిలోని భౌతిక నిల్వలను ట్రాక్ చేయండి, త్వరగా గడువు ముగిసే బ్యాచ్‌లను ముందుగా విక్రయించండి మరియు కాపీ చేయగల వాట్సాప్ డ్రాఫ్ట్‌లతో సరఫరాదారు నాణ్యతను నిర్వహించండి.',
    refresh: 'అన్నీ రిఫ్రెష్ చేయండి',
    refreshing: 'రిఫ్రెష్ అవుతోంది...',
    offlineBanner:
      'మీరు ఆఫ్‌లైన్‌లో ఉన్నారు. లైవ్ అప్‌డేట్‌లు నిలిపివేయబడ్డాయి — రికార్డులను లోడ్ లేదా అప్‌డేట్ చేయడానికి మళ్లీ కనెక్ట్ అవ్వండి.',
    syntheticBadge: 'Synthetic Demo Data',
    sourceLabel: 'మూలం',
    updatedLabel: 'అప్‌డేట్ సమయం',
    dateLabel: 'తేదీ',
    loadingText: 'రికార్డులు లోడ్ అవుతున్నాయి...',
    errorTitle: 'ఈ విభాగాన్ని లోడ్ చేయలేకపోయాము',
    retry: 'మళ్లీ ప్రయత్నించండి',
    emptyGodown: 'గోదాం నిల్వ అంశాలు ఇంకా లేవు.',
    emptyExpiry: 'గడువు బ్యాచ్‌లు ఇంకా లేవు. కింద కొత్త బ్యాచ్ జోడించండి.',
    emptySuppliers: 'సరఫరాదారు ఫిర్యాదులు ఏవీ నమోదు కాలేదు.',
    godownTitle: 'గోదాం నిల్వ',
    godownSubtitle: 'త్వరిత +/- మార్పులతో భౌతిక గోదాం నిల్వ.',
    lowStock: 'LOW_STOCK',
    inStockOk: 'OK',
    minQtyLabel: 'కనిష్టం',
    stockSummaryLow: 'తక్కువ నిల్వ',
    stockSummaryTotal: 'మొత్తం అంశాలు',
    expiryTitle: 'FEFO గడువు పర్యవేక్షణ',
    expirySubtitle: 'మొదట గడువు ముగిసేది, మొదట బయటకు — ముందుగా ముగిసేవి పైన ఉంటాయి.',
    urgencyCritical: 'CRITICAL',
    urgencySoon: 'SOON',
    urgencySafe: 'SAFE',
    blocksBulkReorder: 'Blocks bulk reorder',
    clearancePrompt: 'Clearance prompt',
    daysRemaining: 'రోజులు ఉన్నాయి',
    expiredDaysAgo: 'రోజులు దాటింది',
    expiresToday: 'ఈరోజే గడువు ముగుస్తుంది',
    lotIdLabel: 'లాట్ ID',
    itemLabel: 'వస్తువు',
    qtyLabel: 'పరిమాణం',
    expiryDateLabel: 'గడువు తేదీ',
    addBatchHeading: 'బ్యాచ్ జోడించండి / అప్‌డేట్ చేయండి',
    addBatchBtn: 'బ్యాచ్ జోడించండి',
    addingBatchBtn: 'సేవ్ అవుతోంది...',
    suppliersTitle: 'సరఫరాదారు నాణ్యత & బ్లాక్‌లిస్ట్',
    suppliersSubtitle: 'స్వయంచాలక స్థాయిలు: TRUSTED (0), WARN (1 చిన్న), BLACKLIST (≥2 లేదా 1 పెద్ద).',
    tierTrusted: 'TRUSTED',
    tierWarn: 'WARN',
    tierBlacklist: 'BLACKLIST',
    blockedFromRestock: 'Blocked from restock',
    complaintsLabel: 'ఫిర్యాదు(లు)',
    minorLabel: 'MINOR',
    majorLabel: 'MAJOR',
    draftOnlyBadge: 'Draft only — never sent',
    copyDraft: 'డ్రాఫ్ట్ కాపీ చేయండి',
    copied: 'కాపీ అయింది!',
    logComplaintHeading: 'సరఫరాదారు ఫిర్యాదు నమోదు చేయండి',
    supplierLabel: 'సరఫరాదారు',
    issueLabel: 'సమస్య వివరణ',
    severityLabel: 'తీవ్రత',
    optionalDateLabel: 'తేదీ (ఐచ్ఛికం)',
    submitComplaintBtn: 'ఫిర్యాదు నమోదు',
    submittingComplaintBtn: 'నమోదు అవుతోంది...',
    complaintSuccess: 'ఫిర్యాదు నమోదైంది మరియు సరఫరాదారు స్థాయి అప్‌డేట్ అయింది.',
    batchSuccess: 'బ్యాచ్ FEFO జాబితాలో సేవ్ అయింది.',
    stockUpdateFailed: 'నిల్వ పరిమాణం అప్‌డేట్ చేయడంలో విఫలమైంది.',
    colLot: 'లాట్ ID',
    colItem: 'వస్తువు',
    colQty: 'పరిమాణం',
    colExpiry: 'గడువు తేదీ',
    colStatus: 'అత్యవసరత & చర్య',
    colSource: 'మూలం / డేటా',
  },
  hi: {
    badge: 'त्रिवेद संचालन और गुणवत्ता',
    title: 'गोदाम स्टॉक, FEFO एक्सपायरी और सप्लायर गुणवत्ता',
    subtitle:
      'गोदाम के भौतिक स्टॉक को ट्रैक करें, पहले एक्सपायर होने वाले बैच पहले निकालें, और कॉपी करने योग्य व्हाट्सएप ड्राफ्ट के साथ सप्लायर गुणवत्ता संभालें।',
    refresh: 'सभी रीफ़्रेश करें',
    refreshing: 'रीफ़्रेश हो रहा है...',
    offlineBanner:
      'आप ऑफ़लाइन हैं। लाइव अपडेट रुके हुए हैं — गोदाम, एक्सपायरी और सप्लायर रिकॉर्ड लोड या अपडेट करने के लिए फिर से जुड़ें।',
    syntheticBadge: 'Synthetic Demo Data',
    sourceLabel: 'स्रोत',
    updatedLabel: 'अपडेट समय',
    dateLabel: 'तारीख़',
    loadingText: 'लाइव रिकॉर्ड लोड हो रहे हैं...',
    errorTitle: 'यह अनुभाग लोड नहीं हो सका',
    retry: 'पुनः प्रयास करें',
    emptyGodown: 'अभी कोई गोदाम स्टॉक आइटम नहीं मिला।',
    emptyExpiry: 'अभी कोई एक्सपायरी बैच ट्रैक नहीं है। नीचे एक बैच जोड़ें।',
    emptySuppliers: 'कोई सप्लायर शिकायत दर्ज नहीं है।',
    godownTitle: 'गोदाम स्टॉक',
    godownSubtitle: 'त्वरित +/- बदलाव के साथ भौतिक गोदाम स्टॉक।',
    lowStock: 'LOW_STOCK',
    inStockOk: 'OK',
    minQtyLabel: 'न्यूनतम',
    stockSummaryLow: 'कम स्टॉक',
    stockSummaryTotal: 'कुल आइटम',
    expiryTitle: 'FEFO एक्सपायरी वॉच',
    expirySubtitle: 'पहले एक्सपायर, पहले बाहर — जल्द एक्सपायर होने वाले बैच ऊपर दिखते हैं।',
    urgencyCritical: 'CRITICAL',
    urgencySoon: 'SOON',
    urgencySafe: 'SAFE',
    blocksBulkReorder: 'Blocks bulk reorder',
    clearancePrompt: 'Clearance prompt',
    daysRemaining: 'दिन बाकी',
    expiredDaysAgo: 'दिन बीत चुके',
    expiresToday: 'आज एक्सपायर',
    lotIdLabel: 'लॉट ID',
    itemLabel: 'आइटम',
    qtyLabel: 'मात्रा',
    expiryDateLabel: 'एक्सपायरी तारीख़',
    addBatchHeading: 'बैच जोड़ें / अपडेट करें',
    addBatchBtn: 'बैच जोड़ें',
    addingBatchBtn: 'सेव हो रहा है...',
    suppliersTitle: 'सप्लायर गुणवत्ता और ब्लैकलिस्ट',
    suppliersSubtitle: 'ऑटोमैटिक टियर: TRUSTED (0), WARN (1 मामूली), BLACKLIST (≥2 या 1 गंभीर)।',
    tierTrusted: 'TRUSTED',
    tierWarn: 'WARN',
    tierBlacklist: 'BLACKLIST',
    blockedFromRestock: 'Blocked from restock',
    complaintsLabel: 'शिकायत(तें)',
    minorLabel: 'MINOR',
    majorLabel: 'MAJOR',
    draftOnlyBadge: 'Draft only — never sent',
    copyDraft: 'ड्राफ्ट कॉपी करें',
    copied: 'कॉपी हो गया!',
    logComplaintHeading: 'सप्लायर शिकायत दर्ज करें',
    supplierLabel: 'सप्लायर',
    issueLabel: 'समस्या का विवरण',
    severityLabel: 'गंभीरता',
    optionalDateLabel: 'तारीख़ (वैकल्पिक)',
    submitComplaintBtn: 'शिकायत दर्ज करें',
    submittingComplaintBtn: 'दर्ज हो रहा है...',
    complaintSuccess: 'शिकायत दर्ज हुई और सप्लायर टियर रीफ़्रेश हो गया।',
    batchSuccess: 'बैच FEFO एक्सपायरी वॉच में सेव हो गया।',
    stockUpdateFailed: 'स्टॉक मात्रा अपडेट करने में विफल।',
    colLot: 'लॉट ID',
    colItem: 'आइटम',
    colQty: 'मात्रा',
    colExpiry: 'एक्सपायरी तारीख़',
    colStatus: 'तात्कालिकता और कार्रवाई',
    colSource: 'स्रोत / डेटा',
  },
};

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

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

function SyntheticBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-violet-400/50 bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-800 dark:text-violet-200 whitespace-nowrap">
      <FlaskConical className="size-2.5 shrink-0" />
      {label}
    </span>
  );
}

export function GodownAndQualityScreen() {
  const { language } = useApp();
  const t = COPY[language] ?? COPY.en;

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Godown state
  const [godownItems, setGodownItems] = useState<GodownItem[]>([]);
  const [godownSignals, setGodownSignals] = useState<GodownSignal[]>([]);
  const [godownLoading, setGodownLoading] = useState<boolean>(true);
  const [godownError, setGodownError] = useState<string | null>(null);
  const [adjustingItem, setAdjustingItem] = useState<string | null>(null);
  const [godownActionError, setGodownActionError] = useState<string | null>(null);

  // Expiry state
  const [expiryBatches, setExpiryBatches] = useState<ExpiryBatch[]>([]);
  const [expirySignals, setExpirySignals] = useState<ExpirySignal[]>([]);
  const [expiryLoading, setExpiryLoading] = useState<boolean>(true);
  const [expiryError, setExpiryError] = useState<string | null>(null);

  // Add batch form state
  const [lotIdInput, setLotIdInput] = useState<string>('');
  const [batchItemInput, setBatchItemInput] = useState<string>('');
  const [batchQtyInput, setBatchQtyInput] = useState<string>('');
  const [batchExpiryInput, setBatchExpiryInput] = useState<string>('');
  const [savingBatch, setSavingBatch] = useState<boolean>(false);
  const [batchFeedback, setBatchFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Suppliers state
  const [suppliers, setSuppliers] = useState<SupplierStatus[]>([]);
  const [supplierSignals, setSupplierSignals] = useState<SupplierSignal[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState<boolean>(true);
  const [suppliersError, setSuppliersError] = useState<string | null>(null);
  const [copiedSupplier, setCopiedSupplier] = useState<string | null>(null);

  // Complaint form state
  const [complaintSupplier, setComplaintSupplier] = useState<string>('');
  const [complaintItem, setComplaintItem] = useState<string>('');
  const [complaintIssue, setComplaintIssue] = useState<string>('');
  const [complaintSeverity, setComplaintSeverity] = useState<'MINOR' | 'MAJOR'>('MINOR');
  const [complaintDate, setComplaintDate] = useState<string>('');
  const [submittingComplaint, setSubmittingComplaint] = useState<boolean>(false);
  const [complaintFeedback, setComplaintFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const fetchGodown = useCallback(async () => {
    setGodownLoading(true);
    setGodownError(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/triveda/godown`, { headers });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setGodownItems(Array.isArray(data?.items) ? data.items : []);
      setGodownSignals(Array.isArray(data?.signals) ? data.signals : []);
    } catch (err) {
      setGodownError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setGodownLoading(false);
    }
  }, []);

  const fetchExpiry = useCallback(async () => {
    setExpiryLoading(true);
    setExpiryError(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/triveda/expiry`, { headers });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const list: ExpiryBatch[] = Array.isArray(data?.batches) ? data.batches : [];
      list.sort((a, b) => {
        if (a.expiry_date !== b.expiry_date) return a.expiry_date.localeCompare(b.expiry_date);
        return a.lot_id.localeCompare(b.lot_id);
      });
      setExpiryBatches(list);
      setExpirySignals(Array.isArray(data?.signals) ? data.signals : []);
    } catch (err) {
      setExpiryError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setExpiryLoading(false);
    }
  }, []);

  const fetchSuppliers = useCallback(async () => {
    setSuppliersLoading(true);
    setSuppliersError(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/triveda/suppliers`, { headers });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setSuppliers(Array.isArray(data?.suppliers) ? data.suppliers : []);
      setSupplierSignals(Array.isArray(data?.signals) ? data.signals : []);
    } catch (err) {
      setSuppliersError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSuppliersLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchGodown(), fetchExpiry(), fetchSuppliers()]);
  }, [fetchGodown, fetchExpiry, fetchSuppliers]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleAdjustStock = async (item: string, deltaQty: number) => {
    if (!isOnline) {
      setGodownActionError(t.offlineBanner);
      return;
    }
    setAdjustingItem(item);
    setGodownActionError(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders(undefined, {
        'Content-Type': 'application/json',
      });
      const res = await fetch(`${apiBase}/triveda/godown`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ item, delta_qty: deltaQty }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.detail || `HTTP ${res.status}`);
      }
      await fetchGodown();
    } catch (err) {
      setGodownActionError(
        err instanceof Error ? `${t.stockUpdateFailed} (${err.message})` : t.stockUpdateFailed
      );
    } finally {
      setAdjustingItem(null);
    }
  };

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setBatchFeedback({ type: 'err', text: t.offlineBanner });
      return;
    }
    const cleanLot = lotIdInput.trim();
    const cleanItem = batchItemInput.trim();
    const qtyNum = Number(batchQtyInput);
    if (!cleanLot || !cleanItem || !Number.isFinite(qtyNum) || qtyNum < 0 || !batchExpiryInput) {
      setBatchFeedback({ type: 'err', text: 'Please fill lot ID, item, quantity, and expiry date.' });
      return;
    }
    setSavingBatch(true);
    setBatchFeedback(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders(undefined, {
        'Content-Type': 'application/json',
      });
      const res = await fetch(`${apiBase}/triveda/expiry`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          lot_id: cleanLot,
          item: cleanItem,
          qty: qtyNum,
          expiry_date: batchExpiryInput,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.detail || `HTTP ${res.status}`);
      }
      setLotIdInput('');
      setBatchItemInput('');
      setBatchQtyInput('');
      setBatchExpiryInput('');
      setBatchFeedback({ type: 'ok', text: t.batchSuccess });
      await fetchExpiry();
    } catch (err) {
      setBatchFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save batch',
      });
    } finally {
      setSavingBatch(false);
    }
  };

  const handleLogComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setComplaintFeedback({ type: 'err', text: t.offlineBanner });
      return;
    }
    const cleanSupplier = complaintSupplier.trim();
    const cleanItem = complaintItem.trim();
    const cleanIssue = complaintIssue.trim();
    if (!cleanSupplier || !cleanItem || !cleanIssue) {
      setComplaintFeedback({
        type: 'err',
        text: 'Please fill supplier, item, and issue description.',
      });
      return;
    }
    setSubmittingComplaint(true);
    setComplaintFeedback(null);
    try {
      const apiBase = resolveApiBase();
      const headers = await getClientAuthHeaders(undefined, {
        'Content-Type': 'application/json',
      });
      const payload: Record<string, string> = {
        supplier: cleanSupplier,
        item: cleanItem,
        issue: cleanIssue,
        severity: complaintSeverity,
      };
      if (complaintDate.trim()) {
        payload.date = complaintDate.trim();
      }
      const res = await fetch(`${apiBase}/triveda/suppliers/complaint`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.detail || `HTTP ${res.status}`);
      }
      setComplaintSupplier('');
      setComplaintItem('');
      setComplaintIssue('');
      setComplaintSeverity('MINOR');
      setComplaintDate('');
      setComplaintFeedback({ type: 'ok', text: t.complaintSuccess });
      await fetchSuppliers();
    } catch (err) {
      setComplaintFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to log complaint',
      });
    } finally {
      setSubmittingComplaint(false);
    }
  };

  const handleCopyDraft = async (supplierName: string, draftText: string) => {
    try {
      await navigator.clipboard.writeText(draftText);
      setCopiedSupplier(supplierName);
      window.setTimeout(() => {
        setCopiedSupplier((prev) => (prev === supplierName ? null : prev));
      }, 2000);
    } catch {
      // Fallback for older webviews
      try {
        const ta = document.createElement('textarea');
        ta.value = draftText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedSupplier(supplierName);
        window.setTimeout(() => {
          setCopiedSupplier((prev) => (prev === supplierName ? null : prev));
        }, 2000);
      } catch {
        // Ignore clipboard failure
      }
    }
  };

  const godownSourceByItem = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of godownSignals) {
      map.set(s.item.toLowerCase(), s.source || 'godown_ledger');
    }
    return map;
  }, [godownSignals]);

  const expirySourceByLot = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of expirySignals) {
      map.set(s.lot_id.toLowerCase(), s.source || 'expiry_fefo_watch');
    }
    return map;
  }, [expirySignals]);

  const supplierSourceByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of supplierSignals) {
      map.set(s.supplier.toLowerCase(), s.source || 'supplier_quality_log');
    }
    return map;
  }, [supplierSignals]);

  const lowStockCount = godownItems.filter((i) => i.status === 'LOW_STOCK').length;
  const criticalExpiryCount = expiryBatches.filter((b) => b.urgency === 'CRITICAL').length;
  const blacklistedCount = suppliers.filter((s) => s.tier === 'BLACKLIST').length;
  const anyLoading = godownLoading || expiryLoading || suppliersLoading;

  return (
    <div className="flex flex-col gap-6">
      {/* Header Banner */}
      <div className="rounded-2xl border bg-card p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              <Package className="size-3.5" />
              {t.badge}
            </span>
            {lowStockCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="size-3" />
                {lowStockCount} {t.lowStock}
              </span>
            )}
            {criticalExpiryCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                <CalendarClock className="size-3" />
                {criticalExpiryCount} {t.urgencyCritical}
              </span>
            )}
            {blacklistedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                <Ban className="size-3" />
                {blacklistedCount} {t.tierBlacklist}
              </span>
            )}
          </div>
          <h2 className="mt-2 text-xl font-bold font-sora tracking-tight text-foreground">
            {t.title}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground max-w-2xl">{t.subtitle}</p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refreshAll()}
          disabled={anyLoading || !isOnline}
          className="shrink-0 gap-1.5"
        >
          <RefreshCw className={`size-3.5 ${anyLoading ? 'animate-spin' : ''}`} />
          {anyLoading ? t.refreshing : t.refresh}
        </Button>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="rounded-2xl border border-amber-400/60 bg-amber-500/10 px-4 py-3 flex items-center gap-3 text-xs text-amber-950 dark:text-amber-200">
          <WifiOff className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
          <span>{t.offlineBanner}</span>
        </div>
      )}

      {/* 1. GODOWN STOCK SECTION */}
      <section className="rounded-2xl border bg-card p-5 shadow-xs flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Package className="size-4 text-primary" />
              <h3 className="text-base font-bold text-foreground">{t.godownTitle}</h3>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">{t.godownSubtitle}</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>
              <strong className="text-foreground">{godownItems.length}</strong> {t.stockSummaryTotal}
            </span>
            <span className="text-border">•</span>
            <span className={lowStockCount > 0 ? 'text-rose-700 dark:text-rose-300 font-semibold' : ''}>
              <strong>{lowStockCount}</strong> {t.stockSummaryLow}
            </span>
          </div>
        </div>

        {godownActionError && (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>{godownActionError}</span>
          </div>
        )}

        {godownLoading && godownItems.length === 0 ? (
          <div className="flex items-center justify-center py-8 gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t.loadingText}
          </div>
        ) : godownError ? (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-rose-800 dark:text-rose-200">
              <p className="font-semibold">{t.errorTitle}</p>
              <p className="mt-0.5 opacity-80">{godownError}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchGodown()}>
              <RefreshCw className="size-3.5 mr-1.5" />
              {t.retry}
            </Button>
          </div>
        ) : godownItems.length === 0 ? (
          <div className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
            {t.emptyGodown}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {godownItems.map((entry) => {
              const isLow = entry.status === 'LOW_STOCK';
              const isBusy = adjustingItem === entry.item;
              const source = godownSourceByItem.get(entry.item.toLowerCase()) || 'godown_ledger';
              return (
                <div
                  key={entry.item}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                    isLow
                      ? 'border-rose-300/80 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/15'
                      : 'border-border bg-background/50'
                  }`}
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-semibold text-sm text-foreground leading-tight">
                        {entry.item}
                      </h4>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                          isLow
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                            : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                        }`}
                      >
                        {isLow ? (
                          <AlertTriangle className="size-2.5" />
                        ) : (
                          <CheckCircle2 className="size-2.5" />
                        )}
                        {isLow ? t.lowStock : t.inStockOk}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl font-bold font-mono text-foreground">
                        {formatQty(entry.qty)}
                      </span>
                      <span className="text-sm text-muted-foreground font-mono">
                        / {formatQty(entry.min_qty)} {entry.unit}
                      </span>
                      <span className="text-[10px] text-muted-foreground">({t.minQtyLabel})</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {entry.synthetic && <SyntheticBadge label={t.syntheticBadge} />}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 pt-2 border-t border-border/60">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs font-mono"
                          disabled={isBusy || entry.qty <= 0 || !isOnline}
                          onClick={() => void handleAdjustStock(entry.item, -5)}
                          title="-5"
                        >
                          -5
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          disabled={isBusy || entry.qty <= 0 || !isOnline}
                          onClick={() => void handleAdjustStock(entry.item, -1)}
                          aria-label={`Decrease ${entry.item}`}
                        >
                          <Minus className="size-3.5" />
                        </Button>
                      </div>

                      {isBusy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}

                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7"
                          disabled={isBusy || !isOnline}
                          onClick={() => void handleAdjustStock(entry.item, 1)}
                          aria-label={`Increase ${entry.item}`}
                        >
                          <Plus className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs font-mono"
                          disabled={isBusy || !isOnline}
                          onClick={() => void handleAdjustStock(entry.item, 5)}
                          title="+5"
                        >
                          +5
                        </Button>
                      </div>
                    </div>

                    <div className="text-[10px] text-muted-foreground font-mono flex flex-col gap-0.5 break-all">
                      <span>
                        {t.sourceLabel}: {source}
                      </span>
                      <span>
                        {t.updatedLabel}: {entry.updated_at}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. FEFO EXPIRY WATCH SECTION */}
      <section className="rounded-2xl border bg-card p-5 shadow-xs flex flex-col gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock className="size-4 text-primary" />
            <h3 className="text-base font-bold text-foreground">{t.expiryTitle}</h3>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{t.expirySubtitle}</p>
        </div>

        {expiryLoading && expiryBatches.length === 0 ? (
          <div className="flex items-center justify-center py-8 gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t.loadingText}
          </div>
        ) : expiryError ? (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-rose-800 dark:text-rose-200">
              <p className="font-semibold">{t.errorTitle}</p>
              <p className="mt-0.5 opacity-80">{expiryError}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchExpiry()}>
              <RefreshCw className="size-3.5 mr-1.5" />
              {t.retry}
            </Button>
          </div>
        ) : expiryBatches.length === 0 ? (
          <div className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
            {t.emptyExpiry}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground border-b border-border">
                <tr>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colLot}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colItem}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colQty}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colExpiry}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colStatus}</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">{t.colSource}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {expiryBatches.map((batch) => {
                  const isCritical = batch.urgency === 'CRITICAL';
                  const isSoon = batch.urgency === 'SOON';
                  const source =
                    expirySourceByLot.get(batch.lot_id.toLowerCase()) || 'expiry_fefo_watch';
                  const daysText =
                    batch.days_remaining < 0
                      ? `${Math.abs(batch.days_remaining)} ${t.expiredDaysAgo}`
                      : batch.days_remaining === 0
                        ? t.expiresToday
                        : `${batch.days_remaining} ${t.daysRemaining}`;
                  return (
                    <tr
                      key={batch.lot_id}
                      className={
                        isCritical
                          ? 'bg-rose-50/40 dark:bg-rose-950/15'
                          : isSoon
                            ? 'bg-amber-50/40 dark:bg-amber-950/15'
                            : 'bg-background/30'
                      }
                    >
                      <td className="px-3 py-2.5 font-mono font-semibold text-foreground whitespace-nowrap">
                        {batch.lot_id}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-foreground">{batch.item}</td>
                      <td className="px-3 py-2.5 font-mono text-foreground whitespace-nowrap">
                        {formatQty(batch.qty)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="font-mono text-foreground">{batch.expiry_date}</div>
                        <div
                          className={`text-[10px] font-semibold ${
                            isCritical
                              ? 'text-rose-700 dark:text-rose-300'
                              : isSoon
                                ? 'text-amber-800 dark:text-amber-300'
                                : 'text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {daysText}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                              isCritical
                                ? 'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                                : isSoon
                                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                            }`}
                          >
                            {isCritical ? (
                              <ShieldAlert className="size-2.5" />
                            ) : isSoon ? (
                              <AlertTriangle className="size-2.5" />
                            ) : (
                              <CheckCircle2 className="size-2.5" />
                            )}
                            {isCritical
                              ? t.urgencyCritical
                              : isSoon
                                ? t.urgencySoon
                                : t.urgencySafe}
                          </span>
                          {isCritical && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/50 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:text-rose-200 whitespace-nowrap">
                              <Ban className="size-2.5" />
                              {t.blocksBulkReorder}
                            </span>
                          )}
                          {isSoon && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:text-amber-200 whitespace-nowrap">
                              {t.clearancePrompt}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {source}
                          </span>
                          {batch.synthetic && <SyntheticBadge label={t.syntheticBadge} />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Compact Inline Add Batch Form */}
        <form
          onSubmit={handleAddBatch}
          className="rounded-xl border border-border/80 bg-muted/20 p-4 flex flex-col gap-3"
        >
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
            <Plus className="size-3.5 text-primary" />
            {t.addBatchHeading}
          </h4>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5 items-end">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.lotIdLabel}</span>
              <input
                type="text"
                value={lotIdInput}
                onChange={(e) => setLotIdInput(e.target.value)}
                placeholder="LOT-M202"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.itemLabel}</span>
              <input
                type="text"
                value={batchItemInput}
                onChange={(e) => setBatchItemInput(e.target.value)}
                placeholder="Milk Packets (500ml)"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.qtyLabel}</span>
              <input
                type="number"
                min="0"
                step="any"
                value={batchQtyInput}
                onChange={(e) => setBatchQtyInput(e.target.value)}
                placeholder="20"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.expiryDateLabel}</span>
              <input
                type="date"
                value={batchExpiryInput}
                onChange={(e) => setBatchExpiryInput(e.target.value)}
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <Button
              type="submit"
              size="sm"
              className="h-9 w-full"
              disabled={savingBatch || !isOnline}
            >
              {savingBatch ? (
                <>
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  {t.addingBatchBtn}
                </>
              ) : (
                t.addBatchBtn
              )}
            </Button>
          </div>
          {batchFeedback && (
            <p
              className={`text-xs font-medium ${
                batchFeedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {batchFeedback.text}
            </p>
          )}
        </form>
      </section>

      {/* 3. SUPPLIER QUALITY & BLACKLIST SECTION */}
      <section className="rounded-2xl border bg-card p-5 shadow-xs flex flex-col gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Truck className="size-4 text-primary" />
            <h3 className="text-base font-bold text-foreground">{t.suppliersTitle}</h3>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{t.suppliersSubtitle}</p>
        </div>

        {suppliersLoading && suppliers.length === 0 ? (
          <div className="flex items-center justify-center py-8 gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t.loadingText}
          </div>
        ) : suppliersError ? (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-rose-800 dark:text-rose-200">
              <p className="font-semibold">{t.errorTitle}</p>
              <p className="mt-0.5 opacity-80">{suppliersError}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchSuppliers()}>
              <RefreshCw className="size-3.5 mr-1.5" />
              {t.retry}
            </Button>
          </div>
        ) : suppliers.length === 0 ? (
          <div className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">
            {t.emptySuppliers}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {suppliers.map((sup) => {
              const isBlacklist = sup.tier === 'BLACKLIST';
              const isWarn = sup.tier === 'WARN';
              const isCopied = copiedSupplier === sup.supplier;
              const source =
                supplierSourceByName.get(sup.supplier.toLowerCase()) || 'supplier_quality_log';

              return (
                <div
                  key={sup.supplier}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 ${
                    isBlacklist
                      ? 'border-rose-300/80 dark:border-rose-800/70 bg-rose-50/40 dark:bg-rose-950/15'
                      : isWarn
                        ? 'border-amber-300/80 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/15'
                        : 'border-emerald-300/80 dark:border-emerald-800/60 bg-emerald-50/30 dark:bg-emerald-950/15'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-bold text-sm text-foreground">{sup.supplier}</h4>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            isBlacklist
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                              : isWarn
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-900 dark:text-amber-200'
                                : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                          }`}
                        >
                          {isBlacklist ? (
                            <ShieldOff className="size-2.5" />
                          ) : isWarn ? (
                            <AlertTriangle className="size-2.5" />
                          ) : (
                            <ShieldCheck className="size-2.5" />
                          )}
                          {isBlacklist
                            ? t.tierBlacklist
                            : isWarn
                              ? t.tierWarn
                              : t.tierTrusted}
                        </span>
                        {isBlacklist && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/50 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:text-rose-200">
                            <Ban className="size-2.5" />
                            {t.blockedFromRestock}
                          </span>
                        )}
                        {sup.synthetic && <SyntheticBadge label={t.syntheticBadge} />}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {sup.complaint_count} {t.complaintsLabel} ({sup.minor_count} {t.minorLabel},{' '}
                        {sup.major_count} {t.majorLabel}) ·{' '}
                        <span className="font-mono text-[10px]">
                          {t.sourceLabel}: {source}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Complaints List */}
                  {sup.complaints && sup.complaints.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {sup.complaints.map((c) => {
                        const isMajor = String(c.severity).toUpperCase() === 'MAJOR';
                        return (
                          <div
                            key={c.id}
                            className="rounded-xl border border-border/70 bg-background/70 px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold border ${
                                  isMajor
                                    ? 'border-rose-400/50 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                                    : 'border-amber-400/50 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                                }`}
                              >
                                {isMajor ? t.majorLabel : t.minorLabel}
                              </span>
                              <span className="font-semibold text-foreground">{c.item}:</span>
                              <span className="text-foreground/90">{c.issue}</span>
                              {c.synthetic && <SyntheticBadge label={t.syntheticBadge} />}
                            </div>
                            <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                              {t.dateLabel}: {c.date}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* WhatsApp Draft Box (NEVER sends any message) */}
                  {(isWarn || isBlacklist) && sup.whatsapp_draft && (
                    <div className="rounded-xl border border-dashed border-foreground/25 bg-background/90 p-3 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <MessageSquareText className="size-3.5 text-primary" />
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/50 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-900 dark:text-sky-200">
                            {t.draftOnlyBadge}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs gap-1.5"
                          onClick={() => void handleCopyDraft(sup.supplier, sup.whatsapp_draft!)}
                        >
                          {isCopied ? (
                            <>
                              <Check className="size-3.5 text-emerald-600" />
                              <span className="text-emerald-700 dark:text-emerald-300">
                                {t.copied}
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-3.5" />
                              <span>{t.copyDraft}</span>
                            </>
                          )}
                        </Button>
                      </div>
                      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground/90 bg-muted/40 rounded-lg p-2.5 border border-border/50">
                        {sup.whatsapp_draft}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Inline Log Supplier Complaint Form */}
        <form
          onSubmit={handleLogComplaint}
          className="rounded-xl border border-border/80 bg-muted/20 p-4 flex flex-col gap-3"
        >
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
            <FileWarning className="size-3.5 text-primary" />
            {t.logComplaintHeading}
          </h4>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6 items-end">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.supplierLabel}</span>
              <input
                type="text"
                value={complaintSupplier}
                onChange={(e) => setComplaintSupplier(e.target.value)}
                placeholder="Sri Lakshmi Poultry"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.itemLabel}</span>
              <input
                type="text"
                value={complaintItem}
                onChange={(e) => setComplaintItem(e.target.value)}
                placeholder="Eggs"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs sm:col-span-2 lg:col-span-1">
              <span className="text-muted-foreground font-medium">{t.issueLabel}</span>
              <input
                type="text"
                value={complaintIssue}
                onChange={(e) => setComplaintIssue(e.target.value)}
                placeholder="Damaged trays"
                required
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.severityLabel}</span>
              <select
                value={complaintSeverity}
                onChange={(e) => setComplaintSeverity(e.target.value as 'MINOR' | 'MAJOR')}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="MINOR">MINOR</option>
                <option value="MAJOR">MAJOR</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground font-medium">{t.optionalDateLabel}</span>
              <input
                type="date"
                value={complaintDate}
                onChange={(e) => setComplaintDate(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <Button
              type="submit"
              size="sm"
              className="h-9 w-full"
              disabled={submittingComplaint || !isOnline}
            >
              {submittingComplaint ? (
                <>
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  {t.submittingComplaintBtn}
                </>
              ) : (
                t.submitComplaintBtn
              )}
            </Button>
          </div>
          {complaintFeedback && (
            <p
              className={`text-xs font-medium ${
                complaintFeedback.type === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {complaintFeedback.text}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}
