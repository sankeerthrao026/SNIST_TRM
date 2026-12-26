export type TtsLanguage = 'en' | 'te' | 'hi';

export type TtsPlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'autoplay_blocked'
  | 'no_voice'
  | 'error';

export type TtsProvider = 'elevenlabs' | 'sarvam' | 'Gemini TTS' | 'browser-tts' | 'text-only';

export const TTS_AUTOPLAY_STORAGE_KEY = 'ruralcred_tts_autoplay';
export const DEFAULT_TTS_CHUNK_MAX_CHARS = 420;
export const NO_VOICE_HONEST_MESSAGE = 'No voice available for this language on this device.';

export interface CachedTtsChunk {
  dataUrl: string;
  mimeType: string;
  provider: TtsProvider;
}

const ttsAudioCache = new Map<string, CachedTtsChunk>();

function buildCacheKey(lang: TtsLanguage, chunkText: string): string {
  return `${lang}::${chunkText}`;
}

export function clearTtsAudioCache(): void {
  ttsAudioCache.clear();
}

export function getTtsAudioCacheSize(): number {
  return ttsAudioCache.size;
}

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
  maxChunkChars?: number;
  onEnd?: () => void;
  onStateChange?: (state: TtsPlaybackState, detail?: string) => void;
}

export interface SpeakTextResult {
  provider: TtsProvider;
  state: TtsPlaybackState;
  message?: string;
  chunksCount: number;
  play: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  stop: () => void;
  replay: () => Promise<void>;
}

let activeStopHandler: (() => void) | null = null;
let activeController: SpeakTextResult | null = null;

export function stopActiveTtsPlayback(): void {
  if (activeStopHandler) {
    try {
      activeStopHandler();
    } catch {
      // Ignore cleanup errors
    }
    activeStopHandler = null;
  }
  activeController = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis cancel errors
    }
  }
}

export function getActiveTtsController(): SpeakTextResult | null {
  return activeController;
}

export function getTtsAutoPlayPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = window.localStorage.getItem(TTS_AUTOPLAY_STORAGE_KEY);
    if (val === null) return true; // Voice-first: auto-play ON by default
    return val === 'true';
  } catch {
    return true;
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
  if (typeof language === 'string') {
    const lower = language.toLowerCase();
    if (lower.startsWith('te')) return 'te';
    if (lower.startsWith('hi')) return 'hi';
  }
  return 'en';
}

function formatInr(amount?: number | null): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function cleanMarkdownForSpeech(text?: string): string {
  if (!text) return '';
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    // Drop standalone orphan list markers like "1.", "2.", "-", "•"
    .replace(/^\s*(?:\d+[.)]|[-•*])\s*$/gm, '')
    // Strip leading markdown headers/bullets while preserving text
    .replace(/^[#>*•\-]+\s*/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitOversizedSegment(segment: string, maxChars: number): string[] {
  const trimmed = segment.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  // Try splitting on clause boundaries first
  const clauses = trimmed
    .split(/(?<=[,;:\u2014\u2013])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (clauses.length > 1) {
    const out: string[] = [];
    let current = '';
    for (const clause of clauses) {
      if (clause.length > maxChars) {
        if (current) {
          out.push(current);
          current = '';
        }
        out.push(...splitByWords(clause, maxChars));
        continue;
      }
      const candidate = current ? `${current} ${clause}` : clause;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) out.push(current);
        current = clause;
      }
    }
    if (current) out.push(current);
    return out;
  }

  return splitByWords(trimmed, maxChars);
}

function splitByWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        chunks.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = word;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Splits long text into sentence-aligned chunks each <= maxChunkChars so TTS
 * providers receive natural phrasing without truncating the answer.
 */
export function splitTextIntoSpeechChunks(
  text: string,
  maxChunkChars: number = DEFAULT_TTS_CHUNK_MAX_CHARS
): string[] {
  const cleaned = cleanMarkdownForSpeech(text);
  if (!cleaned) return [];
  const limit = Math.max(80, maxChunkChars);
  if (cleaned.length <= limit) return [cleaned];

  const sentences = cleaned
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > limit) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(...splitOversizedSegment(sentence, limit));
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Builds the FULL spoken text for a business advisor reply (no 440-char truncation).
 */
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

  const fullReply = cleanMarkdownForSpeech(input.reply);
  if (!fullReply) return lead;
  return `${lead} ${fullReply}`.replace(/\s+/g, ' ').trim();
}

/**
 * Builds the FULL spoken text for a finance advisor reply (no 440-char truncation).
 */
export function buildFinanceAdvisorSpeechSummary(input: FinanceSpeechSummaryInput): string {
  const lang = normalizeLanguage(input.language);
  const scheme = (input.schemeName || 'MUDRA Loan').trim();
  const costStr = formatInr(input.projectCost ?? 0);
  const loanStr = formatInr(input.loanAmount ?? 0);
  const marginStr = formatInr(input.requiredMargin ?? 0);
  const emiStr = formatInr(input.quarterlyEmi ?? 0);
  const shortfallVal =
    typeof input.marginShortfall === 'number' && input.marginShortfall > 0 ? input.marginShortfall : 0;
  const shortfallStr = shortfallVal > 0 ? formatInr(shortfallVal) : '';

  let lead = '';
  if (lang === 'te') {
    lead = `${scheme}: ప్రాజెక్ట్ వ్యయం ${costStr}, రుణం ${loanStr}, మార్జిన్ ${marginStr}${shortfallStr ? ` (లోటు ${shortfallStr})` : ''}, త్రైమాసిక EMI ${emiStr}.`;
  } else if (lang === 'hi') {
    lead = `${scheme}: प्रोजेक्ट लागत ${costStr}, ऋण ${loanStr}, मार्जिन ${marginStr}${shortfallStr ? ` (कमी ${shortfallStr})` : ''}, तिमाही EMI ${emiStr}।`;
  } else {
    lead = `${scheme}: project cost ${costStr}, loan ${loanStr}, required margin ${marginStr}${shortfallStr ? ` (shortfall ${shortfallStr})` : ''}, quarterly EMI ${emiStr}.`;
  }

  const fullReply = cleanMarkdownForSpeech(input.reply);
  if (!fullReply) return lead;
  return `${lead} ${fullReply}`.replace(/\s+/g, ' ').trim();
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

function isAutoplayBlockedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'NotAllowedError') return true;
  if (typeof e.message === 'string' && /notallowed|autoplay|user.*interact|gesture/i.test(e.message)) {
    return true;
  }
  return false;
}

function mapServerProvider(provider?: string): TtsProvider {
  if (provider === 'elevenlabs') return 'elevenlabs';
  if (provider === 'sarvam') return 'sarvam';
  return 'Gemini TTS';
}

async function fetchOrGetCachedChunk(
  chunkText: string,
  lang: TtsLanguage,
  headers?: Record<string, string>
): Promise<CachedTtsChunk | null> {
  const cacheKey = buildCacheKey(lang, chunkText);
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const res = await fetch('/api/voice/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(headers || {}),
      },
      body: JSON.stringify({ text: chunkText, language: lang }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    const audioBase64 =
      typeof data?.audioBase64 === 'string' && data.audioBase64.length > 0
        ? data.audioBase64
        : typeof data?.audio_base64 === 'string' && data.audio_base64.length > 0
          ? data.audio_base64
          : null;

    if (data?.success === true && audioBase64) {
      const mimeType = typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : 'audio/mpeg';
      const entry: CachedTtsChunk = {
        dataUrl: `data:${mimeType};base64,${audioBase64}`,
        mimeType,
        provider: mapServerProvider(data.provider),
      };
      ttsAudioCache.set(cacheKey, entry);
      return entry;
    }
  } catch {
    return null;
  }

  return null;
}

export async function speakTextWithGeminiFallback(options: SpeakTextOptions): Promise<SpeakTextResult> {
  const lang = normalizeLanguage(options.language);
  const chunks = splitTextIntoSpeechChunks(
    options.text || '',
    options.maxChunkChars ?? DEFAULT_TTS_CHUNK_MAX_CHARS
  );
  const onEnd = options.onEnd;
  const onStateChange = options.onStateChange;

  stopActiveTtsPlayback();

  let currentState: TtsPlaybackState = 'idle';
  let currentProvider: TtsProvider = 'text-only';
  let currentMessage: string | undefined;
  let currentChunkIndex = 0;
  let stopped = false;
  let paused = false;
  let activeAudio: HTMLAudioElement | null = null;
  let usingBrowserTts = false;
  let runToken = 0;

  const emitState = (state: TtsPlaybackState, detail?: string) => {
    currentState = state;
    if (detail !== undefined) currentMessage = detail;
    onStateChange?.(state, detail);
  };

  const cleanupCurrentAudio = () => {
    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {
        // Ignore cleanup errors
      }
      activeAudio = null;
    }
  };

  const stop = () => {
    stopped = true;
    paused = false;
    runToken += 1;
    cleanupCurrentAudio();
    if (usingBrowserTts && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    usingBrowserTts = false;
    if (activeStopHandler === stop) {
      activeStopHandler = null;
    }
    if (activeController === controller) {
      activeController = null;
    }
    if (currentState !== 'idle') {
      emitState('idle');
    }
  };

  const pause = () => {
    if (stopped) return;
    if (activeAudio && !activeAudio.paused) {
      paused = true;
      try {
        activeAudio.pause();
      } catch {
        // Ignore pause errors
      }
      emitState('paused');
      return;
    }
    if (usingBrowserTts && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      paused = true;
      try {
        window.speechSynthesis.pause();
      } catch {
        // Ignore pause errors
      }
      emitState('paused');
    }
  };

  const playBrowserFallback = async (startIndex: number, token: number): Promise<void> => {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      currentProvider = 'text-only';
      emitState('no_voice', NO_VOICE_HONEST_MESSAGE);
      onEnd?.();
      return;
    }

    const synth = window.speechSynthesis;
    const targetLang = getBcp47Tag(lang);
    const voices = synth.getVoices ? synth.getVoices() : [];
    const matchedVoice = pickMatchingVoice(voices, targetLang);

    // Strict language honesty: NEVER read Telugu/Hindi (or any missing language)
    // in an unrelated/English fallback voice.
    if (!matchedVoice) {
      currentProvider = 'text-only';
      emitState('no_voice', NO_VOICE_HONEST_MESSAGE);
      onEnd?.();
      return;
    }

    try {
      synth.cancel();
    } catch {
      // Ignore cancel errors
    }

    usingBrowserTts = true;
    currentProvider = 'browser-tts';
    emitState('playing');

    for (let i = startIndex; i < chunks.length; i++) {
      if (stopped || token !== runToken) return;
      currentChunkIndex = i;

      const chunkResult = await new Promise<'ended' | 'error'>((resolve) => {
        const utterance = new SpeechSynthesisUtterance(chunks[i]);
        utterance.lang = targetLang;
        utterance.voice = matchedVoice;
        utterance.rate = 0.98;
        utterance.onend = () => resolve('ended');
        utterance.onerror = () => resolve('error');
        try {
          synth.speak(utterance);
        } catch {
          resolve('error');
        }
      });

      if (stopped || token !== runToken) return;
      if (chunkResult === 'error') {
        usingBrowserTts = false;
        emitState('error', 'Unable to play speech on this device.');
        onEnd?.();
        return;
      }
    }

    usingBrowserTts = false;
    if (activeStopHandler === stop) activeStopHandler = null;
    if (activeController === controller) activeController = null;
    emitState('idle');
    onEnd?.();
  };

  const runPlaybackFrom = async (startIndex: number): Promise<void> => {
    if (chunks.length === 0) {
      emitState('idle');
      onEnd?.();
      return;
    }

    stopped = false;
    paused = false;
    const token = ++runToken;
    activeStopHandler = stop;
    activeController = controller;

    emitState('loading');

    // Fetch/cache server chunks first sequentially as needed.
    // 1. Server API order: ElevenLabs -> Sarvam (handled by /api/voice/tts)
    // 2. If server audio unavailable, fall back to browser speechSynthesis with strict language check.
    for (let i = startIndex; i < chunks.length; i++) {
      if (stopped || token !== runToken) return;
      currentChunkIndex = i;

      const cachedOrFetched = await fetchOrGetCachedChunk(chunks[i], lang, options.headers);
      if (stopped || token !== runToken) return;

      if (!cachedOrFetched) {
        // Server TTS returned no audio (browser_text fallback or offline/error)
        cleanupCurrentAudio();
        await playBrowserFallback(i, token);
        return;
      }

      currentProvider = cachedOrFetched.provider;

      if (typeof Audio === 'undefined') {
        await playBrowserFallback(i, token);
        return;
      }

      cleanupCurrentAudio();
      const audio = new Audio(cachedOrFetched.dataUrl);
      activeAudio = audio;

      const playOutcome = await new Promise<'ended' | 'autoplay_blocked' | 'error'>((resolve) => {
        audio.onended = () => resolve('ended');
        audio.onerror = () => resolve('error');

        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (!stopped && token === runToken && !paused) {
                emitState('playing');
              }
            })
            .catch((err) => {
              if (isAutoplayBlockedError(err)) {
                resolve('autoplay_blocked');
              } else {
                resolve('error');
              }
            });
        } else {
          emitState('playing');
        }
      });

      if (stopped || token !== runToken) return;

      if (playOutcome === 'autoplay_blocked') {
        cleanupCurrentAudio();
        emitState('autoplay_blocked', 'Tap Listen to start audio playback.');
        return;
      }

      if (playOutcome === 'error') {
        cleanupCurrentAudio();
        await playBrowserFallback(i, token);
        return;
      }
    }

    cleanupCurrentAudio();
    if (activeStopHandler === stop) activeStopHandler = null;
    if (activeController === controller) activeController = null;
    emitState('idle');
    onEnd?.();
  };

  const play = async (): Promise<void> => {
    if (currentState === 'paused') {
      await resume();
      return;
    }
    await runPlaybackFrom(currentState === 'autoplay_blocked' ? currentChunkIndex : 0);
  };

  const resume = async (): Promise<void> => {
    if (stopped) {
      await runPlaybackFrom(currentChunkIndex);
      return;
    }
    if (activeAudio && activeAudio.paused && paused) {
      paused = false;
      try {
        await activeAudio.play();
        emitState('playing');
      } catch (err) {
        if (isAutoplayBlockedError(err)) {
          emitState('autoplay_blocked', 'Tap Listen to start audio playback.');
        } else {
          emitState('error', 'Unable to resume audio playback.');
        }
      }
      return;
    }
    if (usingBrowserTts && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      paused = false;
      try {
        window.speechSynthesis.resume();
        emitState('playing');
      } catch {
        emitState('error', 'Unable to resume speech playback.');
      }
      return;
    }
    await runPlaybackFrom(currentChunkIndex);
  };

  const replay = async (): Promise<void> => {
    cleanupCurrentAudio();
    if (usingBrowserTts && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
      usingBrowserTts = false;
    }
    currentChunkIndex = 0;
    await runPlaybackFrom(0);
  };

  const controller: SpeakTextResult = {
    get provider() {
      return currentProvider;
    },
    get state() {
      return currentState;
    },
    get message() {
      return currentMessage;
    },
    chunksCount: chunks.length,
    play,
    pause,
    resume,
    stop,
    replay,
  };

  if (chunks.length === 0) {
    emitState('idle');
    onEnd?.();
    return controller;
  }

  // Start playback immediately; handle chunk streaming in sequence so first chunk begins quickly.
  await runPlaybackFrom(0);
  return controller;
}
