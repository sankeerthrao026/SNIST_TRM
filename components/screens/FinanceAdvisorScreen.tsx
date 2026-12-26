'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useApp } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import { formatINR } from '@/lib/utils/currency';
import { Button } from '@/components/ui/button';
import { AnimatedNumber } from '@/components/ui/animated-number';
import {
  saveConversationMetadata,
  saveMessage,
  fetchMessages,
  StoredMessage,
} from '@/lib/firebase/conversations';
import { ConversationHistoryModal } from '@/components/ai/ConversationHistoryModal';
import { ApiLimitBar } from '@/components/triveda/ApiLimitBar';
import { SimpleAdvisorReply, isOfflineProvider } from '@/components/triveda/SimpleAdvisorReply';
import {
  FinanceAdviceResponse,
  TailoredSchemeRecommendation,
  WorkingCapitalBreakdown,
  SeasonalMoratoriumAdvice,
} from '@/lib/api/client';
import { SchemeCalculationResult } from '@/lib/finance/schemes';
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
  buildFinanceAdvisorSpeechSummary,
  getTtsAutoPlayPreference,
  NO_VOICE_HONEST_MESSAGE,
  setTtsAutoPlayPreference,
  speakTextWithGeminiFallback,
  SpeakTextResult,
  stopActiveTtsPlayback,
  TtsPlaybackState,
} from '@/lib/voice/tts';
import {
  Calculator,
  ShieldCheck,
  TrendingUp,
  Calendar,
  Percent,
  Clock,
  Layers,
  ChevronRight,
  ChevronDown,
  Info,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  BadgePercent,
  Wallet,
  RefreshCw,
  Sparkles,
  MessageSquare,
  Send,
  Mic,
  MicOff,
  Bot,
  User,
  Sliders,
  Briefcase,
  Award,
  HelpCircle,
  Check,
  Star,
  ExternalLink,
  Plus,
  Volume2,
  VolumeX,
  Square,
  Pause,
  Play,
  RotateCcw,
  Loader2,
} from 'lucide-react';

export interface AdvisorChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  isError?: boolean;
  providerUsed?: string;
}

export function FinanceAdvisorScreen({ setActive }: { setActive?: (tab: string) => void }) {
  const {
    finance,
    language,
    setLanguage,
    dictionary,
    profile,
    updateProfile,
    backendMode,
    backendLoading,
    entries,
    khataEntries,
    totalIncome,
    totalExpenses,
    netCashFlow,
    healthScore,
    selectedSchemeId,
    setSelectedSchemeId,
    allSchemes: allCalculatedSchemes,
    activeScheme,
    userAvailableCapital,
    requiredMargin,
    marginShortfall,
    pendingRiskHandoff,
    dismissRiskHandoff,
  } = useApp();
  const t = dictionary.finance;
  const isTe = language === 'te';
  const isHi = language === 'hi';
  const schemeDisplayName = isTe && activeScheme.schemeNameTe ? activeScheme.schemeNameTe : activeScheme.schemeName;

  const welcomeMessageText = useMemo(() => {
    const businessLabel = profile.businessName || profile.category;
    if (isTe) {
      return (
        `నమస్కారం ${profile.name || 'వ్యాపారవేత్త'} గారు! ${profile.location} లోని మీ ${businessLabel} వ్యాపారం కోసం ` +
        `**${schemeDisplayName}** (${activeScheme.interestRateAnnual}% వార్షిక వడ్డీ, ${activeScheme.tenureYears} సం. / ${activeScheme.tenureMonths} నెలలు) ` +
        `కింద మీ వ్యక్తిగతీకరించిన ఆర్థిక ప్రణాళిక సిద్ధంగా ఉంది.\n\n` +
        `• **మొత్తం ప్రాజెక్ట్ వ్యయం:** ${formatINR(finance.projectCost)}\n` +
        `• **స్వంత వాటా / మార్జిన్ (${finance.marginPercentage}%):** ${formatINR(requiredMargin)}\n` +
        `• **అర్హత గల రుణం (${finance.loanPercentage}%):** ${formatINR(finance.loanAmount)}\n` +
        `• **త్రైమాసిక EMI:** ${formatINR(finance.quarterlyEmi)}\n\n` +
        `${schemeDisplayName} అర్హత, సబ్సిడీలు, మారటోరియం లేదా వర్కింగ్ క్యాపిటల్ గురించి ఏదైనా అడగండి.`
      );
    }
    if (isHi) {
      return (
        `नमस्ते ${profile.name || 'उद्यमी'} जी! ${profile.location} में आपके ${businessLabel} व्यवसाय के लिए ` +
        `**${schemeDisplayName}** (${activeScheme.interestRateAnnual}% वार्षिक ब्याज, ${activeScheme.tenureYears} वर्ष / ${activeScheme.tenureMonths} माह) ` +
        `के तहत आपकी व्यक्तिगत वित्तीय योजना तैयार है।\n\n` +
        `• **कुल प्रोजेक्ट लागत:** ${formatINR(finance.projectCost)}\n` +
        `• **स्वयं की पूंजी / मार्जिन (${finance.marginPercentage}%):** ${formatINR(requiredMargin)}\n` +
        `• **पात्र ऋण राशि (${finance.loanPercentage}%):** ${formatINR(finance.loanAmount)}\n` +
        `• **त्रैमासिक EMI:** ${formatINR(finance.quarterlyEmi)}\n\n` +
        `${schemeDisplayName} की पात्रता, सब्सिडी, मोराटोरियम या कार्यशील पूंजी के बारे में कुछ भी पूछें।`
      );
    }
    return (
      `Welcome ${profile.name || 'Entrepreneur'}! Your personalized financial plan for ${businessLabel} in ${profile.location} ` +
      `is structured under **${schemeDisplayName}** (${activeScheme.interestRateAnnual}% p.a., ${activeScheme.tenureYears} yrs / ${activeScheme.tenureMonths} months).\n\n` +
      `• **Project Outlay:** ${formatINR(finance.projectCost)}\n` +
      `• **Promoter Margin (${finance.marginPercentage}%):** ${formatINR(requiredMargin)}\n` +
      `• **Eligible Loan (${finance.loanPercentage}%):** ${formatINR(finance.loanAmount)}\n` +
      `• **Quarterly EMI:** ${formatINR(finance.quarterlyEmi)}\n\n` +
      `Ask me about ${schemeDisplayName} eligibility, subsidies, seasonal moratoriums, or working capital.`
    );
  }, [
    isTe,
    isHi,
    profile.name,
    profile.businessName,
    profile.category,
    profile.location,
    schemeDisplayName,
    activeScheme.interestRateAnnual,
    activeScheme.tenureYears,
    activeScheme.tenureMonths,
    finance.projectCost,
    finance.marginPercentage,
    finance.loanPercentage,
    finance.loanAmount,
    finance.quarterlyEmi,
    requiredMargin,
  ]);

  // Secondary deep-dive tabs (Bug #5)
  const [deepDiveTab, setDeepDiveTab] = useState<'amortization' | 'working_capital' | 'moratorium'>('amortization');

  // Demographic state (synced with profile)
  const selectedGender =
    profile.gender || (profile.name.toLowerCase().includes('anita') || profile.name.toLowerCase().includes('lakshmi') ? 'female' : 'male');
  const selectedSocialCategory = profile.socialCategory || 'OBC';
  const setSelectedGender = (g: string) => {
    void updateProfile({ gender: g });
  };
  const setSelectedSocialCategory = (cat: string) => {
    void updateProfile({ socialCategory: cat });
  };

  // Working capital ratio slider (null = use category baseline default)
  const [customWcRatio, setCustomWcRatio] = useState<number | null>(null);

  // Advisory API state
  const [adviceData, setAdviceData] = useState<FinanceAdviceResponse | null>(null);
  const [isAdviceLoading, setIsAdviceLoading] = useState<boolean>(false);

  // Chat conversation state & persistence
  const { user } = useAuth();
  const userId = user?.id || 'demo-user';
  const [messages, setMessages] = useState<AdvisorChatMessage[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [inputText, setInputText] = useState<string>('');
  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>(normalizeLanguage(language));
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoPlayVoice, setAutoPlayVoice] = useState<boolean>(true);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [loadingTtsMsgId, setLoadingTtsMsgId] = useState<string | null>(null);
  const [ttsState, setTtsState] = useState<TtsPlaybackState>('idle');
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const voiceControllerRef = useRef<SpeechController | null>(null);
  const activeTtsStopRef = useRef<(() => void) | null>(null);
  const activeTtsControllerRef = useRef<SpeakTextResult | null>(null);
  const autoPlayVoiceRef = useRef<boolean>(true);
  const lastInjectedHandoffIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingRiskHandoff || pendingRiskHandoff.id === lastInjectedHandoffIdRef.current) return;
    lastInjectedHandoffIdRef.current = pendingRiskHandoff.id;

    const numbersText = pendingRiskHandoff.numbers
      .map((n) => `• ${isTe ? n.labelTe : n.label}: **${n.value}**`)
      .join('\n');

    const alertMessage: AdvisorChatMessage = {
      id: `risk-msg-${pendingRiskHandoff.id}`,
      role: 'assistant',
      timestamp: formatTime(),
      content: isTe
        ? `⚠️ **రిస్క్ హెచ్చరిక (${pendingRiskHandoff.primaryRisk.ruleCode} — ${pendingRiskHandoff.titleTe})**\n\n**కారణం:** ${pendingRiskHandoff.causeTe}\n\n**ప్రధాన గణాంకాలు:**\n${numbersText}\n\n**సిఫార్సు చేసిన చర్య:** ${pendingRiskHandoff.recommendedActionTe}`
        : `⚠️ **Risk Alert (${pendingRiskHandoff.primaryRisk.ruleCode} — ${pendingRiskHandoff.title})**\n\n**Cause:** ${pendingRiskHandoff.cause}\n\n**Key Numbers:**\n${numbersText}\n\n**Recommended Action:** ${pendingRiskHandoff.recommendedAction}`,
    };

    setMessages((prev) => [...prev, alertMessage]);
  }, [pendingRiskHandoff, isTe]);

  const handleNewConversation = () => {
    const newId = `conv-fin-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
    setActiveConversationId(newId);
    setMessages([
      {
        id: 'init-advisor-welcome',
        role: 'assistant',
        content: welcomeMessageText,
        timestamp: formatTime(),
      },
    ]);
  };

  const handleSelectConversation = async (convId: string) => {
    setActiveConversationId(convId);
    try {
      const stored = await fetchMessages(userId, convId);
      const mapped: AdvisorChatMessage[] = stored.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        timestamp: formatTime(new Date(m.timestamp)),
        isError: m.isError,
      }));
      setMessages(mapped);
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

  const playMessageSummary = async (msg: AdvisorChatMessage, forceReplay = false) => {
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
      const summary = buildFinanceAdvisorSpeechSummary({
        reply: cleanReply,
        schemeName: isTe ? activeScheme.schemeNameTe : activeScheme.schemeName,
        projectCost: finance.projectCost,
        requiredMargin,
        marginShortfall,
        loanAmount: finance.loanAmount,
        quarterlyEmi: finance.quarterlyEmi,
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

  const handlePauseOrResumeTts = async (msg: AdvisorChatMessage) => {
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

  // Keep the initial welcome message synced with activeScheme, language, and profile
  // as long as the user hasn't sent a custom chat message yet.
  useEffect(() => {
    setMessages((prev) => {
      if (prev.some((m) => m.role === 'user')) return prev;
      const nonWelcome = prev.filter((m) => m.id !== 'init-advisor-welcome');
      return [
        {
          id: 'init-advisor-welcome',
          role: 'assistant',
          content: welcomeMessageText,
          timestamp: formatTime(),
          providerUsed: 'Offline rules',
        },
        ...nonWelcome,
      ];
    });
  }, [welcomeMessageText]);

  // Schedule table toggle
  const [showFullSchedule, setShowFullSchedule] = useState(false);

  const formatTime = (date: Date = new Date()) => {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  // 1. Fetch initial or updated advice whenever numbers or demographic selections change
  const fetchAdvice = async (queryText?: string) => {
    setIsAdviceLoading(true);
    try {
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/finance-advisor', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          marginCapital: finance.marginCapital,
          loanAmount: finance.loanAmount,
          projectCost: finance.projectCost,
          quarterlyEmi: finance.quarterlyEmi,
          category: profile.category,
          gender: selectedGender,
          socialCategory: selectedSocialCategory,
          location: profile.location,
          workingCapitalRatio: customWcRatio !== null ? customWcRatio : undefined,
          userQuery: queryText,
          language,
          profile: {
            name: profile.name,
            businessName: profile.businessName,
            location: profile.location,
            category: profile.category,
            marginCapital: profile.marginCapital,
            hasActiveLoan: profile.hasActiveLoan,
            simulatingSecondLoan: profile.simulatingSecondLoan,
            gender: selectedGender,
            socialCategory: selectedSocialCategory,
            annualFamilyIncome: profile.annualFamilyIncome,
          },
          logbookEntries: entries,
          khataEntries: khataEntries,
          aggregates: {
            totalIncome,
            totalExpenses,
            netCashFlow,
          },
        }),
      });

      if (res.ok) {
        const data: FinanceAdviceResponse = await res.json();
        setAdviceData(data);
      }
    } catch (err) {
      console.error('Failed to load finance advice:', err);
    } finally {
      setIsAdviceLoading(false);
    }
  };

  useEffect(() => {
    fetchAdvice();
  }, [
    finance.loanAmount,
    finance.marginCapital,
    profile.category,
    selectedGender,
    selectedSocialCategory,
    profile.annualFamilyIncome,
    customWcRatio,
    language,
    entries.length,
  ]);

  // Scroll chat into view on new message
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isChatLoading]);

  // Handle sending follow-up questions
  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputText).trim();
    if (!query || isChatLoading) return;

    setInputText('');

    // Handle requests to explain the entire business plan cleanly
    if (isExplainPlanQuery(query)) {
      const replyLang = resolveReplyLanguage(query, language);
      const userPlanMsg: AdvisorChatMessage = {
        id: `user-plan-${Date.now()}`,
        role: 'user',
        content: query,
        timestamp: formatTime(),
      };
      const planHint =
        replyLang === 'te'
          ? 'మీ పూర్తి బిజినెస్ ప్లాన్‌ను చూడటానికి **Business Plan** ట్యాబ్‌ను తెరవండి — అక్కడ మీ లోన్, మార్జిన్, EMI షెడ్యూల్ మరియు ప్రభుత్వ పథకాల వివరాలు అన్నీ ఒకే చోట అందుబాటులో ఉంటాయి.'
          : replyLang === 'hi'
            ? 'अपनी पूरी व्यापार योजना देखने के लिए **Business Plan** टैब खोलें — वहाँ आपका ऋण, मार्जिन, EMI अनुसूची और सरकारी योजनाओं का विवरण एक साथ उपलब्ध है।'
            : 'Open the **Business Plan** tab to review your full bank-ready plan — including loan breakdown, margin, EMI schedule, and eligible schemes in one place.';
      const hintMsg: AdvisorChatMessage = {
        id: `ai-plan-hint-${Date.now()}`,
        role: 'assistant',
        content: planHint,
        timestamp: formatTime(),
      };
      setMessages((prev) => [...prev, userPlanMsg, hintMsg]);
      if (setActive) {
        setActive('plan');
      }
      if (autoPlayVoiceRef.current) {
        void playMessageSummary(hintMsg);
      }
      return;
    }

    let convId = activeConversationId;
    const isNewConv = !convId;
    if (!convId) {
      convId = `conv-fin-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
      setActiveConversationId(convId);
    }

    const userMsg: AdvisorChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: query,
      timestamp: formatTime(),
    };

    const updated = [...messages, userMsg];
    setMessages(updated);
    setIsChatLoading(true);

    // Persist user message
    if (userId) {
      await saveMessage(
        userId,
        convId,
        {
          id: userMsg.id,
          role: 'user',
          content: query,
          timestamp: Date.now(),
          language,
        },
        {
          id: convId,
          advisorType: 'finance',
          title: isNewConv || messages.length <= 1 ? query.substring(0, 45) : undefined,
          createdAt: isNewConv ? Date.now() : undefined,
          updatedAt: Date.now(),
          language,
          messageCount: updated.length,
          lastSnippet: query.substring(0, 80),
        }
      );
    }

    try {
      const historyPayload = updated.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const replyLang = resolveReplyLanguage(query, language);
      const authHeaders = await getClientAuthHeaders(user?.id, { 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/finance-advisor', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          marginCapital: finance.marginCapital,
          loanAmount: finance.loanAmount,
          projectCost: finance.projectCost,
          quarterlyEmi: finance.quarterlyEmi,
          category: profile.category,
          gender: selectedGender,
          socialCategory: selectedSocialCategory,
          location: profile.location,
          workingCapitalRatio: customWcRatio !== null ? customWcRatio : undefined,
          userQuery: query,
          history: historyPayload,
          language: replyLang,
          profile: {
            name: profile.name,
            businessName: profile.businessName,
            location: profile.location,
            category: profile.category,
            marginCapital: profile.marginCapital,
            hasActiveLoan: profile.hasActiveLoan,
            simulatingSecondLoan: profile.simulatingSecondLoan,
            gender: selectedGender,
            socialCategory: selectedSocialCategory,
            annualFamilyIncome: profile.annualFamilyIncome,
          },
          logbookEntries: entries,
          khataEntries: khataEntries,
          aggregates: {
            totalIncome,
            totalExpenses,
            netCashFlow,
          },
        }),
      });

      if (!res.ok) throw new Error('Advisor request failed');

      const data: FinanceAdviceResponse = await res.json();
      const cleanedReply = stripLeakedLanguageRules(data.reply || '');
      setAdviceData({ ...data, reply: cleanedReply });

      const aiMsg: AdvisorChatMessage = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        content: cleanedReply,
        timestamp: formatTime(),
        providerUsed: data.providerUsed,
      };

      setMessages((prev) => [...prev, aiMsg]);
      if (autoPlayVoiceRef.current) {
        void playMessageSummary(aiMsg);
      }

      // Persist assistant message
      if (userId && convId) {
        await saveMessage(
          userId,
          convId,
          {
            id: aiMsg.id,
            role: 'assistant',
            content: data.reply,
            timestamp: Date.now(),
            language,
          },
          {
            id: convId,
            advisorType: 'finance',
            updatedAt: Date.now(),
            messageCount: updated.length + 1,
            lastSnippet: data.reply.substring(0, 80),
          }
        );
      }
    } catch (err: any) {
      console.error('Follow-up error:', err);
      const errMsg: AdvisorChatMessage = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: isTe
          ? 'సలహాదారు సమాధానం పొందడంలో సమస్య ఏర్పడింది. దయచేసి నెట్‌వర్క్ తనిఖీ చేసి మళ్ళీ ప్రయత్నించండి.'
          : 'Unable to retrieve answer. Please check your network and retry.',
        timestamp: formatTime(),
        isError: true,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setIsChatLoading(false);
    }
  };

  // Keep voice language strictly unified with the single app language setting
  useEffect(() => {
    setVoiceLanguage(normalizeLanguage(language));
  }, [language]);

  // Voice STT input handler:
  // 1. Record audio via MediaRecorder & transcribe on server (Groq Whisper)
  // 2. Populate inputText and focus for user review (never auto-send)
  // 3. Fall back to browser SpeechRecognition if MediaRecorder is unsupported or server fails
  const handleVoiceInput = async () => {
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
        onEnd: () => {
          setIsListening(false);
          voiceControllerRef.current = null;
          inputRef.current?.focus();
        },
        onError: (_code, message) => {
          setIsListening(false);
          voiceControllerRef.current = null;
          setVoiceError(message);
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

  // Suggested follow-up prompt pills
  const SUGGESTED_QUESTIONS = isTe
    ? [
        `${schemeDisplayName} నాకు ఎందుకు ఉత్తమమైనది?`,
        'పాడి పరిశ్రమకు వేసవి మారటోరియం ఎలా లభిస్తుంది?',
        'వర్కింగ్ క్యాపిటల్ మరియు మిషన్ల ఖర్చుల విభజన ఏమిటి?',
        'బ్యాంకు రుణం కోసం ఏ డాక్యుమెంట్లు అవసరం?',
      ]
    : isHi
    ? [
        `मेरे लिए ${schemeDisplayName} क्यों अनुशंसित है?`,
        'क्या मुझे मंदी के महीनों में मौसमी मोराटोरियम मिल सकता है?',
        'कार्यशील पूंजी और मशीनरी खर्च का विभाजन क्या है?',
        'बैंक ऋण स्वीकृति के लिए कौन से दस्तावेज़ चाहिए?',
      ]
    : [
        `Why is ${schemeDisplayName} recommended for me?`,
        'Can I get a seasonal moratorium during lean months?',
        'Why do lenders care about working capital vs. capex split?',
        'What documents will the bank require for approval?',
      ];

  const displayedSchedule = showFullSchedule
    ? finance.amortizationSchedule
    : finance.amortizationSchedule.slice(0, 8);

  const isMicro = finance.scheme.id.includes('micro') || finance.scheme.id.includes('shishu');
  const totalInterest = finance.amortizationSchedule.reduce((sum, item) => sum + item.interestPaid, 0);
  const totalRepayment = finance.loanAmount + totalInterest;

  // Active working capital breakdown
  const wcBreakdown = adviceData?.workingCapitalBreakdown || {
    workingCapitalPercent: profile.category.toLowerCase().includes('kirana') ? 75 : 35,
    capexPercent: profile.category.toLowerCase().includes('kirana') ? 25 : 65,
    workingCapitalAmount: Math.round(finance.loanAmount * (profile.category.toLowerCase().includes('kirana') ? 0.75 : 0.35)),
    capexAmount: Math.round(finance.loanAmount * (profile.category.toLowerCase().includes('kirana') ? 0.25 : 0.65)),
    workingCapitalUses: [
      'Day-to-day operational stock and consumable supplies',
      'Short-term operational cash buffer & wages',
    ],
    capexUses: [
      'Commercial production machinery and durable fixtures',
      'Premises infrastructure and equipment acquisition',
    ],
  };

  // Active seasonal moratorium advice
  const seasonalAdvice = adviceData?.seasonalMoratoriumAdvice;

  return (
    <div className="flex flex-col gap-6">
      {/* Deterministic Rule-Based Risk Handoff Card */}
      {pendingRiskHandoff && (
        <section
          role="alert"
          className="rounded-2xl border-2 border-amber-500/50 bg-amber-500/10 p-5 sm:p-6 shadow-sm"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-3 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-0.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="size-3.5" />
                  {pendingRiskHandoff.primaryRisk.ruleCode} • {isTe ? 'రిస్క్ హెచ్చరిక' : 'Rule-Based Risk Alert'}
                </span>
                <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  {isTe ? pendingRiskHandoff.titleTe : pendingRiskHandoff.title}
                </span>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900/80 dark:text-amber-300/80">
                  {isTe ? 'కారణం' : 'Cause'}
                </p>
                <p className="mt-1 text-sm font-medium text-foreground">
                  {isTe ? pendingRiskHandoff.causeTe : pendingRiskHandoff.cause}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {pendingRiskHandoff.numbers.map((num, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-amber-500/30 bg-background/80 p-3"
                  >
                    <p className="text-[11px] text-muted-foreground">
                      {isTe ? num.labelTe : num.label}
                    </p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-foreground">
                      {num.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  {isTe ? 'సిఫార్సు చేసిన తదుపరి చర్య' : 'Recommended Action'}
                </p>
                <p className="mt-1 text-xs sm:text-sm text-foreground leading-relaxed">
                  {isTe ? pendingRiskHandoff.recommendedActionTe : pendingRiskHandoff.recommendedAction}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={dismissRiskHandoff}
              className="shrink-0 text-xs border-amber-500/40 hover:bg-amber-500/20 cursor-pointer"
            >
              {isTe ? 'మూసివేయండి' : 'Dismiss'}
            </Button>
          </div>
        </section>
      )}

      {/* 1. Header & Entrepreneur Demographic Profile Bar */}
      <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-xs hover-lift">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-semibold bg-primary/10 text-primary">
                <Sparkles className="size-3.5" />
                {isTe ? 'AI లోన్ & ఫైనాన్స్ అడ్వైజర్' : 'AI Loan & Finance Advisor'}
              </span>
              <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-full">
                {isTe ? 'సంస్థాగత రుణ విశ్లేషణ ఇంజిన్' : 'Institutional Credit Engine'}
              </span>
            </div>
            <h1 className="mt-2 text-xl sm:text-2xl font-bold font-sora tracking-tight text-foreground">
              {isTe ? 'వ్యక్తిగతీకరించిన రుణ సలహాదారు' : 'Tailored Institutional Credit Advisory'}
            </h1>
            <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
              {isTe
                ? 'ఖచ్చితమైన గణితం, జనాభా వివరాల ఆధారిత ప్రభుత్వ పథకాలు, వర్కింగ్ క్యాపిటల్ విశ్లేషణ మరియు కాలానుగుణ మారటోరియం సలహా.'
                : '100% deterministic banking math wrapped in an interactive conversational advisor tailored to your demographic profile and business seasonality.'}
            </p>
          </div>

          {/* Demographic Persona Selectors */}
          <div className="flex flex-wrap items-center gap-2 p-3 bg-muted/40 rounded-xl border">
            <div className="flex items-center gap-1 text-xs text-muted-foreground mr-1">
              <User className="size-3.5" />
              <span>{isTe ? 'ప్రొఫైల్:' : 'Profile:'}</span>
            </div>

            {/* Gender Toggle */}
            <div className="inline-flex rounded-lg border bg-background p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSelectedGender('female')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  selectedGender === 'female'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {isTe ? 'మహిళ' : 'Woman'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedGender('male')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  selectedGender === 'male'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {isTe ? 'పురుషుడు' : 'General/Male'}
              </button>
            </div>

            {/* Social Category Toggle */}
            <div className="inline-flex rounded-lg border bg-background p-0.5 text-xs">
              {(['OBC', 'SC', 'ST', 'General'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedSocialCategory(cat)}
                  className={`px-2 py-1 rounded-md font-medium transition-colors ${
                    selectedSocialCategory === cat
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* AI & Voice Provider API Limit Bar */}
        <ApiLimitBar className="mt-4" />

        {/* 2. Deterministic Financial Journey Stepper */}
        <div className="mt-5 grid grid-cols-2 md:grid-cols-5 gap-3">
          {/* Step 1: Capital */}
          <div className="rounded-xl border bg-background p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>{t.stepCapital}</span>
              <span className="text-primary font-bold">{finance.marginPercentage}%</span>
            </div>
            <p className="mt-2 text-base font-bold font-sora text-foreground">
              <AnimatedNumber value={requiredMargin} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {marginShortfall > 0
                ? (isTe
                    ? `లోటు: ${formatINR(marginShortfall)} (మీ వద్ద ${formatINR(userAvailableCapital)})`
                    : `Shortfall: ${formatINR(marginShortfall)} (Have ${formatINR(userAvailableCapital)})`)
                : (isTe ? 'ప్రమోటర్ సొంత వాటా' : 'Promoter equity stake')}
            </p>
          </div>

          {/* Step 2: Project Cost */}
          <div className="rounded-xl border bg-background p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>{t.stepProject}</span>
              <span className="text-emerald-700 dark:text-emerald-400 font-bold">100%</span>
            </div>
            <p className="mt-2 text-base font-bold font-sora text-foreground">
              <AnimatedNumber value={finance.projectCost} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">{isTe ? 'మొత్తం ప్రాజెక్ట్ వ్యయం' : 'Total project outlay'}</p>
          </div>

          {/* Step 3: Loan Requirement */}
          <div className="rounded-xl border bg-background p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>{t.stepLoan}</span>
              <span className="text-amber-700 dark:text-amber-400 font-bold">{finance.loanPercentage}%</span>
            </div>
            <p className="mt-2 text-base font-bold font-sora text-emerald-800 dark:text-emerald-400">
              <AnimatedNumber value={finance.loanAmount} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {isTe ? `బ్యాంకు రుణం (${finance.loanPercentage}%)` : `Institutional credit (${finance.loanPercentage}%)`}
            </p>
          </div>

          {/* Step 4: Scheme Routing */}
          <div className="rounded-xl border bg-primary/5 border-primary/20 p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-primary">
              <span>{t.stepScheme}</span>
              <span className="font-bold">{finance.scheme.interestRateAnnual}% p.a.</span>
            </div>
            <p className="mt-2 text-sm font-bold font-sora text-primary truncate">
              {isTe ? finance.scheme.nameTe : finance.scheme.name}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground truncate">{finance.scheme.agency}</p>
          </div>

          {/* Step 5: Quarterly Payment */}
          <div className="rounded-xl border bg-background p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>{t.stepEmi}</span>
              <span className="text-primary font-bold">{isTe ? 'త్రైమాసికం' : 'Q-Cycle'}</span>
            </div>
            <p className="mt-2 text-base font-bold font-sora text-primary">
              <AnimatedNumber value={finance.quarterlyEmi} formatter={formatINR} />
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground">{isTe ? 'తగ్గుతున్న అసలుపై వడ్డీ' : 'Reducing balance'}</p>
          </div>
        </div>

        {marginShortfall > 0 && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
            <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold">
                {isTe ? `మార్జిన్ లోటు: ${formatINR(marginShortfall)}` : `Margin Shortfall: ${formatINR(marginShortfall)}`}
              </strong>
              <p className="mt-0.5 text-[11px] leading-relaxed">
                {isTe
                  ? `${activeScheme.schemeNameTe} పథకం కింద ${formatINR(finance.projectCost)} ప్రాజెక్ట్ వ్యయానికి ${formatINR(requiredMargin)} (${finance.marginPercentage}% స్వంత వాటా) అవసరం, కానీ మీ వద్ద ${formatINR(userAvailableCapital)} మాత్రమే ఉంది. అదనంగా ${formatINR(marginShortfall)} సమకూర్చుకోవాలి.`
                  : `${activeScheme.schemeName} requires ${formatINR(requiredMargin)} (${finance.marginPercentage}% promoter margin) on a ${formatINR(finance.projectCost)} project, while your available capital is ${formatINR(userAvailableCapital)}. You need to arrange ${formatINR(marginShortfall)} additional margin.`}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* ========================================================================= */}
      {/* 3. FINANCIAL INTELLIGENCE WORKSPACE (Split Screen Layout)                  */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT / MAIN: Conversational AI Loan Advisor Workspace (lg:col-span-7 xl:col-span-8) */}
        <div className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
          <section className="rounded-2xl border bg-card shadow-xs overflow-hidden flex flex-col h-[680px]">
            <div className="p-4 sm:p-5 border-b bg-muted/20 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="size-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                  <Bot className="size-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold font-sora text-sm sm:text-base text-foreground">
                      {isTe ? 'ఇంటరాక్టివ్ AI లోన్ అడ్వైజర్ సంభాషణ' : 'Interactive AI Loan Advisor'}
                    </h3>
                    <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full font-bold">
                      {isTe ? 'ధృవీకరించబడిన సలహా' : 'Verified Advisory'}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {isTe
                      ? 'మీ రుణ గణాంకాలు, వర్కింగ్ క్యాపిటల్ లేదా దరఖాస్తు విధానం గురించి ఏవైనా సందేహాలు అడగండి.'
                      : 'Ask follow-up questions about your loan numbers, interest rates, seasonal grace, or bank paperwork.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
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
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowHistoryModal(true)}
                  className="flex items-center gap-1.5 text-xs font-medium cursor-pointer shadow-xs"
                >
                  <Clock className="size-3.5 text-primary" />
                  <span>{isTe ? 'చరిత్ర' : 'History'}</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleNewConversation}
                  className="flex items-center gap-1.5 text-xs font-medium cursor-pointer shadow-xs"
                >
                  <Plus className="size-3.5" />
                  <span>{isTe ? 'కొత్తది' : 'New Chat'}</span>
                </Button>
                <span className="text-xs text-muted-foreground hidden sm:flex items-center gap-1.5 ml-1">
                  <MessageSquare className="size-3.5" />
                  <span>{messages.length} {isTe ? 'సందేశాలు' : 'Turns'}</span>
                </span>
              </div>
            </div>

            {/* Chat message thread */}
            <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-3.5 bg-background">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 text-xs leading-relaxed message-enter ${
                    msg.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <div className="size-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="size-4" />
                    </div>
                  )}

                  <div
                    className={`max-w-xl rounded-2xl p-3.5 ${
                      msg.role === 'user'
                        ? 'bg-primary text-primary-foreground font-medium rounded-tr-xs'
                        : msg.isError
                        ? 'bg-destructive/10 border border-destructive/20 text-destructive rounded-tl-xs'
                        : 'bg-muted/40 border text-foreground rounded-tl-xs'
                    }`}
                  >
                    {msg.role === 'assistant' && !msg.isError && (() => {
                      const p = msg.providerUsed || adviceData?.providerUsed || 'Offline rules';
                      const isActiveMsg = playingMsgId === msg.id;
                      const isMsgLoading = loadingTtsMsgId === msg.id || (isActiveMsg && ttsState === 'loading');
                      const isMsgPlaying = isActiveMsg && ttsState === 'playing';
                      const isMsgPaused = isActiveMsg && ttsState === 'paused';
                      const isMsgBlocked = isActiveMsg && ttsState === 'autoplay_blocked';
                      const isMsgNoVoice = isActiveMsg && ttsState === 'no_voice';
                      return (
                        <>
                          <div className="mb-2 pb-2 border-b border-border/40 space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                                {isTe ? 'ఆర్థిక సలహాదారు' : isHi ? 'वित्तीय सलाहकार' : 'Ask Advisor'}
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
                          <SimpleAdvisorReply
                            text={msg.content}
                            providerLabel={p}
                            isOffline={isOfflineProvider(p)}
                            language={language}
                          />
                        </>
                      );
                    })()}
                    {(msg.role === 'user' || msg.isError) && (
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    )}
                    <p
                      className={`text-[10px] mt-1.5 text-right ${
                        msg.role === 'user' ? 'text-primary-foreground/70' : 'text-muted-foreground'
                      }`}
                    >
                      {msg.timestamp}
                    </p>
                  </div>

                  {msg.role === 'user' && (
                    <div className="size-7 rounded-lg bg-muted text-muted-foreground flex items-center justify-center shrink-0 mt-0.5">
                      <User className="size-4" />
                    </div>
                  )}
                </div>
              ))}

              {isChatLoading && (
                <div className="flex gap-3 text-xs justify-start">
                  <div className="size-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="size-4" />
                  </div>
                  <div className="rounded-2xl rounded-tl-xs p-3.5 bg-muted/40 border text-muted-foreground flex items-center gap-2">
                    <RefreshCw className="size-3.5 animate-spin text-primary" />
                    <span>{isTe ? 'రుణ సలహాదారు విశ్లేషిస్తున్నారు...' : 'Advisor is analyzing your loan figures...'}</span>
                  </div>
                </div>
              )}

              <div ref={chatBottomRef} />
            </div>

            {/* Suggested Quick Question Pills */}
            <div className="px-4 py-2.5 bg-muted/20 border-t flex flex-wrap gap-1.5 text-xs shrink-0">
              <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1 mr-1">
                <HelpCircle className="size-3" />
                {isTe ? 'సూచనలు:' : 'Suggestions:'}
              </span>
              {SUGGESTED_QUESTIONS.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSendMessage(q)}
                  disabled={isChatLoading}
                  className="px-2.5 py-1 rounded-full border bg-background text-[11px] text-muted-foreground hover:text-primary hover:border-primary transition-colors cursor-pointer disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Voice Error Notification */}
            {voiceError && (
              <div className="px-4 py-2 bg-destructive/10 border-t border-destructive/20 text-destructive text-xs flex items-center justify-between animate-in fade-in shrink-0">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="size-3.5 shrink-0" />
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

            {/* Input Bar */}
            <div className="p-3 sm:p-4 border-t bg-card flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="icon"
                onClick={handleVoiceInput}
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
                    ? 'వాయిస్ ద్వారా అడగండి (EN / తె / हिं)'
                    : 'Speak your question (EN / తె / हिं)'
                }
                className={`min-w-11 min-h-11 size-11 rounded-xl border-2 cursor-pointer shrink-0 transition-all shadow-xs ${
                  isListening
                    ? 'bg-destructive text-destructive-foreground border-destructive animate-pulse ring-4 ring-destructive/25'
                    : 'bg-primary/15 text-primary border-primary/40 hover:bg-primary hover:text-primary-foreground'
                }`}
              >
                {isListening ? <MicOff className="size-5" /> : <Mic className="size-5" />}
              </Button>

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

              <input
                ref={inputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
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
                    ? 'రుణ వివరాలు, వడ్డీ లేదా బ్యాంక్ నిబంధనల గురించి అడగండి...'
                    : 'Ask anything about your loan numbers, interest rates, or schemes...'
                }
                disabled={isChatLoading}
                className="flex-1 rounded-xl border bg-background px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
              />

              <Button
                size="sm"
                onClick={() => handleSendMessage()}
                disabled={!inputText.trim() || isChatLoading}
                className="cursor-pointer shrink-0 gap-1.5 text-xs"
              >
                <Send className="size-3.5" />
                <span className="hidden sm:inline">{isTe ? 'పంపు' : 'Send'}</span>
              </Button>
            </div>
          </section>
        </div>

        {/* RIGHT: YOUR FINANCIAL POSITION Contextual Panel (lg:col-span-5 xl:col-span-4 sticky top-20) */}
        <div className="lg:col-span-5 xl:col-span-4 flex flex-col gap-4 sticky top-20">
          <section className="rounded-2xl border bg-card p-5 shadow-xs space-y-4 hover-lift">
            <div className="flex items-center justify-between pb-3 border-b">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                  {isTe ? 'ప్రత్యక్ష ఆర్థిక ఆరోగ్యం' : isHi ? 'लाइव वित्तीय स्वास्थ्य' : 'Live Financial Health'}
                </span>
                <h3 className="font-bold font-sora text-sm text-foreground">
                  {isTe ? 'మీ ఆర్థిక పరిస్థితి' : 'YOUR FINANCIAL POSITION'}
                </h3>
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 text-xs font-bold shadow-2xs">
                <ShieldCheck className="size-3.5" />
                <span>{healthScore.score}/100</span>
              </div>
            </div>

            {/* Live Position Metrics Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-muted/30 border border-border/60">
                <span className="text-[10px] text-muted-foreground block">{isTe ? 'నెలవారీ రాబడి' : 'Monthly Revenue'}</span>
                <strong className="font-mono font-bold text-foreground text-sm">{formatINR(totalIncome)}</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-muted/30 border border-border/60">
                <span className="text-[10px] text-muted-foreground block">{isTe ? 'నెలవారీ ఖర్చులు' : 'Monthly Expenses'}</span>
                <strong className="font-mono font-bold text-amber-700 dark:text-amber-400 text-sm">{formatINR(totalExpenses)}</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                <span className="text-[10px] text-emerald-800 dark:text-emerald-400 block font-medium">{isTe ? 'నికర మిగులు' : 'Net Cash Surplus'}</span>
                <strong className="font-mono font-bold text-emerald-700 dark:text-emerald-300 text-sm">{formatINR(netCashFlow)}</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/20">
                <span className="text-[10px] text-primary block font-medium">{isTe ? 'రుణ పరిమాణం' : 'Loan / Debt Position'}</span>
                <strong className="font-mono font-bold text-primary text-sm">{formatINR(finance.loanAmount)}</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-muted/30 border border-border/60">
                <span className="text-[10px] text-muted-foreground block">{isTe ? 'త్రైమాసిక వాయిదా' : 'Quarterly EMI'}</span>
                <strong className="font-mono font-bold text-foreground text-sm">{formatINR(finance.quarterlyEmi)}</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-muted/30 border border-border/60">
                <span className="text-[10px] text-muted-foreground block">{isTe ? 'నగదు నిల్వ (బఫర్)' : 'Available Cash Buffer'}</span>
                <strong className="font-mono font-bold text-foreground text-sm">{formatINR(Math.max(0, netCashFlow))}</strong>
              </div>
            </div>

            {/* Active Scheme Details */}
            <div className="p-3 rounded-xl bg-muted/40 border border-border/70 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-primary truncate max-w-44">
                  {isTe && activeScheme.schemeNameTe ? activeScheme.schemeNameTe : activeScheme.schemeName}
                </span>
                <span className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {activeScheme.interestRateAnnual}% p.a.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground pt-1 border-t border-border/60">
                <div>
                  <span>{isTe ? 'త్రైమాసిక వాయిదా: ' : 'Quarterly EMI: '}</span>
                  <strong className="text-foreground">{formatINR(activeScheme.quarterlyEmi)}</strong>
                </div>
                <div>
                  <span>{isTe ? 'గ్రేస్ పీరియడ్: ' : 'Grace Period: '}</span>
                  <strong className="text-foreground">{activeScheme.moratoriumMonths}m grace</strong>
                </div>
              </div>
            </div>

            {/* Working Capital Split Mini Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-muted-foreground">{isTe ? 'వర్కింగ్ క్యాపిటల్ vs కేపెక్స్' : 'Working Capital vs Capex'}</span>
                <span className="font-mono font-bold text-foreground">{wcBreakdown.workingCapitalPercent}% / {wcBreakdown.capexPercent}%</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden flex shadow-inner">
                <div className="h-full bg-teal-600" style={{ width: `${wcBreakdown.workingCapitalPercent}%` }} />
                <div className="h-full bg-violet-600" style={{ width: `${wcBreakdown.capexPercent}%` }} />
              </div>
            </div>

            {/* Amortization Snapshot (First 4 Quarters) */}
            <div className="pt-2 border-t space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-foreground">
                  {isTe ? 'త్రైమాసిక వాయిదాల ప్రివ్యూ (Q1–Q4)' : 'Amortization Snapshot (Q1–Q4)'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowFullSchedule(!showFullSchedule)}
                  className="text-[11px] text-primary font-bold hover:underline cursor-pointer"
                >
                  {showFullSchedule ? (isTe ? 'దాచు' : 'Hide') : (isTe ? 'మొత్తం 12Q చూడండి' : 'Full 12Q')}
                </button>
              </div>

              <div className="overflow-x-auto rounded-lg border bg-background">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-muted/50 border-b text-muted-foreground text-[10px]">
                    <tr>
                      <th className="p-1.5">{isTe ? 'త్రైమాసికం' : 'Qtr'}</th>
                      <th className="p-1.5">{isTe ? 'వాయిదా' : 'EMI'}</th>
                      <th className="p-1.5 text-right">{isTe ? 'మిగిలిన అసలు' : 'Balance'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {finance.amortizationSchedule.slice(0, 4).map((row) => (
                      <tr key={row.quarter} className="hover:bg-muted/30">
                        <td className="p-1.5 font-medium">Q{row.quarter} {row.isMoratorium ? '★' : ''}</td>
                        <td className="p-1.5 font-mono">{formatINR(row.totalPayment)}</td>
                        <td className="p-1.5 text-right font-mono text-muted-foreground">{formatINR(row.remainingBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. MODULAR FINANCIAL DEEP-DIVES (Tabbed Sub-Sections)                      */}
      {/* ========================================================================= */}
      <div className="flex flex-col gap-4">
        {/* Secondary Deep-Dive Navigation Tabs */}
        <div className="flex items-center gap-2 border-b pb-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setDeepDiveTab('amortization')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
              deepDiveTab === 'amortization'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/50 hover:bg-muted text-muted-foreground'
            }`}
          >
            <Calendar className="size-3.5" />
            <span>{isTe ? 'వాయిదాల షెడ్యూల్ (Amortization)' : 'Amortization Schedule'}</span>
          </button>

          <button
            type="button"
            onClick={() => setDeepDiveTab('working_capital')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
              deepDiveTab === 'working_capital'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/50 hover:bg-muted text-muted-foreground'
            }`}
          >
            <Sliders className="size-3.5" />
            <span>{isTe ? 'వర్కింగ్ క్యాపిటల్ vs కేపెక్స్' : 'Working Capital vs Capex'}</span>
          </button>

          {seasonalAdvice && seasonalAdvice.isSeasonal && (
            <button
              type="button"
              onClick={() => setDeepDiveTab('moratorium')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                deepDiveTab === 'moratorium'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-muted/50 hover:bg-muted text-muted-foreground'
              }`}
            >
              <Clock className="size-3.5" />
              <span>{isTe ? 'కాలానుగుణ మారటోరియం' : 'Seasonal Moratorium'}</span>
            </button>
          )}
        </div>

        {/* Tab 1: Amortization Schedule & Outlay */}
        {deepDiveTab === 'amortization' && (
          <div className="space-y-6 animate-in fade-in">
            {/* Repayment Proportion & Total Outlay Visualization */}
            <section className="rounded-2xl border bg-card p-6 shadow-xs hover-lift">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b mb-4">
                <div>
                  <h3 className="font-semibold font-sora text-base">
                    {isTe ? 'తిరిగి చెల్లింపుల నిష్పత్తి' : 'Repayment Proportion & Total Outlay'}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {isTe ? 'అసలు మరియు వడ్డీ చెల్లింపుల పరిమాణం' : 'Principal vs. total accrued interest across complete tenure'}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-muted-foreground">{isTe ? 'మొత్తం తిరిగి చెల్లింపు: ' : 'Total Outlay: '}</span>
                  <strong className="text-sm font-sora text-foreground">{formatINR(totalRepayment)}</strong>
                </div>
              </div>

              {/* Proportion Bar */}
              <div className="space-y-2">
                <div className="h-3.5 w-full rounded-full bg-muted overflow-hidden flex shadow-inner">
                  <div
                    className="h-full bg-primary transition-all duration-700"
                    style={{ width: `${Math.round((finance.loanAmount / totalRepayment) * 100)}%` }}
                    title={`Principal: ${formatINR(finance.loanAmount)}`}
                  />
                  <div
                    className="h-full bg-amber-500 transition-all duration-700"
                    style={{ width: `${Math.round((totalInterest / totalRepayment) * 100)}%` }}
                    title={`Interest: ${formatINR(totalInterest)}`}
                  />
                </div>

                <div className="flex justify-between items-center text-xs text-muted-foreground pt-1">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-primary" />
                    <span>
                      {isTe ? 'అసలు: ' : 'Principal: '}
                      <strong>{formatINR(finance.loanAmount)}</strong> ({Math.round((finance.loanAmount / totalRepayment) * 100)}%)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-amber-500" />
                    <span>
                      {isTe ? 'వడ్డీ: ' : 'Interest: '}
                      <strong>{formatINR(totalInterest)}</strong> ({Math.round((totalInterest / totalRepayment) * 100)}%)
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* Quarterly Amortization Table */}
            <section className="rounded-2xl border bg-card p-6 shadow-xs hover-lift">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b">
                <div>
                  <h3 className="font-semibold font-sora text-base">{t.amortizationTitle}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">{t.amortizationSubtitle}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowFullSchedule(!showFullSchedule)}
                  className="cursor-pointer font-semibold text-xs"
                >
                  {showFullSchedule
                    ? (isTe ? 'మొదటి 8 త్రైమాసికాలు చూపించు' : 'Show First 8 Quarters')
                    : (isTe ? `అన్ని ${finance.totalQuarters} త్రైమాసికాలు చూపించు` : `Show All ${finance.totalQuarters} Quarters`)}
                </Button>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">{t.quarter}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{t.startingPrincipal}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{t.principalPaid}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{t.interestPaid}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{t.totalPayment}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{t.remainingBalance}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {displayedSchedule.map((row) => (
                      <tr
                        key={row.quarter}
                        className={`transition-colors hover:bg-muted/40 ${
                          row.isMoratorium ? 'bg-amber-500/5' : ''
                        }`}
                      >
                        <td className="py-2.5 px-3 font-medium flex items-center gap-1.5">
                          <span>Q{row.quarter}</span>
                          {row.isMoratorium && (
                            <span className="rounded bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
                              {isTe ? 'మారటోరియం' : 'Moratorium'}
                            </span>
                          )}
                          {row.remainingBalance === 0 && (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 px-1.5 py-0.5 text-[10px] font-semibold">
                              {isTe ? 'పూర్తయింది' : 'Paid Off'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                          {formatINR(row.startingPrincipal)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-medium text-emerald-800 dark:text-emerald-400">
                          {formatINR(row.principalPaid)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                          {formatINR(row.interestPaid)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-bold text-foreground">
                          {formatINR(row.totalPayment)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-medium text-muted-foreground">
                          {formatINR(row.remainingBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* Tab 2: Working Capital vs Capex */}
        {deepDiveTab === 'working_capital' && (
          <div className="space-y-6 animate-in fade-in">
            <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-xs hover-lift">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-teal-500/10 text-teal-800 dark:text-teal-300">
                      <Sliders className="size-3" />
                      {isTe ? 'రుణ విభజన విశ్లేషణ' : 'Working Capital vs. Capex Breakdown'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {isTe ? 'బ్యాంకర్ల కోసం స్పష్టమైన కేటాయింపు' : 'Crucial distinction for institutional lenders'}
                    </span>
                  </div>
                  <h3 className="mt-1 text-base font-semibold font-sora">
                    {isTe ? 'నిర్వహణ మూలధనం మరియు స్థిర ఆస్తుల నిష్పత్తి' : 'Operational Liquidity vs. Fixed Asset Acquisition'}
                  </h3>
                </div>

                {/* Quick Preset Buttons */}
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground hidden sm:inline mr-1">{isTe ? 'ప్రిసెట్‌లు:' : 'Presets:'}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCustomWcRatio(null)}
                    className={`h-7 text-[11px] px-2.5 ${customWcRatio === null ? 'border-primary text-primary font-bold' : ''}`}
                  >
                    {isTe ? 'సిఫార్సు చేసినది' : 'Recommended'}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCustomWcRatio(0.5)}
                    className={`h-7 text-[11px] px-2.5 ${customWcRatio === 0.5 ? 'border-primary text-primary font-bold' : ''}`}
                  >
                    50 / 50
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCustomWcRatio(0.7)}
                    className={`h-7 text-[11px] px-2.5 ${customWcRatio === 0.7 ? 'border-primary text-primary font-bold' : ''}`}
                  >
                    70% WC
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCustomWcRatio(0.3)}
                    className={`h-7 text-[11px] px-2.5 ${customWcRatio === 0.3 ? 'border-primary text-primary font-bold' : ''}`}
                  >
                    70% Capex
                  </Button>
                </div>
              </div>

              {/* Visual Split Bar */}
              <div className="mt-4 space-y-2">
                <div className="h-4 w-full rounded-full bg-muted overflow-hidden flex shadow-inner">
                  <div
                    className="h-full bg-teal-600 transition-all duration-700 flex items-center justify-center text-[10px] text-white font-bold"
                    style={{ width: `${wcBreakdown.workingCapitalPercent}%` }}
                    title={`Working Capital: ${formatINR(wcBreakdown.workingCapitalAmount)}`}
                  >
                    {wcBreakdown.workingCapitalPercent >= 20 ? `${wcBreakdown.workingCapitalPercent}%` : ''}
                  </div>
                  <div
                    className="h-full bg-violet-600 transition-all duration-700 flex items-center justify-center text-[10px] text-white font-bold"
                    style={{ width: `${wcBreakdown.capexPercent}%` }}
                    title={`Capex: ${formatINR(wcBreakdown.capexAmount)}`}
                  >
                    {wcBreakdown.capexPercent >= 20 ? `${wcBreakdown.capexPercent}%` : ''}
                  </div>
                </div>

                <div className="flex justify-between items-center text-xs text-muted-foreground pt-1">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-teal-600" />
                    <span>
                      {isTe ? 'వర్కింగ్ క్యాపిటల్ (రోజువారీ నిర్వహణ): ' : 'Working Capital (Operating): '}
                      <strong className="text-foreground">{formatINR(wcBreakdown.workingCapitalAmount)}</strong> ({wcBreakdown.workingCapitalPercent}%)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-violet-600" />
                    <span>
                      {isTe ? 'కేపెక్స్ (యంత్రాలు / పరికరాలు): ' : 'Capex (Equipment/Assets): '}
                      <strong className="text-foreground">{formatINR(wcBreakdown.capexAmount)}</strong> ({wcBreakdown.capexPercent}%)
                    </span>
                  </div>
                </div>
              </div>

              {/* Slider control */}
              <div className="mt-4 pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3 flex-1">
                  <span className="text-muted-foreground shrink-0 font-medium">
                    {isTe ? 'నిష్పత్తి సర్దుబాటు:' : 'Adjust Allocation:'}
                  </span>
                  <input
                    type="range"
                    min="10"
                    max="90"
                    step="5"
                    value={wcBreakdown.workingCapitalPercent}
                    onChange={(e) => setCustomWcRatio(Number(e.target.value) / 100)}
                    className="w-full max-w-xs accent-primary cursor-pointer"
                  />
                  <span className="font-mono font-bold text-foreground shrink-0">
                    {wcBreakdown.workingCapitalPercent}% WC / {wcBreakdown.capexPercent}% Capex
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-1 rounded-full font-medium">
                  <CheckCircle2 className="size-3.5" />
                  <span>
                    {formatINR(wcBreakdown.workingCapitalAmount)} + {formatINR(wcBreakdown.capexAmount)} = {formatINR(finance.loanAmount)} (100%)
                  </span>
                </div>
              </div>

              {/* Itemized usage cards */}
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Working Capital Card */}
                <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/40 dark:bg-teal-950/20 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
                      <Wallet className="size-3.5" />
                      {isTe ? 'వర్కింగ్ క్యాపిటల్ దేనికి ఉపయోగపడుతుంది?' : 'What Working Capital Funds'}
                    </span>
                    <span className="text-xs font-mono font-bold text-teal-800 dark:text-teal-300">
                      {formatINR(wcBreakdown.workingCapitalAmount)}
                    </span>
                  </div>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-muted-foreground">
                    {wcBreakdown.workingCapitalUses.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-teal-800 dark:text-teal-300 font-bold">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Capex Card */}
                <div className="rounded-xl border border-violet-200 dark:border-violet-900 bg-violet-50/40 dark:bg-violet-950/20 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-violet-700 dark:text-violet-300 flex items-center gap-1.5">
                      <Briefcase className="size-3.5" />
                      {isTe ? 'కేపెక్స్ మూలధనం దేనికి ఉపయోగపడుతుంది?' : 'What Capital Expenditure Funds'}
                    </span>
                    <span className="text-xs font-mono font-bold text-violet-700 dark:text-violet-300">
                      {formatINR(wcBreakdown.capexAmount)}
                    </span>
                  </div>
                  <ul className="mt-2.5 space-y-1.5 text-xs text-muted-foreground">
                    {wcBreakdown.capexUses.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-violet-700 dark:text-violet-300 font-bold">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Tab 3: Seasonal Moratorium */}
        {deepDiveTab === 'moratorium' && seasonalAdvice && seasonalAdvice.isSeasonal && (
          <div className="space-y-6 animate-in fade-in">
            <section className="rounded-2xl border border-amber-300/80 bg-amber-50/50 dark:bg-amber-950/20 p-5 sm:p-6 shadow-xs hover-lift">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="size-9 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
                    <Calendar className="size-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold bg-amber-500 text-white">
                        {isTe ? 'కాలానుగుణ మారటోరియం సిఫార్సు' : 'Seasonal Moratorium Strategy'}
                      </span>
                      <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                        {seasonalAdvice.businessType}
                      </span>
                    </div>
                    <h3 className="mt-2 text-base font-bold font-sora text-foreground">
                      {isTe ? 'తక్కువ రాబడి సీజన్‌లో చెల్లింపుల వెసులుబాటు' : 'Protection During Low-Income Lean Season'}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground max-w-2xl leading-relaxed">
                      {isTe && seasonalAdvice.guidanceTe ? seasonalAdvice.guidanceTe : seasonalAdvice.guidance}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-4 text-xs">
                      <div className="flex items-center gap-1.5 text-amber-950 dark:text-amber-200 font-medium">
                        <span className="size-2 rounded-full bg-amber-500" />
                        <span>{isTe ? 'తక్కువ రాబడి కాలం: ' : 'Lean Season: '}<strong>{seasonalAdvice.leanSeasonMonths}</strong></span>
                      </div>
                      <div className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300 font-medium">
                        <span className="size-2 rounded-full bg-emerald-700 dark:text-emerald-400" />
                        <span>{isTe ? 'గరిష్ట రాబడి కాలం: ' : 'Flush / Peak Season: '}<strong>{seasonalAdvice.peakSeasonMonths}</strong></span>
                      </div>
                      <div className="flex items-center gap-1.5 text-primary font-medium">
                        <Clock className="size-3.5" />
                        <span>
                          {isTe ? 'సిఫార్సు మారటోరియం: ' : 'Recommended Moratorium: '}
                          <strong>{seasonalAdvice.moratoriumQuartersRecommended * 3} {isTe ? 'నెలలు (వడ్డీ మాత్రమే)' : 'Months (Interest-Only)'}</strong>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border bg-card p-3 text-right shrink-0 shadow-xs sm:min-w-44">
                  <p className="text-[11px] text-muted-foreground">{isTe ? 'మారటోరియం సమయంలో చెల్లింపు' : 'Moratorium Payment'}</p>
                  <p className="text-lg font-bold font-sora text-amber-700 dark:text-amber-300 mt-0.5">
                    {formatINR(Math.round(finance.amortizationSchedule[0]?.interestPaid || 0))}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">{isTe ? 'కేవలం వడ్డీ మాత్రమే' : 'Quarterly interest only'}</p>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Conversation History Modal */}
      <ConversationHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        advisorType="finance"
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        language={language}
      />
    </div>
  );
}

export default FinanceAdvisorScreen;
