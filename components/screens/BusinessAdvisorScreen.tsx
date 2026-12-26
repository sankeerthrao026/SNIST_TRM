'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { BusinessAdvisorOutput } from '@/lib/ai/provider';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import {
  saveConversationMetadata,
  saveMessage,
  fetchMessages,
  StoredMessage,
} from '@/lib/firebase/conversations';
import { ConversationHistoryModal } from '@/components/ai/ConversationHistoryModal';
import { ApiLimitBar } from '@/components/triveda/ApiLimitBar';
import { ClimateEventsPanel } from '@/components/triveda/ClimateEventsPanel';
import { SimpleAdvisorReply, isOfflineProvider } from '@/components/triveda/SimpleAdvisorReply';
import {
  isSpeechRecognitionSupported,
  isMediaRecordingSupported,
  startSpeechListening,
  startAudioRecordingFallback,
  stopActiveSpeechRecognition,
  SpeechController,
  getSpeechErrorMessage,
  VoiceLanguage,
} from '@/lib/voice/speech';
import {
  isExplainPlanQuery,
  normalizeLanguage,
  resolveReplyLanguage,
  stripLeakedLanguageRules,
} from '@/lib/voice/detect-language';
import {
  buildBusinessAdvisorSpeechSummary,
  getTtsAutoPlayPreference,
  NO_VOICE_HONEST_MESSAGE,
  setTtsAutoPlayPreference,
  speakTextWithGeminiFallback,
  SpeakTextResult,
  stopActiveTtsPlayback,
  TtsPlaybackState,
} from '@/lib/voice/tts';
import {
  Sparkles,
  TrendingUp,
  ShieldCheck,
  AlertCircle,
  MapPin,
  CheckCircle2,
  Tag,
  Users,
  Target,
  RefreshCw,
  Info,
  Layers,
  ArrowRight,
  Database,
  Cpu,
  Calendar,
  Compass,
  MessageSquare,
  Send,
  Mic,
  MicOff,
  Bot,
  User,
  Trash2,
  ChevronDown,
  ChevronUp,
  Download,
  Clock,
  Plus,
  Volume2,
  VolumeX,
  Square,
  Pause,
  Play,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { FeasibilityScoreCard } from '@/components/feasibility/FeasibilityScoreCard';
import { MissingInformationCard } from '@/components/checklist/MissingInformationCard';
import { ScenarioSimulatorCard } from '@/components/simulator/ScenarioSimulatorCard';
import { MultiYearProjectionTable } from '@/components/projections/MultiYearProjectionTable';
import { exportBusinessAnalysisToPdf, BusinessAnalysisReportData } from '@/lib/export/business-analysis-pdf';
import { exportPlanToPdf } from '@/lib/export/pdf';
import { applyComparisonCardToPlan } from '@/lib/export/plan-sync';
import { generateUnifiedBusinessPlan, BusinessPlanRequest, UnifiedBusinessPlan } from '@/lib/finance/plan';
import { evaluateBusinessFeasibility } from '@/lib/finance/feasibility';
import { runScenarioComparisonSuite } from '@/lib/finance/scenarios';
import { calculateMultiYearProjection } from '@/lib/finance/engine';
import { evaluateMissingInformation } from '@/lib/finance/checklist';

export interface BusinessCompareOption {
  domain: string;
  name: string;
  scale_label: string;
  startup_cost_paise: number;
  emergency_reserve_paise?: number;
  deployable_capital_paise?: number;
  reserve_assumption?: string;
  own_money_used_paise?: number;
  margin_used_paise: number;
  loan_needed_paise: number;
  money_left_after_starting_paise?: number;
  monthly_emi_paise: number;
  interest_rate_annual_percent: number;
  tenure_months: number;
  emi_label: string;
  profit_after_emi_year1_paise: number;
  profit_after_emi_year3_paise: number;
  profit_after_emi_year5_paise: number;
  monthly_net_after_emi_year1_paise: number;
  break_even_months: number | null;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
  risk_factors: string[];
  demand_note: string;
  data_source: string;
  synthetic: boolean;
  assumptions: string[];
  weak_data_note: string;
  score_paise: number;
  training_needed?: boolean;
  training_note?: string;
  is_existing_business?: boolean;
  framing_note?: string | null;
}

export interface BusinessCompareResponse {
  top_options: BusinessCompareOption[];
  requested_option: BusinessCompareOption | null;
  alternative_beats_choice: boolean;
  recommendation_message: string | null;
  follow_up_question: string | null;
  margin_capital_paise: number;
  emergency_reserve_paise?: number;
  deployable_capital_paise?: number;
  reserve_assumption?: string;
  has_actual_earnings_data?: boolean;
  actual_monthly_net_paise?: number | null;
  actual_annual_earnings_paise?: number | null;
  actual_earnings_entry_count?: number | null;
  actual_earnings_note?: string | null;
  has_active_loan: boolean;
  cash_flow_monthly_paise: number;
  assumed_interest_rate_percent: number;
  assumed_tenure_months: number;
  data_source: string;
  synthetic: boolean;
  weak_data_note: string;
  profile_modified: boolean;
  is_existing_business?: boolean;
}

function resolveTrivedaApiBase(): string {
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

function formatPaiseInr(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const rupees = Math.round(Math.abs(paise) / 100);
  return `${sign}₹${rupees.toLocaleString('en-IN')}`;
}

const LOCALIZED_BUSINESS_NAMES: Record<string, { te: string; hi: string }> = {
  'dairy farming': { te: 'డెయిరీ ఫార్మింగ్', hi: 'डेयरी फार्मिंग' },
  'tailoring & garments': { te: 'టైలరింగ్ & వస్త్రాలు', hi: 'सिलाई और कपड़े' },
  'rural grocery / kirana': { te: 'గ్రామీణ కిరాణా దుకాణం', hi: 'ग्रामीण किराना दुकान' },
  'poultry farming': { te: 'పౌల్ట్రీ ఫార్మింగ్', hi: 'मुर्गी पालन (पोल्ट्री)' },
  'handloom weaving': { te: 'చేనేత నేయడం', hi: 'हथकरघा बुनाई' },
  'flour mill / mini rice mill': { te: 'పిండి మిల్లు / మినీ రైస్ మిల్లు', hi: 'आटा चक्की / मिनी राइस मिल' },
};

export function localizeBusinessName(name: string, language: string): string {
  if (!name || (language !== 'te' && language !== 'hi')) return name;
  const key = name.trim().toLowerCase();
  const match = LOCALIZED_BUSINESS_NAMES[key];
  return match ? match[language] : name;
}

function buildLocalizedRecommendationMessage(
  comparison: BusinessCompareResponse,
  language: string,
  riskLabels: Record<'LOW' | 'MEDIUM' | 'HIGH', string>
): string | null {
  if (!comparison.recommendation_message) return null;
  if (language !== 'te' && language !== 'hi') return comparison.recommendation_message;

  const top = comparison.top_options[0];
  if (!top) return comparison.recommendation_message;

  const requested = comparison.requested_option;
  const topName = localizeBusinessName(top.name, language);
  const reqName = requested ? localizeBusinessName(requested.name, language) : null;
  const startup = formatPaiseInr(top.startup_cost_paise);
  const emi = formatPaiseInr(top.monthly_emi_paise);
  const moneyLeft = formatPaiseInr(
    top.money_left_after_starting_paise ??
      Math.max(0, comparison.margin_capital_paise - top.margin_used_paise)
  );
  const y3Profit = formatPaiseInr(top.profit_after_emi_year3_paise);
  const risk = riskLabels[top.risk_level] || top.risk_level;

  if (language === 'te') {
    const compareClause =
      requested && reqName && requested.domain !== top.domain
        ? `${reqName} (3వ సం. లాభం ${formatPaiseInr(requested.profit_after_emi_year3_paise)}) తో పోలిస్తే `
        : '';
    return `${compareClause}${topName} బలమైన అంచనా ఎంపికగా కనిపిస్తోంది: ప్రారంభ ఖర్చు ${startup}, నెలవారీ EMI ${emi}/నెల, ప్రారంభించిన తర్వాత మిగిలే డబ్బు ${moneyLeft}, 3వ సం. లాభం ${y3Profit} (EMI తర్వాత), రిస్క్: ${risk}. (ఊహాజనిత గణాంకాల ఆధారిత అంచనా, హామీ కాదు.)`;
  }

  const compareClause =
    requested && reqName && requested.domain !== top.domain
      ? `${reqName} (वर्ष 3 लाभ ${formatPaiseInr(requested.profit_after_emi_year3_paise)}) की तुलना में `
      : '';
  return `${compareClause}${topName} बेहतर अनुमानित विकल्प है: शुरुआती लागत ${startup}, मासिक EMI ${emi}/माह, शुरू करने के बाद बचा पैसा ${moneyLeft}, वर्ष 3 लाभ ${y3Profit} (EMI के बाद), जोखिम: ${risk}। (मानी गई संख्याओं पर आधारित अनुमान, गारंटी नहीं।)`;
}

function isStartOrPlanBusinessQuery(text: string): boolean {
  const lower = text.toLowerCase().trim();
  return (
    /\b(start|starting|begin|launch|open|plan\s+to\s+start|best\s+plan|which\s+business|compare\s+business|business\s+idea|new\s+business|business\s+plan)\b/i.test(
      lower
    ) ||
    /(ప్రారంభ|మొదలు|ఏ\s+వ్యాపారం|బెస్ట్\s+ప్లాన్|కొత్త\s+వ్యాపారం|పోలిక)/.test(text) ||
    /(शुरू|कौन\s*सा\s*व्यापार|नया\s*व्यापार|व्यापार\s*योजना|तुलना|बेस्ट\s*प्लान)/.test(text)
  );
}

function parseYesNoReply(text: string): 'yes' | 'no' | null {
  const clean = text.toLowerCase().replace(/[.,!?'"()]/g, '').trim();
  if (
    /^(yes|y|yeah|yep|sure|ok|okay|yes make plan|make plan|make a plan|go ahead|proceed|అవును|సరే|ప్లాన్ చేయండి|हां|हाँ|जी|जी हां|जी हाँ|ठीक है|योजना बनाएं|योजना बनाओ|प्लान बनाओ)$/.test(
      clean
    )
  ) {
    return 'yes';
  }
  if (
    /^(no|n|nope|nah|no keep my choice|keep my choice|keep original|decline|skip|వద్దు|కాదు|నా ఎంపికే ఉంచండి|नहीं|नहि|नही|मेरी पसंद रखें)$/.test(
      clean
    )
  ) {
    return 'no';
  }
  return null;
}

const COMPARE_COPY = {
  en: {
    comparing: 'Comparing rural business options using assumption-based benchmarks...',
    titlePrefix: 'Top',
    titleSuffix: 'Business Comparison',
    estimateBadge: 'Estimate, based on assumed figures',
    followUpDefault: 'Should I make a plan for this?',
    yesMakePlan: 'Yes, Make Plan',
    noKeepChoice: 'No, Keep My Choice',
    replyHint: 'Or reply "yes" / "no" by text or voice.',
    acceptedNote: 'Draft plan prepared for suggested business (saved profile unchanged).',
    declinedNote: 'Continuing with your original choice.',
    exportPdfPrefix: 'Export',
    exportPdfSuffix: 'PDF',
    startupCost: 'Startup Cost',
    ownMoneyUsed: 'Own Money Used',
    loanNeeded: 'Loan Needed',
    monthlyEmi: 'Est. Monthly EMI',
    moneyLeftAfterStarting: 'Money left after starting',
    emergencyReserveKept: 'Emergency reserve kept (assumption)',
    reserveAssumptionText: 'Assumption: keep 25% of margin capital (min ₹25,000) as emergency reserve before investing.',
    additionOptionNote: 'Shown as an addition or option — never an automatic replacement.',
    perMonth: '/mo',
    yr1: 'Yr 1 Profit',
    yr3: 'Yr 3 Profit',
    yr5: 'Yr 5 Profit',
    afterEmiNote: 'after EMI',
    breakEven: 'Break-even:',
    monthsEst: (m: number) => `~${m} mo (est.)`,
    notReached: 'Not reached (neg. net)',
    trainingNeeded: 'Training needed',
    existingBusinessNote: 'Existing business — shown as expansion option',
    sourceLabel: 'Source:',
    riskLevels: { LOW: 'LOW', MEDIUM: 'MEDIUM', HIGH: 'HIGH' } as Record<'LOW' | 'MEDIUM' | 'HIGH', string>,
    acceptedChatMsg: (name: string) =>
      `Draft Business Plan generated for ${name} and PDF export started (assumption-based estimates, not guaranteed). Your saved profile has NOT been modified.`,
    fallbackChatMsg: (name: string) =>
      `Local draft Business Plan is ready for ${name}. Use the Export PDF button above to download it. Your saved profile has NOT been modified.`,
    declinedChatMsg: (name: string) =>
      `Understood — we will keep your original choice (${name}) and continue planning from there. Your saved profile remains unchanged.`,
  },
  te: {
    comparing: 'ఊహాజనిత గణాంకాల ఆధారంగా వ్యాపార ఎంపికల పోలిక జరుగుతోంది...',
    titlePrefix: 'టాప్',
    titleSuffix: 'వ్యాపార పోలిక',
    estimateBadge: 'అంచనా — ఊహాజనిత గణాంకాల ఆధారంగా',
    followUpDefault: 'దీనికి ప్లాన్ చేయాలా?',
    yesMakePlan: 'అవును, ప్లాన్ చేయండి',
    noKeepChoice: 'వద్దు, నా ఎంపికే ఉంచండి',
    replyHint: 'లేదా "అవును" / "కాదు" అని టైప్ లేదా వాయిస్ ద్వారా చెప్పండి.',
    acceptedNote: 'సూచించిన వ్యాపారానికి డ్రాఫ్ట్ ప్లాన్ సిద్ధంగా ఉంది (ప్రొఫైల్ మారలేదు).',
    declinedNote: 'మీ అసలు ఎంపికే కొనసాగించబడుతోంది.',
    exportPdfPrefix: '',
    exportPdfSuffix: 'PDF డౌన్‌లోడ్',
    startupCost: 'ప్రారంభ ఖర్చు',
    ownMoneyUsed: 'సొంత పెట్టుబడి',
    loanNeeded: 'అవసరమైన రుణం',
    monthlyEmi: 'నెలవారీ EMI (అంచనా)',
    moneyLeftAfterStarting: 'ఎంత డబ్బు మిగులుతుంది',
    emergencyReserveKept: 'అత్యవసర నిధి (ఊహాజనిత అంచనా)',
    reserveAssumptionText: 'ఊహాజనిత అంచనా: పెట్టుబడి పెట్టే ముందు మార్జిన్ మూలధనంలో 25% (కనీసం ₹25,000) అత్యవసర నిధిగా ఉంచండి.',
    additionOptionNote: 'అదనపు ఎంపికగా మాత్రమే — మీ ప్రస్తుత వ్యాపారానికి బదులుగా కాదు.',
    perMonth: '/నెల',
    yr1: '1వ సం. లాభం',
    yr3: '3వ సం. లాభం',
    yr5: '5వ సం. లాభం',
    afterEmiNote: 'EMI తర్వాత',
    breakEven: 'బ్రేక్-ఈవెన్:',
    monthsEst: (m: number) => `~${m} నెలలు (అంచనా)`,
    notReached: 'చేరలేదు (నష్ట సూచన)',
    trainingNeeded: 'శిక్షణ అవసరం',
    existingBusinessNote: 'ప్రస్తుత వ్యాపారం — విస్తరణ ఎంపికగా చూపబడింది',
    sourceLabel: 'మూలం:',
    riskLevels: { LOW: 'తక్కువ రిస్క్', MEDIUM: 'మధ్యస్థ రిస్క్', HIGH: 'ఎక్కువ రిస్క్' } as Record<'LOW' | 'MEDIUM' | 'HIGH', string>,
    acceptedChatMsg: (name: string) =>
      `${name} కోసం డ్రాఫ్ట్ బిజినెస్ ప్లాన్ రూపొందించి PDF డౌన్‌లోడ్/ప్రింట్ ప్రారంభించబడింది (అంచనా ఆధారితం, హామీ కాదు). మీ సేవ్ చేసిన ప్రొఫైల్ మార్చబడలేదు.`,
    fallbackChatMsg: (name: string) =>
      `${name} కోసం లోకల్ డ్రాఫ్ట్ బిజినెస్ ప్లాన్ సిద్ధంగా ఉంది. మీ సేవ్ చేసిన ప్రొఫైల్ మార్చబడలేదు.`,
    declinedChatMsg: (name: string) =>
      `సరే, మీ అసలు ఎంపికైన ${name} తోనే కొనసాగుదాం. మీ ప్రొఫైల్ మార్చబడలేదు.`,
  },
  hi: {
    comparing: 'मानी गई संख्याओं के आधार पर व्यापार विकल्पों की तुलना हो रही है...',
    titlePrefix: 'शीर्ष',
    titleSuffix: 'व्यापार तुलना',
    estimateBadge: 'अनुमान — मानी गई संख्याओं के आधार पर',
    followUpDefault: 'क्या इसके लिए योजना बनाएं?',
    yesMakePlan: 'हाँ, योजना बनाएं',
    noKeepChoice: 'नहीं, मेरी पसंद रखें',
    replyHint: 'या टेक्स्ट/आवाज़ में "हाँ" / "नहीं" बोलें।',
    acceptedNote: 'सुझाए गए व्यापार के लिए ड्राफ्ट योजना तैयार है (प्रोफ़ाइल नहीं बदली)।',
    declinedNote: 'आपकी मूल पसंद के साथ आगे बढ़ रहे हैं।',
    exportPdfPrefix: '',
    exportPdfSuffix: 'PDF डाउनलोड',
    startupCost: 'शुरुआती लागत',
    ownMoneyUsed: 'अपना पैसा',
    loanNeeded: 'ज़रूरी ऋण',
    monthlyEmi: 'अनुमानित मासिक EMI',
    moneyLeftAfterStarting: 'शुरू करने के बाद बचा पैसा',
    emergencyReserveKept: 'आपातकालीन आरक्षित राशि (अनुमान)',
    reserveAssumptionText: 'अनुमान: निवेश से पहले अपनी पूंजी का 25% (न्यूनतम ₹25,000) आपातकालीन आरक्षित राशि के रूप में सुरक्षित रखें।',
    additionOptionNote: 'केवल अतिरिक्त विकल्प के रूप में — आपके मौजूदा व्यापार को बदलने के लिए नहीं।',
    perMonth: '/माह',
    yr1: 'वर्ष 1 लाभ',
    yr3: 'वर्ष 3 लाभ',
    yr5: 'वर्ष 5 लाभ',
    afterEmiNote: 'EMI के बाद',
    breakEven: 'ब्रेक-ईवन:',
    monthsEst: (m: number) => `~${m} माह (अनुमान)`,
    notReached: 'प्राप्त नहीं (ऋणात्मक)',
    trainingNeeded: 'प्रशिक्षण आवश्यक',
    existingBusinessNote: 'मौजूदा व्यापार — विस्तार विकल्प के रूप में दिखाया गया',
    sourceLabel: 'स्रोत:',
    riskLevels: { LOW: 'कम जोखिम', MEDIUM: 'मध्यम जोखिम', HIGH: 'अधिक जोखिम' } as Record<'LOW' | 'MEDIUM' | 'HIGH', string>,
    acceptedChatMsg: (name: string) =>
      `${name} के लिए ड्राफ्ट व्यापार योजना तैयार कर PDF प्रिंट/डाउनलोड शुरू किया गया (अनुमान आधारित, गारंटी नहीं)। आपकी सहेजी गई प्रोफ़ाइल नहीं बदली गई है।`,
    fallbackChatMsg: (name: string) =>
      `${name} के लिए लोकल ड्राफ्ट व्यापार योजना तैयार है। ऊपर दिए बटन से PDF निर्यात करें। आपकी प्रोफ़ाइल नहीं बदली गई है।`,
    declinedChatMsg: (name: string) =>
      `ठीक है — हम आपकी मूल पसंद (${name}) के साथ ही योजना जारी रखेंगे। आपकी प्रोफ़ाइल अपरिवर्तित है।`,
  },
} as const;

function mapDomainToPlanCategory(option: BusinessCompareOption): string {
  switch (option.domain) {
    case 'dairy_farming':
      return 'Dairy';
    case 'retail_shop':
      return 'Kirana';
    case 'poultry_farming':
      return 'Poultry';
    case 'tailoring_garments':
      return 'Tailoring';
    case 'handloom_weaving':
      return 'Weaving';
    case 'agri_processing':
      return 'Agri Processing';
    default:
      return option.name;
  }
}

export interface AdvisorMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  data?: BusinessAdvisorOutput;
  isError?: boolean;
}

const AI_PIPELINE_STEPS = [
  {
    step: 1,
    icon: Database,
    titleEn: 'Querying district mandi pricing & regional enterprise benchmarks',
    titleTe: 'జిల్లా మండి ధరలు మరియు ప్రాంతీయ వ్యాపార బెంచ్‌మార్క్‌లను శోధిస్తున్నాము',
    detailEn: 'APMC & Agriculture Marketing localized market data indices',
    detailTe: 'APMC మార్కెట్ డేటా మరియు వ్యవసాయ మార్కెటింగ్ సూచికలు',
  },
  {
    step: 2,
    icon: Cpu,
    titleEn: 'Evaluating enterprise viability & unit economics',
    titleTe: 'యూనిట్ ఎకనామిక్స్ మరియు రిస్క్ పారామితుల విశ్లేషణ',
    detailEn: 'Evaluating margin capital, target demand, competitor density',
    detailTe: 'పెట్టుబడి మూలధనం, కేటగిరీ గిరాకీ, కాలానుగుణ మార్పులు',
  },
  {
    step: 3,
    icon: Sparkles,
    titleEn: 'Synthesizing strategic SWOT matrix & localized pricing guidance',
    titleTe: 'SWOT మ్యాట్రిక్స్ మరియు స్థానిక ధరల శ్రేణిని క్రోడీకరిస్తున్నాము',
    detailEn: 'Generating actionable differentiation and competitive moat',
    detailTe: 'పోటీదారుల విశ్లేషణ మరియు లాభదాయక వ్యాపార వ్యూహం',
  },
];

const DISTRICT_OPTIONS = [
  {
    state: 'Telangana',
    districts: ['Warangal', 'Karimnagar', 'Nalgonda', 'Nizamabad', 'Khammam', 'Mahabubnagar', 'Ranga Reddy'],
  },
  {
    state: 'Andhra Pradesh',
    districts: ['Guntur', 'Chittoor', 'West Godavari'],
  },
  {
    state: 'Maharashtra',
    districts: ['Kolhapur', 'Solapur', 'Nashik'],
  },
  {
    state: 'Karnataka',
    districts: ['Belagavi', 'Mandya', 'Dharwad'],
  },
  {
    state: 'Uttar Pradesh',
    districts: ['Varanasi', 'Gorakhpur', 'Lucknow'],
  },
  {
    state: 'Bihar',
    districts: ['Muzaffarpur', 'Patna Rural', 'Madhubani'],
  },
];

const CATEGORY_OPTIONS = [
  { id: 'Dairy', labelEn: 'Dairy Farming', labelTe: 'పాడి పరిశ్రమ' },
  { id: 'Poultry', labelEn: 'Poultry Broiler/Layer', labelTe: 'పౌల్ట్రీ పెంపకం' },
  { id: 'Kirana', labelEn: 'Kirana & General Store', labelTe: 'కిరాణా దుకాణం' },
  { id: 'Weaving', labelEn: 'Handloom & Weaving', labelTe: 'చేనేత వస్త్రాలు' },
  { id: 'Tailoring', labelEn: 'Tailoring & Garments', labelTe: 'టైలరింగ్' },
  { id: 'Agri Processing', labelEn: 'Agri / Flour Milling', labelTe: 'వ్యవసాయ మిల్లింగ్' },
  { id: 'Pottery', labelEn: 'Pottery & Clay Craft', labelTe: 'మట్టి పాత్రల తయారీ' },
  { id: 'Carpentry', labelEn: 'Carpentry & Woodwork', labelTe: 'వడ్రంగి పని' },
  { id: 'Fishery', labelEn: 'Fishery & Aquaculture', labelTe: 'చేపల పెంపకం' },
  { id: 'Auto Repair', labelEn: 'Auto & Tractor Repair', labelTe: 'ఆటో రిపేర్' },
  { id: 'Street Food', labelEn: 'Street Food / Canteen', labelTe: 'గ్రామీణ హోటల్' },
];

const SEASON_OPTIONS = [
  { id: 'Year-Round Baseline', labelEn: 'Year-Round Baseline', labelTe: 'సాధారణ వార్షిక డిమాండ్' },
  { id: 'Festive Season (Diwali / Sankranti Peak)', labelEn: 'Festive Season Peak (Diwali / Sankranti / Dussehra)', labelTe: 'పండుగల సీజన్ (దీపావళి / సంక్రాంతి)' },
  { id: 'Post-Harvest Season (Bumper Mandi Liquidity)', labelEn: 'Post-Harvest Mandi Off-Take (Bumper Liquidity)', labelTe: 'పంట కోతల అనంతర సీజన్' },
  { id: 'Summer Lean Season (Water Scarcity & Heat Stress)', labelEn: 'Summer Lean Season (Off-Peak Period)', labelTe: 'వేసవి కాలం (తక్కువ గిరాకీ)' },
];

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function BusinessAdvisorScreen() {
  const { profile, finance, language, setLanguage, dictionary, totalIncome, totalExpenses } = useApp();
  const { user, isDemo } = useAuth();
  const userId = user?.id || 'demo-user';
  const t = dictionary.businessAdvisor;
  const isTe = language === 'te';
  const isHi = language === 'hi';
  const cmpCopy = isTe ? COMPARE_COPY.te : isHi ? COMPARE_COPY.hi : COMPARE_COPY.en;

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<BusinessAdvisorOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(0);

  // PDF Export State
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportPdfSuccess, setExportPdfSuccess] = useState(false);

  // Hyper-local RAG parameters
  const [selectedLocation, setSelectedLocation] = useState<string>(profile.location || 'Warangal');
  const [selectedCategory, setSelectedCategory] = useState<string>(profile.category || 'Dairy');
  const [selectedSeason, setSelectedSeason] = useState<string>('Year-Round Baseline');

  // Interactive Conversation State
  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [inputText, setInputText] = useState('');
  const [isFollowUpLoading, setIsFollowUpLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>(normalizeLanguage(language));
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [expandedTurns, setExpandedTurns] = useState<Record<string, boolean>>({});
  const [telemetryTrigger, setTelemetryTrigger] = useState(0);
  const [autoPlayVoice, setAutoPlayVoice] = useState<boolean>(true);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [loadingTtsMsgId, setLoadingTtsMsgId] = useState<string | null>(null);
  const [ttsState, setTtsState] = useState<TtsPlaybackState>('idle');
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);

  // TriVeda Business Comparison State
  const [businessComparison, setBusinessComparison] = useState<BusinessCompareResponse | null>(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [comparisonDecision, setComparisonDecision] = useState<'idle' | 'accepted' | 'declined'>('idle');
  const [generatingSuggestedPlan, setGeneratingSuggestedPlan] = useState(false);
  const [generatedSuggestedPlan, setGeneratedSuggestedPlan] = useState<{
    plan: UnifiedBusinessPlan;
    option: BusinessCompareOption;
  } | null>(null);

  const chatBottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const voiceControllerRef = useRef<SpeechController | null>(null);
  const activeTtsStopRef = useRef<(() => void) | null>(null);
  const activeTtsControllerRef = useRef<SpeakTextResult | null>(null);
  const autoPlayVoiceRef = useRef<boolean>(true);

  const handleNewConversation = () => {
    const newId = `conv-biz-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    setActiveConversationId(newId);
    setMessages([]);
    setData(null);
  };

  const handleSelectConversation = async (convId: string) => {
    setActiveConversationId(convId);
    try {
      const stored = await fetchMessages(userId, convId);
      const mapped: AdvisorMessage[] = stored.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        timestamp: formatTime(m.timestamp),
        data: m.data,
        isError: m.isError,
      }));
      setMessages(mapped);
      const lastWithData = [...mapped].reverse().find((m) => m.data);
      if (lastWithData && lastWithData.data) {
        setData(lastWithData.data);
        if (lastWithData.data.groundedFacts?.district) {
          setSelectedLocation(lastWithData.data.groundedFacts.district);
        }
        if (lastWithData.data.groundedFacts?.category) {
          setSelectedCategory(lastWithData.data.groundedFacts.category);
        }
      }
    } catch (e) {
      console.warn('Failed to load conversation messages:', e);
    }
  };

  // Abort any active voice session when the screen unmounts so the microphone
  // is never left running in the background.
  useEffect(() => {
    const savedAutoPlay = getTtsAutoPlayPreference();
    setAutoPlayVoice(savedAutoPlay);
    autoPlayVoiceRef.current = savedAutoPlay;
    return () => {
      if (voiceControllerRef.current) {
        voiceControllerRef.current.abort();
        voiceControllerRef.current = null;
      }
      stopActiveSpeechRecognition();
      if (activeTtsControllerRef.current) {
        activeTtsControllerRef.current.stop();
        activeTtsControllerRef.current = null;
      }
      if (activeTtsStopRef.current) {
        activeTtsStopRef.current();
        activeTtsStopRef.current = null;
      }
      stopActiveTtsPlayback();
    };
  }, []);

  const stopTts = () => {
    if (activeTtsControllerRef.current) {
      activeTtsControllerRef.current.stop();
      activeTtsControllerRef.current = null;
    }
    if (activeTtsStopRef.current) {
      activeTtsStopRef.current();
      activeTtsStopRef.current = null;
    }
    stopActiveTtsPlayback();
    setPlayingMsgId(null);
    setLoadingTtsMsgId(null);
    setTtsState('idle');
    setTtsNotice(null);
  };

  // Stop speech playback immediately whenever app language switches
  useEffect(() => {
    stopTts();
  }, [language]);

  const toggleAutoPlayVoice = () => {
    const next = !autoPlayVoice;
    setAutoPlayVoice(next);
    autoPlayVoiceRef.current = next;
    setTtsAutoPlayPreference(next);
    if (!next) {
      stopTts();
    }
  };

  const playMessageSummary = async (msg: AdvisorMessage, forceReplay = false) => {
    // If replaying the exact same message that already has a controller, reuse it (zero extra API calls)
    if (forceReplay && playingMsgId === msg.id && activeTtsControllerRef.current) {
      setTtsNotice(null);
      await activeTtsControllerRef.current.replay();
      return;
    }

    stopTts();
    setPlayingMsgId(msg.id);
    setLoadingTtsMsgId(msg.id);
    setTtsState('loading');
    setTtsNotice(null);
    try {
      const replyLang = resolveReplyLanguage(msg.content, language);
      const cleanReply = stripLeakedLanguageRules(msg.content);
      const summary = buildBusinessAdvisorSpeechSummary({
        reply: cleanReply,
        district: msg.data?.groundedFacts?.district || selectedLocation,
        category: msg.data?.groundedFacts?.category || selectedCategory,
        marginCapital: profile.marginCapital || 100000,
        pricingBand: msg.data?.pricingSuggestion?.recommendedBand || data?.pricingSuggestion?.recommendedBand,
        language: replyLang,
      });
      const headers = await getClientAuthHeaders();
      const playback = await speakTextWithGeminiFallback({
        text: summary,
        language: replyLang,
        headers,
        onStateChange: (nextState, detail) => {
          setTtsState(nextState);
          if (nextState === 'loading') {
            setLoadingTtsMsgId(msg.id);
            setPlayingMsgId(msg.id);
          } else {
            setLoadingTtsMsgId((curr) => (curr === msg.id ? null : curr));
          }
          if (nextState === 'no_voice') {
            setTtsNotice(detail || NO_VOICE_HONEST_MESSAGE);
          } else if (nextState === 'autoplay_blocked') {
            setTtsNotice(
              isTe
                ? 'ఆటో-ప్లే ఆపబడింది. వినడానికి "వినండి" నొక్కండి.'
                : isHi
                  ? 'ऑटो-प्ले रुका है। सुनने के लिए "सुनें" दबाएं।'
                  : 'Auto-play blocked by browser. Tap Listen to play.'
            );
          } else if (nextState === 'error') {
            setTtsNotice(
              detail ||
                (isTe
                  ? 'ఆడియో ప్లే చేయడంలో సమస్య.'
                  : isHi
                    ? 'ऑडियो चलाने में समस्या।'
                    : 'Unable to play audio.')
            );
          } else if (nextState === 'playing' || nextState === 'paused') {
            setTtsNotice(null);
            setPlayingMsgId(msg.id);
          }
        },
        onEnd: () => {
          setLoadingTtsMsgId((curr) => (curr === msg.id ? null : curr));
          setPlayingMsgId((curr) => (curr === msg.id ? null : curr));
          activeTtsStopRef.current = null;
        },
      });
      activeTtsControllerRef.current = playback;
      activeTtsStopRef.current = playback.stop;
      setLoadingTtsMsgId(null);
      if (playback.state === 'no_voice') {
        setTtsState('no_voice');
        setTtsNotice(playback.message || NO_VOICE_HONEST_MESSAGE);
        setPlayingMsgId(msg.id);
      } else if (playback.state === 'autoplay_blocked') {
        setTtsState('autoplay_blocked');
        setPlayingMsgId(msg.id);
      } else if (playback.provider === 'text-only' && playback.state === 'idle') {
        setPlayingMsgId(null);
      }
    } catch {
      setLoadingTtsMsgId(null);
      setPlayingMsgId(null);
      setTtsState('error');
    }
  };

  const handlePauseOrResumeTts = async (msg: AdvisorMessage) => {
    const controller = activeTtsControllerRef.current;
    if (!controller || playingMsgId !== msg.id) {
      await playMessageSummary(msg);
      return;
    }
    if (ttsState === 'playing') {
      controller.pause();
    } else if (ttsState === 'paused') {
      await controller.resume();
    } else if (ttsState === 'autoplay_blocked') {
      await controller.play();
    } else {
      await controller.replay();
    }
  };

  // Sync with profile initially if profile changes
  useEffect(() => {
    if (profile.location) setSelectedLocation(profile.location);
    if (profile.category) setSelectedCategory(profile.category);
  }, [profile.location, profile.category]);

  // Cycle through multi-step thinking state when initial loading
  useEffect(() => {
    if (!loading) {
      setActiveStep(0);
      return;
    }
    const interval = setInterval(() => {
      setActiveStep((prev) => (prev < 2 ? prev + 1 : prev));
    }, 600);
    return () => clearInterval(interval);
  }, [loading]);

  // Auto-scroll chat to latest message
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isFollowUpLoading]);

  // Dynamic suggested questions based on selected category
  const getSuggestedQuestions = () => {
    const cat = selectedCategory.toLowerCase();
    if (cat.includes('dairy') || cat.includes('పాడి')) {
      return [
        { en: 'What if I expand to the next village?', te: 'సమీప గ్రామానికి విస్తరిస్తే మార్కెట్ ఎలా ఉంటుంది?' },
        { en: 'Where can I buy feed & fodder cheaper?', te: 'దాణా & పచ్చిగడ్డి తక్కువ ధరకు ఎక్కడ లభిస్తుంది?' },
        { en: 'Which government scheme gives subsidy for cows?', te: 'పాడి పరిశ్రమకు ఏ ప్రభుత్వ పథకం సబ్సిడీ ఇస్తుంది?' },
        { en: 'How to manage milk yield during summer heat?', te: 'వేసవిలో పాల దిగుబడి తగ్గకుండా ఎలాంటి జాగ్రత్తలు తీసుకోవాలి?' },
      ];
    }
    if (cat.includes('kirana') || cat.includes('grocery') || cat.includes('కిరాణా')) {
      return [
        { en: 'What if I open another branch in the next village?', te: 'పక్క గ్రామంలో మరో బ్రాంచ్ తెరిస్తే ఎలా ఉంటుంది?' },
        { en: 'Where can I procure wholesale stock at mandi rates?', te: 'హోల్‌సేల్ సరుకులు తక్కువ ధరకు ఎక్కడ కొనుగోలు చేయవచ్చు?' },
        { en: 'How can I reduce customer credit (బాకీలు)?', te: 'కస్టమర్ల అప్పులు బాకీలు త్వరగా ఎలా వసూలు చేయాలి?' },
        { en: 'What inventory should I stock for festive season?', te: 'పండుగల సీజన్ కోసం ఏ వస్తువులు ఎక్కువ నిల్వ చేయాలి?' },
      ];
    }
    if (cat.includes('weaving') || cat.includes('handloom') || cat.includes('చేనేత')) {
      return [
        { en: 'How to supply directly to city boutiques without brokers?', te: 'దళారులు లేకుండా నగరాల్లోని షోరూమ్‌లకు ఎలా విక్రయించాలి?' },
        { en: 'Where to procure quality silk yarn and natural dyes cheaper?', te: 'పట్టు నూలు & రంగులు నాణ్యమైనవి తక్కువ ధరకు ఎక్కడ దొరుకుతాయి?' },
        { en: 'Can I get working capital under Mudra Weavers Card?', te: 'చేనేత కార్డ్ లేదా ముద్ర కింద తక్కువ వడ్డీ రుణం లభిస్తుందా?' },
        { en: 'What designs have the highest demand this wedding season?', te: 'పెళ్లిళ్ల సీజన్‌లో ఎలాంటి డిజైన్లకు ఎక్కువ గిరాకీ ఉంటుంది?' },
      ];
    }
    return [
      { en: 'What if I expand to the next village?', te: 'సమీప గ్రామానికి విస్తరిస్తే మార్కెట్ ఎలా ఉంటుంది?' },
      { en: 'Where can I buy raw materials cheaper?', te: 'ముడిసరుకు తక్కువ ధరకు ఎక్కడ లభిస్తుంది?' },
      { en: 'What government scheme supports my business expansion?', te: 'నా వ్యాపార విస్తరణకు ఏ ప్రభుత్వ పథకం మద్దతు ఇస్తుంది?' },
      { en: 'How to maintain high profit margins during off-season?', te: 'ఆఫ్-సీజన్‌లో లాభాలను ఎలా కాపాడుకోవాలి?' },
    ];
  };

  // Generate and export Business Analysis PDF
  const handleExportPdf = () => {
    try {
      setExportingPdf(true);

      const marginVal = profile.marginCapital || finance.marginCapital || 100000;
      const projectCostVal = finance.projectCost || 1000000;
      const loanVal = finance.loanAmount || 900000;
      const monthlyRev = totalIncome > 0 ? totalIncome : 120000;
      const monthlyExp = totalExpenses > 0 ? totalExpenses : 70000;

      // Deterministic feasibility assessment
      const feasibility = evaluateBusinessFeasibility({
        category: selectedCategory,
        location: selectedLocation,
        marginCapital: marginVal,
        projectCost: projectCostVal,
        loanAmount: loanVal,
        monthlyRevenueEstimate: monthlyRev,
        monthlyExpenseEstimate: monthlyExp,
      });

      // Deterministic scenario comparison suite
      const scenarios = runScenarioComparisonSuite({
        marginCapital: marginVal,
        projectCost: projectCostVal,
        loanAmount: loanVal,
        baseMonthlyRevenue: monthlyRev,
        baseMonthlyExpense: monthlyExp,
        interestRateAnnual: 8.5,
        tenureYears: 5,
      });

      // Deterministic 5-year projections
      const multiYearProjections = calculateMultiYearProjection({
        marginCapital: marginVal,
        projectCost: projectCostVal,
        loanAmount: loanVal,
        baseMonthlyRevenue: monthlyRev,
        baseMonthlyExpense: monthlyExp,
        interestRateAnnual: 8.5,
        tenureYears: 5,
        moratoriumMonths: 6,
      });

      // Missing information checklist
      const missingInformation = evaluateMissingInformation({
        name: profile.name,
        businessName: profile.businessName,
        category: selectedCategory,
        location: selectedLocation,
        marginCapital: marginVal,
        hasUdyamRegistration: profile.hasUdyamRegistration,
      });

      const exportData: BusinessAnalysisReportData = {
        businessName: profile.businessName || (isDemo ? 'Sharma Dairy Farm' : `${profile.name || user?.name || 'My'} Enterprises`),
        promoterName: profile.name || user?.name || user?.email?.split('@')[0] || (isDemo ? 'Anita Sharma' : 'Entrepreneur'),
        category: selectedCategory,
        location: selectedLocation,
        projectCost: projectCostVal,
        promoterMargin: marginVal,
        loanAmount: loanVal,
        advisorOutput: data,
        season: selectedSeason,
        feasibility,
        scenarios,
        multiYearProjections,
        missingInformation,
        language: (isTe ? 'te' : isHi ? 'hi' : 'en') as 'en' | 'te',
        providerUsed: data?.providerUsed || 'Live Advisory Engine',
        sourcesUsed: data?.sourcesUsed,
      };

      exportBusinessAnalysisToPdf(exportData);
      setExportPdfSuccess(true);
      setTimeout(() => setExportPdfSuccess(false), 3000);
    } catch (err: any) {
      console.error('Failed to export Business Analysis PDF:', err);
    } finally {
      setExportingPdf(false);
    }
  };

  // Primary initial analysis
  const runAnalysis = async (
    loc = selectedLocation,
    cat = selectedCategory,
    season = selectedSeason,
    resetChat = true
  ) => {
    setLoading(true);
    setError(null);
    setActiveStep(0);
    try {
      const queryForLang = season !== 'Year-Round Baseline' ? season : undefined;
      const replyLang = resolveReplyLanguage(queryForLang, language);
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/business-advisor', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          location: loc,
          category: cat,
          marginCapital: profile.marginCapital || 100000,
          language: replyLang,
          userQuery: queryForLang,
          history: [],
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to fetch business advisory');
      }

      const result: BusinessAdvisorOutput = await res.json();
      if (typeof result.reply === 'string') {
        result.reply = stripLeakedLanguageRules(result.reply);
      }
      setData(result);

      if (resetChat) {
        const newConvId = `conv-biz-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
        setActiveConversationId(newConvId);

        const initialUserMsg: AdvisorMessage = {
          id: `init-user-${Date.now()}`,
          role: 'user',
          content: isTe
            ? `${loc} పరిధిలో ₹${(profile.marginCapital || 100000).toLocaleString('en-IN')} పెట్టుబడితో ${cat} వ్యాపార సాధ్యాసాధ్యాల విశ్లేషణ (${season !== 'Year-Round Baseline' ? season : 'వార్షిక గిరాకీ'}).`
            : `Business viability evaluation for ${cat} in ${loc} with ₹${(profile.marginCapital || 100000).toLocaleString('en-IN')} margin capital (${season !== 'Year-Round Baseline' ? season : 'Year-Round'}).`,
          timestamp: formatTime(Date.now()),
        };

        const initialAiMsg: AdvisorMessage = {
          id: `init-ai-${Date.now()}`,
          role: 'assistant',
          content: result.reply || `${result.marketReach.headline}. ${result.marketReach.details}`,
          timestamp: formatTime(Date.now()),
          data: result,
        };

        setMessages([initialUserMsg, initialAiMsg]);
        if (autoPlayVoiceRef.current) {
          void playMessageSummary(initialAiMsg);
        }

        // Persist initial conversation session
        if (userId) {
          const title = `${cat} in ${loc}`;
          await saveMessage(
            userId,
            newConvId,
            {
              id: initialUserMsg.id,
              role: 'user',
              content: initialUserMsg.content,
              timestamp: Date.now() - 1000,
              language,
            },
            {
              id: newConvId,
              advisorType: 'business',
              title,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              language,
              messageCount: 1,
              lastSnippet: initialUserMsg.content.substring(0, 80),
            }
          );

          await saveMessage(
            userId,
            newConvId,
            {
              id: initialAiMsg.id,
              role: 'assistant',
              content: initialAiMsg.content,
              timestamp: Date.now(),
              language,
              data: result,
            },
            {
              id: newConvId,
              advisorType: 'business',
              updatedAt: Date.now(),
              messageCount: 2,
              lastSnippet: (result.reply || initialAiMsg.content).substring(0, 80),
            }
          );
        }
      }
    } catch (err: any) {
      console.error('Advisor error:', err);
      setError(err?.message || 'Error running advisory');
    } finally {
      setLoading(false);
      setTelemetryTrigger((prev) => prev + 1);
    }
  };

  // Trigger Business Comparison against TriVeda backend (gracefully degrades if offline)
  const fetchBusinessComparison = async (queryText: string) => {
    setComparisonLoading(true);
    setComparisonDecision('idle');
    setGeneratedSuggestedPlan(null);
    try {
      const apiBase = resolveTrivedaApiBase();
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const monthlyCashFlowRupees = Math.max(0, Math.round(totalIncome - totalExpenses));
      const res = await fetch(`${apiBase}/triveda/business-compare`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          profile: {
            name: profile.name,
            businessName: profile.businessName,
            location: selectedLocation,
            category: selectedCategory,
            gender: profile.gender || 'female',
            marginCapital: profile.marginCapital ?? 50000,
            hasActiveLoan: Boolean(profile.hasActiveLoan),
            isNewEnterprise: profile.isNewEnterprise,
          },
          user_query: queryText,
          cash_flow_monthly_paise: monthlyCashFlowRupees * 100,
          top_k: 3,
        }),
      });
      if (!res.ok) {
        return;
      }
      const result: BusinessCompareResponse = await res.json();
      setBusinessComparison(result);
    } catch {
      // Gracefully degrade when offline or backend unreachable
    } finally {
      setComparisonLoading(false);
    }
  };

  // Accept suggested alternative -> generate plan & enable PDF export WITHOUT modifying saved profile
  const handleAcceptSuggestedPlan = async () => {
    const suggested = businessComparison?.top_options?.[0];
    if (!suggested || generatingSuggestedPlan) return;

    setComparisonDecision('accepted');
    setGeneratingSuggestedPlan(true);

    const planCategory = mapDomainToPlanCategory(suggested);
    const startupRupees = Math.round(suggested.startup_cost_paise / 100);
    const marginRupees = Math.round((suggested.own_money_used_paise ?? suggested.margin_used_paise) / 100);
    const loanRupees = Math.round(suggested.loan_needed_paise / 100);
    const totalMarginPaise = businessComparison?.margin_capital_paise ?? Math.round((profile.marginCapital || 0) * 100);
    const comparisonResponse = businessComparison
      ? {
          ...businessComparison,
          margin_capital_paise: totalMarginPaise,
        }
      : {
          margin_capital_paise: totalMarginPaise,
        };

    const payload: BusinessPlanRequest = {
      entrepreneurName: profile.name || user?.name || 'Entrepreneur',
      businessName: `${suggested.name} (Draft Plan)`,
      location: selectedLocation,
      category: planCategory,
      gender: profile.gender || 'female',
      socialCategory: profile.socialCategory || 'OBC',
      annualFamilyIncome: profile.annualFamilyIncome,
      isNewEnterprise: true,
      marginCapital: marginRupees,
      loanAmount: loanRupees,
      projectCost: startupRupees,
      monthlyRevenueEstimate: totalIncome > 0 ? totalIncome : undefined,
      monthlyExpenseEstimate: totalExpenses > 0 ? totalExpenses : undefined,
      language: (isTe ? 'te' : isHi ? 'hi' : 'en') as 'en' | 'te',
      hasUdyamRegistration: profile.hasUdyamRegistration,
    };

    try {
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/business-plan', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      const rawPlanData: UnifiedBusinessPlan = res.ok
        ? await res.json()
        : generateUnifiedBusinessPlan(payload);
      const planData = applyComparisonCardToPlan(rawPlanData, suggested, comparisonResponse);

      setGeneratedSuggestedPlan({ plan: planData, option: suggested });
      exportPlanToPdf(planData, language);

      setMessages((prev) => [
        ...prev,
        {
          id: `biz-plan-yes-${Date.now()}`,
          role: 'assistant',
          content: cmpCopy.acceptedChatMsg(localizeBusinessName(suggested.name, language)),
          timestamp: formatTime(Date.now()),
        },
      ]);
    } catch {
      const fallback = applyComparisonCardToPlan(generateUnifiedBusinessPlan(payload), suggested, comparisonResponse);
      setGeneratedSuggestedPlan({ plan: fallback, option: suggested });
      setMessages((prev) => [
        ...prev,
        {
          id: `biz-plan-fallback-${Date.now()}`,
          role: 'assistant',
          content: cmpCopy.fallbackChatMsg(localizeBusinessName(suggested.name, language)),
          timestamp: formatTime(Date.now()),
        },
      ]);
    } finally {
      setGeneratingSuggestedPlan(false);
    }
  };

  // Decline suggested alternative -> keep user's original choice cleanly
  const handleDeclineSuggestedPlan = () => {
    const originalName = localizeBusinessName(
      businessComparison?.requested_option?.name || selectedCategory,
      language
    );
    setComparisonDecision('declined');
    setMessages((prev) => [
      ...prev,
      {
        id: `biz-plan-no-${Date.now()}`,
        role: 'assistant',
        content: cmpCopy.declinedChatMsg(originalName),
        timestamp: formatTime(Date.now()),
      },
    ]);
  };

  // Send a follow-up conversational question
  const handleSendFollowUp = async (questionText: string) => {
    const cleanText = questionText.trim();
    if (!cleanText || isFollowUpLoading) return;

    setInputText('');

    // Handle direct Yes / No text or voice reply when alternative comparison awaits decision
    if (businessComparison?.alternative_beats_choice && comparisonDecision === 'idle') {
      const decision = parseYesNoReply(cleanText);
      if (decision) {
        const userReplyMsg: AdvisorMessage = {
          id: `user-decision-${Date.now()}`,
          role: 'user',
          content: cleanText,
          timestamp: formatTime(Date.now()),
        };
        setMessages((prev) => [...prev, userReplyMsg]);
        if (decision === 'yes') {
          await handleAcceptSuggestedPlan();
        } else {
          handleDeclineSuggestedPlan();
        }
        return;
      }
    }

    // Handle requests to explain the entire business plan cleanly
    if (isExplainPlanQuery(cleanText)) {
      const replyLang = resolveReplyLanguage(cleanText, language);
      const userPlanMsg: AdvisorMessage = {
        id: `user-plan-${Date.now()}`,
        role: 'user',
        content: cleanText,
        timestamp: formatTime(Date.now()),
      };
      const planHint =
        replyLang === 'te'
          ? 'మీ పూర్తి బిజినెస్ ప్లాన్‌ను చూడటానికి మరియు PDF డౌన్‌లోడ్ చేయడానికి ఎగువన ఉన్న **Business Plan** ట్యాబ్‌ను తెరవండి. అక్కడ మీరు మూలధన విభజన, EMI షెడ్యూల్, పథకాల అర్హత మరియు రిస్క్ వివరాలను ఒకే చోట చూడవచ్చు.'
          : replyLang === 'hi'
            ? 'अपनी पूरी व्यापार योजना देखने और PDF डाउनलोड करने के लिए ऊपर **Business Plan** टैब खोलें। वहाँ आप पूंजी वितरण, EMI अनुसूची, योजना पात्रता और जोखिम सारांश एक साथ देख सकते हैं।'
            : 'Open the **Business Plan** tab above to view and export your complete bank-ready plan — including capital deployment, EMI schedule, eligible schemes, and risk summary in one place.';
      const hintMsg: AdvisorMessage = {
        id: `ai-plan-hint-${Date.now()}`,
        role: 'assistant',
        content: planHint,
        timestamp: formatTime(Date.now()),
      };
      setMessages((prev) => [...prev, userPlanMsg, hintMsg]);
      if (autoPlayVoiceRef.current) {
        void playMessageSummary(hintMsg);
      }
      return;
    }

    // In parallel, run deterministic business comparison when asking to start/plan a business
    if (isStartOrPlanBusinessQuery(cleanText)) {
      void fetchBusinessComparison(cleanText);
    }

    let convId = activeConversationId;
    const isNewConv = !convId;
    if (!convId) {
      convId = `conv-biz-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
      setActiveConversationId(convId);
    }

    const userMessage: AdvisorMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: cleanText,
      timestamp: formatTime(Date.now()),
    };

    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setIsFollowUpLoading(true);

    // Persist user message
    if (userId) {
      await saveMessage(
        userId,
        convId,
        {
          id: userMessage.id,
          role: 'user',
          content: cleanText,
          timestamp: Date.now(),
          language,
        },
        {
          id: convId,
          advisorType: 'business',
          title: isNewConv || messages.length <= 1 ? cleanText.substring(0, 45) : undefined,
          createdAt: isNewConv ? Date.now() : undefined,
          updatedAt: Date.now(),
          language,
          messageCount: updatedMessages.length,
          lastSnippet: cleanText.substring(0, 80),
        }
      );
    }

    try {
      // Build conversation history array
      const historyPayload = updatedMessages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const replyLang = resolveReplyLanguage(cleanText, language);
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/business-advisor', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          location: selectedLocation,
          category: selectedCategory,
          marginCapital: profile.marginCapital || 100000,
          language: replyLang,
          userQuery: cleanText,
          history: historyPayload,
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to retrieve follow-up answer');
      }

      const result: BusinessAdvisorOutput = await res.json();
      if (typeof result.reply === 'string') {
        result.reply = stripLeakedLanguageRules(result.reply);
      }
      setData(result); // Update diagnostics with latest response

      const aiMessage: AdvisorMessage = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        content: stripLeakedLanguageRules(result.reply || `${result.marketReach.headline}. ${result.marketReach.details}`),
        timestamp: formatTime(Date.now()),
        data: result,
      };

      setMessages((prev) => [...prev, aiMessage]);
      if (autoPlayVoiceRef.current) {
        void playMessageSummary(aiMessage);
      }

      // Persist assistant message
      if (userId && convId) {
        await saveMessage(
          userId,
          convId,
          {
            id: aiMessage.id,
            role: 'assistant',
            content: aiMessage.content,
            timestamp: Date.now(),
            language,
            data: result,
          },
          {
            id: convId,
            advisorType: 'business',
            updatedAt: Date.now(),
            messageCount: updatedMessages.length + 1,
            lastSnippet: (result.reply || aiMessage.content).substring(0, 80),
          }
        );
      }
    } catch (err: any) {
      console.error('Follow-up error:', err);
      const errorMessage: AdvisorMessage = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: isTe
          ? 'సలహాదారు సమాధానం పొందడంలో సమస్య ఏర్పడింది. దయచేసి మళ్ళీ ప్రయత్నించండి.'
          : 'Unable to retrieve answer. Please check your network and try again.',
        isError: true,
        timestamp: formatTime(Date.now()),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsFollowUpLoading(false);
      setTelemetryTrigger((prev) => prev + 1);
    }
  };

  // Retry the last user question if an error occurred
  const handleRetry = (errIndex: number) => {
    // Find the user query that preceded this error
    let userQuery = '';
    for (let i = errIndex - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        userQuery = messages[i].content;
        break;
      }
    }

    if (!userQuery) return;

    // Remove the error message and re-send
    setMessages((prev) => prev.filter((_, idx) => idx !== errIndex));
    handleSendFollowUp(userQuery);
  };

  // Keep voice language strictly unified with the single app language setting
  useEffect(() => {
    setVoiceLanguage(normalizeLanguage(language));
  }, [language]);

  // Voice Input handler:
  // 1. Record audio via MediaRecorder & transcribe on server (Groq Whisper)
  // 2. Populate inputText and focus for user review (never auto-send)
  // 3. Fall back to browser SpeechRecognition if MediaRecorder is unsupported or server fails
  const handleToggleVoice = async () => {
    setVoiceError(null);
    // Stop spoken playback immediately when the user starts speaking
    stopTts();

    // If already listening, stop recording / recognition
    if (isListening) {
      if (voiceControllerRef.current) {
        voiceControllerRef.current.stop();
        voiceControllerRef.current = null;
      }
      setIsListening(false);
      return;
    }

    const startBrowserSpeechFallback = () => {
      if (!isSpeechRecognitionSupported()) {
        setIsListening(false);
        setVoiceError(getSpeechErrorMessage('unsupported', voiceLanguage));
        return;
      }

      setIsListening(true);
      const controller = startSpeechListening({
        language: voiceLanguage,
        onInterim: (interim) => {
          if (interim) {
            setInputText(interim);
          }
        },
        onResult: (transcript: string) => {
          if (transcript) {
            setInputText(transcript);
          }
        },
        onError: (_code, message) => {
          setIsListening(false);
          voiceControllerRef.current = null;
          setVoiceError(message);
        },
        onEnd: () => {
          setIsListening(false);
          voiceControllerRef.current = null;
          inputRef.current?.focus();
        },
      });

      if (controller) {
        voiceControllerRef.current = controller;
      } else {
        setIsListening(false);
      }
    };

    // 1. Primary: Browser MediaRecorder -> /api/voice/transcribe (Groq Whisper)
    if (isMediaRecordingSupported()) {
      try {
        setIsListening(true);
        const recorder = await startAudioRecordingFallback({
          language: voiceLanguage,
          onProcessing: () => {
            setIsListening(false);
            setIsTranscribing(true);
          },
          onResult: (transcribedText) => {
            setIsListening(false);
            setIsTranscribing(false);
            voiceControllerRef.current = null;
            if (transcribedText) {
              setInputText(transcribedText);
              inputRef.current?.focus();
            }
          },
          onError: (err) => {
            setIsListening(false);
            setIsTranscribing(false);
            voiceControllerRef.current = null;
            const errMsg = String(err?.message || '');
            if (/denied|not-allowed|permission/i.test(errMsg)) {
              setVoiceError(errMsg);
            } else if (isSpeechRecognitionSupported()) {
              startBrowserSpeechFallback();
            } else {
              setVoiceError(errMsg || (isTe ? 'వాయిస్ రికార్డింగ్‌లో సమస్య ఏర్పడింది.' : 'Voice recording failed.'));
            }
          },
        });
        voiceControllerRef.current = recorder;
        return;
      } catch (e: any) {
        setIsListening(false);
        setIsTranscribing(false);
        voiceControllerRef.current = null;
        const msg = String(e?.message || '');
        if (/denied|not-allowed|permission/i.test(msg)) {
          setVoiceError(msg);
          return;
        }
        // Fall through to browser SpeechRecognition fallback
      }
    }

    // 2. Fallback: Browser SpeechRecognition
    startBrowserSpeechFallback();
  };

  // Run automatically on first load if not loaded yet
  useEffect(() => {
    if (!data && !loading) {
      runAnalysis(selectedLocation, selectedCategory, selectedSeason, true);
    }
  }, [language]);

  return (
    <div className="flex flex-col gap-6">
      {/* Grounding Source Attribution Banner */}
      <div className="rounded-2xl border bg-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-emerald-500/20 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 shrink-0">
            <Database className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-bold text-foreground">
                {isTe
                  ? 'హైపర్-లోకల్ మార్కెట్ ఇంటెలిజెన్స్'
                  : 'Hyper-Local Market Intelligence'}
              </p>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {isTe ? 'ప్రత్యక్ష APMC మార్కెట్ బెంచ్‌మార్క్‌లు' : 'Live APMC Market Benchmarks'}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {isTe
                ? 'తెలంగాణ, ఆంధ్రప్రదేశ్ జిల్లాల మండి ధరలు, కాలానుగుణ మార్పులు మరియు మార్కెట్ విశ్లేషణ.'
                : 'Grounding across 22+ agricultural districts. Evaluates real-time mandi prices and seasonal demand.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistoryModal(true)}
            className="flex items-center gap-1.5 shrink-0 bg-card font-semibold text-xs border-border hover:bg-muted transition-all cursor-pointer shadow-xs"
          >
            <Clock className="size-3.5 text-primary" />
            <span>{isTe ? 'సంభాషణల చరిత్ర' : 'Chat History'}</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleNewConversation}
            className="flex items-center gap-1.5 shrink-0 bg-card font-semibold text-xs border-border hover:bg-muted transition-all cursor-pointer shadow-xs"
          >
            <Plus className="size-3.5" />
            <span>{isTe ? 'కొత్త సంభాషణ' : 'New Chat'}</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleExportPdf}
            disabled={exportingPdf || loading}
            className="flex items-center gap-1.5 shrink-0 bg-card font-semibold text-xs border-emerald-500/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-all cursor-pointer shadow-xs"
          >
            <Download className={`size-3.5 ${exportingPdf ? 'animate-bounce' : ''}`} />
            <span>
              {exportingPdf
                ? isTe
                  ? 'పిడిఎఫ్ రూపొందుతోంది...'
                  : 'Generating PDF...'
                : exportPdfSuccess
                ? isTe
                  ? 'డౌన్‌లోడ్ పూర్తయింది!'
                  : 'Downloaded!'
                : isTe
                ? 'అడ్వైజరీ రిపోర్ట్ (PDF)'
                : 'Download Advisory Report (PDF)'}
            </span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => runAnalysis(selectedLocation, selectedCategory, selectedSeason, true)}
            disabled={loading || isFollowUpLoading}
            className="flex items-center gap-1.5 shrink-0 bg-card font-semibold text-xs border-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/30 transition-all cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? t.analyzingText : isTe ? 'కొత్త విశ్లేషణ' : 'New Analysis'}</span>
          </Button>
        </div>
      </div>

      {/* AI & Voice Provider API Limit Bar */}
      <ApiLimitBar />

      {/* Climate & Events Radar Panel */}
      <ClimateEventsPanel />

      {/* Hyper-Local District, Category & Seasonality Explorer */}
      <div className="rounded-2xl border bg-card p-4 sm:p-5 shadow-xs flex flex-col gap-4">
        <div className="flex items-center justify-between border-b pb-3">
          <div className="flex items-center gap-2">
            <Compass className="size-4 text-primary" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground font-sora">
              {isTe ? 'స్థానిక మార్కెట్ ఫిల్టర్లు' : isHi ? 'स्थानीय बाज़ार फ़िल्टर' : 'Local Market Filters'}
            </h3>
          </div>
          <span className="text-[11px] text-muted-foreground">
            {isTe ? 'వివరాలను మార్చి మళ్ళీ చూడండి' : isHi ? 'ज़िला, व्यापार या मौसम बदलकर देखें' : 'Change district, business, or season to refresh'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* District Select */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <MapPin className="size-3 text-primary" />
              {isTe ? 'జిల్లా & రాష్ట్రం' : 'District & State'}
            </label>
            <select
              value={selectedLocation}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedLocation(val);
                runAnalysis(val, selectedCategory, selectedSeason, true);
              }}
              disabled={loading || isFollowUpLoading}
              className="w-full rounded-lg border bg-background px-3 py-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {DISTRICT_OPTIONS.map((group) => (
                <optgroup key={group.state} label={group.state}>
                  {group.districts.map((d) => (
                    <option key={d} value={d}>
                      {d} ({group.state})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          {/* Category Select */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <Layers className="size-3 text-primary" />
              {isTe ? 'వ్యాపార విభాగం' : 'Business Category'}
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedCategory(val);
                runAnalysis(selectedLocation, val, selectedSeason, true);
              }}
              disabled={loading || isFollowUpLoading}
              className="w-full rounded-lg border bg-background px-3 py-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.id} value={c.id}>
                  {isTe ? c.labelTe : c.labelEn}
                </option>
              ))}
            </select>
          </div>

          {/* Seasonality / Mandi Trend Select */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
              <Calendar className="size-3 text-primary" />
              {isTe ? 'కాలానుగుణ మండి స్థితి' : 'Seasonality & Mandi Context'}
            </label>
            <select
              value={selectedSeason}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedSeason(val);
                runAnalysis(selectedLocation, selectedCategory, val, true);
              }}
              disabled={loading || isFollowUpLoading}
              className="w-full rounded-lg border bg-background px-3 py-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {SEASON_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {isTe ? s.labelTe : s.labelEn}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Dynamic Multi-Step AI Thinking State (Initial Load) */}
      {loading && (
        <div className="rounded-2xl border bg-card p-8 sm:p-10 shadow-xs flex flex-col items-center justify-center min-h-[380px] page-enter">
          <div className="relative flex items-center justify-center mb-4">
            <div className="size-16 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
            <Sparkles className="size-7 text-primary absolute animate-pulse" />
          </div>

          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary mb-2">
              <span className="size-2 rounded-full bg-primary animate-ping" />
              <span>Multi-Agent Synthesis</span>
            </div>
            <h3 className="text-lg font-bold font-sora text-foreground">
              {t.analyzingText}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground max-w-md">
              {isTe
                ? 'మీ ప్రాంతపు జనాభా గిరాకీ, పోటీదారుల సంఖ్య మరియు ధరల బెంచ్‌మార్క్‌లను క్రోడీకరిస్తున్నాము...'
                : 'Cross-referencing rural consumer density, competitor presence, and typical margin thresholds...'}
            </p>
          </div>

          {/* Interactive Step Visualizer */}
          <div className="w-full max-w-lg space-y-3 bg-muted/30 rounded-xl p-4 border border-border/50">
            {AI_PIPELINE_STEPS.map((step, idx) => {
              const isCompleted = activeStep > idx;
              const isCurrent = activeStep === idx;
              const StepIcon = step.icon;

              return (
                <div
                  key={step.step}
                  className={`flex items-start gap-3 p-2.5 rounded-lg transition-all duration-300 ${
                    isCurrent
                      ? 'bg-primary/10 border border-primary/30 shadow-xs'
                      : isCompleted
                      ? 'opacity-80 bg-background/50'
                      : 'opacity-40'
                  }`}
                >
                  <div
                    className={`size-7 rounded-lg grid place-items-center text-xs font-bold shrink-0 mt-0.5 ${
                      isCompleted
                        ? 'bg-emerald-500 text-white'
                        : isCurrent
                        ? 'bg-primary text-primary-foreground animate-pulse'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {isCompleted ? <CheckCircle2 className="size-4" /> : <StepIcon className="size-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-xs font-semibold ${isCurrent ? 'text-primary' : 'text-foreground'}`}>
                      {isTe ? step.titleTe : step.titleEn}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {isTe ? step.detailTe : step.detailEn}
                    </p>
                  </div>
                  {isCurrent && (
                    <span className="text-[10px] font-bold text-primary animate-pulse shrink-0">
                      Processing...
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Initial Error Banner */}
      {!loading && error && messages.length === 0 && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 flex flex-col items-center justify-center text-center gap-3">
          <AlertCircle className="size-8 text-destructive" />
          <p className="text-sm font-semibold text-destructive">{error}</p>
          <Button size="sm" onClick={() => runAnalysis()} className="mt-2 cursor-pointer">
            <RefreshCw className="size-3.5 mr-1.5" />
            {isTe ? 'మళ్ళీ ప్రయత్నించండి' : 'Retry Advisory'}
          </Button>
        </div>
      )}

      {/* Dynamic Multi-Step AI Thinking State (Initial Full-screen Load) */}
      {loading && messages.length === 0 && (
        <div className="rounded-2xl border bg-card p-8 sm:p-10 shadow-xs flex flex-col items-center justify-center min-h-[380px] page-enter">
          <div className="relative flex items-center justify-center mb-4">
            <div className="size-16 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
            <Sparkles className="size-7 text-primary absolute animate-pulse" />
          </div>

          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary mb-2">
              <span className="size-2 rounded-full bg-primary animate-ping" />
              <span>Multi-Agent Synthesis</span>
            </div>
            <h3 className="text-lg font-bold font-sora text-foreground">
              {t.analyzingText}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground max-w-md">
              {isTe
                ? 'మీ ప్రాంతపు జనాభా గిరాకీ, పోటీదారుల సంఖ్య మరియు ధరల బెంచ్‌మార్క్‌లను క్రోడీకరిస్తున్నాము...'
                : 'Cross-referencing rural consumer density, competitor presence, and typical margin thresholds...'}
            </p>
          </div>

          {/* Interactive Step Visualizer */}
          <div className="w-full max-w-lg space-y-3 bg-muted/30 rounded-xl p-4 border border-border/50">
            {AI_PIPELINE_STEPS.map((step, idx) => {
              const isCompleted = activeStep > idx;
              const isCurrent = activeStep === idx;
              const StepIcon = step.icon;

              return (
                <div
                  key={step.step}
                  className={`flex items-start gap-3 p-2.5 rounded-lg transition-all duration-300 ${
                    isCurrent
                      ? 'bg-primary/10 border border-primary/30 shadow-xs'
                      : isCompleted
                      ? 'opacity-80 bg-background/50'
                      : 'opacity-40'
                  }`}
                >
                  <div
                    className={`size-7 rounded-lg grid place-items-center text-xs font-bold shrink-0 mt-0.5 ${
                      isCompleted
                        ? 'bg-emerald-500 text-white'
                        : isCurrent
                        ? 'bg-primary text-primary-foreground animate-pulse'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {isCompleted ? <CheckCircle2 className="size-4" /> : <StepIcon className="size-4" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-xs font-semibold ${isCurrent ? 'text-primary' : 'text-foreground'}`}>
                      {isTe ? step.titleTe : step.titleEn}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {isTe ? step.detailTe : step.detailEn}
                    </p>
                  </div>
                  {isCurrent && (
                    <span className="text-[10px] font-bold text-primary animate-pulse shrink-0">
                      Processing...
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CORE FEATURE: Business Intelligence Workspace (Split Layout) */}
      {(!loading || messages.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Interactive Conversation Stream */}
          <div className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
            <div className="rounded-2xl border bg-card shadow-xs overflow-hidden flex flex-col">
              {/* Chat Header */}
              <div className="p-4 sm:px-6 sm:py-4 border-b bg-muted/20 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground shadow-xs">
                    <Bot className="size-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold font-sora text-foreground">
                        {isTe ? 'వ్యాపార సలహాదారు సంభాషణ' : 'Business Advisory Dialogue'}
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                        <Sparkles className="size-2.5" />
                        {isTe ? 'స్థానిక డేటా' : isHi ? 'स्थानीय डेटा' : 'Local Data'}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {isTe
                        ? `${selectedLocation} • ${selectedCategory} కోసం స్థానిక సలహా`
                        : isHi
                          ? `${selectedLocation} • ${selectedCategory} के लिए स्थानीय सलाह`
                          : `Local data advice for ${selectedCategory} in ${selectedLocation}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowHistoryModal(true)}
                    className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shadow-xs border-border hover:bg-muted"
                  >
                    <Clock className="size-3.5 text-primary" />
                    <span>{isTe ? 'చరిత్ర' : 'History'}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleNewConversation}
                    className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer shadow-xs border-border hover:bg-muted"
                  >
                    <Plus className="size-3.5" />
                    <span>{isTe ? 'కొత్తది' : 'New Chat'}</span>
                  </Button>

                  <button
                    type="button"
                    onClick={toggleAutoPlayVoice}
                    aria-pressed={autoPlayVoice}
                    title={
                      autoPlayVoice
                        ? isTe
                          ? 'ఆటో-ప్లే మ్యూట్ చేయండి'
                          : isHi
                            ? 'ऑटो-प्ले म्यूट करें'
                            : 'Mute automatic voice playback'
                        : isTe
                          ? 'ఆటో-ప్లే అన్‌మ్యూట్ చేయండి'
                          : isHi
                            ? 'ऑटो-प्ले अनम्यूट करें'
                            : 'Unmute automatic voice playback'
                    }
                    className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg transition-colors cursor-pointer border font-semibold ${
                      autoPlayVoice
                        ? 'bg-primary/15 text-primary border-primary/40 hover:bg-primary/20'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted border-border/60'
                    }`}
                  >
                    {autoPlayVoice ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
                    <span>
                      {autoPlayVoice
                        ? isTe
                          ? 'మ్యూట్'
                          : isHi
                            ? 'म्यूट'
                            : 'Mute'
                        : isTe
                          ? 'అన్‌మ్యూట్'
                          : isHi
                            ? 'अनम्यूट'
                            : 'Unmute'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => runAnalysis(selectedLocation, selectedCategory, selectedSeason, true)}
                    title={isTe ? 'సంభాషణను రీసెట్ చేయండి' : 'Clear and reset conversation'}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground px-2.5 py-1.5 rounded-lg hover:bg-muted transition-colors cursor-pointer border border-border/60"
                  >
                    <RefreshCw className="size-3.5" />
                    <span className="hidden sm:inline">{isTe ? 'రీసెట్' : 'Reset'}</span>
                  </button>

                  <span className="text-xs text-muted-foreground hidden lg:flex items-center gap-1.5 ml-1">
                    <MessageSquare className="size-3.5" />
                    <span>{messages.length} {isTe ? 'సందేశాలు' : 'Turns'}</span>
                  </span>
                </div>
              </div>

              {/* Chat Message Stream */}
              <div className="p-4 sm:p-6 flex flex-col gap-4 max-h-[600px] overflow-y-auto bg-background/50">
                {/* TriVeda Top 2–3 Business Comparison Card */}
                {comparisonLoading && (
                  <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 text-xs text-primary flex items-center gap-2">
                    <Loader2 className="size-3.5 animate-spin shrink-0" />
                    <span>{cmpCopy.comparing}</span>
                  </div>
                )}

                {businessComparison && businessComparison.top_options.length > 0 && (
                  <div
                    className="rounded-2xl border border-emerald-500/30 bg-card p-4 shadow-xs space-y-3"
                    data-testid="business-comparison-card"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50">
                      <div className="flex items-center gap-2">
                        <Layers className="size-4 text-emerald-600 shrink-0" />
                        <h4 className="text-xs sm:text-sm font-bold font-sora text-foreground">
                          {cmpCopy.titlePrefix} {businessComparison.top_options.length} {cmpCopy.titleSuffix}
                        </h4>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {businessComparison.synthetic && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                            <Info className="size-2.5" />
                            {cmpCopy.estimateBadge}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Existing business / addition-only notice */}
                    {businessComparison.is_existing_business === true && (
                      <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] font-medium text-sky-900 dark:text-sky-200 space-y-1">
                        <div className="flex items-center gap-2">
                          <Info className="size-3.5 shrink-0" />
                          <span>{cmpCopy.existingBusinessNote}</span>
                        </div>
                        <p className="text-[10px] opacity-90">{cmpCopy.additionOptionNote}</p>
                        {businessComparison.actual_earnings_note && (
                          <p className="text-[10px] opacity-90">{businessComparison.actual_earnings_note}</p>
                        )}
                      </div>
                    )}

                    {/* Emergency reserve assumption summary */}
                    {businessComparison.reserve_assumption && (
                      <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-[10px] text-foreground flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {isTe || isHi
                            ? cmpCopy.reserveAssumptionText
                            : businessComparison.reserve_assumption}
                        </span>
                        {typeof businessComparison.emergency_reserve_paise === 'number' && (
                          <span className="font-semibold">
                            {cmpCopy.emergencyReserveKept}: {formatPaiseInr(businessComparison.emergency_reserve_paise)}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Alternative Beats Choice Banner */}
                    {businessComparison.alternative_beats_choice && businessComparison.recommendation_message && (
                      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2.5">
                        <p className="text-xs text-foreground leading-relaxed font-medium">
                          {buildLocalizedRecommendationMessage(
                            businessComparison,
                            language,
                            cmpCopy.riskLevels
                          )}
                        </p>
                        <p className="text-xs font-bold text-foreground">
                          {cmpCopy.followUpDefault}
                        </p>
                        {comparisonDecision === 'idle' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={generatingSuggestedPlan}
                              onClick={() => void handleAcceptSuggestedPlan()}
                              className="h-8 text-xs font-semibold cursor-pointer gap-1.5"
                            >
                              {generatingSuggestedPlan ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="size-3.5" />
                              )}
                              <span>{cmpCopy.yesMakePlan}</span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={generatingSuggestedPlan}
                              onClick={handleDeclineSuggestedPlan}
                              className="h-8 text-xs font-semibold cursor-pointer"
                            >
                              {cmpCopy.noKeepChoice}
                            </Button>
                            <span className="text-[10px] text-muted-foreground">
                              {cmpCopy.replyHint}
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              {comparisonDecision === 'accepted'
                                ? cmpCopy.acceptedNote
                                : cmpCopy.declinedNote}
                            </span>
                            {generatedSuggestedPlan && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => exportPlanToPdf(generatedSuggestedPlan.plan, language)}
                                className="h-7 text-[11px] font-semibold gap-1 cursor-pointer"
                              >
                                <Download className="size-3" />
                                <span>
                                  {cmpCopy.exportPdfPrefix ? `${cmpCopy.exportPdfPrefix} ` : ''}
                                  {localizeBusinessName(generatedSuggestedPlan.option.name, language)} {cmpCopy.exportPdfSuffix}
                                </span>
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Compact Options Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {businessComparison.top_options.map((opt, idx) => {
                        const riskBadgeClass =
                          opt.risk_level === 'LOW'
                            ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30'
                            : opt.risk_level === 'MEDIUM'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                              : 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/30';
                        return (
                          <div
                            key={opt.domain}
                            className={`rounded-xl border p-3 flex flex-col gap-2 text-[11px] ${
                              idx === 0
                                ? 'border-emerald-500/50 bg-emerald-500/5'
                                : 'border-border/70 bg-muted/20'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <div>
                                <p className="font-bold text-foreground text-xs leading-tight">
                                  #{idx + 1} {localizeBusinessName(opt.name, language)}
                                </p>
                                <p className="text-[10px] text-muted-foreground mt-0.5">
                                  {opt.scale_label}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${riskBadgeClass}`}
                              >
                                {cmpCopy.riskLevels[opt.risk_level] || opt.risk_level}
                              </span>
                            </div>

                            {(opt.training_needed || opt.is_existing_business === true) && (
                              <div className="flex flex-wrap gap-1">
                                {opt.training_needed && (
                                  <span className="inline-flex items-center rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[9px] font-semibold text-indigo-800 dark:text-indigo-200">
                                    {cmpCopy.trainingNeeded}
                                  </span>
                                )}
                                {opt.is_existing_business === true && (
                                  <span className="inline-flex items-center rounded-full bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[9px] font-semibold text-sky-800 dark:text-sky-200">
                                    {cmpCopy.existingBusinessNote}
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-border/40">
                              <div>
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.startupCost}</span>
                                <span className="font-semibold text-foreground">
                                  {formatPaiseInr(opt.startup_cost_paise)}
                                </span>
                              </div>
                              <div>
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.ownMoneyUsed}</span>
                                <span className="font-semibold text-foreground">
                                  {formatPaiseInr(opt.margin_used_paise)}
                                </span>
                              </div>
                              <div>
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.loanNeeded}</span>
                                <span className="font-semibold text-foreground">
                                  {formatPaiseInr(opt.loan_needed_paise)}
                                </span>
                              </div>
                              <div>
                                <span className="text-[9px] text-muted-foreground block">
                                  {cmpCopy.monthlyEmi}
                                </span>
                                <span className="font-semibold text-foreground">
                                  {formatPaiseInr(opt.monthly_emi_paise)}{cmpCopy.perMonth}
                                </span>
                              </div>
                              <div>
                                <span className="text-[9px] text-muted-foreground block">
                                  {cmpCopy.moneyLeftAfterStarting}
                                </span>
                                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                                  {formatPaiseInr(
                                    opt.money_left_after_starting_paise ??
                                      Math.max(0, businessComparison.margin_capital_paise - opt.margin_used_paise)
                                  )}
                                </span>
                              </div>
                              <div>
                                <span className="text-[9px] text-muted-foreground block">
                                  {cmpCopy.emergencyReserveKept}
                                </span>
                                <span className="font-semibold text-foreground">
                                  {formatPaiseInr(
                                    opt.emergency_reserve_paise ??
                                      businessComparison.emergency_reserve_paise ??
                                      0
                                  )}
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-1 pt-1.5 border-t border-border/40 text-center">
                              <div className="rounded bg-background/70 px-1 py-1">
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.yr1}</span>
                                <span className="font-bold text-[10px] text-foreground">
                                  {formatPaiseInr(opt.profit_after_emi_year1_paise)}
                                </span>
                              </div>
                              <div className="rounded bg-background/70 px-1 py-1">
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.yr3}</span>
                                <span className="font-bold text-[10px] text-foreground">
                                  {formatPaiseInr(opt.profit_after_emi_year3_paise)}
                                </span>
                              </div>
                              <div className="rounded bg-background/70 px-1 py-1">
                                <span className="text-[9px] text-muted-foreground block">{cmpCopy.yr5}</span>
                                <span className="font-bold text-[10px] text-foreground">
                                  {formatPaiseInr(opt.profit_after_emi_year5_paise)}
                                </span>
                              </div>
                            </div>
                            <span className="text-[9px] text-muted-foreground text-center -mt-1">
                              ({cmpCopy.afterEmiNote})
                            </span>

                            <div className="flex items-center justify-between text-[10px] pt-1 border-t border-border/40">
                              <span className="text-muted-foreground">{cmpCopy.breakEven}</span>
                              <span className="font-semibold text-foreground">
                                {opt.break_even_months !== null
                                  ? cmpCopy.monthsEst(opt.break_even_months)
                                  : cmpCopy.notReached}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Data Source, Weak Data Note & Assumptions */}
                    <div className="rounded-lg bg-muted/30 border border-border/50 p-2.5 text-[10px] text-muted-foreground space-y-1">
                      <p>
                        <strong className="text-foreground">{cmpCopy.sourceLabel}</strong> {businessComparison.data_source}
                      </p>
                      <p>{businessComparison.weak_data_note}</p>
                      {businessComparison.top_options[0]?.assumptions && (
                        <ul className="list-disc list-inside space-y-0.5 pt-0.5">
                          {businessComparison.top_options[0].assumptions.slice(0, 3).map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
                {messages.length === 0 && !loading && (
                  <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
                    <div className="size-12 rounded-2xl bg-primary/10 grid place-items-center text-primary mb-3">
                      <MessageSquare className="size-6" />
                    </div>
                    <h4 className="text-sm font-bold text-foreground">
                      {isTe ? 'వ్యాపార సంభాషణ ప్రారంభించండి' : 'Start a New Advisory Dialogue'}
                    </h4>
                    <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                      {isTe
                        ? 'క్రింద సూచించిన ప్రశ్నలలో ఒకదాన్ని ఎంచుకోండి లేదా మీ వ్యాపారానికి సంబంధించిన ప్రశ్నను టైప్ చేయండి.'
                        : 'Choose a suggested question below or type your inquiry about market demand, raw materials, or subsidies.'}
                    </p>
                  </div>
                )}
                {messages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  const turnData = msg.data;
                  const isExpanded = Boolean(expandedTurns[msg.id]);

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex justify-end items-end gap-2.5 max-w-[85%] self-end message-enter">
                        <div className="flex flex-col items-end">
                          <div className="bg-primary text-primary-foreground rounded-2xl rounded-br-xs px-4 py-2.5 text-xs sm:text-sm font-medium shadow-xs leading-relaxed">
                            {msg.content}
                          </div>
                          <span className="text-[10px] text-muted-foreground mt-1 px-1">
                            {msg.timestamp}
                          </span>
                        </div>
                        <div className="grid size-7 place-items-center rounded-full bg-primary/20 text-primary text-xs shrink-0 mb-4">
                          <User className="size-3.5" />
                        </div>
                      </div>
                    );
                  }

                  // Assistant message
                  return (
                    <div key={msg.id} className="flex items-start gap-2.5 max-w-[95%] self-start message-enter">
                      <div className="grid size-8 place-items-center rounded-xl bg-primary/15 text-primary shrink-0 mt-1">
                        <Sparkles className="size-4" />
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col gap-2">
                        <div
                          className={`rounded-2xl rounded-tl-xs p-4 sm:p-5 border shadow-xs leading-relaxed text-xs sm:text-sm ${
                            msg.isError
                              ? 'border-destructive/40 bg-destructive/5 text-destructive'
                              : 'bg-card text-foreground border-border/80'
                          }`}
                        >
                          {/* Top metadata tags & large accessible Listen / Pause / Replay controls */}
                          {!msg.isError && (() => {
                            const isActiveMsg = playingMsgId === msg.id;
                            const isMsgLoading = loadingTtsMsgId === msg.id || (isActiveMsg && ttsState === 'loading');
                            const isMsgPlaying = isActiveMsg && ttsState === 'playing';
                            const isMsgPaused = isActiveMsg && ttsState === 'paused';
                            const isMsgBlocked = isActiveMsg && ttsState === 'autoplay_blocked';
                            const isMsgNoVoice = isActiveMsg && ttsState === 'no_voice';
                            return (
                              <div className="mb-2.5 pb-2 border-b border-border/40 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                                    {isTe ? 'వ్యాపార సలహాదారు' : isHi ? 'व्यापार सलाहकार' : 'Business Advisor'}
                                  </span>
                                  <span className="ml-auto text-[10px] text-muted-foreground">
                                    {msg.timestamp}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isMsgPlaying || isMsgPaused || isMsgBlocked
                                        ? void handlePauseOrResumeTts(msg)
                                        : void playMessageSummary(msg)
                                    }
                                    disabled={isMsgLoading}
                                    aria-label={
                                      isMsgPlaying
                                        ? isTe
                                          ? 'పాజ్'
                                          : isHi
                                            ? 'रोकें'
                                            : 'Pause'
                                        : isMsgPaused
                                          ? isTe
                                            ? 'కొనసాగించు'
                                            : isHi
                                              ? 'जारी रखें'
                                              : 'Resume'
                                          : isTe
                                            ? 'వినండి'
                                            : isHi
                                              ? 'सुनें'
                                              : 'Listen'
                                    }
                                    className={`inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                                      isMsgBlocked
                                        ? 'bg-amber-500 text-white border-amber-600 ring-4 ring-amber-500/30 animate-pulse shadow-sm'
                                        : isMsgPlaying
                                          ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                                          : 'bg-primary/10 text-primary border-primary/30 hover:bg-primary/20'
                                    }`}
                                  >
                                    {isMsgLoading ? (
                                      <Loader2 className="size-3.5 animate-spin" />
                                    ) : isMsgPlaying ? (
                                      <Pause className="size-3.5" />
                                    ) : isMsgPaused ? (
                                      <Play className="size-3.5 fill-current" />
                                    ) : (
                                      <Volume2 className="size-3.5" />
                                    )}
                                    <span>
                                      {isMsgLoading
                                        ? isTe
                                          ? 'లోడ్ అవుతోంది…'
                                          : isHi
                                            ? 'लोड हो रहा है…'
                                            : 'Loading…'
                                        : isMsgPlaying
                                          ? isTe
                                            ? 'పాజ్'
                                            : isHi
                                              ? 'रोकें'
                                              : 'Pause'
                                          : isMsgPaused
                                            ? isTe
                                              ? 'కొనసాగించు'
                                              : isHi
                                                ? 'जारी रखें'
                                                : 'Resume'
                                            : isMsgBlocked
                                              ? isTe
                                                ? 'వినడానికి నొక్కండి'
                                                : isHi
                                                  ? 'सुनने के लिए दबाएं'
                                                  : 'Listen now'
                                              : isTe
                                                ? 'వినండి'
                                                : isHi
                                                  ? 'सुनें'
                                                  : 'Listen'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => void playMessageSummary(msg, true)}
                                    disabled={isMsgLoading}
                                    aria-label={isTe ? 'మళ్ళీ వినండి' : isHi ? 'फिर सुनें' : 'Replay'}
                                    className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-xl border border-border/70 bg-background text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw className="size-3.5 text-primary" />
                                    <span>{isTe ? 'మళ్ళీ వినండి' : isHi ? 'फिर सुनें' : 'Replay'}</span>
                                  </button>

                                  {(isMsgPlaying || isMsgPaused) && (
                                    <button
                                      type="button"
                                      onClick={stopTts}
                                      aria-label={isTe ? 'ఆపు' : isHi ? 'बंद करें' : 'Stop'}
                                      className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive text-xs font-semibold hover:bg-destructive/20 transition-colors cursor-pointer"
                                    >
                                      <Square className="size-3 fill-current" />
                                      <span>{isTe ? 'ఆపు' : isHi ? 'बंद' : 'Stop'}</span>
                                    </button>
                                  )}
                                </div>

                                {isActiveMsg && ttsNotice && (
                                  <p
                                    role="status"
                                    className={`text-[11px] font-medium px-2.5 py-1.5 rounded-lg border ${
                                      isMsgNoVoice
                                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                                        : isMsgBlocked
                                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-950 dark:text-amber-100'
                                          : 'border-destructive/30 bg-destructive/10 text-destructive'
                                    }`}
                                  >
                                    {ttsNotice}
                                  </p>
                                )}
                              </div>
                            );
                          })()}

                          {/* Main Message Text */}
                          {msg.isError ? (
                            <p className="font-normal text-destructive whitespace-pre-line leading-relaxed">
                              {msg.content}
                            </p>
                          ) : (
                            <SimpleAdvisorReply
                              text={msg.content}
                              providerLabel={turnData?.providerUsed}
                              isOffline={isOfflineProvider(turnData?.providerUsed)}
                              language={language}
                            />
                          )}

                          {/* Error state with retry action */}
                          {msg.isError && (
                            <div className="mt-3 flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => handleRetry(idx)}
                                className="h-8 text-xs cursor-pointer gap-1.5"
                              >
                                <RefreshCw className="size-3.5" />
                                {isTe ? 'మళ్ళీ ప్రయత్నించండి' : 'Retry Query'}
                              </Button>
                            </div>
                          )}

                          {/* Grounded Key Metrics Mini-Bar */}
                          {!msg.isError && turnData && (
                            <div className="mt-3 pt-3 border-t border-border/40 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 bg-muted/40 px-2.5 py-1.5 rounded-lg">
                                <Tag className="size-3 text-primary shrink-0" />
                                <span className="text-muted-foreground">Price:</span>
                                <span className="font-bold text-foreground truncate">
                                  {turnData.pricingSuggestion.recommendedBand}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 bg-muted/40 px-2.5 py-1.5 rounded-lg">
                                <TrendingUp className="size-3 text-emerald-600 shrink-0" />
                                <span className="text-muted-foreground">Margin:</span>
                                <span className="font-bold text-emerald-700 dark:text-emerald-300">
                                  {turnData.pricingSuggestion.marginTarget}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 bg-muted/40 px-2.5 py-1.5 rounded-lg">
                                <Users className="size-3 text-amber-600 shrink-0" />
                                <span className="text-muted-foreground">Density:</span>
                                <span className="font-bold text-foreground">
                                  {turnData.competitorDensity.densityLevel}
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Expandable Turn Diagnostics Toggle */}
                          {!msg.isError && turnData && (
                            <div className="mt-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTurns((prev) => ({ ...prev, [msg.id]: !isExpanded }))
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                              >
                                {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                                <span>
                                  {isExpanded
                                    ? isTe
                                      ? 'వివరణాత్మక డయాగ్నోస్టిక్స్ దాచండి'
                                      : 'Hide Turn Diagnostics'
                                    : isTe
                                    ? 'ఈ ప్రశ్నకు సంబంధించిన వ్యూహం & వివరణలు'
                                    : 'View Turn Strategy & Demand Drivers'}
                                </span>
                              </button>

                              {isExpanded && (
                                <div className="mt-2 p-3 rounded-xl bg-muted/30 border border-border/50 text-xs space-y-2 page-enter">
                                  <p className="font-semibold text-foreground">
                                    {isTe ? 'అవకాశ విశ్లేషణ:' : 'Opportunity Analysis:'}{' '}
                                    <span className="font-normal text-muted-foreground">
                                      {turnData.opportunityAnalysis.overview}
                                    </span>
                                  </p>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-border/40">
                                    <div>
                                      <span className="font-semibold text-emerald-700 dark:text-emerald-300 block mb-1">
                                        {isTe ? 'బలాలు (Strengths):' : 'Key Strengths:'}
                                      </span>
                                      <ul className="list-disc list-inside space-y-0.5 text-muted-foreground text-[11px]">
                                        {turnData.swot.strengths.slice(0, 2).map((s, i) => (
                                          <li key={i}>{s}</li>
                                        ))}
                                      </ul>
                                    </div>
                                    <div>
                                      <span className="font-semibold text-amber-700 dark:text-amber-300 block mb-1">
                                        {isTe ? 'వ్యూహాత్మక రక్షణ (Moat):' : 'Mitigation Strategy:'}
                                      </span>
                                      <p className="text-muted-foreground text-[11px]">
                                        {turnData.competitorDensity.mitigationStrategy}
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Retrieved Sources Badge */}
                        {!msg.isError && turnData?.sourcesUsed && turnData.sourcesUsed.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 px-1">
                            <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                              <Database className="size-2.5 text-primary" />
                              {isTe ? 'స్థానిక డేటా:' : isHi ? 'स्थानीय डेटा:' : 'Local Data:'}
                            </span>
                            {turnData.sourcesUsed.slice(0, 2).map((src, i) => (
                              <span
                                key={i}
                                className="text-[9px] bg-muted/60 text-muted-foreground px-1.5 py-0.5 rounded border"
                              >
                                {src}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Follow-up Typing / Loading Indicator */}
                {isFollowUpLoading && (
                  <div className="flex items-start gap-2.5 self-start page-enter">
                    <div className="grid size-8 place-items-center rounded-xl bg-primary/15 text-primary shrink-0 mt-1 animate-pulse">
                      <Sparkles className="size-4" />
                    </div>
                    <div className="rounded-2xl rounded-tl-xs p-4 border border-primary/30 bg-primary/5 shadow-xs flex items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <span className="size-2 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]" />
                        <span className="size-2 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]" />
                        <span className="size-2 rounded-full bg-primary animate-bounce" />
                      </div>
                      <span className="text-xs text-primary font-medium">
                        {isTe
                          ? `${selectedLocation} మండి మరియు స్థానిక డేటాను పరిశీలిస్తున్నాము...`
                          : isHi
                            ? `${selectedLocation} के स्थानीय रिकॉर्ड और बाज़ार जानकारी देख रहे हैं...`
                            : `Checking local records & market context for ${selectedLocation}...`}
                      </span>
                    </div>
                  </div>
                )}

                <div ref={chatBottomRef} />
              </div>

              {/* Suggested Follow-up Question Chips */}
              <div className="px-4 py-3 border-t bg-muted/10">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground mb-2">
                  <Sparkles className="size-3 text-primary" />
                  <span>{isTe ? 'సూచించిన తదుపరి ప్రశ్నలు (1-క్లిక్):' : 'Suggested follow-up questions:'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {getSuggestedQuestions().map((q, idx) => {
                    const text = isTe ? q.te : q.en;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={isFollowUpLoading}
                        onClick={() => handleSendFollowUp(text)}
                        className="rounded-lg border bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors shadow-2xs cursor-pointer text-left disabled:opacity-50"
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Voice Error Notification */}
              {voiceError && (
                <div className="px-4 py-2 bg-destructive/10 border-t border-destructive/20 text-destructive text-xs flex items-center justify-between animate-in fade-in">
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="size-3.5 shrink-0" />
                    {voiceError}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVoiceError(null)}
                    className="text-xs underline font-semibold ml-2 cursor-pointer shrink-0"
                  >
                    {isTe ? 'మూసివేయి' : 'Dismiss'}
                  </button>
                </div>
              )}

              {/* Chat Input Bar with Text and Voice Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendFollowUp(inputText);
                }}
                className="p-3 sm:p-4 border-t bg-card flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  disabled={isTranscribing}
                  title={
                    isListening
                      ? isTe
                        ? 'వాయిస్ నిలిపివేయండి'
                        : 'Stop recording'
                      : isTranscribing
                      ? isTe
                        ? 'ట్రాన్స్క్రైబ్ అవుతోంది...'
                        : 'Transcribing...'
                      : isTe
                      ? 'వాయిస్ ఇన్‌పుట్ (EN / తె / हिं)'
                      : 'Voice input (EN / తె / हिं)'
                  }
                  className={`grid min-w-11 min-h-11 size-11 place-items-center rounded-xl border-2 transition-all cursor-pointer shrink-0 shadow-xs ${
                    isListening
                      ? 'bg-rose-500 text-white border-rose-600 animate-pulse ring-4 ring-rose-500/25'
                      : 'bg-primary/15 text-primary hover:bg-primary hover:text-primary-foreground border-primary/40'
                  }`}
                >
                  {isListening ? <MicOff className="size-5" /> : <Mic className="size-5" />}
                </button>

                <div
                  className="inline-flex items-center rounded-xl border bg-muted/40 p-0.5 shrink-0"
                  role="group"
                  aria-label={isTe ? 'వాయిస్ భాష' : 'Voice language'}
                >
                  {([
                    { code: 'en', label: 'EN' },
                    { code: 'te', label: 'తె' },
                    { code: 'hi', label: 'हिं' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => {
                        setVoiceLanguage(opt.code);
                        setLanguage(opt.code);
                      }}
                      disabled={isListening || isTranscribing}
                      className={`px-1.5 py-1 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer ${
                        voiceLanguage === opt.code
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                      title={
                        opt.code === 'en'
                          ? 'English'
                          : opt.code === 'te'
                          ? 'Telugu (తెలుగు)'
                          : 'Hindi (हिन्दी)'
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1">
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSendFollowUp(inputText);
                      }
                    }}
                    placeholder={
                      isListening
                        ? isTe
                          ? 'వింటున్నాము... మాట్లాడండి (పూర్తయ్యాక మైక్ క్లిక్ చేయండి)...'
                          : 'Recording... speak your question, then click mic to stop...'
                        : isTranscribing
                        ? isTe
                          ? 'వాయిస్ ట్రాన్స్క్రైబ్ అవుతోంది...'
                          : 'Transcribing your voice...'
                        : isTe
                        ? 'ఉదా: "మరో గ్రామానికి విస్తరిస్తే మార్కెట్ ఎలా ఉంటుంది?"'
                        : 'Ask a follow-up (e.g., "What if I expand to the next village?")...'
                    }
                    disabled={isFollowUpLoading}
                    className="w-full rounded-xl border bg-background px-4 py-2.5 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={isFollowUpLoading || !inputText.trim()}
                  className="h-10 px-4 rounded-xl font-semibold gap-1.5 cursor-pointer shrink-0"
                >
                  <Send className="size-3.5" />
                  <span className="hidden sm:inline">{isTe ? 'పంపండి' : 'Send'}</span>
                </Button>
              </form>
            </div>
          </div>

          {/* RIGHT COLUMN: Sticky Contextual Business Intelligence Panel */}
          <div className="lg:col-span-5 xl:col-span-4 space-y-4 lg:sticky lg:top-20">
            <div className="rounded-2xl border bg-card p-5 shadow-xs flex flex-col gap-4">
              <div className="flex items-center justify-between pb-3 border-b">
                <div className="flex items-center gap-2">
                  <Target className="size-4 text-primary" />
                  <h3 className="font-bold font-sora text-xs uppercase tracking-wider text-foreground">
                    {isTe ? 'స్థానిక వ్యాపార స్థాన సమాచారం' : 'Local Business Context'}
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <span className="size-1.5 rounded-full bg-emerald-500 animate-ping" />
                  {isTe ? 'స్థానిక డేటా' : isHi ? 'स्थानीय डेटा' : 'Live Local Data'}
                </span>
              </div>

              {/* Active Enterprise Quick Tag */}
              <div className="rounded-xl bg-muted/40 p-3 border flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold text-foreground">
                    {selectedCategory}
                  </p>
                  <p className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                    <MapPin className="size-3 text-primary" />
                    {selectedLocation} • {selectedSeason}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[9px] uppercase tracking-wider font-semibold text-muted-foreground">
                    {isTe ? 'సొంత పెట్టుబడి' : 'Margin Capital'}
                  </span>
                  <p className="text-xs font-bold text-primary font-sora">
                    ₹{(profile.marginCapital || 100000).toLocaleString('en-IN')}
                  </p>
                </div>
              </div>

              {/* Pricing & Margin Benchmark */}
              {data ? (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border bg-muted/20 p-3">
                    <p className="text-[10px] font-medium text-muted-foreground flex items-center gap-1">
                      <Tag className="size-3 text-primary" />
                      {isTe ? 'సిఫార్సు ధర' : 'Target Price'}
                    </p>
                    <p className="mt-1 font-bold text-foreground font-sora text-sm">
                      {data.pricingSuggestion.recommendedBand}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">
                      {data.pricingSuggestion.benchmarkComparison}
                    </p>
                  </div>

                  <div className="rounded-xl border bg-muted/20 p-3">
                    <p className="text-[10px] font-medium text-muted-foreground flex items-center gap-1">
                      <TrendingUp className="size-3 text-emerald-600" />
                      {isTe ? 'లక్ష్య లాభం' : 'Target Margin'}
                    </p>
                    <p className="mt-1 font-bold text-emerald-700 dark:text-emerald-400 font-sora text-sm">
                      {data.pricingSuggestion.marginTarget}
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">
                      {data.marketReach.targetSegment || 'Local rural consumers'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl border bg-muted/20 text-center text-xs text-muted-foreground">
                  {isTe ? 'ధరల సమాచారం లోడ్ అవుతోంది...' : 'Loading pricing benchmarks...'}
                </div>
              )}

              {/* Competitor Density & Moat */}
              {data && (
                <div className="rounded-xl border bg-muted/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                      <Users className="size-3.5 text-primary" />
                      {isTe ? 'పోటీదారుల స్థాయి' : 'Competitor Density'}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        data.competitorDensity.densityLevel === 'High'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                      }`}
                    >
                      {data.competitorDensity.densityLevel} Density
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {data.competitorDensity.description}
                  </p>
                  <div className="mt-2 pt-2 border-t border-border/50">
                    <span className="text-[10px] font-bold text-primary flex items-center gap-1">
                      <ShieldCheck className="size-3" />
                      {isTe ? 'రక్షణ వ్యూహం (Moat):' : 'Moat & Mitigation:'}
                    </span>
                    <p className="text-[11px] text-foreground mt-0.5 leading-relaxed font-medium">
                      {data.competitorDensity.mitigationStrategy}
                    </p>
                  </div>
                </div>
              )}

              {/* Demand Drivers & Seasonality */}
              {data && (
                <div className="rounded-xl border bg-amber-500/5 p-3.5 border-amber-500/20 space-y-2">
                  <p className="text-[11px] font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                    <Calendar className="size-3.5 text-amber-600" />
                    {isTe ? 'కాలానుగుణ గిరాకీ అంశాలు' : 'Seasonal Demand & Drivers'}
                  </p>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {data.opportunityAnalysis.seasonalOpportunity}
                  </p>
                  <div className="space-y-1 pt-1">
                    {data.opportunityAnalysis.primaryDrivers.slice(0, 2).map((driver, idx) => (
                      <div key={idx} className="flex items-start gap-1.5 text-[11px] text-foreground">
                        <CheckCircle2 className="size-3 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{driver}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Live SWOT Diagnostic Mini-Grid */}
              {data && (
                <div className="space-y-2 pt-2 border-t border-border/50">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold font-sora text-foreground uppercase tracking-wider">
                      {isTe ? 'SWOT విశ్లేషణ సారాంశం' : 'SWOT Diagnostic Snapshot'}
                    </p>
                    <span className="text-[10px] text-muted-foreground">
                      {dictionary.aiEstimateBadge}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    {/* Strengths */}
                    <div className="p-2.5 rounded-lg border border-emerald-300/60 bg-emerald-500/5">
                      <p className="font-bold text-emerald-800 dark:text-emerald-300 text-[10px] uppercase">
                        {t.strengths}
                      </p>
                      <ul className="mt-1 space-y-1 text-muted-foreground text-[10px]">
                        {data.swot.strengths.slice(0, 2).map((s, idx) => (
                          <li key={idx} className="leading-tight">• {s}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Weaknesses */}
                    <div className="p-2.5 rounded-lg border border-amber-300/60 bg-amber-500/5">
                      <p className="font-bold text-amber-800 dark:text-amber-300 text-[10px] uppercase">
                        {t.weaknesses}
                      </p>
                      <ul className="mt-1 space-y-1 text-muted-foreground text-[10px]">
                        {data.swot.weaknesses.slice(0, 2).map((w, idx) => (
                          <li key={idx} className="leading-tight">• {w}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Opportunities */}
                    <div className="p-2.5 rounded-lg border border-blue-300/60 bg-blue-500/5">
                      <p className="font-bold text-blue-800 dark:text-blue-300 text-[10px] uppercase">
                        {t.opportunities}
                      </p>
                      <ul className="mt-1 space-y-1 text-muted-foreground text-[10px]">
                        {data.swot.opportunities.slice(0, 2).map((o, idx) => (
                          <li key={idx} className="leading-tight">• {o}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Threats */}
                    <div className="p-2.5 rounded-lg border border-rose-300/60 bg-rose-500/5">
                      <p className="font-bold text-rose-800 dark:text-rose-300 text-[10px] uppercase">
                        {t.threats}
                      </p>
                      <ul className="mt-1 space-y-1 text-muted-foreground text-[10px]">
                        {data.swot.threats.slice(0, 2).map((th, idx) => (
                          <li key={idx} className="leading-tight">• {th}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {/* Benchmark OPEX Breakdown */}
              {data?.groundedFacts?.benchmarkOpex && (
                <div className="space-y-2 pt-2 border-t border-border/50">
                  <p className="text-[11px] font-bold font-sora text-foreground uppercase tracking-wider">
                    {isTe ? 'సగటు ఖర్చుల విభజన' : 'District Benchmark OPEX'}
                  </p>
                  <div className="space-y-2">
                    {data.groundedFacts.benchmarkOpex.map((cost, idx) => (
                      <div key={idx}>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <span className="text-muted-foreground truncate">{cost.item}</span>
                          <span className="font-bold text-foreground">{cost.percentage}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${cost.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PHASE 1 INTEGRATED SECTIONS: Structured Feasibility, Checklist, Scenario Simulator, Multi-Year Projections */}
      <div className="flex flex-col gap-6 pt-4">
        {/* 1. Structured Feasibility Matrix */}
        <FeasibilityScoreCard />

        {/* 2. Contextual Missing Information Checklist */}
        <MissingInformationCard />

        {/* 3. Interactive Scenario Simulator & Risk Recalculation */}
        <ScenarioSimulatorCard />

        {/* 4. 5-Year Multi-Year Financial Projections */}
        <MultiYearProjectionTable />
      </div>

      {/* Conversation History Modal */}
      <ConversationHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        advisorType="business"
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        language={language}
      />
    </div>
  );
}

export default BusinessAdvisorScreen;
