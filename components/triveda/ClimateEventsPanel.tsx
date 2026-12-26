'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronUp,
  CloudLightning,
  CloudOff,
  CloudRain,
  CloudSun,
  Flame,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Trophy,
  WifiOff,
} from 'lucide-react';

type SupportedLang = 'en' | 'te' | 'hi';

export interface ClimateForecast {
  status?: string;
  source?: string;
  fallback?: boolean;
  synthetic?: boolean;
  max_temp_c?: number | null;
  precip_mm?: number | null;
  heatwave?: boolean;
  heavy_rain?: boolean;
  date?: string;
  valid_until?: string;
  error?: string | null;
}

export interface ClimateEventItem {
  event: string;
  date: string;
  valid_until: string;
  category?: 'festival' | 'cricket' | string;
  affected_items?: string[];
  suggested_cost_paise?: number;
  elasticity_note?: string;
  synthetic?: boolean;
  fallback?: boolean;
  source?: string;
  days_until?: number;
}

export interface ClimateSignal {
  agent?: string;
  item: string;
  message: string;
  date: string;
  valid_until: string;
  source: string;
  synthetic?: boolean;
  fallback?: boolean;
  cost_paise?: number;
  confidence?: number;
  event_type?: string;
  alert_level?: string;
}

export interface ClimateApiResponse {
  signals?: ClimateSignal[];
  upcoming_events?: ClimateEventItem[];
  forecast?: ClimateForecast;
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

function formatPaiseToRupees(paise?: number | null): string {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) return '₹0';
  const rupees = Math.round(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: rupees % 1 === 0 ? 0 : 2,
  }).format(rupees);
}

function parseTempFromMessage(msg: string): number | null {
  const match = msg.match(/(-?\d+(?:\.\d+)?)\s*°\s*C/i);
  return match ? Number(match[1]) : null;
}

function parsePrecipFromMessage(msg: string): number | null {
  const match = msg.match(/(\d+(?:\.\d+)?)\s*mm/i);
  return match ? Number(match[1]) : null;
}

function normalizeLang(lang: string | undefined): SupportedLang {
  if (lang === 'te') return 'te';
  if (lang === 'hi') return 'hi';
  return 'en';
}

const LABELS: Record<
  SupportedLang,
  {
    title: string;
    subtitle: string;
    refresh: string;
    collapse: string;
    expand: string;
    loading: string;
    offlineTitle: string;
    offlineDesc: string;
    errorTitle: string;
    retry: string;
    emptyEvents: string;
    emptySignals: string;
    weatherCardTitle: string;
    hyderabad: string;
    maxTemp: string;
    precip: string;
    heatwaveAlert: string;
    heavyRainAlert: string;
    normalWeather: string;
    weatherUnavailable: string;
    liveOpenMeteo: string;
    offlineFallback: string;
    synthetic: string;
    fallback: string;
    source: string;
    date: string;
    validUntil: string;
    daysUntil: string;
    today: string;
    upcomingTitle: string;
    festival: string;
    cricket: string;
    suggestedCost: string;
    signalsTitle: string;
    confidence: string;
    safetyNote: string;
    na: string;
    affectedItems: string;
    alertLevel: string;
  }
> = {
  en: {
    title: 'Climate & Events Radar',
    subtitle: 'Hyderabad weather alerts, Telangana festivals, IPL windows & demand signals',
    refresh: 'Refresh',
    collapse: 'Hide',
    expand: 'Show',
    loading: 'Loading climate & event signals...',
    offlineTitle: 'Offline / Backend Unreachable',
    offlineDesc: 'Could not reach the climate radar API. Please check your connection or backend server.',
    errorTitle: 'Unable to load climate & event data',
    retry: 'Retry',
    emptyEvents: 'No upcoming festivals or cricket events in the next window.',
    emptySignals: 'No demand change signals emitted right now.',
    weatherCardTitle: 'Weather Forecast',
    hyderabad: 'Hyderabad',
    maxTemp: 'Max Temp',
    precip: 'Rain / Precip',
    heatwaveAlert: 'Heatwave Alert (≥ 40°C)',
    heavyRainAlert: 'Heavy Rain Alert (≥ 20 mm)',
    normalWeather: 'No extreme weather alert',
    weatherUnavailable: 'Live forecast unavailable — offline fallback active',
    liveOpenMeteo: 'open-meteo',
    offlineFallback: 'offline_fallback',
    synthetic: 'Synthetic',
    fallback: 'Fallback',
    source: 'Source',
    date: 'Date',
    validUntil: 'Valid until',
    daysUntil: 'days away',
    today: 'Active / Today',
    upcomingTitle: 'Upcoming Festivals & Cricket / IPL Events',
    festival: 'Festival',
    cricket: 'Cricket / IPL',
    suggestedCost: 'Suggested stock cost',
    signalsTitle: 'Suggested Demand Changes / Signals',
    confidence: 'Confidence',
    safetyNote: 'Suggestions pass through Finance Advisor & Cash-Safety Check before buying.',
    na: 'N/A',
    affectedItems: 'Items',
    alertLevel: 'Level',
  },
  te: {
    title: 'వాతావరణం & పండుగల రాడార్',
    subtitle: 'హైదరాబాద్ వాతావరణ హెచ్చరికలు, తెలంగాణ పండుగలు, IPL మరియు గిరాకీ సూచనలు',
    refresh: 'రిఫ్రెష్',
    collapse: 'దాచు',
    expand: 'చూపించు',
    loading: 'వాతావరణం & పండుగల సమాచారం లోడ్ అవుతోంది...',
    offlineTitle: 'ఆఫ్‌లైన్ / సర్వర్ అందుబాటులో లేదు',
    offlineDesc: 'క్లైమేట్ రాడార్ APIని చేరుకోలేకపోయాము. దయచేసి నెట్‌వర్క్ లేదా బ్యాకెండ్ సర్వర్‌ను తనిఖీ చేయండి.',
    errorTitle: 'వాతావరణం & పండుగల డేటా లోడ్ కాలేదు',
    retry: 'మళ్ళీ ప్రయత్నించండి',
    emptyEvents: 'రాబోయే వ్యవధిలో పండుగలు లేదా క్రికెట్ ఈవెంట్‌లు లేవు.',
    emptySignals: 'ప్రస్తుతం గిరాకీ మార్పు సూచనలు ఏవీ లేవు.',
    weatherCardTitle: 'వాతావరణ సూచన',
    hyderabad: 'హైదరాబాద్',
    maxTemp: 'గరిష్ట ఉష్ణోగ్రత',
    precip: 'వర్షపాతం',
    heatwaveAlert: 'వడగాల్పు హెచ్చరిక (≥ 40°C)',
    heavyRainAlert: 'భారీ వర్షం హెచ్చరిక (≥ 20 mm)',
    normalWeather: 'తీవ్ర వాతావరణ హెచ్చరిక లేదు',
    weatherUnavailable: 'ప్రత్యక్ష సూచన అందుబాటులో లేదు — ఆఫ్‌లైన్ ఫాల్‌బ్యాక్ అమలులో ఉంది',
    liveOpenMeteo: 'open-meteo',
    offlineFallback: 'offline_fallback',
    synthetic: 'సింథటిక్ (Synthetic)',
    fallback: 'ఫాల్‌బ్యాక్ (Fallback)',
    source: 'మూలం',
    date: 'తేదీ',
    validUntil: 'చెల్లుబాటు వరకు',
    daysUntil: 'రోజుల్లో',
    today: 'ఈరోజు / యాక్టివ్',
    upcomingTitle: 'రాబోయే పండుగలు & క్రికెట్ / IPL ఈవెంట్‌లు',
    festival: 'పండుగ',
    cricket: 'క్రికెట్ / IPL',
    suggestedCost: 'సూచించిన స్టాక్ ఖర్చు',
    signalsTitle: 'సూచించిన గిరాకీ మార్పులు / సిగ్నల్స్',
    confidence: 'విశ్వాసం',
    safetyNote: 'Suggestions pass through Finance Advisor & Cash-Safety Check before buying. (కొనుగోలుకు ముందు ఫైనాన్స్ అడ్వైజర్ & క్యాష్-సేఫ్టీ చెక్ తప్పనిసరి.)',
    na: 'అందుబాటులో లేదు',
    affectedItems: 'వస్తువులు',
    alertLevel: 'స్థాయి',
  },
  hi: {
    title: 'मौसम एवं त्योहार रडार',
    subtitle: 'हैदराबाद मौसम अलर्ट, तेलंगाना त्योहार, IPL विंडो और मांग संकेत',
    refresh: 'रिफ्रेश',
    collapse: 'छिपाएं',
    expand: 'दिखाएं',
    loading: 'मौसम और इवेंट संकेत लोड हो रहे हैं...',
    offlineTitle: 'ऑफ़लाइन / बैकएंड उपलब्ध नहीं',
    offlineDesc: 'क्लाइमेट रडार API से संपर्क नहीं हो सका। कृपया कनेक्शन या बैकएंड सर्वर जांचें।',
    errorTitle: 'मौसम और इवेंट डेटा लोड नहीं हो सका',
    retry: 'पुनः प्रयास करें',
    emptyEvents: 'आगामी अवधि में कोई त्योहार या क्रिकेट इवेंट नहीं है।',
    emptySignals: 'अभी कोई मांग परिवर्तन संकेत नहीं हैं।',
    weatherCardTitle: 'मौसम पूर्वानुमान',
    hyderabad: 'हैदराबाद',
    maxTemp: 'अधिकतम तापमान',
    precip: 'वर्षा / बारिश',
    heatwaveAlert: 'लू चेतावनी (≥ 40°C)',
    heavyRainAlert: 'भारी बारिश चेतावनी (≥ 20 mm)',
    normalWeather: 'कोई गंभीर मौसम चेतावनी नहीं',
    weatherUnavailable: 'लाइव पूर्वानुमान अनुपलब्ध — ऑफ़लाइन फ़ॉलबैक सक्रिय',
    liveOpenMeteo: 'open-meteo',
    offlineFallback: 'offline_fallback',
    synthetic: 'सिंथेटिक (Synthetic)',
    fallback: 'फ़ॉलबैक (Fallback)',
    source: 'स्रोत',
    date: 'तिथि',
    validUntil: 'वैध तक',
    daysUntil: 'दिन बाकी',
    today: 'सक्रिय / आज',
    upcomingTitle: 'आगामी त्योहार और क्रिकेट / IPL इवेंट',
    festival: 'त्योहार',
    cricket: 'क्रिकेट / IPL',
    suggestedCost: 'सुझाई गई स्टॉक लागत',
    signalsTitle: 'सुझाए गए मांग परिवर्तन / संकेत',
    confidence: 'विश्वसनीयता',
    safetyNote: 'Suggestions pass through Finance Advisor & Cash-Safety Check before buying. (खरीद से पहले फाइनेंस एडवाइजर और कैश-सेफ्टी जांच अनिवार्य है।)',
    na: 'उपलब्ध नहीं',
    affectedItems: 'वस्तुएं',
    alertLevel: 'स्तर',
  },
};

export interface ClimateEventsPanelProps {
  className?: string;
}

export function ClimateEventsPanel({ className = '' }: ClimateEventsPanelProps) {
  const { language } = useApp();
  const lang = normalizeLang(language);
  const t = LABELS[lang];
  const apiBase = useMemo(() => resolveApiBase(), []);

  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signals, setSignals] = useState<ClimateSignal[]>([]);
  const [events, setEvents] = useState<ClimateEventItem[]>([]);
  const [forecast, setForecast] = useState<ClimateForecast | null>(null);

  const fetchClimate = useCallback(async () => {
    setLoading(true);
    setError(null);
    setOffline(false);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOffline(true);
      setSignals([]);
      setEvents([]);
      setForecast(null);
      setLoading(false);
      return;
    }

    try {
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/triveda/climate`, {
        method: 'GET',
        headers,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        setError(text || `HTTP ${res.status}`);
        setSignals([]);
        setEvents([]);
        setForecast(null);
        return;
      }

      const data = (await res.json()) as ClimateApiResponse;
      setSignals(Array.isArray(data?.signals) ? data.signals : []);
      setEvents(Array.isArray(data?.upcoming_events) ? data.upcoming_events : []);
      setForecast(data?.forecast && typeof data.forecast === 'object' ? data.forecast : null);
    } catch {
      setOffline(true);
      setSignals([]);
      setEvents([]);
      setForecast(null);
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void fetchClimate();
  }, [fetchClimate]);

  // Derive weather summary from explicit forecast object OR emitted climate signals
  const weatherSummary = useMemo(() => {
    const fallbackSig = signals.find(
      (s) =>
        s.event_type === 'weather_fallback' ||
        s.source === 'offline_fallback' ||
        s.fallback === true
    );
    const heatSig = signals.find((s) => s.event_type === 'heatwave');
    const rainSig = signals.find((s) => s.event_type === 'heavy_rain');

    const isFallback =
      Boolean(forecast?.fallback) ||
      forecast?.source === 'offline_fallback' ||
      Boolean(fallbackSig);

    const isSynthetic =
      Boolean(forecast?.synthetic) || isFallback || Boolean(fallbackSig?.synthetic);

    const maxTempC =
      typeof forecast?.max_temp_c === 'number'
        ? forecast.max_temp_c
        : heatSig
        ? parseTempFromMessage(heatSig.message)
        : null;

    const precipMm =
      typeof forecast?.precip_mm === 'number'
        ? forecast.precip_mm
        : rainSig
        ? parsePrecipFromMessage(rainSig.message)
        : null;

    const heatwave =
      Boolean(forecast?.heatwave) ||
      Boolean(heatSig) ||
      (typeof maxTempC === 'number' && maxTempC >= 40);

    const heavyRain =
      Boolean(forecast?.heavy_rain) ||
      Boolean(rainSig) ||
      (typeof precipMm === 'number' && precipMm >= 20);

    const source =
      forecast?.source ||
      (isFallback ? 'offline_fallback' : heatSig?.source || rainSig?.source || 'open-meteo');

    const refSig = fallbackSig || heatSig || rainSig;
    const date = forecast?.date || refSig?.date || null;
    const validUntil = forecast?.valid_until || refSig?.valid_until || null;
    const detailMessage = forecast?.error || fallbackSig?.message || null;

    return {
      isFallback,
      isSynthetic,
      maxTempC,
      precipMm,
      heatwave,
      heavyRain,
      source,
      date,
      validUntil,
      detailMessage,
    };
  }, [forecast, signals]);

  const weatherBadgeCount =
    (weatherSummary.heatwave ? 1 : 0) +
    (weatherSummary.heavyRain ? 1 : 0) +
    (weatherSummary.isFallback ? 1 : 0);

  return (
    <section
      className={`rounded-2xl border bg-card shadow-xs overflow-hidden ${className}`}
      aria-label={t.title}
    >
      {/* Header Bar */}
      <div className="p-4 sm:px-5 sm:py-3.5 border-b bg-muted/20 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="grid size-9 place-items-center rounded-xl bg-sky-500/15 text-sky-700 dark:text-sky-400 shrink-0">
            <CloudSun className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold font-sora text-foreground">{t.title}</h3>
              {weatherSummary.isFallback && !loading && !offline && !error && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  <CloudOff className="size-2.5" />
                  {t.fallback}
                </span>
              )}
              {!loading && !offline && !error && events.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-800 dark:text-purple-300">
                  <Calendar className="size-2.5" />
                  {events.length}
                </span>
              )}
              {!loading && !offline && !error && weatherBadgeCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="size-2.5" />
                  {weatherBadgeCount}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground truncate">{t.subtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchClimate()}
            disabled={loading}
            className="h-8 text-xs font-semibold cursor-pointer gap-1.5"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t.refresh}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            className="h-8 text-xs font-semibold cursor-pointer gap-1"
            aria-expanded={expanded}
          >
            <span>{expanded ? t.collapse : t.expand}</span>
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </Button>
        </div>
      </div>

      {/* Collapsible Content */}
      {expanded && (
        <div className="p-4 sm:p-5 flex flex-col gap-4">
          {/* Loading State */}
          {loading && (
            <div className="flex items-center justify-center gap-2.5 py-6 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-primary" />
              <span>{t.loading}</span>
            </div>
          )}

          {/* Offline State */}
          {!loading && offline && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <WifiOff className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-foreground">{t.offlineTitle}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{t.offlineDesc}</p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchClimate()}
                className="h-8 text-xs cursor-pointer shrink-0 gap-1.5"
              >
                <RefreshCw className="size-3" />
                {t.retry}
              </Button>
            </div>
          )}

          {/* Error State */}
          {!loading && !offline && error && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="size-4 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-destructive">{t.errorTitle}</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5 break-all">{error}</p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchClimate()}
                className="h-8 text-xs cursor-pointer shrink-0 gap-1.5"
              >
                <RefreshCw className="size-3" />
                {t.retry}
              </Button>
            </div>
          )}

          {/* Loaded Content */}
          {!loading && !offline && !error && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* 1. Live / Fallback Weather Card */}
                <div
                  className={`lg:col-span-4 rounded-xl border p-4 flex flex-col gap-3 ${
                    weatherSummary.isFallback
                      ? 'border-amber-500/35 bg-amber-500/5'
                      : weatherSummary.heatwave || weatherSummary.heavyRain
                      ? 'border-rose-500/35 bg-rose-500/5'
                      : 'border-sky-500/25 bg-sky-500/5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {weatherSummary.isFallback ? (
                        <CloudOff className="size-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : weatherSummary.heavyRain ? (
                        <CloudRain className="size-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      ) : weatherSummary.heatwave ? (
                        <Flame className="size-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      ) : (
                        <CloudSun className="size-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      )}
                      <div>
                        <p className="text-xs font-bold text-foreground">
                          {t.weatherCardTitle} • {t.hyderabad}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {t.source}: <span className="font-mono font-semibold">{weatherSummary.source}</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-end gap-1">
                      {weatherSummary.isFallback && (
                        <span className="inline-flex items-center rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-200 border border-amber-500/30">
                          {t.fallback}
                        </span>
                      )}
                      {weatherSummary.isSynthetic && (
                        <span className="inline-flex items-center rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-800 dark:text-purple-300 border border-purple-500/30">
                          {t.synthetic}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Numeric Metrics */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg border bg-background/70 px-3 py-2">
                      <p className="text-[10px] text-muted-foreground">{t.maxTemp}</p>
                      <p className="text-base font-bold font-sora text-foreground mt-0.5">
                        {weatherSummary.maxTempC !== null ? `${weatherSummary.maxTempC.toFixed(1)}°C` : t.na}
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background/70 px-3 py-2">
                      <p className="text-[10px] text-muted-foreground">{t.precip}</p>
                      <p className="text-base font-bold font-sora text-foreground mt-0.5">
                        {weatherSummary.precipMm !== null ? `${weatherSummary.precipMm.toFixed(1)} mm` : t.na}
                      </p>
                    </div>
                  </div>

                  {/* Alert Pills */}
                  <div className="flex flex-wrap gap-1.5">
                    {weatherSummary.heatwave && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300 border border-rose-500/30">
                        <Flame className="size-3" />
                        {t.heatwaveAlert}
                      </span>
                    )}
                    {weatherSummary.heavyRain && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300 border border-blue-500/30">
                        <CloudRain className="size-3" />
                        {t.heavyRainAlert}
                      </span>
                    )}
                    {!weatherSummary.isFallback && !weatherSummary.heatwave && !weatherSummary.heavyRain && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300 border border-emerald-500/20">
                        <Sparkles className="size-3" />
                        {t.normalWeather}
                      </span>
                    )}
                  </div>

                  {weatherSummary.isFallback && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
                      {weatherSummary.detailMessage || t.weatherUnavailable}
                    </p>
                  )}

                  {(weatherSummary.date || weatherSummary.validUntil) && (
                    <div className="pt-2 border-t border-border/60 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground font-mono">
                      {weatherSummary.date && (
                        <span>
                          {t.date}: {weatherSummary.date}
                        </span>
                      )}
                      {weatherSummary.validUntil && (
                        <span>
                          {t.validUntil}: {weatherSummary.validUntil}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* 2. Upcoming Festivals & Cricket / IPL Events */}
                <div className="lg:col-span-8 rounded-xl border bg-background/50 p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                      <Calendar className="size-3.5 text-primary" />
                      {t.upcomingTitle}
                    </h4>
                    <span className="text-[10px] text-muted-foreground font-medium">
                      {events.length}
                    </span>
                  </div>

                  {events.length === 0 ? (
                    <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                      {t.emptyEvents}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[260px] overflow-y-auto pr-1">
                      {events.map((ev, idx) => {
                        const isCricket = ev.category === 'cricket';
                        const isSynthetic = ev.synthetic !== false;
                        return (
                          <div
                            key={`${ev.event}-${ev.date}-${idx}`}
                            className="rounded-xl border bg-card p-3 flex flex-col gap-2 shadow-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <div
                                  className={`grid size-6 place-items-center rounded-lg shrink-0 mt-0.5 ${
                                    isCricket
                                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                                  }`}
                                >
                                  {isCricket ? (
                                    <Trophy className="size-3.5" />
                                  ) : (
                                    <Sparkles className="size-3.5" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-foreground leading-tight">
                                    {ev.event}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground mt-0.5">
                                    {isCricket ? t.cricket : t.festival}
                                    {typeof ev.days_until === 'number' && (
                                      <>
                                        {' · '}
                                        <span className="font-semibold text-foreground">
                                          {ev.days_until === 0
                                            ? t.today
                                            : `${ev.days_until} ${t.daysUntil}`}
                                        </span>
                                      </>
                                    )}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap justify-end gap-1 shrink-0">
                                {isSynthetic && (
                                  <span className="inline-flex items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:text-amber-300 border border-amber-500/30">
                                    {t.synthetic}
                                  </span>
                                )}
                                {ev.fallback && (
                                  <span className="inline-flex items-center rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[9px] font-bold text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                    {t.fallback}
                                  </span>
                                )}
                              </div>
                            </div>

                            {ev.elasticity_note && (
                              <p className="text-[11px] text-muted-foreground leading-snug">
                                {ev.elasticity_note}
                              </p>
                            )}

                            {Array.isArray(ev.affected_items) && ev.affected_items.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {ev.affected_items.map((item) => (
                                  <span
                                    key={item}
                                    className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] font-medium text-foreground border border-border/60"
                                  >
                                    {item}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                {t.suggestedCost}: {formatPaiseToRupees(ev.suggested_cost_paise)}
                              </span>
                              <span className="text-muted-foreground font-mono">
                                {ev.source || 'telangana_event_calendar'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground font-mono">
                              <span>
                                {t.date}: {ev.date}
                              </span>
                              <span>
                                {t.validUntil}: {ev.valid_until}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 3. Suggested Demand Changes / Signals */}
              <div className="rounded-xl border bg-background/50 p-4 flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <TrendingUp className="size-3.5 text-primary" />
                    {t.signalsTitle}
                  </h4>
                  <span className="text-[10px] text-muted-foreground font-medium">
                    {signals.length}
                  </span>
                </div>

                {signals.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                    {t.emptySignals}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {signals.map((sig, idx) => {
                      const isFallback = sig.fallback === true || sig.source === 'offline_fallback';
                      const isSynthetic = sig.synthetic === true || isFallback;
                      const confPct =
                        typeof sig.confidence === 'number'
                          ? `${Math.round(sig.confidence * 100)}%`
                          : t.na;

                      return (
                        <div
                          key={`${sig.source}-${sig.date}-${sig.item}-${idx}`}
                          className={`rounded-xl border p-3 flex flex-col gap-2 ${
                            isFallback
                              ? 'border-amber-500/30 bg-amber-500/5'
                              : sig.alert_level === 'HIGH'
                              ? 'border-rose-500/30 bg-rose-500/5'
                              : 'bg-card'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <CloudLightning className="size-3.5 text-primary shrink-0" />
                              <p className="text-xs font-bold text-foreground truncate">
                                {sig.item}
                              </p>
                            </div>
                            <div className="flex flex-wrap justify-end gap-1 shrink-0">
                              {isFallback && (
                                <span className="inline-flex items-center rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-900 dark:text-amber-200 border border-amber-500/30">
                                  {t.fallback}
                                </span>
                              )}
                              {isSynthetic && (
                                <span className="inline-flex items-center rounded-full bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold text-purple-800 dark:text-purple-300 border border-purple-500/30">
                                  {t.synthetic}
                                </span>
                              )}
                              {sig.alert_level && (
                                <span className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-bold text-foreground border border-border/70">
                                  {sig.alert_level}
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="text-[11px] text-muted-foreground leading-snug">
                            {sig.message}
                          </p>

                          <div className="pt-1.5 border-t border-border/60 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {formatPaiseToRupees(sig.cost_paise)}
                            </span>
                            <span className="text-muted-foreground">
                              {t.confidence}: <span className="font-semibold text-foreground">{confPct}</span>
                            </span>
                            <span className="text-muted-foreground font-mono">
                              {t.source}: {sig.source}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground font-mono">
                            <span>
                              {t.date}: {sig.date}
                            </span>
                            <span>
                              {t.validUntil}: {sig.valid_until}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Mandatory Finance Advisor & Cash-Safety Reminder */}
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 flex items-start gap-2">
                  <ShieldCheck className="size-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200 leading-snug">
                    {t.safetyNote}
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
