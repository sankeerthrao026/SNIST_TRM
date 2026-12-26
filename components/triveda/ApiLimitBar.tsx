'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { Activity, RefreshCw, WifiOff } from 'lucide-react';

export type ProviderKey = 'gemini' | 'nvidia' | 'elevenlabs' | 'sarvam';

export interface ProviderLimitInfo {
  used: number;
  limit: number;
  remaining: number;
  pct_remaining: number;
  estimated: boolean;
  configured: boolean;
}

export type ApiLimitsMap = Partial<Record<ProviderKey, ProviderLimitInfo>>;

const PROVIDERS: Array<{ key: ProviderKey; label: string }> = [
  { key: 'gemini', label: 'Gemini' },
  { key: 'nvidia', label: 'NVIDIA' },
  { key: 'elevenlabs', label: 'ElevenLabs' },
  { key: 'sarvam', label: 'Sarvam' },
];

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

function getBarColorClass(pct: number, configured: boolean): string {
  if (!configured) return 'bg-slate-400/50 dark:bg-slate-500/40';
  if (pct <= 15) return 'bg-rose-500';
  if (pct <= 35) return 'bg-amber-500';
  return 'bg-emerald-500';
}

export interface ApiLimitBarProps {
  className?: string;
}

export function ApiLimitBar({ className = '' }: ApiLimitBarProps) {
  const apiBase = useMemo(() => resolveApiBase(), []);
  const [limits, setLimits] = useState<ApiLimitsMap | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [offline, setOffline] = useState<boolean>(false);

  const fetchLimits = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getClientAuthHeaders();
      const res = await fetch(`${apiBase}/voice/limits`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        setOffline(true);
        setLimits(null);
        return;
      }
      const data = (await res.json()) as ApiLimitsMap;
      if (!data || typeof data !== 'object') {
        setOffline(true);
        setLimits(null);
        return;
      }
      setLimits(data);
      setOffline(false);
    } catch {
      setOffline(true);
      setLimits(null);
    } finally {
      setLoading(false);
    }
  }, [apiBase]);

  useEffect(() => {
    void fetchLimits();
  }, [fetchLimits]);

  return (
    <div
      className={`rounded-xl border border-border/70 bg-muted/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${className}`}
      aria-label="API provider usage limits"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">
          {offline ? (
            <WifiOff className="size-3 text-amber-600 dark:text-amber-400" />
          ) : (
            <Activity className="size-3 text-primary" />
          )}
          <span>API Limits</span>
        </span>

        {offline ? (
          <span className="text-[11px] font-medium text-muted-foreground">
            API limits unavailable offline
          </span>
        ) : loading && !limits ? (
          <span className="text-[11px] text-muted-foreground">Checking provider quotas...</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {PROVIDERS.map(({ key, label }) => {
              const info = limits?.[key];
              if (!info) return null;
              const limit = Number.isFinite(info.limit) && info.limit > 0 ? info.limit : 0;
              const remaining = Number.isFinite(info.remaining) ? Math.max(0, info.remaining) : 0;
              const pct = Number.isFinite(info.pct_remaining)
                ? Math.max(0, Math.min(100, info.pct_remaining))
                : limit > 0
                ? Math.max(0, Math.min(100, (remaining / limit) * 100))
                : 0;
              const isEstimated = Boolean(info.estimated);
              const isConfigured = Boolean(info.configured);

              return (
                <div
                  key={key}
                  title={
                    isConfigured
                      ? `${label}: ${remaining} / ${limit} remaining${isEstimated ? ' (estimated)' : ''}`
                      : `${label}: not configured (${remaining} / ${limit}${isEstimated ? ', estimated' : ''})`
                  }
                  className={`inline-flex items-center gap-2 rounded-lg border bg-background/90 px-2.5 py-1 text-[10px] ${
                    isConfigured ? 'border-border/80' : 'border-dashed border-border/70 opacity-75'
                  }`}
                >
                  <span className="font-semibold text-foreground">{label}</span>
                  <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden shrink-0">
                    <div
                      className={`h-full rounded-full transition-all ${getBarColorClass(pct, isConfigured)}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="font-medium tabular-nums text-foreground whitespace-nowrap">
                    {remaining}/{limit}
                  </span>
                  {isEstimated && (
                    <span className="rounded px-1 py-px text-[9px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 whitespace-nowrap">
                      estimated
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => void fetchLimits()}
        disabled={loading}
        title="Refresh API limits"
        className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-[10px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
      >
        <RefreshCw className={`size-3 ${loading ? 'animate-spin' : ''}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
    </div>
  );
}
