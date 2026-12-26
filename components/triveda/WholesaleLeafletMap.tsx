'use client';

import React, { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type { CircleMarker, Map as LeafletMap, TileLayer } from 'leaflet';
import { MapPin, RefreshCw, WifiOff } from 'lucide-react';

export type TrivedaLang = 'en' | 'te' | 'hi';

export interface TelanganaMarketLocation {
  name: string;
  lat: number;
  lng: number;
  specialty: Record<TrivedaLang, string>;
}

export const HYDERABAD_CENTER: [number, number] = [17.385, 78.4867];
export const HYDERABAD_ZOOM = 11;

export const TELANGANA_MARKETS: TelanganaMarketLocation[] = [
  {
    name: 'Begum Bazar',
    lat: 17.3753,
    lng: 78.4694,
    specialty: {
      en: 'FMCG, grains, beverages & cooking oil',
      te: 'FMCG, ధాన్యాలు, పానీయాలు & వంట నూనె',
      hi: 'FMCG, अनाज, पेय पदार्थ और खाना पकाने का तेल',
    },
  },
  {
    name: 'Kukatpally Rythu Bazar',
    lat: 17.4849,
    lng: 78.4138,
    specialty: {
      en: 'Fresh produce (tomato, onion, potato)',
      te: 'తాజా కూరగాయలు (టమాటా, ఉల్లి, బంగాళాదుంప)',
      hi: 'ताज़ी सब्ज़ियाँ (टमाटर, प्याज़, आलू)',
    },
  },
  {
    name: 'Bowenpally',
    lat: 17.4685,
    lng: 78.4744,
    specialty: {
      en: 'Wholesale produce & grains mandi',
      te: 'హోల్‌సేల్ కూరగాయలు & ధాన్యాల మార్కెట్',
      hi: 'थोक सब्ज़ी और अनाज मंडी',
    },
  },
  {
    name: 'Gaddiannaram',
    lat: 17.3679,
    lng: 78.5247,
    specialty: {
      en: 'Produce, dairy, beverages & oil',
      te: 'కూరగాయలు, డెయిరీ, పానీయాలు & నూనె',
      hi: 'सब्ज़ियाँ, डेयरी, पेय और तेल',
    },
  },
];

const MAP_COPY: Record<
  TrivedaLang,
  {
    offlineTitle: string;
    offlineDesc: string;
    retryMap: string;
    selected: string;
    clickToFilter: string;
    listingsLabel: string;
    viewListings: string;
    coordsLabel: string;
    osmAttr: string;
  }
> = {
  en: {
    offlineTitle: 'Map tiles unavailable offline',
    offlineDesc:
      'Showing interactive Telangana market pins instead. Tap any market to filter wholesale listings.',
    retryMap: 'Retry map tiles',
    selected: 'Selected',
    clickToFilter: 'Click a market pin to filter listings',
    listingsLabel: 'listings',
    viewListings: 'Filter listings',
    coordsLabel: 'Coords',
    osmAttr: 'OpenStreetMap contributors',
  },
  te: {
    offlineTitle: 'ఆఫ్‌లైన్ వల్ల మ్యాప్ టైల్స్ అందుబాటులో లేవు',
    offlineDesc:
      'దీనికి బదులుగా ఇంటరాక్టివ్ తెలంగాణ మార్కెట్ పిన్‌లను చూపుతున్నాము. లిస్టింగ్‌లను ఫిల్టర్ చేయడానికి ఏదైనా మార్కెట్‌పై నొక్కండి.',
    retryMap: 'మ్యాప్ మళ్లీ ప్రయత్నించండి',
    selected: 'ఎంచుకున్నది',
    clickToFilter: 'లిస్టింగ్‌లను ఫిల్టర్ చేయడానికి మార్కెట్ పిన్‌పై క్లిక్ చేయండి',
    listingsLabel: 'లిస్టింగ్‌లు',
    viewListings: 'లిస్టింగ్‌లను ఫిల్టర్ చేయండి',
    coordsLabel: 'కోఆర్డినేట్లు',
    osmAttr: 'OpenStreetMap contributors',
  },
  hi: {
    offlineTitle: 'ऑफ़लाइन होने के कारण मैप टाइल्स उपलब्ध नहीं हैं',
    offlineDesc:
      'इसके बजाय इंटरैक्टिव तेलंगाना मार्केट पिन दिखाए जा रहे हैं। थोक सूचियाँ फ़िल्टर करने के लिए किसी भी मार्केट पर टैप करें।',
    retryMap: 'मैप फिर से लोड करें',
    selected: 'चयनित',
    clickToFilter: 'सूचियाँ फ़िल्टर करने के लिए मार्केट पिन पर क्लिक करें',
    listingsLabel: 'सूचियाँ',
    viewListings: 'सूचियाँ फ़िल्टर करें',
    coordsLabel: 'निर्देशांक',
    osmAttr: 'OpenStreetMap contributors',
  },
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface WholesaleLeafletMapProps {
  selectedMarket?: string | null;
  onSelectMarket: (marketName: string) => void;
  listingCounts?: Record<string, number>;
  language?: TrivedaLang;
  className?: string;
}

export function WholesaleLeafletMap({
  selectedMarket = null,
  onSelectMarket,
  listingCounts = {},
  language = 'en',
  className = '',
}: WholesaleLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const tileLayerRef = useRef<TileLayer | null>(null);
  const markersRef = useRef<Map<string, CircleMarker>>(new Map());
  const onSelectRef = useRef(onSelectMarket);
  const tileErrorCountRef = useRef(0);

  const [tilesFailed, setTilesFailed] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const t = MAP_COPY[language] ?? MAP_COPY.en;

  useEffect(() => {
    onSelectRef.current = onSelectMarket;
  }, [onSelectMarket]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNetwork = () => {
      const offline = !window.navigator.onLine;
      setIsOffline(offline);
      if (offline) {
        setTilesFailed(true);
      } else {
        setTilesFailed(false);
        tileErrorCountRef.current = 0;
        setReloadTick((prev) => prev + 1);
      }
    };
    setIsOffline(!window.navigator.onLine);
    if (!window.navigator.onLine) {
      setTilesFailed(true);
    }
    window.addEventListener('online', syncNetwork);
    window.addEventListener('offline', syncNetwork);
    return () => {
      window.removeEventListener('online', syncNetwork);
      window.removeEventListener('offline', syncNetwork);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    tileErrorCountRef.current = 0;

    async function initMap() {
      const L = await import('leaflet');
      if (cancelled || !containerRef.current) return;

      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markersRef.current.clear();
        tileLayerRef.current = null;
      }

      const map = L.map(containerRef.current, {
        center: HYDERABAD_CENTER,
        zoom: HYDERABAD_ZOOM,
        scrollWheelZoom: false,
        zoomControl: true,
      });

      const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: `&copy; ${escapeHtml(t.osmAttr)}`,
        maxZoom: 18,
      });

      tileLayer.on('tileerror', () => {
        tileErrorCountRef.current += 1;
        if (tileErrorCountRef.current >= 2 || !window.navigator.onLine) {
          if (!cancelled) setTilesFailed(true);
        }
      });

      tileLayer.on('tileload', () => {
        if (!cancelled && tileErrorCountRef.current < 2) {
          setTilesFailed(false);
        }
      });

      tileLayer.addTo(map);
      tileLayerRef.current = tileLayer;

      const markerMap = new Map<string, CircleMarker>();

      for (const market of TELANGANA_MARKETS) {
        const isSelected = selectedMarket === market.name;
        const count = listingCounts[market.name] ?? 0;

        const marker = L.circleMarker([market.lat, market.lng], {
          radius: isSelected ? 12 : 9,
          fillColor: isSelected ? '#0f766e' : '#2563eb',
          color: '#ffffff',
          weight: isSelected ? 3 : 2,
          opacity: 1,
          fillOpacity: isSelected ? 0.95 : 0.85,
        }).addTo(map);

        const popupHtml = `
          <div style="min-width:165px;font-family:system-ui,-apple-system,sans-serif;">
            <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:2px;">
              ${escapeHtml(market.name)}
            </div>
            <div style="font-size:11px;color:#475569;margin-bottom:4px;">
              ${escapeHtml(market.specialty[language] ?? market.specialty.en)}
            </div>
            <div style="font-size:11px;font-weight:600;color:#0f766e;">
              ${count} ${escapeHtml(t.listingsLabel)} &middot; ${market.lat.toFixed(4)}, ${market.lng.toFixed(4)}
            </div>
          </div>
        `;

        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          onSelectRef.current(market.name);
        });

        markerMap.set(market.name, marker);
      }

      mapRef.current = map;
      markersRef.current = markerMap;
      setMapReady(true);

      window.setTimeout(() => {
        if (!cancelled && mapRef.current) {
          mapRef.current.invalidateSize();
        }
      }, 150);
    }

    void initMap();

    return () => {
      cancelled = true;
      setMapReady(false);
      markersRef.current.clear();
      tileLayerRef.current = null;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  // Update marker styles & popup contents when selection, counts, or language change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    for (const market of TELANGANA_MARKETS) {
      const marker = markersRef.current.get(market.name);
      if (!marker) continue;

      const isSelected = selectedMarket === market.name;
      const count = listingCounts[market.name] ?? 0;

      marker.setStyle({
        radius: isSelected ? 12 : 9,
        fillColor: isSelected ? '#0f766e' : '#2563eb',
        color: '#ffffff',
        weight: isSelected ? 3 : 2,
        opacity: 1,
        fillOpacity: isSelected ? 0.95 : 0.85,
      });

      const popupHtml = `
        <div style="min-width:165px;font-family:system-ui,-apple-system,sans-serif;">
          <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:2px;">
            ${escapeHtml(market.name)}
          </div>
          <div style="font-size:11px;color:#475569;margin-bottom:4px;">
            ${escapeHtml(market.specialty[language] ?? market.specialty.en)}
          </div>
          <div style="font-size:11px;font-weight:600;color:#0f766e;">
            ${count} ${escapeHtml(t.listingsLabel)} &middot; ${market.lat.toFixed(4)}, ${market.lng.toFixed(4)}
          </div>
        </div>
      `;

      marker.setPopupContent(popupHtml);
      if (isSelected) {
        marker.bringToFront();
        marker.openPopup();
        map.panTo([market.lat, market.lng], { animate: true });
      }
    }
  }, [selectedMarket, listingCounts, language, mapReady, t.listingsLabel]);

  const showFallbackOverlay = isOffline || tilesFailed;

  const handleRetryTiles = () => {
    tileErrorCountRef.current = 0;
    setTilesFailed(false);
    setReloadTick((prev) => prev + 1);
  };

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      <div className="relative overflow-hidden rounded-2xl border bg-card">
        <div
          ref={containerRef}
          className="h-[320px] w-full sm:h-[380px] z-0"
          aria-label="Telangana wholesale markets map"
        />

        {showFallbackOverlay && (
          <div className="absolute inset-0 z-10 flex flex-col justify-between bg-card/95 p-4 backdrop-blur-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <WifiOff className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-foreground">{t.offlineTitle}</p>
                  <p className="text-xs text-muted-foreground">{t.offlineDesc}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRetryTiles}
                className="inline-flex items-center gap-1.5 rounded-xl border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t.retryMap}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {TELANGANA_MARKETS.map((market) => {
                const isSelected = selectedMarket === market.name;
                const count = listingCounts[market.name] ?? 0;
                return (
                  <button
                    key={market.name}
                    type="button"
                    onClick={() => onSelectMarket(market.name)}
                    className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-primary bg-primary/10'
                        : 'border-border bg-background hover:bg-muted/60'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <MapPin className={`h-4 w-4 ${isSelected ? 'text-primary' : 'text-blue-600'}`} />
                        {market.name}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {count} {t.listingsLabel}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {market.specialty[language] ?? market.specialty.en}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {t.coordsLabel}: {market.lat.toFixed(4)}, {market.lng.toFixed(4)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Compact interactive market pin bar below the map */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground mr-1">{t.clickToFilter}:</span>
        {TELANGANA_MARKETS.map((market) => {
          const isSelected = selectedMarket === market.name;
          const count = listingCounts[market.name] ?? 0;
          return (
            <button
              key={market.name}
              type="button"
              onClick={() => onSelectMarket(market.name)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                isSelected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>{market.name}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                  isSelected
                    ? 'bg-primary-foreground/20 text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
