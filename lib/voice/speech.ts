/**
 * RuralCred Advisor — Unified Multilingual Web Speech API Engine (STT & TTS).
 * Supports English (en-IN), Telugu (te-IN), and Hindi (hi-IN).
 * 
 * Features:
 * 1. Safe runtime detection of browser Web Speech API (SpeechRecognition & webkitSpeechRecognition).
 * 2. Active singleton instance tracker preventing double-start and InvalidStateError.
 * 3. Standardized error mapping for permission denials, no-speech, and network issues.
 * 4. High-accuracy bilingual/multilingual natural language transaction parser.
 * 5. MediaRecorder audio fallback for unsupported browsers (Safari / Firefox).
 * 6. Speech synthesis (TTS) in en-IN, te-IN, and hi-IN.
 */

export type VoiceLanguage = 'en' | 'te' | 'hi';

import { getClientAuthHeaders } from '@/lib/api/auth-headers';
import {
  TransactionType,
  CashDirection,
  TRANSACTION_TYPE_MAP,
  sanitizeTxType,
  sanitizeCashDirection,
  getLegacyTypeForTxType,
  buildTxTags,
} from '@/lib/voice/transaction-types';

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;
}

export function isMediaRecordingSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const hasGetUserMedia = Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const hasMediaRecorder = typeof (window as any).MediaRecorder !== 'undefined';
  return hasGetUserMedia && hasMediaRecorder;
}

export function getSpeechRecognitionClass(): any {
  if (typeof window === 'undefined') return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

export function getLanguageCode(lang: VoiceLanguage | string): string {
  switch (lang) {
    case 'te':
      return 'te-IN';
    case 'hi':
      return 'hi-IN';
    case 'en':
    default:
      return 'en-IN';
  }
}

/**
 * Hindi speech recognition is only reliably available on Android Chrome.
 * Desktop Chrome/Firefox/Safari and desktop browsers generally do not ship
 * the hi-IN recognition model.
 */
export function isLikelyHindiOSupportedPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function getSpeechErrorMessage(errorCode: string, language: VoiceLanguage | string): string {
  const isTe = language === 'te';
  const isHi = language === 'hi';
  switch (errorCode) {
    case 'not-allowed':
    case 'permission-denied':
      return isTe
        ? 'మైక్రోఫోన్ అనుమతి నిరాకరించబడింది. దయచేసి బ్రౌజర్ సెట్టింగ్స్‌లో మైక్రోఫోన్‌ను అనుమతించండి.'
        : isHi
        ? 'माइक्रोफ़ोन अनुमति अस्वीकार कर दी गई। कृपया ब्राउज़र सेटिंग्स में माइक्रोफ़ोन की अनुमति दें।'
        : 'Microphone permission was denied. Please allow microphone access in browser settings.';
    case 'no-speech':
      return isTe
        ? 'ఎటువంటి స్వరం గుర్తించబడలేదు — దయచేసి మళ్ళీ ప్రయత్నించండి.'
        : isHi
        ? 'कोई आवाज़ नहीं पहचानी गई — कृपया फिर से प्रयास करें।'
        : 'No speech detected — please try again.';
    case 'audio-capture':
      return isTe
        ? 'మైక్రోఫోన్ కనుగొనబడలేదు. పరికరాన్ని తనిఖీ చేయండి.'
        : isHi
        ? 'माइक्रोफ़ोन नहीं मिला। कृपया अपना ऑडियो उपकरण जांचें।'
        : 'No microphone was detected. Please check your audio input device.';
    case 'network':
      return isTe
        ? 'వాయిస్ గుర్తింపు కోసం నెట్‌వర్క్ కనెక్షన్ లోపం ఏర్పడింది.'
        : isHi
        ? 'ध्वनि पहचान के दौरान नेटवर्क त्रुटि हुई।'
        : 'Network error occurred during speech recognition.';
    case 'aborted':
      return isTe
        ? 'వాయిస్ రికార్డింగ్ ఆపివేయబడింది.'
        : isHi
        ? 'वॉइस रिकॉर्डिंग रोक दी गई।'
        : 'Voice input was stopped.';
    case 'service-not-allowed':
      return isTe
        ? 'ఈ బ్రౌజర్‌లో వాయిస్ గుర్తింపు సేవ అందుబాటులో లేదు.'
        : isHi
        ? 'इस ब्राउज़र में ध्वनि पहचान सेवा की अनुमति नहीं है।'
        : 'Voice recognition service is not allowed by the browser.';
    case 'hindi-unsupported-desktop':
      return isTe
        ? 'హిందీ వాయిస్ ఇన్‌పుట్ ప్రస్తుతం ఆండ్రాయిడ్ క్రోమ్‌లో మాత్రమే అందుబాటులో ఉంది. దయచేసి ఇంగ్లీష్ లేదా తెలుగు ప్రయత్నించండి, లేదా మీ వివరాలను మాన్యువల్‌గా టైప్ చేయండి.'
        : isHi
        ? 'हिंदी वॉइस इनपुट फिलहाल केवल एंड्रॉइड क्रोम पर उपलब्ध है। कृपया अंग्रेज़ी या तेलुगु आज़माएं, या अपनी जानकारी मैन्युअली टाइप करें।'
        : 'Hindi voice input is currently only supported on Android Chrome. Try English or Telugu, or type your entry manually.';
    case 'unsupported':
      return isTe
        ? 'ఈ బ్రౌజర్‌లో వాయిస్ ఇన్‌పుట్ సపోర్ట్ లేదు. దయచేసి Chrome లేదా Edge బ్రౌజర్‌ని ఉపయోగించండి.'
        : isHi
        ? 'इस ब्राउज़र में वॉइस इनपुट समर्थित नहीं है। कृपया Chrome या Edge का उपयोग करें।'
        : 'Voice input is not supported in this browser. Please use Chrome or Edge.';
    default:
      return isTe
        ? 'వాయిస్ ఇన్‌పుట్ ప్రారంభించడంలో సమస్య ఏర్పడింది. దయచేసి మళ్ళీ ప్రయత్నించండి.'
        : isHi
        ? 'वॉइस इनपुट प्रारंभ करने में त्रुटि हुई। कृपया पुनः प्रयास करें।'
        : 'Voice input could not be started. Please try again.';
  }
}

export interface SpeechListenerOptions {
  language: VoiceLanguage | string;
  onStart?: () => void;
  onResult: (transcript: string, isFinal: boolean) => void;
  onError?: (errorCode: string, errorMessage: string, rawError?: any) => void;
  onEnd?: () => void;
  onInterim?: (interim: string) => void;
}

export interface SpeechController {
  stop: () => void;
  abort: () => void;
}

// Active singleton instance tracker to prevent multiple simultaneous instances
let activeRecognitionInstance: any = null;

export function startSpeechListening(options: SpeechListenerOptions): SpeechController | null {
  if (!isSpeechRecognitionSupported()) {
    options.onError?.('unsupported', getSpeechErrorMessage('unsupported', options.language));
    return null;
  }

  // Stop any active previous instance first safely
  if (activeRecognitionInstance) {
    try {
      activeRecognitionInstance.abort();
    } catch (e) {}
    activeRecognitionInstance = null;
  }

  // Proactive guard: Hindi speech recognition is not reliably available on
  // desktop browsers — fail fast with a helpful message instead of a vague
  // generic error after an inevitable failed attempt.
  if (options.language === 'hi' && !isLikelyHindiOSupportedPlatform()) {
    const code = 'hindi-unsupported-desktop';
    options.onError?.(code, getSpeechErrorMessage(code, options.language));
    return null;
  }

  const SpeechRecognitionClass = getSpeechRecognitionClass();
  if (!SpeechRecognitionClass) {
    options.onError?.('unsupported', getSpeechErrorMessage('unsupported', options.language));
    return null;
  }

  const recognition = new SpeechRecognitionClass();
  activeRecognitionInstance = recognition;

  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = getLanguageCode(options.language);
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    options.onStart?.();
  };

  recognition.onresult = (event: any) => {
    let fullTranscript = '';
    let isAllFinal = true;

    for (let i = 0; i < event.results.length; ++i) {
      const result = event.results[i];
      if (result && result[0] && result[0].transcript) {
        const chunk = result[0].transcript.trim();
        if (chunk) {
          fullTranscript = fullTranscript ? `${fullTranscript} ${chunk}` : chunk;
        }
        if (!result.isFinal) {
          isAllFinal = false;
        }
      }
    }

    const cleanedText = fullTranscript.trim();
    if (cleanedText) {
      options.onResult(cleanedText, isAllFinal);
      if (!isAllFinal) {
        options.onInterim?.(cleanedText);
      }
    }
  };

  recognition.onerror = (event: any) => {
    const code = event?.error || 'unknown';
    // 'aborted' is normal when user cancels or restarts
    if (code === 'aborted') {
      return;
    }
    const message = getSpeechErrorMessage(code, options.language);
    options.onError?.(code, message, event);
  };

  recognition.onend = () => {
    if (activeRecognitionInstance === recognition) {
      activeRecognitionInstance = null;
    }
    options.onEnd?.();
  };

  try {
    recognition.start();
  } catch (err: any) {
    activeRecognitionInstance = null;
    const code = err?.name || 'unknown';
    options.onError?.(code, getSpeechErrorMessage(code, options.language), err);
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch (e) {}
    },
    abort: () => {
      try {
        recognition.abort();
      } catch (e) {}
    },
  };
}

export function stopActiveSpeechRecognition() {
  if (activeRecognitionInstance) {
    try {
      activeRecognitionInstance.abort();
    } catch (e) {}
    activeRecognitionInstance = null;
  }
}

const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
] as const;

export const MIN_AUDIO_BLOB_BYTES = 800;
const RECORDING_TIMESLICE_MS = 250;
const RECORDING_STOP_GRACE_MS = 280;

export function getBestAudioMimeType(): string {
  if (typeof window === 'undefined' || typeof (window as any).MediaRecorder === 'undefined') {
    return '';
  }
  const MR = (window as any).MediaRecorder;
  if (typeof MR.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of PREFERRED_AUDIO_MIME_TYPES) {
    try {
      if (MR.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore unsupported MIME query errors
    }
  }
  return '';
}

function getAudioFilename(mimeType: string): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (base.includes('mp4') || base.includes('m4a')) return 'speech.m4a';
  if (base.includes('ogg')) return 'speech.ogg';
  if (base.includes('wav')) return 'speech.wav';
  return 'speech.webm';
}

export async function startAudioRecordingFallback(options: {
  language: VoiceLanguage;
  onProcessing?: () => void;
  onResult: (transcribedText: string, structured?: any) => void;
  onError: (err: any) => void;
  /**
   * Called after getUserMedia resolves. If it returns true the caller has
   * closed/discarded the session — stop every stream track immediately and
   * never start a MediaRecorder (prevents a background microphone leak).
   */
  isCancelled?: () => boolean;
}): Promise<SpeechController> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone media recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  if (options.isCancelled?.()) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('Recording cancelled');
  }

  const preferredMime = getBestAudioMimeType();
  const mediaRecorder = preferredMime
    ? new MediaRecorder(stream, { mimeType: preferredMime })
    : new MediaRecorder(stream);
  const resolvedMime = mediaRecorder.mimeType || preferredMime || 'audio/webm';
  const audioChunks: Blob[] = [];
  let isAborted = false;
  let stopRequested = false;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;

  const stopTracks = () => {
    stream.getTracks().forEach((track) => track.stop());
  };

  mediaRecorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      audioChunks.push(event.data);
    }
  };

  mediaRecorder.onstop = async () => {
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
    stopTracks();

    if (isAborted || options.isCancelled?.()) {
      return;
    }

    const audioBlob = new Blob(audioChunks, { type: resolvedMime });
    if (audioBlob.size < MIN_AUDIO_BLOB_BYTES) {
      const noSpeechErr = Object.assign(
        new Error(getSpeechErrorMessage('no-speech', options.language)),
        { code: 'no-speech' }
      );
      options.onError(noSpeechErr);
      return;
    }

    options.onProcessing?.();

    const formData = new FormData();
    formData.append('audio', audioBlob, getAudioFilename(resolvedMime));
    formData.append('language', options.language);

    try {
      const authHeaders = await getClientAuthHeaders();
      const response = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers: authHeaders,
        body: formData,
      });

      if (!response.ok) {
        throw new Error('Server voice transcription failed');
      }

      const data = await response.json();
      if (data?.success === false || !data?.transcript?.trim()) {
        const emptyErr = Object.assign(
          new Error(data?.error || getSpeechErrorMessage('no-speech', options.language)),
          { code: data?.provider === 'browser_text' ? 'fallback' : 'no-speech' }
        );
        throw emptyErr;
      }
      options.onResult(data.transcript, data.structured);
    } catch (err) {
      options.onError(err);
    }
  };

  mediaRecorder.start(RECORDING_TIMESLICE_MS);

  return {
    stop: () => {
      if (isAborted || stopRequested || mediaRecorder.state === 'inactive') {
        return;
      }
      stopRequested = true;
      // Short grace tail prevents clipping the final syllable.
      graceTimer = setTimeout(() => {
        graceTimer = null;
        if (!isAborted && mediaRecorder.state !== 'inactive') {
          try {
            mediaRecorder.stop();
          } catch {
            stopTracks();
          }
        }
      }, RECORDING_STOP_GRACE_MS);
    },
    abort: () => {
      isAborted = true;
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      stopTracks();
      if (mediaRecorder.state !== 'inactive') {
        try {
          mediaRecorder.stop();
        } catch (e) {}
      }
    },
  };
}

export function speakText(text: string, language: VoiceLanguage | string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = getLanguageCode(language);
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch (e) {
    console.warn('TTS playback error:', e);
  }
}

export interface SpokenTransactionResult {
  amount?: number;
  txType: TransactionType;
  type: 'income' | 'expense';
  cashDirection: CashDirection;
  category?: string;
  /** ISO date (YYYY-MM-DD) resolved from relative/explicit date phrases. */
  date?: string;
  note: string;
  confidence?: number;
  /** True when type, direction, amount, negation, or timing is unclear. */
  needsClarification?: boolean;
  /** One short question to show the user before applying the entry. */
  clarificationQuestion?: string;
  /** Extraction provider ('gemini' | 'nvidia' | 'rules'). */
  provider?: string;
  /** Computed `#tx:` and `#dir:` metadata tags for Firestore compatibility. */
  tags?: string[];
  /** True when multiple credible amount candidates were found (e.g. more
   * than one number near a currency keyword). Used to decide whether the
   * AI-based parser should be consulted instead of guessing locally. */
  isAmbiguous?: boolean;
  /** A user-facing note when the amount could not be confidently extracted. */
  parseMessage?: string;
}

// ---------------------------------------------------------------------------
// Multilingual natural-language transaction parser
// ---------------------------------------------------------------------------

// Minimal English / Hindi / Telugu number-word maps covering everyday
// transaction amounts (roughly ₹1 to a few lakh / crore).
const NUMBER_WORDS: Record<string, number> = {
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000, thousands: 1000, k: 1000, lakh: 100000, lakhs: 100000,
  crore: 10000000, crores: 10000000,
  // Hindi
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9,
  दस: 10, ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, सोलह: 16, सत्रह: 17,
  अठारह: 18, उन्नीस: 19, बीस: 20, तीस: 30, चालीस: 40, पचास: 50, साठ: 60, सत्तर: 70,
  अस्सी: 80, नब्बे: 90, सौ: 100, हज़ार: 1000, हजार: 1000, हजारों: 1000,
  लाख: 100000, लाखों: 100000, करोड़: 10000000, करोड़ों: 10000000,
  // Telugu
  ఒక: 1, ఒకటి: 1, రెండు: 2, మూడు: 3, నాలుగు: 4, ఐదు: 5, ఆరు: 6, ఏడు: 7, ఎనిమిది: 8, తొమ్మిది: 9,
  పది: 10, పదకొండు: 11, పన్నెండు: 12, పదమూడు: 13, పద్నాలుగు: 14, పదిహేను: 15, పదహారు: 16,
  పదిహేడు: 17, పద్దెనిమిది: 18, పంతొమ్మిది: 19, ఇరవై: 20, ముప్పై: 30, నలభై: 40, యాభై: 50,
  అరవై: 60, డెబ్బై: 70, ఎనభై: 80, తొంభై: 90,
  వంద: 100, వందలు: 100, వందల: 100, వేలు: 1000, వేయి: 1000, వేల: 1000,
  లక్ష: 100000, లక్షలు: 100000, లక్షల: 100000, కోటి: 10000000, కోట్లు: 10000000,
};

const SCALE_WORDS = [
  'hundred', 'thousand', 'thousands', 'lakh', 'lakhs', 'crore', 'crores', 'k',
  'सौ', 'हज़ार', 'हजार', 'हजारों', 'लाख', 'लाखों', 'करोड़', 'करोड़ों',
  'వంద', 'వందలు', 'వందల', 'వేలు', 'వేయి', 'వేల', 'లక్ష', 'లక్షలు', 'లక్షల', 'కోటి', 'కోట్లు',
];

// Words that strongly indicate an adjacent number is the transaction amount.
const CURRENCY_KEYWORDS = [
  'rupees', 'rupee', 'rs', 'inr', 'total', 'for', 'spent', 'paid', 'cost', 'bill', 'price', 'profit', 'income', 'expense', 'sales', 'sale', 'add', 'added',
  'రూపాయలు', 'రూపాయల', 'రూపాయలకు', 'రూపాయి', 'రూ', 'మొత్తం', 'ఖర్చు', 'ఖర్చులు', 'ఖర్చుకు', 'ఖరీదు', 'చెల్లించిన', 'చెల్లించాను', 'వచ్చింది', 'వచ్చాయి', 'వచ్చిన', 'ఆదాయం', 'సేల్స్', 'సేల్స్లో', 'అమ్మకం', 'అమ్మాను', 'యాడ్', 'ఆడ్', 'జోడించు', 'ఖాతా', 'ఖాతాలో',
  'रुपये', 'रुपया', 'रुपयों', 'रु', 'कुल', 'खर्च', 'कीमत', 'दिए', 'दिया', 'आमदनी', 'मिले', 'पैसे', 'बिक्री', 'बेचा', 'जोड़ें', 'जोड़ो', 'खाता', 'खाते',
];

const UNIT_WORDS = [
  'litre', 'litres', 'liter', 'liters', 'kg', 'kgs', 'kilogram', 'kilograms', 'bag', 'bags',
  'bundle', 'bundles', 'piece', 'pieces', 'quintal', 'quintals', 'dozen', 'dozens',
];

/** Converts a contiguous run of number words (e.g. "two thousand five hundred")
 * into a number, or null if no real number words are present. */
function wordsToNum(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let sawAny = false;

  for (const w of words) {
    const v = NUMBER_WORDS[w.toLowerCase()];
    if (v === undefined) continue;
    sawAny = true;
    if (v < 100) {
      current += v;
    } else if (v === 100) {
      current = (current === 0 ? 1 : current) * v;
    } else {
      current = (current === 0 ? 1 : current) * v;
      total += current;
      current = 0;
    }
  }

  return sawAny ? total + current : null;
}

interface AmountCandidate {
  value: number;
  start: number;
  end: number;
  before?: string;
  after?: string;
}

/** Detect an explicit "price per unit" pattern ("60 rupees per litre") combined
 * with a separate quantity ("sold 20 litres") and return price × quantity.
 * This covers cases like "60 rupees per litre, sold 20 litres" → 1200. */
function tryComputeUnitPrice(lower: string): number | null {
  const unitList = UNIT_WORDS.join('|');
  const currency = '(?:rupees|rupee|rs|రూపాయలు|రూపాయల|రూపాయలకు|రూపాయి|రూ|रुपये|रुपया|रुपयों|रु)?';
  const per = '(?:per|ప్రతి|प्रति)';
  const numPattern = '(?:\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)';
  const perMatch = lower.match(
    new RegExp(`(${numPattern})\\s*${currency}\\s*${per}\\s*(${unitList})`)
  );
  if (!perMatch) return null;

  const price = parseFloat(perMatch[1].replace(/,/g, ''));
  const unitWord = perMatch[2];

  // Find a separate quantity near the same unit word elsewhere in the text.
  const unitRegex = new RegExp(`(${numPattern})\\s*${unitWord}`, 'g');
  let mm: RegExpExecArray | null;
  const quantities: number[] = [];
  while ((mm = unitRegex.exec(lower)) !== null) {
    const qty = parseFloat(mm[1].replace(/,/g, ''));
    if (qty !== price) quantities.push(qty);
  }

  if (quantities.length === 1) {
    const product = price * quantities[0];
    if (product > 0 && Number.isFinite(product)) return product;
  }
  return null;
}

interface ResolvedAmount {
  amount?: number;
  isAmbiguous: boolean;
}

/**
 * Extracts the transaction amount from a spoken/typed transcript:
 * 1. Matches formatted numbers (e.g. "50,000", "1,00,000") and plain numbers ("50000").
 * 2. Prefers numbers adjacent to currency/total/action keywords.
 * 3. Handles spoken number words ("five hundred", "पाँच सौ", "రెండు వేలు", "యాభై వేలు").
 * 4. Handles "price per unit" sentences ("60 rupees per litre, sold 20 litres").
 * 5. Falls back to the largest number when nothing better is available.
 */
function resolveAmount(transcript: string): ResolvedAmount {
  const lower = transcript.toLowerCase().trim();
  if (!lower) return { isAmbiguous: false };

  // Regex captures formatted Indian/Western numbers (e.g. 50,000 or 1,00,000) or plain numbers or words
  const tokenPattern = /\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?|[^\s.,₹-]+/g;
  const tokens: { text: string; start: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = tokenPattern.exec(lower)) !== null) {
    tokens.push({ text: m[0], start: m.index });
  }
  if (tokens.length === 0) return { isAmbiguous: false };

  const candidates: AmountCandidate[] = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    const cleanNumStr = tok.text.replace(/,/g, '');

    if (/^\d+(?:\.\d+)?$/.test(cleanNumStr)) {
      const value = parseFloat(cleanNumStr);
      let amount = value;
      let endIdx = i;
      // "20 thousand" → 20000, "1.5 lakh" → 150000, "50 వేలు" → 50000
      if (i + 1 < tokens.length && SCALE_WORDS.includes(tokens[i + 1].text)) {
        const scaleMultiplier = NUMBER_WORDS[tokens[i + 1].text] || 1;
        if (scaleMultiplier >= 100000) {
          amount = value * scaleMultiplier;
          endIdx = i + 1;
        } else if (scaleMultiplier >= 1000 && value < 1000) {
          amount = value * scaleMultiplier;
          endIdx = i + 1;
        } else if (scaleMultiplier === 100 && value < 100) {
          amount = value * scaleMultiplier;
          endIdx = i + 1;
        }
      }
      candidates.push({
        value: amount,
        start: tok.start,
        end: tokens[endIdx].start + tokens[endIdx].text.length,
        before: i > 0 ? tokens[i - 1].text : undefined,
        after: endIdx + 1 < tokens.length ? tokens[endIdx + 1].text : undefined,
      });
      i = endIdx + 1;
      continue;
    }

    const isNumberWord = NUMBER_WORDS[tok.text] !== undefined;
    if (isNumberWord) {
      let j = i;
      while (j < tokens.length && NUMBER_WORDS[tokens[j].text] !== undefined) j++;
      const phrase = tokens.slice(i, j).map((t) => t.text);
      const num = wordsToNum(phrase);
      if (num !== null && num > 0) {
        candidates.push({
          value: num,
          start: tok.start,
          end: tokens[j - 1].start + tokens[j - 1].text.length,
          before: i > 0 ? tokens[i - 1].text : undefined,
          after: j < tokens.length ? tokens[j].text : undefined,
        });
      }
      i = j;
      continue;
    }

    i++;
  }

  if (candidates.length === 0) return { isAmbiguous: false };

  // Most specific rule first: an explicit "price per unit" sentence.
  const unitPrice = tryComputeUnitPrice(lower);
  if (unitPrice !== null) {
    return { amount: unitPrice, isAmbiguous: false };
  }

  const isQualified = (c: AmountCandidate) =>
    (c.before !== undefined && CURRENCY_KEYWORDS.includes(c.before)) ||
    (c.after !== undefined && CURRENCY_KEYWORDS.includes(c.after));

  const qualified = candidates.filter((c) => isQualified(c));

  if (qualified.length === 1) {
    return { amount: Math.max(0, qualified[0].value), isAmbiguous: false };
  }
  if (qualified.length > 1) {
    // Genuinely ambiguous (e.g. "spent 400 on feed, 600 on transport") — flag
    // it so the Gemini-based parser is consulted before trusting the max.
    return { amount: Math.max(0, ...qualified.map((c) => c.value)), isAmbiguous: true };
  }

  return { amount: Math.max(0, ...candidates.map((c) => c.value)), isAmbiguous: false };
}

/**
 * Cleans spoken command residue from the note field so that pure structured
 * commands (e.g. "Add 50000 to sales", "50,000 సేల్స్ ఖాతాలో ఆడ్ చేయి", "50000 बिक्री खाते में जोड़ें")
 * produce an empty note, while preserving meaningful contextual descriptions (e.g.
 * "Today's milk delivery", "మేత కొనుగోలు", "Sold 20 litres milk", "ట్రాక్టర్ డీజిల్").
 */
export function extractCleanNote(transcript: string, resolvedAmount?: number): string {
  if (!transcript || !transcript.trim()) return '';

  let cleaned = transcript.trim();

  // 1. Remove currency symbols & signs
  cleaned = cleaned.replace(/[₹$€£]/g, ' ');

  // 2. Remove currency words (using Unicode boundary safe replacements)
  const currencyWords = [
    'rs', 'rs.', 'inr', 'rupees', 'rupee',
    'రూపాయలు', 'రూపాయల', 'రూపాయలకు', 'రూపాయి', 'రూ',
    'रुपये', 'रुपया', 'रुपयों', 'रु', 'पैसे', '/-',
  ];
  for (const cw of currencyWords) {
    const r = new RegExp(`(^|\\s|[.,!?;:])(${cw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})($|\\s|[.,!?;:])`, 'gi');
    cleaned = cleaned.replace(r, ' ');
  }

  // 3. Remove number + scale combinations (e.g. "50 వేలు", "1.5 lakh", "20 thousand")
  const scaleWordsList = [
    'hundred', 'thousand', 'thousands', 'lakh', 'lakhs', 'crore', 'crores', 'k',
    'వంద', 'వందలు', 'వందల', 'వేలు', 'వేయి', 'వేల', 'లక్ష', 'లక్షలు', 'లక్షల', 'కోటి', 'కోట్లు',
    'सौ', 'हज़ार', 'हजार', 'हजारों', 'लाख', 'लाखों', 'करोड़', 'करोड़ों',
  ];
  for (const sw of scaleWordsList) {
    const esc = sw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = new RegExp(`(^|\\s|[.,!?;:])\\d+(?:\\.\\d+)?\\s*${esc}($|\\s|[.,!?;:])`, 'gi');
    cleaned = cleaned.replace(r, ' ');
  }

  // 4. Remove the transaction amount (if resolved, remove that specific amount and formatted variants;
  // otherwise remove numbers adjacent to currency/command or standalone amounts)
  if (resolvedAmount !== undefined && resolvedAmount !== null) {
    const amtStr = resolvedAmount.toString();
    const inFmt = resolvedAmount.toLocaleString('en-IN');
    const usFmt = resolvedAmount.toLocaleString('en-US');
    const patterns = Array.from(new Set([amtStr, inFmt, usFmt]));
    for (const p of patterns) {
      const r = new RegExp(`(^|\\s|[.,!?;:])(${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})($|\\s|[.,!?;:])`, 'gi');
      cleaned = cleaned.replace(r, ' ');
    }
  } else {
    cleaned = cleaned.replace(/\b\d{1,3}(?:,\d{2,3})+(?:\.\d+)?\b/g, ' ');
    cleaned = cleaned.replace(/\b\d+(?:\.\d+)?\b/g, ' ');
  }

  // 5. Remove all spoken number words & scale words
  const allNumberWords = [
    // English
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
    'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
    'hundred', 'thousand', 'thousands', 'lakh', 'lakhs', 'crore', 'crores', 'k',
    // Telugu
    'ఒక', 'ఒకటి', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది',
    'పది', 'పదకొండు', 'పన్నెండు', 'పదమూడు', 'పద్నాలుగు', 'పదిహేను', 'పదహారు', 'పదిహేడు', 'పద్దెనిమిది', 'పంతొమ్మిది',
    'ఇరవై', 'ముప్పై', 'నలభై', 'యాభై', 'అరవై', 'డెబ్బై', 'ఎనభై', 'తొంభై',
    'వంద', 'వందలు', 'వందల', 'వేలు', 'వేయి', 'వేల', 'లక్ష', 'లక్షలు', 'లక్షల', 'కోటి', 'కోట్లు',
    // Hindi
    'एक', 'दो', 'तीन', 'चार', 'पांच', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
    'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
    'बीस', 'तीस', 'चालीस', 'पचास', 'साठ', 'सत्तर', 'अस्सी', 'नब्बे',
    'सौ', 'हज़ार', 'हजार', 'हजारों', 'लाख', 'लाखों', 'करोड़', 'करोड़ों',
  ];

  for (const nw of allNumberWords) {
    const r = new RegExp(`(^|\\s|[.,!?;:])(${nw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})($|\\s|[.,!?;:])`, 'gi');
    cleaned = cleaned.replace(r, ' ');
  }

  // 5. Remove generic command verbs, directional prepositions, and standard category bucket words
  // IMPORTANT: Never drop semantic transaction words: lent, lend, advance, borrowed, repaid, repayment, credit, udhaar, baki.
  const commandWords = [
    // English command keywords (do NOT include 'credit', 'lent', 'advance', 'borrowed', 'repaid')
    'add', 'added', 'enter', 'entered', 'record', 'recorded', 'put', 'save', 'saved',
    'insert', 'inserted', 'log', 'logged', 'credited', 'debit', 'debited',
    'to', 'in', 'into', 'in the', 'for', 'of', 'on', 'please', 'account', 'khata', 'entry',
    'income', 'expense', 'expenses', 'sales', 'sale', 'dairy', 'cooperative', 'total', 'bill', 'cost',
    // Telugu command keywords
    'ఆడ్', 'యాడ్', 'చేయి', 'చేయండి', 'జోడించు', 'జోడించండి', 'నమోదు', 'నమోదు చేయి', 'నమోదుచేయి',
    'రాయి', 'రాయండి', 'వేయి', 'వేయండి', 'పెట్టు', 'కలపండి', 'ఖాతాలో', 'ఖాతా', 'ఖాతాకు',
    'లో', 'కి', 'కోసం', 'దయచేసి', 'సేల్స్', 'సేల్స్లో', 'సేల్స్‌', 'డైరీ', 'సహకార', 'అమ్మకం', 'అమ్మకాలు',
    'ఆదాయం', 'ఖర్చు', 'ఖర్చులు', 'వ్యయం', 'మొత్తం', 'బిల్లు',
    // Hindi command keywords
    'जोड़ें', 'जोड़ो', 'ऐड', 'करो', 'कीजिए', 'डालो', 'दर्ज', 'करें', 'लिखो',
    'खाते', 'खाता', 'में', 'के लिए', 'कृपया', 'सेल्स', 'डेयरी', 'बिक्री', 'आमदनी', 'खर्च', 'खर्चे',
    'कुल', 'राशि', 'बिल',
  ];

  for (const cw of commandWords) {
    const r = new RegExp(`(^|\\s|[.,!?;:])(${cw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})($|\\s|[.,!?;:])`, 'gi');
    cleaned = cleaned.replace(r, ' ');
  }

  // 6. Clean leading/trailing punctuation except apostrophes in words like today's
  cleaned = cleaned.replace(/(^|\s)[.,/#!$%^&*;:{}=\-_`~()?"\\]+|[.,/#!$%^&*;:{}=\-_`~()?"\\]+(\s|$)/g, ' ');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  // If empty or only a 1-character stray punctuation
  if (cleaned.length <= 1) {
    return '';
  }

  // Capitalize first character if Latin script
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatIsoDateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveSpokenDate(
  transcript: string,
  referenceDate: Date = new Date()
): { date: string; isFuture: boolean } {
  const lower = transcript.toLowerCase();

  // Explicit ISO date (YYYY-MM-DD)
  const isoMatch = lower.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const parsedDate = new Date(`${isoMatch[1]}T00:00:00`);
    const todayStart = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
    return {
      date: isoMatch[1],
      isFuture: !Number.isNaN(parsedDate.getTime()) && parsedDate.getTime() > todayStart.getTime(),
    };
  }

  const base = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

  // Future relative phrases
  if (
    /\bnext\s+week\b/.test(lower) ||
    lower.includes('వచ్చే వారం') ||
    lower.includes('अगले हफ्ते') ||
    lower.includes('अगले सप्ताह')
  ) {
    const d = new Date(base);
    d.setDate(d.getDate() + 7);
    return { date: formatIsoDateLocal(d), isFuture: true };
  }

  if (
    /\btomorrow\b/.test(lower) ||
    lower.includes('రేపు') ||
    lower.includes('కల్')
  ) {
    const d = new Date(base);
    d.setDate(d.getDate() + 1);
    return { date: formatIsoDateLocal(d), isFuture: true };
  }

  if (
    /\bwill\s+pay\b|\bgoing\s+to\s+pay\b|\bwill\s+receive\b|\bwill\s+give\b/.test(lower) ||
    lower.includes('చెల్లిస్తాను') ||
    lower.includes('ఇస్తాను') ||
    lower.includes('दूंगा') ||
    lower.includes('देंगे')
  ) {
    return { date: formatIsoDateLocal(base), isFuture: true };
  }

  // Past relative phrases
  if (
    /\byesterday\b/.test(lower) ||
    lower.includes('నిన్న') ||
    lower.includes('कल')
  ) {
    const d = new Date(base);
    d.setDate(d.getDate() - 1);
    return { date: formatIsoDateLocal(d), isFuture: false };
  }

  if (
    /\btoday\b/.test(lower) ||
    lower.includes('ఈరోజు') ||
    lower.includes('నేడు') ||
    lower.includes('आज')
  ) {
    return { date: formatIsoDateLocal(base), isFuture: false };
  }

  return { date: formatIsoDateLocal(base), isFuture: false };
}

function hasNegativeOrCancelledCue(transcript: string): boolean {
  const lower = transcript.toLowerCase();
  if (/(?:^|\s)-\s*₹?\s*\d+(?:,\d{2,3})*(?:\.\d+)?/.test(lower)) {
    return true;
  }
  const negativePatterns = [
    /\bnot\s+paid\b/,
    /\bdidn'?t\s+pay\b/,
    /\bdid\s+not\s+pay\b/,
    /\bnot\s+received\b/,
    /\bdidn'?t\s+receive\b/,
    /\bcancel(?:led|ed)?\b/,
    /\bvoid(?:ed)?\b/,
    /\brefund(?:ed)?\b/,
    /చెల్లించలేదు/,
    /రద్దు/,
    /రాలేదు/,
    /नहीं\s*दिया/,
    /नहीं\s*चुकाया/,
    /नहीं\s*मिला/,
    /रद्द/,
    /कैंसिल/,
  ];
  return negativePatterns.some((re) => re.test(lower));
}

function detectExpenseSubCategory(lower: string): string {
  if (
    lower.includes('vet') || lower.includes('veterinary') || lower.includes('medicine') ||
    lower.includes('మందులు') || lower.includes('డాక్టర్') || lower.includes('పశువైద్యం') ||
    lower.includes('दवाई') || lower.includes('डॉक्टर')
  ) {
    return 'Healthcare / Veterinary';
  }
  if (
    lower.includes('seeds') || lower.includes('raw material') || lower.includes('material') ||
    lower.includes('విత్తనాలు') || lower.includes('ముడిసరుకు') || lower.includes('बीज')
  ) {
    return 'Raw Materials';
  }
  if (
    lower.includes('labor') || lower.includes('wage') || lower.includes('salary') ||
    lower.includes('కూలీ') || lower.includes('మజదూరి') || lower.includes('జీతం') ||
    lower.includes('मजदूरी') || lower.includes('वेतन')
  ) {
    return 'Wages';
  }
  if (
    lower.includes('transport') || lower.includes('diesel') || lower.includes('petrol') || lower.includes('fuel') ||
    lower.includes('రవాణా') || lower.includes('డీజిల్') || lower.includes('ఇంధనం') || lower.includes('किराया')
  ) {
    return 'Transport';
  }
  if (
    lower.includes('rent') || lower.includes('power') || lower.includes('electricity') ||
    lower.includes('అద్దె') || lower.includes('కరెంట్') || lower.includes('విద్యుత్') || lower.includes('बिजली')
  ) {
    return 'Rent & Power';
  }
  if (
    lower.includes('feed') || lower.includes('fodder') || lower.includes('fertilizer') ||
    lower.includes('మేత') || lower.includes('దాణా') || lower.includes('ఎరువులు') ||
    lower.includes('चारा') || lower.includes('खाद')
  ) {
    return 'Feed / Supplies';
  }
  return 'Other';
}

/**
 * Intelligent offline rules parser to extract amount, txType, legacy type,
 * cashDirection, category, date, and note from English, Telugu, Hindi, or mixed speech.
 * Never silently defaults unknown phrases to income / Sales!
 */
export function parseSpokenTransaction(
  transcript: string,
  referenceDate: Date = new Date()
): SpokenTransactionResult {
  const lower = (transcript || '').toLowerCase().trim();
  const { date, isFuture } = resolveSpokenDate(transcript || '', referenceDate);
  const resolved = resolveAmount(transcript || '');
  const isNegative = hasNegativeOrCancelledCue(transcript || '');

  // Priority-ordered classification across all 8 transaction types.
  let txType: TransactionType = 'unknown';
  let cashDirection: CashDirection = 'unknown';
  let category = 'Other';

  const matchesAny = (phrases: string[]) => phrases.some((p) => lower.includes(p));

  const moneyLentKeywords = [
    'lent', 'lend', 'loaned to', 'gave loan', 'money lent',
    'అప్పు ఇచ్చా', 'అప్పు ఇచ్చాను', 'ఇచ్చాను',
    'उधार दिया', 'कर्ज दिया', 'उधार दिए', 'कर्ज दिए',
  ];
  const gaveToReturnPattern = /\bgave\s+(?:to\s+)?[\w\s]{0,30}\b(?:to\s+)?return\b/;

  const supplierAdvanceKeywords = [
    'advance', 'prepaid', 'booking amount', 'token amount',
    'అడ్వాన్స్', 'ముందస్తు',
    'एडवांस', 'अग्रिम',
  ];

  const creditSaleKeywords = [
    'credit sale', 'sold on credit', 'on credit', 'udhaar sale', 'udhar sale', 'baki', 'baaki',
    'ఉధార్ అమ్మకం', 'అప్పుగా అమ్మాను', 'అరువు అమ్మకం',
    'उधार बेचा', 'बाकी बिक्री', 'उधार बिक्री',
  ];

  const repaymentKeywords = [
    'repayment', 'repaid', 'paid back', 'emi', 'installment', 'instalment',
    'కిస్తీ', 'తిరిగి చెల్లించా', 'తిరిగి చెల్లించాను', 'వాయిదా',
    'चुकाया', 'किस्त', 'वापस दिया', 'वापस किया',
  ];

  const loanReceivedKeywords = [
    'loan received', 'borrowed', 'got loan', 'took loan', 'received loan',
    'రుణం తీసుకున్నా', 'రుణం తీసుకున్నాను', 'అప్పు తీసుకున్నా', 'అప్పు తీసుకున్నాను',
    'लोन मिला', 'कर्ज लिया', 'उधार लिया', 'ऋण मिला',
  ];

  const supplierPaymentKeywords = [
    'paid supplier', 'supplier bill', 'supplier payment', 'paid vendor', 'vendor bill', 'settled bill',
    'సప్లయర్ చెల్లింపు', 'సప్లయర్ బిల్', 'సప్లయర్ బిల్లు',
    'सप्लायर भुगतान', 'सप्लायर बिल', 'व्यापारी को दिया',
  ];

  const saleKeywords = [
    'sale', 'sales', 'sold', 'received from customer', 'collection', 'payout',
    'cooperative', 'dairy payout', 'subsidy', 'revenue', 'income',
    'అమ్మకం', 'అమ్మకాలు', 'అమ్మాను', 'వసూలు', 'ఆదాయం', 'సేల్స్', 'సహకార', 'సబ్సిడీ',
    'बिक्री', 'बेचा', 'कमाई', 'आमदनी', 'वसूली', 'सेल्स', 'सब्सिडी',
  ];

  const expenseKeywords = [
    'expense', 'expenses', 'spent', 'paid for', 'paid', 'bought', 'purchase',
    'feed', 'fodder', 'fertilizer', 'diesel', 'petrol', 'fuel', 'seeds',
    'transport', 'rent', 'labor', 'labour', 'wages', 'salary',
    'medicine', 'vet', 'veterinary', 'cost', 'bill', 'electricity', 'power',
    'ఖర్చు', 'కొన్నాను', 'కొనుగోలు', 'చెల్లించా', 'చెల్లించాను', 'దాణా', 'మేత',
    'ఎరువులు', 'విత్తనాలు', 'డీజిల్', 'రవాణా', 'కూలీ', 'మందులు', 'అద్దె', 'వ్యయం', 'కరెంట్',
    'खर्च', 'खरीदा', 'खरीदी', 'चारा', 'खाद', 'बीज', 'डीजल', 'किराया', 'मजदूरी', 'दवाई', 'बिजली', 'बिल',
  ];

  if (matchesAny(creditSaleKeywords)) {
    txType = 'credit_sale';
    cashDirection = TRANSACTION_TYPE_MAP.credit_sale.defaultDirection; // 'none'
    category = TRANSACTION_TYPE_MAP.credit_sale.defaultCategory;
  } else if (matchesAny(supplierAdvanceKeywords)) {
    txType = 'supplier_advance';
    cashDirection = TRANSACTION_TYPE_MAP.supplier_advance.defaultDirection; // 'out'
    category = TRANSACTION_TYPE_MAP.supplier_advance.defaultCategory;
  } else if (matchesAny(moneyLentKeywords) || gaveToReturnPattern.test(lower)) {
    txType = 'money_lent';
    cashDirection = TRANSACTION_TYPE_MAP.money_lent.defaultDirection; // 'out'
    category = TRANSACTION_TYPE_MAP.money_lent.defaultCategory;
  } else if (matchesAny(repaymentKeywords)) {
    txType = 'repayment';
    cashDirection = TRANSACTION_TYPE_MAP.repayment.defaultDirection; // 'out'
    category = TRANSACTION_TYPE_MAP.repayment.defaultCategory;
  } else if (matchesAny(loanReceivedKeywords)) {
    txType = 'loan_received';
    cashDirection = TRANSACTION_TYPE_MAP.loan_received.defaultDirection; // 'in'
    category = TRANSACTION_TYPE_MAP.loan_received.defaultCategory;
  } else if (matchesAny(supplierPaymentKeywords)) {
    txType = 'supplier_payment';
    cashDirection = TRANSACTION_TYPE_MAP.supplier_payment.defaultDirection; // 'out'
    category = TRANSACTION_TYPE_MAP.supplier_payment.defaultCategory;
  } else if (matchesAny(saleKeywords)) {
    txType = 'sale';
    cashDirection = TRANSACTION_TYPE_MAP.sale.defaultDirection; // 'in'
    if (lower.includes('cooperative') || lower.includes('dairy') || lower.includes('సహకార') || lower.includes('డైరీ') || lower.includes('डेयरी')) {
      category = 'Cooperative Payout';
    } else if (lower.includes('subsidy') || lower.includes('సబ్సిడీ') || lower.includes('सब्सिडी')) {
      category = 'Subsidy';
    } else {
      category = 'Sales';
    }
  } else if (matchesAny(expenseKeywords)) {
    txType = 'expense';
    cashDirection = TRANSACTION_TYPE_MAP.expense.defaultDirection; // 'out'
    category = detectExpenseSubCategory(lower);
  } else {
    // Unknown phrase — do NOT silently default to income / Sales!
    txType = 'unknown';
    cashDirection = 'unknown';
    category = 'Other';
  }

  let needsClarification = false;
  let clarificationQuestion: string | undefined;

  if (isNegative) {
    needsClarification = true;
    clarificationQuestion = 'This sounds cancelled, unpaid, or negative — should this transaction be skipped or recorded with a different type and amount?';
  } else if (txType === 'unknown' || cashDirection === 'unknown') {
    needsClarification = true;
    clarificationQuestion = 'What type of transaction is this (Sale, Expense, Money Lent, Supplier Advance, Loan Received, Repayment, or Credit Sale)?';
  } else if (isFuture) {
    needsClarification = true;
    clarificationQuestion = 'This sounds like a future transaction — confirm the date and whether cash has already moved.';
  } else if (!resolved.amount) {
    needsClarification = true;
    clarificationQuestion = 'What is the exact transaction amount in rupees?';
  }

  const legacyType = getLegacyTypeForTxType(txType, cashDirection, 'expense');
  const cleanNote = extractCleanNote(transcript || '', resolved.amount);
  const tags = buildTxTags(txType, cashDirection);

  const confidence = needsClarification
    ? 0.45
    : resolved.amount && !resolved.isAmbiguous
    ? 0.9
    : 0.65;

  return {
    amount: resolved.amount,
    txType,
    type: legacyType,
    cashDirection,
    category,
    date,
    note: cleanNote,
    confidence,
    needsClarification,
    clarificationQuestion,
    provider: 'rules',
    tags,
    isAmbiguous: resolved.isAmbiguous,
    parseMessage: !resolved.amount
      ? "Couldn't quite catch that — please try again or enter it manually."
      : undefined,
  };
}

export async function parseSpokenTransactionWithFallback(
  transcript: string,
  language: VoiceLanguage,
  options?: { useAi?: boolean }
): Promise<SpokenTransactionResult> {
  const localParsed = parseSpokenTransaction(transcript);

  // Do NOT short-circuit away from /api/voice/parse when txType is unknown,
  // clarification is needed, amount is missing/ambiguous, or useAi is requested.
  const shouldCallAi =
    Boolean(options?.useAi) ||
    !localParsed.amount ||
    Boolean(localParsed.isAmbiguous) ||
    localParsed.txType === 'unknown' ||
    localParsed.cashDirection === 'unknown' ||
    Boolean(localParsed.needsClarification);

  if (!shouldCallAi) {
    return localParsed;
  }

  try {
    const authHeaders = await getClientAuthHeaders(undefined, { 'Content-Type': 'application/json' });
    const response = await fetch('/api/voice/parse', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ transcript, language }),
    });

    if (response.ok) {
      const data = await response.json();
      const extracted = data?.extracted || data;
      if (extracted && (extracted.txType || extracted.amount !== undefined)) {
        const txType = sanitizeTxType(extracted.txType);
        const cashDirection = sanitizeCashDirection(extracted.cashDirection);
        const legacyType = getLegacyTypeForTxType(
          txType,
          cashDirection,
          extracted.type === 'income' ? 'income' : 'expense'
        );
        const needsClarification =
          Boolean(extracted.needsClarification) ||
          txType === 'unknown' ||
          cashDirection === 'unknown' ||
          !extracted.amount;
        const rawNote =
          extracted.note !== undefined && extracted.note !== null
            ? String(extracted.note)
            : localParsed.note;
        const tags = buildTxTags(txType, cashDirection);

        return {
          amount: typeof extracted.amount === 'number' && extracted.amount > 0 ? extracted.amount : localParsed.amount,
          txType,
          type: legacyType,
          cashDirection,
          category: extracted.category || localParsed.category || 'Other',
          date: extracted.date || localParsed.date,
          note: rawNote,
          confidence: typeof extracted.confidence === 'number' ? extracted.confidence : 0.85,
          needsClarification,
          clarificationQuestion: extracted.clarificationQuestion || localParsed.clarificationQuestion,
          provider: extracted.provider || data?.provider || 'ai',
          tags,
          parseMessage: !extracted.amount && !localParsed.amount ? localParsed.parseMessage : undefined,
        };
      }
    }
  } catch (e) {
    console.warn('[Voice Parser] AI parse fallback failed:', e);
  }

  return localParsed;
}