'use client';

import { useState, useEffect, useRef } from 'react';
import {
  Bell,
  BookOpen,
  BriefcaseBusiness,
  Calculator,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileBarChart,
  FileText,
  Home,
  Menu,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  WalletCards,
  X,
  LogOut,
  RefreshCw,
  Award,
  MapPin,
  Store,
  Warehouse,
  Sun,
  Moon,
  Wifi,
  WifiOff,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CustomCursor } from '@/components/ui/custom-cursor';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { AppProvider, useApp } from '@/context/AppContext';
import { AuthScreen } from './auth/AuthScreen';
import { ConsentScreen } from './auth/ConsentScreen';
import { getUserConsent } from '@/lib/consent';
import { OverviewScreen } from './screens/OverviewScreen';
import { BusinessProfileScreen } from './screens/BusinessProfileScreen';
import { FinanceAdvisorScreen } from './screens/FinanceAdvisorScreen';
import { DigitalLogbookScreen } from './screens/DigitalLogbookScreen';
import { CashFlowScreen } from './screens/CashFlowScreen';
import { BusinessAdvisorScreen } from './screens/BusinessAdvisorScreen';
import { RiskAlertsScreen } from './screens/RiskAlertsScreen';
import { BusinessPlanScreen } from './screens/BusinessPlanScreen';
import { SchemeMatchingScreen } from './screens/SchemeMatchingScreen';
import { FinancialAnalyticsScreen } from './screens/FinancialAnalyticsScreen';
import { CreditScoreScreen } from './screens/CreditScoreScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { OnboardingScreen } from './onboarding/OnboardingScreen';
import { MarketAndMapScreen } from '@/components/screens/MarketAndMapScreen';
import { GodownAndQualityScreen } from '@/components/screens/GodownAndQualityScreen';
import { MoneyTrailScreen } from '@/components/screens/MoneyTrailScreen';
import {
  PhonePreviewFrame,
  useIsEmbeddedOrPhone,
  useIsMobileView,
} from './mobile/PhonePreviewFrame';

interface NavItem {
  id: string;
  name: string;
  nameTe: string;
  nameHi: string;
  icon: React.ComponentType<{ className?: string }>;
  isRisk?: boolean;
}

// Primary 5 items (4 direct + "More")
const primaryNavItems: NavItem[] = [
  { id: 'Overview', name: 'Home', nameTe: 'హోమ్', nameHi: 'होम', icon: Home },
  { id: 'money-trail', name: 'My Money', nameTe: 'నా డబ్బు', nameHi: 'मेरा पैसा', icon: WalletCards },
  { id: 'Finance Advisor', name: 'Ask Advisor', nameTe: 'సలహాదారు', nameHi: 'सलाहकार', icon: MessageSquare },
  { id: 'market', name: 'My Business', nameTe: 'నా వ్యాపారం', nameHi: 'मेरा व्यापार', icon: Store },
];

// ALL remaining existing screens kept reachable under "More" — zero features removed
const moreNavItems: NavItem[] = [
  { id: 'Business Advisor', name: 'Business Advisor', nameTe: 'వ్యాపార సలహాదారు', nameHi: 'व्यापार सलाहकार', icon: Sparkles },
  { id: 'Digital Logbook', name: 'Digital Logbook', nameTe: 'డిజిటల్ లాగ్‌బుక్', nameHi: 'डिजिटल लॉगबुक', icon: BookOpen },
  { id: 'Cash Flow', name: 'Cash Flow', nameTe: 'నగదు ప్రవాహం', nameHi: 'नकदी प्रवाह', icon: TrendingUp },
  { id: 'Financial Analytics', name: 'Financial Analytics', nameTe: 'ఆర్థిక విశ్లేషణ', nameHi: 'वित्तीय विश्लेषण', icon: FileBarChart },
  { id: 'Credit Score', name: 'Readiness Score', nameTe: 'ఆర్థిక ఆరోగ్య స్కోరు', nameHi: 'तैयारी स्कोर', icon: ShieldCheck },
  { id: 'Scheme Matching', name: 'Schemes', nameTe: 'ప్రభుత్వ పథకాలు', nameHi: 'सरकारी योजनाएं', icon: Award },
  { id: 'Risk Alerts', name: 'Risk Alerts', nameTe: 'రిస్క్ హెచ్చరికలు', nameHi: 'जोखिम अलर्ट', icon: ShieldAlert, isRisk: true },
  { id: 'godown', name: 'Godown & Quality', nameTe: 'గోడౌన్ & నాణ్యత', nameHi: 'गोदाम और गुणवत्ता', icon: Warehouse },
  { id: 'Business Plan', name: 'Business Plan', nameTe: 'వ్యాపార ప్రణాళిక', nameHi: 'व्यवसाय योजना', icon: FileText },
  { id: 'Business Profile', name: 'Business Profile', nameTe: 'వ్యాపార ప్రొఫైల్', nameHi: 'व्यवसाय प्रोफ़ाइल', icon: BriefcaseBusiness },
  { id: 'Settings', name: 'Settings', nameTe: 'సెట్టింగ్‌లు', nameHi: 'सेटिंग्स', icon: Settings },
];

const allNavItems: NavItem[] = [...primaryNavItems, ...moreNavItems];

function getNavLabel(item: NavItem, language: string): string {
  if (language === 'te') return item.nameTe;
  if (language === 'hi') return item.nameHi;
  return item.name;
}

function getMoreLabel(language: string): string {
  if (language === 'te') return 'మరిన్ని';
  if (language === 'hi') return 'और देखें';
  return 'More';
}

function Brand({ compactOnMobile = false }: { compactOnMobile?: boolean }) {
  return (
    <div className="flex flex-col group cursor-pointer min-w-0">
      <p
        className={`text-xl font-bold leading-none tracking-tight font-sora text-slate-900 dark:text-white ${
          compactOnMobile ? 'max-md:text-[15px] max-md:truncate' : ''
        }`}
      >
        RuralCred
      </p>
      <p
        className={`mt-1 text-[10px] uppercase font-semibold tracking-[0.18em] text-slate-500 dark:text-slate-400 ${
          compactOnMobile ? 'max-md:hidden' : ''
        }`}
      >
        Advisor
      </p>
    </div>
  );
}

function Sidebar({
  active,
  setActive,
  open,
  setOpen,
}: {
  active: string;
  setActive: (value: string) => void;
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const { profile, language, detectedRisks } = useApp();
  const { user, signOut, exitDemo, isDemo } = useAuth();
  const isTe = language === 'te';
  const isHi = language === 'hi';

  const isMoreItemActive = moreNavItems.some((item) => item.id === active);
  const [moreExpanded, setMoreExpanded] = useState<boolean>(isMoreItemActive);

  useEffect(() => {
    if (isMoreItemActive) {
      setMoreExpanded(true);
    }
  }, [isMoreItemActive]);

  const initials = (profile?.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur'))
    .split(' ')
    .filter(Boolean)
    .map((w: string) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'E';

  return (
    <>
      {open && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-foreground/20 backdrop-blur-xs lg:hidden transition-opacity duration-200"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[272px] h-screen flex-col border-r border-slate-200 bg-white text-slate-900 dark:border-white/10 dark:bg-[#12141C] dark:text-slate-100 px-4 py-5 transition-transform duration-300 ease-out lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-2">
          <Brand />
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden text-slate-700 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-white/10"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <X className="size-5" />
          </Button>
        </div>

        {/* Clean 5-item primary navigation */}
        <div className="mt-6 flex flex-1 flex-col gap-2 overflow-y-auto pr-1">
          <div className="flex flex-col gap-1.5">
            {primaryNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActive(item.id);
                    setOpen(false);
                  }}
                  className={`group relative flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left text-sm font-semibold transition-all duration-150 cursor-pointer min-h-12 ${
                    isActive
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-white/5 dark:hover:text-white'
                  }`}
                >
                  <Icon
                    className={`size-5 shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                      isActive ? 'text-primary-foreground' : 'text-slate-500 group-hover:text-slate-900 dark:text-slate-400 dark:group-hover:text-white'
                    }`}
                  />
                  <span className="flex-1 truncate">{getNavLabel(item, language)}</span>
                </button>
              );
            })}

            {/* 5th main item: expandable More section with ALL other tools */}
            <button
              type="button"
              onClick={() => setMoreExpanded((prev) => !prev)}
              aria-expanded={moreExpanded}
              className={`group relative flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left text-sm font-semibold transition-all duration-150 cursor-pointer min-h-12 ${
                isMoreItemActive && !moreExpanded
                  ? 'bg-primary/15 text-primary'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-200 dark:hover:bg-white/5 dark:hover:text-white'
              }`}
            >
              <MoreHorizontal className="size-5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span className="flex-1 truncate">{getMoreLabel(language)}</span>
              {detectedRisks.length > 0 && !moreExpanded && (
                <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {detectedRisks.length}
                </span>
              )}
              {moreExpanded ? (
                <ChevronUp className="size-4 shrink-0 text-slate-400" />
              ) : (
                <ChevronDown className="size-4 shrink-0 text-slate-400" />
              )}
            </button>
          </div>

          {moreExpanded && (
            <div className="mt-1 ml-2 flex flex-col gap-0.5 border-l border-slate-200 dark:border-white/10 pl-2">
              {moreNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;

                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActive(item.id);
                      setOpen(false);
                    }}
                    className={`group relative flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-all duration-150 cursor-pointer ${
                      isActive
                        ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon
                      className={`size-4 shrink-0 ${
                        isActive ? 'text-primary-foreground' : 'text-slate-500 group-hover:text-slate-900 dark:text-slate-400 dark:group-hover:text-slate-100'
                      }`}
                    />
                    <span className="flex-1 truncate">{getNavLabel(item, language)}</span>
                    {item.isRisk && detectedRisks.length > 0 && (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[10px] font-bold text-white shadow-2xs">
                        {detectedRisks.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* User Card & Sign Out at Bottom */}
        <div className="border-t border-slate-200 dark:border-white/10 pt-4 flex flex-col gap-2">
          <button
            onClick={() => {
              setActive('Business Profile');
              setOpen(false);
            }}
            className="flex w-full items-center gap-3 rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 text-left transition-all duration-150 hover:bg-slate-100 hover:border-slate-300 dark:bg-white/5 dark:border-white/10 dark:hover:bg-white/10 cursor-pointer group"
          >
            <div className="grid size-8 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground shadow-2xs">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {profile?.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur')}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {profile?.businessName || (isDemo ? 'Sharma Dairy Farm' : isTe ? 'నా వ్యాపారం' : isHi ? 'मेरा व्यापार' : 'My Business')}
              </p>
            </div>
            <ChevronRight className="size-4 text-slate-400 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-slate-600 dark:text-slate-500 dark:group-hover:text-slate-300" />
          </button>

          {isDemo ? (
            <button
              type="button"
              onClick={() => exitDemo()}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 transition-all duration-150 cursor-pointer active:scale-[0.98]"
            >
              <LogOut className="size-3.5" />
              <span>{isTe ? 'డెమో ముగించు' : isHi ? 'डेमो बंद करें' : 'Exit Demo'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => signOut()}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-500/10 transition-all duration-150 cursor-pointer active:scale-[0.98]"
            >
              <LogOut className="size-3.5" />
              <span>{isTe ? 'లాగ్ అవుట్' : isHi ? 'लॉग आउट' : 'Sign Out'}</span>
            </button>
          )}
        </div>
      </aside>
    </>
  );
}

function MobileBottomNav({
  active,
  setActive,
  moreOpen,
  setMoreOpen,
}: {
  active: string;
  setActive: (value: string) => void;
  moreOpen: boolean;
  setMoreOpen: (value: boolean) => void;
}) {
  const { language, detectedRisks } = useApp();
  const isMoreItemActive = moreNavItems.some((item) => item.id === active);

  return (
    <>
      {/* More Bottom Sheet for Mobile */}
      {moreOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex flex-col justify-end">
          <button
            type="button"
            aria-label="Close more menu"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-foreground/30 backdrop-blur-xs"
          />
          <div className="relative z-10 max-h-[75vh] overflow-y-auto rounded-t-3xl border-t bg-card p-5 pb-24 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] shadow-xl">
            <div className="flex items-center justify-between mb-4 pb-3 border-b">
              <h2 className="text-base font-bold font-sora text-foreground">
                {getMoreLabel(language)}
              </h2>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close"
                className="grid size-9 max-md:min-h-[44px] max-md:min-w-[44px] place-items-center rounded-full bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 max-md:grid-cols-1 gap-2.5">
              {moreNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActive(item.id);
                      setMoreOpen(false);
                    }}
                    className={`relative flex items-center gap-2.5 rounded-2xl border p-3.5 text-left text-xs font-semibold min-h-12 max-md:min-h-[52px] max-md:px-4 max-md:py-3 max-md:text-sm max-md:gap-3 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                        : 'bg-background text-foreground border-border/80 hover:bg-muted'
                    }`}
                  >
                    <Icon
                      className={`size-4 max-md:size-5 shrink-0 ${
                        isActive ? 'text-primary-foreground' : 'text-primary'
                      }`}
                    />
                    <span className="truncate max-md:whitespace-normal max-md:leading-snug flex-1 min-w-0">
                      {getNavLabel(item, language)}
                    </span>
                    {item.isRisk && detectedRisks.length > 0 && (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0">
                        {detectedRisks.length}
                      </span>
                    )}
                    <ChevronRight
                      className={`hidden max-md:block size-4 shrink-0 ${
                        isActive ? 'text-primary-foreground/80' : 'text-muted-foreground/60'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Fixed Phone-First Bottom Navigation Bar */}
      <nav
        aria-label="Main navigation"
        className="fixed bottom-0 inset-x-0 z-50 lg:hidden border-t bg-card/95 backdrop-blur-md shadow-lg max-md:pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 items-stretch">
          {primaryNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id && !moreOpen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setActive(item.id);
                }}
                className={`flex flex-col items-center justify-center gap-1 min-w-0 min-h-14 max-md:min-h-[56px] px-1 max-md:px-0.5 py-2 text-[11px] max-md:text-[10.5px] font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? 'text-primary bg-primary/10'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="size-5 shrink-0" />
                <span className="truncate max-w-full leading-tight">
                  {getNavLabel(item, language)}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen(!moreOpen)}
            aria-expanded={moreOpen}
            className={`relative flex flex-col items-center justify-center gap-1 min-w-0 min-h-14 max-md:min-h-[56px] px-1 max-md:px-0.5 py-2 text-[11px] max-md:text-[10.5px] font-semibold transition-colors cursor-pointer ${
              moreOpen || isMoreItemActive
                ? 'text-primary bg-primary/10'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <MoreHorizontal className="size-5 shrink-0" />
            <span className="truncate max-w-full leading-tight">
              {getMoreLabel(language)}
            </span>
            {detectedRisks.length > 0 && (
              <span className="absolute top-1.5 right-3 max-md:right-2.5 size-2 rounded-full bg-rose-600" />
            )}
          </button>
        </div>
      </nav>
    </>
  );
}

function MainContent({ active, setActive }: { active: string; setActive: (value: string) => void }) {
  const { profile, language, dictionary } = useApp();
  const { user, isDemo } = useAuth();
  const isTe = language === 'te';
  const isHi = language === 'hi';

  const displayName =
    profile?.name ||
    user?.name ||
    user?.email?.split('@')[0] ||
    (isDemo ? 'Anita Sharma' : 'Entrepreneur');

  const pageCopy: Record<string, { eyebrow: string; title: string; description: string }> = {
    Overview: {
      eyebrow: new Date().toLocaleDateString(isTe ? 'te-IN' : isHi ? 'hi-IN' : 'en-IN', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
      title: isTe
        ? `నమస్కారం, ${displayName}`
        : isHi
          ? `नमस्ते, ${displayName}`
          : `Good morning, ${displayName}`,
      description: isTe
        ? 'మీ గ్రామీణ వ్యాపారం యొక్క ఆర్థిక స్థితి మరియు మార్కెట్ అవకాశాల సమాచారం.'
        : isHi
          ? 'आपके व्यापार की स्थिति और बाज़ार के अवसरों की सरल जानकारी।'
          : "Here's a clear view of how your business is doing today.",
    },
    'Business Profile': {
      eyebrow: dictionary.onboarding.title,
      title: isTe ? 'వ్యాపార ప్రొఫైల్ & వివరాలు' : isHi ? 'व्यवसाय प्रोफ़ाइल' : 'Business Profile',
      description: isTe
        ? 'మీ వ్యాపార స్థలం, రంగం మరియు పెట్టుబడి వివరాలను సరిచూసుకోండి.'
        : isHi
          ? 'अपने स्थान, व्यापार प्रकार और पूंजी की जानकारी अपडेट रखें।'
          : 'Keep your location, business type, and savings up to date.',
    },
    'Digital Logbook': {
      eyebrow: dictionary.logbook.title,
      title: isTe ? 'డిజిటల్ లాగ్‌బుక్' : isHi ? 'डिजिटल लॉगबुक' : 'Digital Logbook',
      description: isTe
        ? 'రోజువారీ ఆదాయం మరియు ఖర్చులను రికార్డు చేయండి.'
        : isHi
          ? 'अपनी रोज़ की कमाई और खर्च का सरल हिसाब रखें।'
          : 'A simple record of your daily income and spending with voice or typing.',
    },
    'Business Plan': {
      eyebrow: dictionary.businessPlan.title,
      title: isTe ? 'బ్యాంక్ వ్యాపార ప్రణాళిక' : isHi ? 'बैंक व्यवसाय योजना' : 'Bank-Ready Business Plan',
      description: isTe
        ? 'బ్యాంక్ రుణం కోసం సిద్ధం చేసిన మీ వ్యాపార ప్రణాళిక.'
        : isHi
          ? 'बैंक ऋण के लिए तैयार आपकी व्यापार योजना।'
          : 'Simple loan-ready plan combining your numbers and local advice.',
    },
    'Financial Analytics': {
      eyebrow: dictionary.finance.title,
      title: isTe ? 'ఆర్థిక విశ్లేషణ & వాయిదాలు' : isHi ? 'वित्तीय विश्लेषण' : 'Financial Analytics & Repayment Check',
      description: isTe
        ? 'ప్రాజెక్ట్ వ్యయం, రుణ అర్హత మరియు తిరిగి చెల్లింపుల వివరాలు.'
        : isHi
          ? 'प्रोजेक्ट लागत, ऋण पात्रता और किस्तों का सरल हिसाब।'
          : 'Clear loan math, repayment check, and health breakdown.',
    },
    'money-trail': {
      eyebrow: isTe ? 'నా డబ్బు' : isHi ? 'मेरा पैसा' : 'My Money',
      title: isTe ? 'మనీ ట్రెయిల్' : isHi ? 'मनी ट्रेल' : 'Money Trail',
      description: isTe
        ? 'నగదు, UPI, అప్పు మరియు బిల్లుల వారీగా ప్రతి రూపాయిని ట్రాక్ చేయండి.'
        : isHi
          ? 'नकद, UPI, उधार और बिल के अनुसार हर रुपये की आवक और जावक ट्रैक करें।'
          : 'Track every rupee in and out across cash, UPI, credit, and bills.',
    },
    'Cash Flow': {
      eyebrow: dictionary.logbook.netCashFlow,
      title: isTe ? 'నగదు ప్రవాహం' : isHi ? 'नकदी प्रवाह' : 'Cash Flow',
      description: isTe
        ? 'ఆదాయం, ఖర్చులు మరియు మిగిలిన నగదు నిల్వల వివరాలు.'
        : isHi
          ? 'कमाई, खर्च और बची हुई नकदी की सरल निगरानी।'
          : 'See money coming in, money going out, and what is left over.',
    },
    'Business Advisor': {
      eyebrow: dictionary.businessAdvisor.title,
      title: isTe ? 'స్థానిక వ్యాపార సలహాదారు' : isHi ? 'व्यापार सलाहकार' : 'Local Business Advisor',
      description: isTe
        ? 'మీ జిల్లా మార్కెట్ ధరలు, డిమాండ్ మరియు వ్యాపార సలహాలు.'
        : isHi
          ? 'आपके ज़िले की बाज़ार कीमतें, मांग और व्यापारिक सलाह।'
          : 'Local market advice based on your district prices and demand.',
    },
    'Finance Advisor': {
      eyebrow: dictionary.finance.title,
      title: isTe ? 'రుణ & ఆర్థిక సలహాదారు' : isHi ? 'ऋण और वित्तीय सलाहकार' : 'Ask Advisor',
      description: isTe
        ? 'రుణం, వడ్డీ మరియు వాయిదాల గురించి మీకు కావాల్సిన ప్రశ్న అడగండి.'
        : isHi
          ? 'ऋण, ब्याज और किस्तों के बारे में अपना सवाल पूछें।'
          : 'Ask about your loan, interest, repayment check, or schemes in plain words.',
    },
    'Scheme Matching': {
      eyebrow: dictionary.nav.schemeMatching,
      title: isTe ? 'ప్రభుత్వ పథకాలు' : isHi ? 'सरकारी योजनाएं' : 'Government Schemes',
      description: isTe
        ? 'మీ వ్యాపారానికి సరిపోయే ప్రభుత్వ రుణ పథకాల వివరాలు.'
        : isHi
          ? 'आपके व्यापार के लिए उपयुक्त सरकारी ऋण योजनाओं की जानकारी।'
          : 'Explore government loan schemes that fit your business and savings.',
    },
    'Credit Score': {
      eyebrow: dictionary.finance.healthScoreTitle,
      title: isTe ? 'ఆర్థిక ఆరోగ్య స్కోరు' : isHi ? 'तैयारी स्कोर' : 'Readiness Score',
      description: isTe
        ? 'లాగ్‌బుక్ రికార్డులు మరియు లాభాల ఆధారంగా మీ స్కోరు.'
        : isHi
          ? 'लॉगबुक और मुनाफे के आधार पर आपका 0–100 स्वास्थ्य स्कोर।'
          : 'Simple 0–100 health score showing how ready you are for a loan.',
    },
    'Risk Alerts': {
      eyebrow: dictionary.risk.title,
      title: isTe ? 'రిస్క్ హెచ్చరికలు' : isHi ? 'जोखिम अलर्ट' : 'Risk Alerts',
      description: isTe
        ? 'సమస్యలు ముందే గుర్తించి తగిన చర్యలు తీసుకోండి.'
        : isHi
          ? 'पैसे से जुड़े जोखिम पहले से समझें और सही कदम उठाएं।'
          : 'Early warnings and simple steps to keep your business safe.',
    },
    market: {
      eyebrow: isTe ? 'నా వ్యాపారం' : isHi ? 'मेरा व्यापार' : 'My Business',
      title: isTe ? 'మార్కెట్ & మ్యాప్' : isHi ? 'बाज़ार और नक्शा' : 'Market & Map',
      description: isTe
        ? 'సమీప హోల్‌సేల్ మార్కెట్లు మరియు ధరల పోకడలు.'
        : isHi
          ? 'आसपास के थोक बाज़ार और कीमतों के रुझान।'
          : 'Nearby wholesale markets, prices, and local map.',
    },
    godown: {
      eyebrow: isTe ? 'నా వ్యాపారం' : isHi ? 'मेरा व्यापार' : 'My Business',
      title: isTe ? 'గోడౌన్ & నాణ్యత' : isHi ? 'गोदाम और गुणवत्ता' : 'Godown & Quality',
      description: isTe
        ? 'స్టాక్ స్థాయిలు మరియు గడువు హెచ్చరికలు.'
        : isHi
          ? 'स्टॉक स्तर, समाप्ति अलर्ट और गुणवत्ता ट्रैकिंग।'
          : 'Track stock levels, expiry dates, and supplier quality.',
    },
    Settings: {
      eyebrow: isTe ? 'సెట్టింగ్‌లు' : isHi ? 'सेटिंग्स' : 'Settings',
      title: isTe ? 'సెట్టింగ్‌లు & భాష' : isHi ? 'सेटिंग्स और भाषा' : 'Settings & Language',
      description: isTe
        ? 'భాష మరియు వాయిస్ సెట్టింగ్‌లను మార్చుకోండి.'
        : isHi
          ? 'अपनी भाषा और आवाज़ की पसंद चुनें।'
          : 'Manage your language, voice, and theme preferences.',
    },
  };

  const copy = pageCopy[active] || pageCopy.Overview;

  return (
    <div key={active} className="page-enter mx-auto w-full min-w-0 max-w-[1440px] px-4 py-6 sm:px-8 sm:py-8 overflow-x-hidden">
      {/* Page Header (Hidden on Overview because Overview has dedicated dark hero banner) */}
      {active !== 'Overview' && (
        <div className="mb-7 min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary break-words">{copy.eyebrow}</p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-bold font-sora tracking-tight text-foreground max-md:break-words">{copy.title}</h1>
          <p className="mt-1.5 max-w-2xl text-xs sm:text-sm text-muted-foreground leading-relaxed">
            {copy.description}
          </p>
        </div>
      )}

      {/* Screen Router */}
      {active === 'Overview' && <OverviewScreen setActive={setActive} />}
      {active === 'Business Profile' && (
        <BusinessProfileScreen onSaved={() => setActive('Finance Advisor')} />
      )}
      {active === 'Digital Logbook' && <DigitalLogbookScreen />}
      {active === 'money-trail' && <MoneyTrailScreen />}
      {active === 'Business Plan' && <BusinessPlanScreen />}
      {active === 'Financial Analytics' && <FinancialAnalyticsScreen setActive={setActive} />}
      {active === 'Cash Flow' && <CashFlowScreen setActive={setActive} />}
      {active === 'Business Advisor' && <BusinessAdvisorScreen />}
      {active === 'Finance Advisor' && <FinanceAdvisorScreen setActive={setActive} />}
      {active === 'Scheme Matching' && <SchemeMatchingScreen setActive={setActive} />}
      {active === 'Credit Score' && <CreditScoreScreen setActive={setActive} />}
      {active === 'Risk Alerts' && <RiskAlertsScreen />}
      {active === 'market' && <MarketAndMapScreen />}
      {active === 'godown' && <GodownAndQualityScreen />}
      {active === 'Settings' && <SettingsScreen setActive={setActive} />}
    </div>
  );
}

function RuralCredAppInner() {
  const [active, setActive] = useState('Overview');
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'laptop' | 'phone'>('laptop');
  const isMobileView = useIsMobileView();
  const isEmbeddedOrPhone = useIsEmbeddedOrPhone();
  const {
    language,
    setLanguage,
    theme,
    toggleTheme,
    profile,
    detectedRisks,
    pendingRiskHandoff,
    dismissRiskHandoff,
    syncStatus,
    pendingSyncCount,
    isOnline,
  } = useApp();
  const { user, signOut, exitDemo, isDemo } = useAuth();
  const isTe = language === 'te';
  const isHi = language === 'hi';
  const lastHandoffIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (pendingRiskHandoff && pendingRiskHandoff.id !== lastHandoffIdRef.current) {
      lastHandoffIdRef.current = pendingRiskHandoff.id;
      setActive('Finance Advisor');
    }
  }, [pendingRiskHandoff]);

  const initials = (profile?.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur'))
    .split(' ')
    .filter(Boolean)
    .map((w: string) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'E';

  if (viewMode === 'phone' && !isEmbeddedOrPhone) {
    return (
      <PhonePreviewFrame
        language={language}
        onBackToLaptop={() => setViewMode('laptop')}
      />
    );
  }

  return (
    <div
      data-mobile-view={isMobileView ? 'true' : 'false'}
      className="min-h-screen bg-background text-foreground lg:flex overflow-x-hidden"
    >
      <Sidebar active={active} setActive={setActive} open={open} setOpen={setOpen} />

      <main className="min-w-0 flex-1 flex flex-col lg:pl-[272px] min-h-screen pb-24 max-md:pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-0 overflow-x-hidden">
        {/* Header Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 max-md:gap-1 border-b bg-background/90 backdrop-blur-md px-4 max-md:px-2 sm:px-8 transition-colors">
          <div className="flex min-w-0 items-center gap-3 max-md:gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden max-md:min-h-[44px] max-md:min-w-[44px] max-md:shrink-0"
              onClick={() => setOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="size-5" />
            </Button>
            {(() => {
              const found = allNavItems.find((i) => i.id === active);
              const itemLabel = found ? getNavLabel(found, language) : active;
              return (
                <div className="hidden min-w-0 text-xs text-muted-foreground sm:flex items-center gap-1.5">
                  <span className="font-semibold text-foreground/80 font-sora shrink-0">RuralCred</span>
                  <ChevronRight className="size-3 shrink-0 text-muted-foreground/40" />
                  <span className="font-semibold text-primary truncate">{itemLabel}</span>
                  {profile?.location && (
                    <span className="hidden md:inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full bg-muted/80 text-muted-foreground font-medium border border-border/70 ml-2 shrink-0">
                      <MapPin className="size-3 text-primary" />
                      {profile.location}
                    </span>
                  )}
                </div>
              );
            })()}
            <div className="sm:hidden min-w-0 shrink-0">
              <Brand compactOnMobile />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 max-md:gap-0.5">
            {/* Offline / Sync Status Badge */}
            <div
              title={
                !isOnline
                  ? isTe
                    ? 'ఆఫ్‌లైన్ మోడ్ — మార్పులు స్థానికంగా సేవ్ చేయబడతాయి'
                    : isHi
                      ? 'ऑफ़लाइन मोड — बदलाव फ़ोन में सुरक्षित रहेंगे'
                      : 'Offline mode — changes saved locally'
                  : syncStatus === 'syncing'
                    ? isTe
                      ? 'సింక్ అవుతోంది...'
                      : isHi
                        ? 'सिंक हो रहा है...'
                        : 'Syncing offline changes...'
                    : pendingSyncCount > 0
                      ? isTe
                        ? `${pendingSyncCount} మార్పులు సింక్ కోసం వేచి ఉన్నాయి`
                        : `${pendingSyncCount} change(s) pending sync`
                      : isTe
                        ? 'అన్నీ సింక్ చేయబడ్డాయి'
                        : isHi
                          ? 'सब सेव है'
                          : 'All changes saved'
              }
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                !isOnline
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  : syncStatus === 'syncing'
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400'
                    : pendingSyncCount > 0
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {!isOnline ? (
                <>
                  <WifiOff className="size-3" />
                  <span>
                    {isTe ? 'ఆఫ్‌లైన్' : isHi ? 'ऑफ़लाइन' : 'Offline'}
                    {pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ''}
                  </span>
                </>
              ) : syncStatus === 'syncing' ? (
                <>
                  <RefreshCw className="size-3 animate-spin" />
                  <span>{isTe ? 'సింక్ అవుతోంది' : isHi ? 'सिंक हो रहा है' : 'Syncing'}</span>
                </>
              ) : pendingSyncCount > 0 ? (
                <>
                  <Wifi className="size-3" />
                  <span>{isTe ? `${pendingSyncCount} పెండింగ్` : `${pendingSyncCount} Pending`}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-3" />
                  <span>{isTe ? 'సేవ్ అయింది' : isHi ? 'सेव है' : 'Saved'}</span>
                </>
              )}
            </div>

            {/* Multilingual Selector (English, Telugu, Hindi) */}
            <div className="flex shrink-0 items-center rounded-lg border bg-card p-0.5 text-xs font-semibold shadow-2xs">
              {(['en', 'te', 'hi'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLanguage(l)}
                  className={`px-2 py-1 max-md:min-h-[40px] max-md:min-w-[32px] max-md:px-1.5 max-md:inline-flex max-md:items-center max-md:justify-center rounded-md text-[11px] transition-all duration-150 cursor-pointer ${
                    language === l
                      ? 'bg-primary text-primary-foreground shadow-2xs font-bold scale-100'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                  }`}
                  title={l === 'en' ? 'English' : l === 'te' ? 'Telugu (తెలుగు)' : 'Hindi (हिन्दी)'}
                >
                  {l === 'en' ? 'EN' : l === 'te' ? 'తె' : 'हि'}
                </button>
              ))}
            </div>

            {/* Theme Toggle (Dark ↔ Light) */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              title={
                theme === 'dark'
                  ? isTe
                    ? 'లైట్ థీమ్‌కు మారండి'
                    : 'Switch to Light Theme'
                  : isTe
                    ? 'డార్క్ థీమ్‌కు మారండి'
                    : 'Switch to Dark Theme'
              }
              className="flex items-center justify-center size-8 max-md:min-h-[44px] max-md:min-w-[44px] rounded-lg border bg-card text-muted-foreground hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer active:scale-95 shadow-2xs"
            >
              {theme === 'dark' ? (
                <Sun className="size-4 text-amber-400 hover:rotate-45 transition-transform duration-200" />
              ) : (
                <Moon className="size-4 text-indigo-600 hover:-rotate-12 transition-transform duration-200" />
              )}
            </button>

            {/* Notifications / Risk Alerts Icon */}
            <button
              onClick={() => setActive('Risk Alerts')}
              className="relative p-2 max-md:min-h-[44px] max-md:min-w-[44px] max-md:flex max-md:items-center max-md:justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer active:scale-95"
              aria-label="Notifications"
            >
              <Bell className="size-4" />
              {detectedRisks.length > 0 && (
                <span className="absolute top-1.5 right-1.5 max-md:top-2.5 max-md:right-2.5 flex size-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full size-2 bg-rose-600"></span>
                </span>
              )}
            </button>

            {/* Settings Quick Access Icon */}
            <button
              onClick={() => setActive('Settings')}
              className={`hidden sm:flex max-md:min-h-[44px] max-md:min-w-[44px] max-md:items-center max-md:justify-center p-2 rounded-lg transition-all duration-150 cursor-pointer active:scale-95 ${
                active === 'Settings'
                  ? 'text-primary bg-primary/10 shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
              aria-label="Settings"
              title={isTe ? 'సెట్టింగ్‌లు' : isHi ? 'सेटिंग्स' : 'Settings'}
            >
              <Settings className="size-4" />
            </button>

            {/* Laptop / Phone Preview Toggle (hidden on real phones and inside preview iframe) */}
            {!isEmbeddedOrPhone && (
              <button
                type="button"
                onClick={() => setViewMode(viewMode === 'phone' ? 'laptop' : 'phone')}
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-card text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted transition-all duration-150 cursor-pointer active:scale-95 shadow-2xs"
                aria-label={
                  viewMode === 'phone'
                    ? isTe
                      ? 'ల్యాప్‌టాప్'
                      : isHi
                        ? 'लैपटॉप'
                        : 'Laptop'
                    : isTe
                      ? 'ఫోన్'
                      : isHi
                        ? 'फ़ोन'
                        : 'Phone'
                }
                title={
                  viewMode === 'phone'
                    ? isTe
                      ? 'ల్యాప్‌టాప్'
                      : isHi
                        ? 'लैपटॉप'
                        : 'Laptop'
                    : isTe
                      ? 'ఫోన్'
                      : isHi
                        ? 'फ़ोन'
                        : 'Phone'
                }
              >
                {viewMode === 'phone' ? (
                  <>
                    <Monitor className="size-3.5" />
                    <span>{isTe ? 'ల్యాప్‌టాప్' : isHi ? 'लैपटॉप' : 'Laptop'}</span>
                  </>
                ) : (
                  <>
                    <Smartphone className="size-3.5" />
                    <span>{isTe ? 'ఫోన్' : isHi ? 'फ़ोन' : 'Phone'}</span>
                  </>
                )}
              </button>
            )}

            <div className="ml-1 hidden h-6 w-px bg-border sm:block" />

            {/* Profile CTA */}
            <button
              onClick={() => setActive('Business Profile')}
              className="hidden items-center gap-2 pl-2 text-left sm:flex hover:opacity-85 transition-all duration-150 cursor-pointer group"
            >
              <div className="grid size-8 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground shadow-2xs transition-transform duration-150 group-hover:scale-105">
                {initials}
              </div>
              <div className="text-left">
                <span className="text-xs font-semibold text-foreground block leading-tight">
                  {profile?.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur')}
                </span>
                <span className="text-[10px] text-muted-foreground block truncate max-w-28">
                  {profile?.businessName || (isDemo ? 'Sharma Dairy Farm' : isTe ? 'నా వ్యాపారం' : isHi ? 'मेरा व्यापार' : 'My Business')}
                </span>
              </div>
            </button>

            {/* Logout / Exit Demo Header Button */}
            {isDemo ? (
              <button
                onClick={() => exitDemo()}
                title={isTe ? 'డెమో నుండి నిష్క్రమించండి' : 'Exit Demo'}
                aria-label={isTe ? 'డెమో ముగించు' : isHi ? 'डेमो बंद' : 'Exit Demo'}
                className="flex items-center gap-1 px-2.5 py-1.5 max-md:min-h-[44px] max-md:min-w-[44px] max-md:justify-center max-md:ml-0 max-md:px-2 rounded-lg text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 transition-all duration-150 ml-1 border border-amber-500/20 shadow-2xs cursor-pointer active:scale-[0.98]"
              >
                <LogOut className="size-3.5 max-md:size-4" />
                <span className="hidden sm:inline">{isTe ? 'డెమో ముగించు' : isHi ? 'डेमो बंद' : 'Exit Demo'}</span>
              </button>
            ) : (
              <button
                onClick={() => signOut()}
                title={isTe ? 'లాగ్ అవుట్' : 'Sign Out'}
                className="p-2 max-md:min-h-[44px] max-md:min-w-[44px] max-md:flex max-md:items-center max-md:justify-center max-md:ml-0 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all duration-150 ml-1 cursor-pointer active:scale-95"
                aria-label="Sign Out"
              >
                <LogOut className="size-4" />
              </button>
            )}
          </div>
        </header>

        {/* Risk Rule Tripped Alert Banner */}
        {pendingRiskHandoff && (
          <div
            role="alert"
            className="mx-4 mt-4 sm:mx-8 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold text-amber-900 dark:text-amber-200 break-words">
                  {isTe ? 'రిస్క్ హెచ్చరిక: ' : isHi ? 'जोखिम अलर्ट: ' : 'Risk Alert: '}
                  {isTe ? pendingRiskHandoff.titleTe : pendingRiskHandoff.title}
                </p>
                <p className="text-amber-800/90 dark:text-amber-300/90 mt-0.5 break-words">
                  {isTe ? pendingRiskHandoff.causeTe : pendingRiskHandoff.cause}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {active !== 'Finance Advisor' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setActive('Finance Advisor')}
                  className="h-7 text-xs border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/20"
                >
                  {isTe ? 'సలహాదారును తెరవండి' : isHi ? 'सलाहकार खोलें' : 'Ask Advisor'}
                </Button>
              )}
              <button
                type="button"
                onClick={dismissRiskHandoff}
                aria-label="Dismiss risk alert"
                className="p-1 rounded-md text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1">
          <MainContent active={active} setActive={setActive} />
        </div>
      </main>

      {/* Phone-first 5-item bottom navigation */}
      <MobileBottomNav
        active={active}
        setActive={setActive}
        moreOpen={moreOpen}
        setMoreOpen={setMoreOpen}
      />
    </div>
  );
}

function AppLoadingShell() {
  return (
    <div className="min-h-screen bg-background flex flex-col justify-center items-center px-4">
      <div className="flex flex-col items-center gap-4">
        <div className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-md animate-pulse">
          <span className="text-2xl font-bold font-sora">R</span>
        </div>
        <div className="size-6 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
      </div>
    </div>
  );
}

function PermissionDeniedScreen({
  userEmail,
  onRetry,
  onSignOut,
}: {
  userEmail: string;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-destructive/30 bg-card p-6 sm:p-8 shadow-xs text-center flex flex-col items-center gap-4">
        <div className="grid size-12 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <ShieldAlert className="size-6" />
        </div>
        <div>
          <h2 className="text-xl font-bold font-sora tracking-tight text-foreground">
            Firestore Access Denied
          </h2>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            Authenticated as <strong className="text-foreground">{userEmail}</strong>, but Cloud Firestore security rules rejected read/write permissions for your user document.
          </p>
        </div>
        <div className="w-full rounded-xl bg-muted/40 p-3 text-left text-[11px] text-muted-foreground font-mono space-y-1">
          <p className="text-foreground font-semibold">Firebase Security Check:</p>
          <p>• Verify firestore.rules are deployed to Firebase Console.</p>
          <p>• Path: users/{'{userId}'} where request.auth.uid == userId</p>
        </div>
        <div className="flex gap-2 w-full mt-2">
          <Button onClick={onRetry} className="flex-1 font-semibold cursor-pointer">
            <RefreshCw className="size-3.5 mr-1.5" />
            <span>Retry Connection</span>
          </Button>
          <Button variant="outline" onClick={onSignOut} className="font-semibold cursor-pointer">
            <span>Sign Out</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

function RuralCredAppGate() {
  const { user, isInitialized, signOut, exitDemo } = useAuth();
  const { hasCompletedOnboarding, profileStatus, retryLoadUserData, updateProfile, profile } = useApp();
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);

  useEffect(() => {
    if (!user?.id) {
      setConsentAccepted(false);
      return;
    }
    setConsentAccepted(Boolean(getUserConsent(user.id)));
  }, [user?.id]);

  if (!isInitialized || (user && !user.isDemo && profileStatus === 'LOADING')) {
    return <AppLoadingShell />;
  }

  if (user && !user.isDemo && profileStatus === 'PERMISSION_DENIED' && !profile?.onboardingCompleted) {
    return (
      <PermissionDeniedScreen
        userEmail={user.email}
        onRetry={retryLoadUserData}
        onSignOut={signOut}
      />
    );
  }

  return (
    <>
      <CustomCursor />
      {user ? (
        !consentAccepted ? (
          <ConsentScreen
            userId={user.id}
            userEmail={user.email}
            onAccept={() => setConsentAccepted(true)}
            onSignOut={user.isDemo ? exitDemo : signOut}
          />
        ) : !hasCompletedOnboarding ? (
          <OnboardingScreen onComplete={() => updateProfile({ onboardingCompleted: true })} />
        ) : (
          <RuralCredAppInner />
        )
      ) : (
        <AuthScreen />
      )}
    </>
  );
}

export function RuralCredApp() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    if (process.env.NODE_ENV !== 'production') {
      // Development: no service worker. Remove any left over from earlier runs.
      // Only cached app files are deleted; unsynced entries are not touched.
      navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister()));
      if ('caches' in window) {
        caches.keys().then((names) =>
          names.filter((n) => n.startsWith('ruralcred-offline-')).forEach((n) => caches.delete(n))
        );
      }
      return;
    }

    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  }, []);

  return (
    <AuthProvider>
      <AppProvider>
        <RuralCredAppGate />
      </AppProvider>
    </AuthProvider>
  );
}

export default RuralCredApp;
