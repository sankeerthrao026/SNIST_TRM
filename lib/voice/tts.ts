export type TtsLanguage = 'en' | 'te' | 'hi';

export const TTS_AUTOPLAY_STORAGE_KEY = 'ruralcred_tts_autoplay';

export interface BusinessSpeechSummaryInput {
  reply?: string;
  district?: string;
  category?: string;
  marginCapital?: number;
  pricingBand?: string;
  language?: TtsLanguage | string;
}

export interface FinanceSpeechSummaryInput {
  reply?: string;
  schemeName?: string;
  projectCost?: number;
  requiredMargin?: number;
  marginShortfall?: number;
  loanAmount?: number;
  quarterlyEmi?: number;
  language?: TtsLanguage | string;
}

export interface SpeakTextOptions {
  text: string;
  language?: TtsLanguage | string;
  headers?: Record<string, string>;
  onEnd?: () => void;
}

export interface SpeakTextResult {
  provider: 'Gemini TTS' | 'browser-tts' | 'text-only';
  stop: () => void;
}

let activeStopHandler: (() => void) | null = null;

export function stopActiveTtsPlayback(): void {
  if (activeStopHandler) {
    try {
      activeStopHandler();
    } catch {
      // Ignore cleanup errors
    }
    activeStopHandler = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis cancel errors
    }
  }
}

export function getTtsAutoPlayPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(TTS_AUTOPLAY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setTtsAutoPlayPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TTS_AUTOPLAY_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore localStorage write errors
  }
}

function normalizeLanguage(language?: string): TtsLanguage {
  if (language === 'te' || language === 'hi' || language === 'en') {
    return language;
  }
  return 'en';
}

function formatInr(amount?: number | null): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function cleanMarkdownForSpeech(text?: string): string {
  if (!text) return '';
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/^[#>*•\-]+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractShortTakeaway(reply: string | undefined, maxChars: number): string {
  const cleaned = cleanMarkdownForSpeech(reply);
  if (!cleaned) return '';

  const sentences = cleaned
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let result = '';
  for (const sentence of sentences) {
    const candidate = result ? `${result} ${sentence}` : sentence;
    if (candidate.length > maxChars) {
      if (!result) {
        return `${sentence.slice(0, Math.max(0, maxChars - 3)).trim()}...`;
      }
      break;
    }
    result = candidate;
    if (result.length >= maxChars * 0.75) break;
  }
  return result;
}

function capSummaryLength(parts: string[], maxLength = 440): string {
  const joined = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (joined.length <= maxLength) return joined;

  // Keep the first (figures) sentence intact and trim the trailing takeaway if needed
  if (parts.length > 1 && parts[0].length < maxLength - 15) {
    const remaining = maxLength - parts[0].length - 4;
    const tail = parts.slice(1).join(' ').slice(0, remaining).trim();
    const cleanTail = tail.replace(/\s+\S*$/, '').trim() || tail;
    return `${parts[0]} ${cleanTail}...`;
  }

  return `${joined.slice(0, maxLength - 3).trim()}...`;
}

export function buildBusinessAdvisorSpeechSummary(input: BusinessSpeechSummaryInput): string {
  const lang = normalizeLanguage(input.language);
  const district = (input.district || 'Warangal').trim();
  const category = (input.category || 'Micro Enterprise').trim();
  const capitalStr = formatInr(input.marginCapital ?? 100000);
  const pricing = (input.pricingBand || '').trim();

  let lead = '';
  if (lang === 'te') {
    lead = `${district}లో ${category} వ్యాపారానికి ${capitalStr} మూలధనంతో సలహా${pricing ? `, సూచించిన ధర ${pricing}` : ''}.`;
  } else if (lang === 'hi') {
    lead = `${district} में ${category} व्यवसाय के लिए ${capitalStr} पूंजी पर सलाह${pricing ? `, अनुशंसित मूल्य ${pricing}` : ''}।`;
  } else {
    lead = `For ${category} in ${district} with ${capitalStr} capital${pricing ? `, recommended pricing is ${pricing}` : ''}.`;
  }

  const maxTakeaway = Math.max(90, 420 - lead.length);
  const takeaway = extractShortTakeaway(input.reply, maxTakeaway);
  return capSummaryLength([lead, takeaway], 440);
}

export function buildFinanceAdvisorSpeechSummary(input: FinanceSpeechSummaryInput): string {
  const lang = normalizeLanguage(input.language);
  const scheme = (input.schemeName || 'MUDRA Loan').trim();
  const costStr = formatInr(input.projectCost ?? 0);
  const loanStr = formatInr(input.loanAmount ?? 0);
  const marginStr = formatInr(input.requiredMargin ?? 0);
  const emiStr = formatInr(input.quarterlyEmi ?? 0);
  const shortfallVal = typeof input.marginShortfall === 'number' && input.marginShortfall > 0 ? input.marginShortfall : 0;
  const shortfallStr = shortfallVal > 0 ? formatInr(shortfallVal) : '';

  let lead = '';
  if (lang === 'te') {
    lead = `${scheme}: ప్రాజెక్ట్ వ్యయం ${costStr}, రుణం ${loanStr}, మార్జిన్ ${marginStr}${shortfallStr ? ` (లోటు ${shortfallStr})` : ''}, త్రైమాసిక EMI ${emiStr}.`;
  } else if (lang === 'hi') {
    lead = `${scheme}: प्रोजेक्ट लागत ${costStr}, ऋण ${loanStr}, मार्जिन ${marginStr}${shortfallStr ? ` (कमी ${shortfallStr})` : ''}, तिमाही EMI ${emiStr}।`;
  } else {
    lead = `${scheme}: project cost ${costStr}, loan ${loanStr}, required margin ${marginStr}${shortfallStr ? ` (shortfall ${shortfallStr})` : ''}, quarterly EMI ${emiStr}.`;
  }

  const maxTakeaway = Math.max(70, 420 - lead.length);
  const takeaway = extractShortTakeaway(input.reply, maxTakeaway);
  return capSummaryLength([lead, takeaway], 440);
}

function getBcp47Tag(lang: TtsLanguage): string {
  if (lang === 'te') return 'te-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-IN';
}

function pickMatchingVoice(voices: SpeechSynthesisVoice[], targetLang: string): SpeechSynthesisVoice | undefined {
  const lowerTarget = targetLang.toLowerCase();
  const prefix = lowerTarget.split('-')[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === lowerTarget) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(`${prefix}-`)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(prefix))
  );
}

export async function speakTextWithGeminiFallback(options: SpeakTextOptions): Promise<SpeakTextResult> {
  const text = (options.text || '').trim();
  const lang = normalizeLanguage(options.language);
  const onEnd = options.onEnd;

  stopActiveTtsPlayback();

  if (!text) {
    onEnd?.();
    return { provider: 'text-only', stop: () => {} };
  }

  // 1. Try server-side Gemini 3.8 TTS
  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: JSON.stringify({ text, language: lang }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.success === true && typeof data?.audioBase64 === 'string' && data.audioBase64.length > 0) {
        if (typeof Audio !== 'undefined') {
          const mimeType = data.mimeType || 'audio/wav';
          const audio = new Audio(`data:${mimeType};base64,${data.audioBase64}`);
          let stopped = false;

          const stop = () => {
            if (stopped) return;
            stopped = true;
            try {
              audio.pause();
              audio.currentTime = 0;
            } catch {
              // Ignore audio stop errors
            }
            if (activeStopHandler === stop) {
              activeStopHandler = null;
            }
          };

          audio.onended = () => {
            if (activeStopHandler === stop) {
              activeStopHandler = null;
            }
            if (!stopped) onEnd?.();
          };
          audio.onerror = () => {
            if (activeStopHandler === stop) {
              activeStopHandler = null;
            }
            if (!stopped) onEnd?.();
          };

          activeStopHandler = stop;
          try {
            await audio.play();
            return { provider: 'Gemini TTS', stop };
          } catch {
            stop();
            // Fall through to browser speechSynthesis if audio.play() is blocked
          }
        }
      }
    }
  } catch {
    // Fall through to browser speechSynthesis
  }

  // 2. Fallback: Browser window.speechSynthesis
  if (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  ) {
    try {
      const synth = window.speechSynthesis;
      synth.cancel();

      const targetLang = getBcp47Tag(lang);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = targetLang;
      utterance.rate = 0.98;

      const voices = synth.getVoices ? synth.getVoices() : [];
      const matchedVoice = pickMatchingVoice(voices, targetLang);
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        try {
          synth.cancel();
        } catch {
          // Ignore cancel errors
        }
        if (activeStopHandler === stop) {
          activeStopHandler = null;
        }
      };

      utterance.onend = () => {
        if (activeStopHandler === stop) {
          activeStopHandler = null;
        }
        if (!stopped) onEnd?.();
      };
      utterance.onerror = () => {
        if (activeStopHandler === stop) {
          activeStopHandler = null;
        }
        if (!stopped) onEnd?.();
      };

      activeStopHandler = stop;
      synth.speak(utterance);
      return { provider: 'browser-tts', stop };
    } catch {
      // Fall through to text-only
    }
  }

  // 3. Clean text-only fallback (no error thrown)
  onEnd?.();
  return { provider: 'text-only', stop: () => {} };
}
