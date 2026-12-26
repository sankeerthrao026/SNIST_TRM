'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import {
  TELANGANA_MARKETS,
  WholesaleLeafletMap,
  type TrivedaLang,
} from '@/components/triveda/WholesaleLeafletMap';
import {
  AlertTriangle,
  Calendar,
  Database,
  Filter,
  Loader2,
  MapPin,
  Minus,
  Package,
  RefreshCw,
  Store,
  TrendingDown,
  TrendingUp,
  WifiOff,
  X,
} from 'lucide-react';

interface WholesaleSource {
  id: string;
  market: string;
  category: string;
  item: string;
  unit: string;
  bulk_cost_paise: number;
  min_qty: number;
  distance_km: number;
  typical_margin_bps: number;
  date: string;
  valid_until: string;
  source: string;
  synthetic: boolean;
}

interface MarketTrend {
  id: string;
  item: string;
  category: string;
  direction: 'UP' | 'DOWN' | 'STABLE' | string;
  change_bps: number;
  suggested_cost_paise: number;
  date: string;
  valid_until: string;
  source: string;
  synthetic: boolean;
  is_candidate?: boolean;
}

interface WholesaleResponse {
  sources?: WholesaleSource[];
}

interface TrendsResponse {
  trends?: MarketTrend[];
}

const CATEGORIES = ['All', 'FMCG', 'produce', 'grains', 'beverages', 'dairy'] as const;
type CategoryFilter = (typeof CATEGORIES)[number];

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
  return `${sign}₹${rupees.toLocaleString('en-IN')}.${String(rem).padStart(2, '0')}`;
}

function formatBpsPercent(bps: number | null | undefined, signed = false): string {
  if (typeof bps !== 'number' || !Number.isFinite(bps)) return '—';
  const absBps = Math.abs(Math.round(bps));
  const whole = Math.floor(absBps / 100);
  const frac = absBps % 100;
  const sign = bps < 0 ? '-' : signed && bps > 0 ? '+' : '';
  return `${sign}${whole}.${String(frac).padStart(2, '0')}%`;
}

const CATEGORY_LABELS: Record<TrivedaLang, Record<CategoryFilter, string>> = {
  en: {
    All: 'All',
    FMCG: 'FMCG',
    produce: 'Produce',
    grains: 'Grains',
    beverages: 'Beverages',
    dairy: 'Dairy',
  },
  te: {
    All: 'అన్నీ',
    FMCG: 'FMCG',
    produce: 'కూరగాయలు',
    grains: 'ధాన్యాలు',
    beverages: 'పానీయాలు',
    dairy: 'డెయిరీ',
  },
  hi: {
    All: 'सभी',
    FMCG: 'FMCG',
    produce: 'सब्ज़ियाँ',
    grains: 'अनाज',
    beverages: 'पेय पदार्थ',
    dairy: 'डेयरी',
  },
};

const COPY: Record<
  TrivedaLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    offlineBanner: string;
    syntheticBadge: string;
    candidateBadge: string;
    marketsCount: string;
    listingsCount: string;
    trendsCount: string;
    upDownSplit: string;
    categoryFilter: string;
    marketFilter: string;
    allMarkets: string;
    clearFilters: string;
    mapSectionTitle: string;
    mapSectionDesc: string;
    trendsSectionTitle: string;
    trendsSectionDesc: string;
    bulkCost: string;
    minQty: string;
    margin: string;
    distance: string;
    suggestedCost: string;
    sourceLabel: string;
    dateLabel: string;
    validUntilLabel: string;
    loadingWholesale: string;
    loadingTrends: string;
    errorTitle: string;
    retry: string;
    emptyWholesale: string;
    emptyTrends: string;
    dirUp: string;
    dirDown: string;
    dirStable: string;
    kmUnit: string;
    unitsLabel: string;
  }
> = {
  en: {
    title: 'Markets & Price Trends',
    subtitle:
      'Compare Telangana wholesale mandi options and review candidate market trends before purchasing.',
    refresh: 'Refresh',
    offlineBanner:
      'You appear to be offline. Live backend refresh and map tiles may be unavailable until connectivity returns.',
    syntheticBadge: 'Synthetic Demo Data',
    candidateBadge: 'Candidate — not a buy command',
    marketsCount: 'Mapped Markets',
    listingsCount: 'Wholesale Listings',
    trendsCount: 'Trend Signals',
    upDownSplit: 'UP / DOWN Trends',
    categoryFilter: 'Category',
    marketFilter: 'Market',
    allMarkets: 'All Markets',
    clearFilters: 'Clear filters',
    mapSectionTitle: 'Wholesale Markets Map & Listings',
    mapSectionDesc: 'Tap a Telangana market pin on the map or list to filter wholesale quotes.',
    trendsSectionTitle: 'Market Trend Cards',
    trendsSectionDesc:
      'Reviewable price and demand candidates. Verify locally and check cash buffer before buying.',
    bulkCost: 'Bulk cost',
    minQty: 'Min qty',
    margin: 'Typical margin',
    distance: 'Distance',
    suggestedCost: 'Suggested cost',
    sourceLabel: 'Source',
    dateLabel: 'Date',
    validUntilLabel: 'Valid until',
    loadingWholesale: 'Loading wholesale listings…',
    loadingTrends: 'Loading market trends…',
    errorTitle: 'Could not load some market data',
    retry: 'Retry',
    emptyWholesale: 'No wholesale listings match the selected category or market.',
    emptyTrends: 'No market trends match the selected category.',
    dirUp: 'UP',
    dirDown: 'DOWN',
    dirStable: 'STABLE',
    kmUnit: 'km',
    unitsLabel: 'units',
  },
  te: {
    title: 'మార్కెట్లు & ధరల ట్రెండ్‌లు',
    subtitle:
      'కొనుగోలుకు ముందు తెలంగాణ హోల్‌సేల్ మండి ఎంపికలను పోల్చి, అభ్యర్థి మార్కెట్ ట్రెండ్‌లను సమీక్షించండి.',
    refresh: 'రిఫ్రెష్',
    offlineBanner:
      'మీరు ఆఫ్‌లైన్‌లో ఉన్నట్లు కనిపిస్తోంది. కనెక్షన్ తిరిగి వచ్చే వరకు లైవ్ డేటా మరియు మ్యాప్ టైల్స్ అందుబాటులో ఉండకపోవచ్చు.',
    syntheticBadge: 'Synthetic Demo Data',
    candidateBadge: 'Candidate — not a buy command',
    marketsCount: 'మ్యాప్ చేసిన మార్కెట్లు',
    listingsCount: 'హోల్‌సేల్ లిస్టింగ్‌లు',
    trendsCount: 'ట్రెండ్ సిగ్నల్స్',
    upDownSplit: 'UP / DOWN ట్రెండ్‌లు',
    categoryFilter: 'వర్గం',
    marketFilter: 'మార్కెట్',
    allMarkets: 'అన్ని మార్కెట్లు',
    clearFilters: 'ఫిల్టర్‌లను క్లియర్ చేయండి',
    mapSectionTitle: 'హోల్‌సేల్ మార్కెట్ల మ్యాప్ & లిస్టింగ్‌లు',
    mapSectionDesc: 'హోల్‌సేల్ ధరలను ఫిల్టర్ చేయడానికి మ్యాప్‌లో తెలంగాణ మార్కెట్ పిన్‌పై నొక్కండి.',
    trendsSectionTitle: 'మార్కెట్ ట్రెండ్ కార్డులు',
    trendsSectionDesc:
      'సమీక్షించడానికి ధర మరియు డిమాండ్ సూచనలు. కొనుగోలుకు ముందు స్థానికంగా మరియు నగదు నిల్వను తనిఖీ చేయండి.',
    bulkCost: 'బల్క్ ధర',
    minQty: 'కనీస పరిమాణం',
    margin: 'సాధారణ మార్జిన్',
    distance: 'దూరం',
    suggestedCost: 'సూచించిన ధర',
    sourceLabel: 'మూలం',
    dateLabel: 'తేదీ',
    validUntilLabel: 'చెల్లుబాటు వరకు',
    loadingWholesale: 'హోల్‌సేల్ లిస్టింగ్‌లు లోడ్ అవుతున్నాయి…',
    loadingTrends: 'మార్కెట్ ట్రెండ్‌లు లోడ్ అవుతున్నాయి…',
    errorTitle: 'కొన్ని మార్కెట్ డేటాను లోడ్ చేయలేకపోయాము',
    retry: 'మళ్లీ ప్రయత్నించండి',
    emptyWholesale: 'ఎంచుకున్న వర్గం లేదా మార్కెట్‌కు సరిపోయే హోల్‌సేల్ లిస్టింగ్‌లు లేవు.',
    emptyTrends: 'ఎంచుకున్న వర్గానికి సరిపోయే మార్కెట్ ట్రెండ్‌లు లేవు.',
    dirUp: 'UP',
    dirDown: 'DOWN',
    dirStable: 'STABLE',
    kmUnit: 'కి.మీ',
    unitsLabel: 'యూనిట్లు',
  },
  hi: {
    title: 'मार्केट और मूल्य ट्रेंड्स',
    subtitle:
      'खरीद से पहले तेलंगाना थोक मंडी विकल्पों की तुलना करें और संभावित मार्केट ट्रेंड्स की समीक्षा करें।',
    refresh: 'रीफ़्रेश करें',
    offlineBanner:
      'आप ऑफ़लाइन प्रतीत होते हैं। इंटरनेट वापस आने तक लाइव डेटा और मैप टाइल्स उपलब्ध नहीं हो सकती हैं।',
    syntheticBadge: 'Synthetic Demo Data',
    candidateBadge: 'Candidate — not a buy command',
    marketsCount: 'मैप किए गए मार्केट',
    listingsCount: 'थोक सूचियाँ',
    trendsCount: 'ट्रेंड संकेत',
    upDownSplit: 'UP / DOWN ट्रेंड्स',
    categoryFilter: 'श्रेणी',
    marketFilter: 'मार्केट',
    allMarkets: 'सभी मार्केट',
    clearFilters: 'फ़िल्टर हटाएँ',
    mapSectionTitle: 'थोक मार्केट मैप और सूचियाँ',
    mapSectionDesc: 'थोक भाव फ़िल्टर करने के लिए मैप पर किसी तेलंगाना मार्केट पिन पर टैप करें।',
    trendsSectionTitle: 'मार्केट ट्रेंड कार्ड्स',
    trendsSectionDesc:
      'समीक्षा के लिए मूल्य और मांग के संकेत। खरीदने से पहले स्थानीय स्तर पर और नकद बफ़र जाँचें।',
    bulkCost: 'थोक लागत',
    minQty: 'न्यूनतम मात्रा',
    margin: 'सामान्य मार्जिन',
    distance: 'दूरी',
    suggestedCost: 'सुझाई गई लागत',
    sourceLabel: 'स्रोत',
    dateLabel: 'तारीख़',
    validUntilLabel: 'तक मान्य',
    loadingWholesale: 'थोक सूचियाँ लोड हो रही हैं…',
    loadingTrends: 'मार्केट ट्रेंड्स लोड हो रहे हैं…',
    errorTitle: 'कुछ मार्केट डेटा लोड नहीं हो सका',
    retry: 'फिर से प्रयास करें',
    emptyWholesale: 'चुनी गई श्रेणी या मार्केट से मेल खाने वाली कोई थोक सूची नहीं है।',
    emptyTrends: 'चुनी गई श्रेणी से मेल खाने वाला कोई मार्केट ट्रेंड नहीं है।',
    dirUp: 'UP',
    dirDown: 'DOWN',
    dirStable: 'STABLE',
    kmUnit: 'किमी',
    unitsLabel: 'यूनिट',
  },
};

function getDirectionMeta(direction: string, t: (typeof COPY)['en']) {
  const norm = (direction || '').toUpperCase();
  if (norm === 'UP') {
    return {
      label: t.dirUp,
      badgeClass:
        'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200',
      borderClass: 'border-emerald-300/70 dark:border-emerald-800/70',
      Icon: TrendingUp,
    };
  }
  if (norm === 'DOWN') {
    return {
      label: t.dirDown,
      badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-200',
      borderClass: 'border-rose-300/70 dark:border-rose-800/70',
      Icon: TrendingDown,
    };
  }
  return {
    label: t.dirStable,
    badgeClass: 'border-slate-400/50 bg-slate-500/15 text-slate-800 dark:text-slate-200',
    borderClass: 'border-slate-300/80 dark:border-slate-700',
    Icon: Minus,
  };
}

export function MarketAndMapScreen() {
  const { language } = useApp();
  const lang: TrivedaLang = language === 'te' ? 'te' : language === 'hi' ? 'hi' : 'en';
  const t = COPY[lang];
  const catLabels = CATEGORY_LABELS[lang];

  const [wholesaleSources, setWholesaleSources] = useState<WholesaleSource[]>([]);
  const [marketTrends, setMarketTrends] = useState<MarketTrend[]>([]);
  const [loadingWholesale, setLoadingWholesale] = useState<boolean>(true);
  const [loadingTrends, setLoadingTrends] = useState<boolean>(true);
  const [wholesaleError, setWholesaleError] = useState<string | null>(null);
  const [trendsError, setTrendsError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(false);

  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('All');
  const [selectedMarket, setSelectedMarket] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setIsOffline(!window.navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  const fetchMarketData = useCallback(async () => {
    const apiBase = resolveApiBase();
    setLoadingWholesale(true);
    setLoadingTrends(true);
    setWholesaleError(null);
    setTrendsError(null);

    let headers: Record<string, string> = {};
    try {
      headers = await getClientAuthHeaders();
    } catch {
      headers = {};
    }

    const [wsResult, trResult] = await Promise.allSettled([
      fetch(`${apiBase}/triveda/wholesale`, { method: 'GET', headers }),
      fetch(`${apiBase}/triveda/trends`, { method: 'GET', headers }),
    ]);

    if (wsResult.status === 'fulfilled') {
      if (wsResult.value.ok) {
        try {
          const data = (await wsResult.value.json()) as WholesaleResponse;
          setWholesaleSources(Array.isArray(data.sources) ? data.sources : []);
        } catch {
          setWholesaleError('Failed to parse wholesale response.');
          setWholesaleSources([]);
        }
      } else {
        setWholesaleError(`Wholesale API error (${wsResult.value.status})`);
        setWholesaleSources([]);
      }
    } else {
      setWholesaleError(
        wsResult.reason instanceof Error
          ? wsResult.reason.message
          : 'Network error fetching wholesale listings.'
      );
      setWholesaleSources([]);
    }
    setLoadingWholesale(false);

    if (trResult.status === 'fulfilled') {
      if (trResult.value.ok) {
        try {
          const data = (await trResult.value.json()) as TrendsResponse;
          setMarketTrends(Array.isArray(data.trends) ? data.trends : []);
        } catch {
          setTrendsError('Failed to parse trends response.');
          setMarketTrends([]);
        }
      } else {
        setTrendsError(`Trends API error (${trResult.value.status})`);
        setMarketTrends([]);
      }
    } else {
      setTrendsError(
        trResult.reason instanceof Error
          ? trResult.reason.message
          : 'Network error fetching market trends.'
      );
      setMarketTrends([]);
    }
    setLoadingTrends(false);
  }, []);

  useEffect(() => {
    void fetchMarketData();
  }, [fetchMarketData]);

  // Listing counts per market (filtered by selectedCategory so pins reflect active category filter)
  const listingCountsByMarket = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const market of TELANGANA_MARKETS) {
      counts[market.name] = 0;
    }
    for (const src of wholesaleSources) {
      if (
        selectedCategory !== 'All' &&
        src.category.toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        continue;
      }
      counts[src.market] = (counts[src.market] ?? 0) + 1;
    }
    return counts;
  }, [wholesaleSources, selectedCategory]);

  const filteredWholesale = useMemo(() => {
    return wholesaleSources.filter((src) => {
      if (
        selectedCategory !== 'All' &&
        src.category.toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        return false;
      }
      if (selectedMarket && src.market !== selectedMarket) {
        return false;
      }
      return true;
    });
  }, [wholesaleSources, selectedCategory, selectedMarket]);

  const filteredTrends = useMemo(() => {
    return marketTrends.filter((tr) => {
      if (
        selectedCategory !== 'All' &&
        tr.category.toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [marketTrends, selectedCategory]);

  const upCount = useMemo(
    () => filteredTrends.filter((tr) => tr.direction.toUpperCase() === 'UP').length,
    [filteredTrends]
  );
  const downCount = useMemo(
    () => filteredTrends.filter((tr) => tr.direction.toUpperCase() === 'DOWN').length,
    [filteredTrends]
  );

  const handleToggleMarket = useCallback((marketName: string) => {
    setSelectedMarket((prev) => (prev === marketName ? null : marketName));
  }, []);

  const handleClearFilters = () => {
    setSelectedCategory('All');
    setSelectedMarket(null);
  };

  const hasActiveFilters = selectedCategory !== 'All' || selectedMarket !== null;
  const isRefreshing = loadingWholesale || loadingTrends;
  const combinedError = wholesaleError || trendsError;

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {t.title}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
              <Database className="h-3 w-3" />
              {t.syntheticBadge}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>

        <button
          type="button"
          onClick={() => void fetchMarketData()}
          disabled={isRefreshing}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
        >
          {isRefreshing ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          ) : (
            <RefreshCw className="h-4 w-4 text-primary" />
          )}
          {t.refresh}
        </button>
      </div>

      {/* Offline Banner */}
      {isOffline && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-400/60 bg-amber-50/70 p-4 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/30 dark:text-amber-200">
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="text-sm font-medium">{t.offlineBanner}</p>
        </div>
      )}

      {/* Error Banner */}
      {combinedError && !isRefreshing && (
        <div className="flex flex-col gap-3 rounded-2xl border border-rose-400/60 bg-rose-50/70 p-4 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/30 dark:text-rose-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="space-y-0.5 text-sm">
              <p className="font-semibold">{t.errorTitle}</p>
              <p className="text-xs opacity-90">
                {[wholesaleError, trendsError].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchMarketData()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t.retry}
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t.marketsCount}</p>
          <p className="mt-1 text-2xl font-bold text-foreground">{TELANGANA_MARKETS.length}</p>
        </div>
        <div className="rounded-2xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t.listingsCount}</p>
          <p className="mt-1 text-2xl font-bold text-primary">{filteredWholesale.length}</p>
        </div>
        <div className="rounded-2xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t.trendsCount}</p>
          <p className="mt-1 text-2xl font-bold text-foreground">{filteredTrends.length}</p>
        </div>
        <div className="rounded-2xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">{t.upDownSplit}</p>
          <p className="mt-1 text-2xl font-bold text-foreground">
            <span className="text-emerald-600 dark:text-emerald-400">{upCount}</span>
            <span className="mx-1.5 text-muted-foreground">/</span>
            <span className="text-rose-600 dark:text-rose-400">{downCount}</span>
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Filter className="h-3.5 w-3.5" />
            {t.categoryFilter}
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3 w-3" />
              {t.clearFilters}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {catLabels[category]}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground mr-1">
            <Store className="h-3.5 w-3.5" />
            {t.marketFilter}:
          </span>
          <button
            type="button"
            onClick={() => setSelectedMarket(null)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              selectedMarket === null
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted'
            }`}
          >
            {t.allMarkets}
          </button>
          {TELANGANA_MARKETS.map((market) => {
            const active = selectedMarket === market.name;
            return (
              <button
                key={market.name}
                type="button"
                onClick={() => handleToggleMarket(market.name)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                }`}
              >
                {market.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 1: Wholesale Markets Map & Listings */}
      <section className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <MapPin className="h-5 w-5 text-primary" />
            {t.mapSectionTitle}
          </h2>
          <p className="text-xs text-muted-foreground">{t.mapSectionDesc}</p>
        </div>

        <WholesaleLeafletMap
          selectedMarket={selectedMarket}
          onSelectMarket={handleToggleMarket}
          listingCounts={listingCountsByMarket}
          language={lang}
        />

        {loadingWholesale ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed bg-background p-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            {t.loadingWholesale}
          </div>
        ) : filteredWholesale.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed bg-background p-8 text-center">
            <Package className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t.emptyWholesale}</p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="mt-1 rounded-xl border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredWholesale.map((item) => (
              <article
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border bg-background p-4 transition-colors hover:border-primary/40"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-foreground">{item.item}</h3>
                      <p className="text-xs text-muted-foreground">
                        {item.market} · {item.unit}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border bg-card px-2.5 py-0.5 text-[11px] font-medium text-foreground">
                      {catLabels[item.category as CategoryFilter] ?? item.category}
                    </span>
                  </div>

                  {item.synthetic && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                      <Database className="h-3 w-3" />
                      {t.syntheticBadge}
                    </span>
                  )}

                  <div className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-3 text-xs">
                    <div>
                      <p className="text-muted-foreground">{t.bulkCost}</p>
                      <p className="mt-0.5 text-sm font-bold text-primary">
                        {formatPaiseINR(item.bulk_cost_paise)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t.margin}</p>
                      <p className="mt-0.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                        {formatBpsPercent(item.typical_margin_bps)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t.minQty}</p>
                      <p className="mt-0.5 font-semibold text-foreground">
                        {item.min_qty} {t.unitsLabel}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t.distance}</p>
                      <p className="mt-0.5 font-semibold text-foreground">
                        {item.distance_km} {t.kmUnit}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-1 border-t pt-2.5 text-[11px] text-muted-foreground">
                  <p className="leading-snug">
                    <span className="font-semibold text-foreground">{t.sourceLabel}:</span>{' '}
                    {item.source}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      <span className="font-medium">{t.dateLabel}:</span> {item.date}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="font-medium">{t.validUntilLabel}:</span>{' '}
                      {item.valid_until}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Market Trend Cards */}
      <section className="space-y-4 rounded-2xl border bg-card p-5">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <TrendingUp className="h-5 w-5 text-primary" />
            {t.trendsSectionTitle}
          </h2>
          <p className="text-xs text-muted-foreground">{t.trendsSectionDesc}</p>
        </div>

        {loadingTrends ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed bg-background p-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            {t.loadingTrends}
          </div>
        ) : filteredTrends.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed bg-background p-8 text-center">
            <TrendingUp className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t.emptyTrends}</p>
            {selectedCategory !== 'All' && (
              <button
                type="button"
                onClick={() => setSelectedCategory('All')}
                className="mt-1 rounded-xl border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredTrends.map((trend) => {
              const dir = getDirectionMeta(trend.direction, t);
              const DirIcon = dir.Icon;
              return (
                <article
                  key={trend.id}
                  className={`flex flex-col justify-between gap-3 rounded-2xl border bg-background p-4 ${dir.borderClass}`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-semibold text-foreground">{trend.item}</h3>
                        <p className="text-xs text-muted-foreground">
                          {catLabels[trend.category as CategoryFilter] ?? trend.category}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${dir.badgeClass}`}
                      >
                        <DirIcon className="h-3.5 w-3.5" />
                        {dir.label} ({formatBpsPercent(trend.change_bps, true)})
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {(trend.is_candidate ?? true) && (
                        <span className="inline-flex items-center rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800 dark:text-sky-200">
                          {t.candidateBadge}
                        </span>
                      )}
                      {trend.synthetic && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                          <Database className="h-3 w-3" />
                          {t.syntheticBadge}
                        </span>
                      )}
                    </div>

                    <div className="rounded-xl border bg-card p-3">
                      <p className="text-xs text-muted-foreground">{t.suggestedCost}</p>
                      <p className="mt-0.5 text-lg font-bold text-primary">
                        {formatPaiseINR(trend.suggested_cost_paise)}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 border-t pt-2.5 text-[11px] text-muted-foreground">
                    <p className="leading-snug">
                      <span className="font-semibold text-foreground">{t.sourceLabel}:</span>{' '}
                      {trend.source}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        <span className="font-medium">{t.dateLabel}:</span> {trend.date}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="font-medium">{t.validUntilLabel}:</span>{' '}
                        {trend.valid_until}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
