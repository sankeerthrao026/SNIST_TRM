'use client';

import { useEffect, useState } from 'react';
import { Monitor } from 'lucide-react';

/**
 * Returns true when running on a mobile viewport (< 768px) or with `?view=mobile`.
 * Safe for SSR (defaults to false on initial render and updates on the client).
 */
export function useIsMobileView(): boolean {
  const [isMobileView, setIsMobileView] = useState(false);

  useEffect(() => {
    const check = () => {
      const params = new URLSearchParams(window.location.search);
      const forcedMobile = params.get('view') === 'mobile';
      setIsMobileView(forcedMobile || window.innerWidth < 768);
    };

    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  return isMobileView;
}

/**
 * Returns true on real mobile viewports (< 768px), when `?view=mobile` is set,
 * or when rendered inside an iframe so nested view switches are never shown.
 */
export function useIsEmbeddedOrPhone(): boolean {
  const [hideToggle, setHideToggle] = useState(false);

  useEffect(() => {
    const check = () => {
      const params = new URLSearchParams(window.location.search);
      const forcedMobile = params.get('view') === 'mobile';
      let inIframe = false;
      try {
        inIframe = window.self !== window.top;
      } catch {
        inIframe = true;
      }
      setHideToggle(forcedMobile || inIframe || window.innerWidth < 768);
    };

    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  return hideToggle;
}

function getMobilePreviewSrc(): string {
  if (typeof window === 'undefined') return '/?view=mobile';
  const url = new URL(window.location.href);
  url.searchParams.set('view', 'mobile');
  return `${url.pathname}${url.search}${url.hash}`;
}

interface PhonePreviewFrameProps {
  language?: string;
  onBackToLaptop: () => void;
}

export function PhonePreviewFrame({ language = 'en', onBackToLaptop }: PhonePreviewFrameProps) {
  const [src] = useState<string>(getMobilePreviewSrc);
  const isTe = language === 'te';
  const isHi = language === 'hi';

  const laptopLabel = isTe ? 'ల్యాప్‌టాప్' : isHi ? 'लैपटॉप' : 'Laptop';
  const backLabel = isTe ? 'ల్యాప్‌టాప్‌కు తిరిగి వెళ్ళు' : isHi ? 'लैपटॉप पर वापस जाएं' : 'Back to Laptop';
  const phoneLabel = isTe ? 'ఫోన్' : isHi ? 'फ़ोन' : 'Phone';

  return (
    <div className="min-h-screen w-full bg-slate-950/95 flex flex-col items-center justify-start py-4 px-4 gap-3 overflow-auto">
      {/* Top Bar */}
      <div className="w-[390px] max-w-full flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 text-slate-100 shadow-lg">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <span className="inline-block size-2 rounded-full bg-emerald-400" />
          <span>{phoneLabel}</span>
          <span className="text-slate-500 font-normal">390 × 844</span>
        </div>
        <button
          type="button"
          onClick={onBackToLaptop}
          aria-label={backLabel}
          title={backLabel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 transition-colors cursor-pointer active:scale-95"
        >
          <Monitor className="size-3.5" />
          <span>{laptopLabel}</span>
        </button>
      </div>

      {/* Centered 390x844 Phone Frame */}
      <div className="rounded-[40px] border-[10px] border-slate-800 bg-black shadow-2xl overflow-hidden shrink-0">
        <div className="flex items-center justify-center bg-black py-1.5">
          <div className="h-4 w-24 rounded-full bg-slate-900" />
        </div>
        <iframe
          src={src}
          title="RuralCred Phone Preview"
          width={390}
          height={844}
          className="block w-[390px] h-[844px] max-h-[calc(100vh-120px)] border-0 bg-background"
        />
      </div>
    </div>
  );
}
