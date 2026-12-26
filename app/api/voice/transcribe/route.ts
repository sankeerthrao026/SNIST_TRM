import { NextRequest, NextResponse } from 'next/server';
import { extractForwardAuthHeaders } from '@/lib/api/forward-headers';

function normalizeLang(language?: string): 'en' | 'te' | 'hi' {
  const raw = (language || 'en').toLowerCase();
  if (raw.startsWith('te')) return 'te';
  if (raw.startsWith('hi')) return 'hi';
  return 'en';
}

function sarvamLanguageCode(lang: 'en' | 'te' | 'hi'): string {
  if (lang === 'te') return 'te-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-IN';
}

function audioExtensionFromMime(mimeType: string): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (base.includes('wav')) return 'wav';
  if (base.includes('mp3') || base.includes('mpeg')) return 'mp3';
  if (base.includes('ogg')) return 'ogg';
  if (base.includes('mp4') || base.includes('m4a')) return 'm4a';
  return 'webm';
}

function extractAmountInfo(transcript: string): { extracted_amount: number | null; amount_unclear: boolean } {
  const text = (transcript || '').trim();
  if (!text) return { extracted_amount: null, amount_unclear: true };

  const unclearCues = ['around', 'approx', 'approximately', 'maybe', 'about', 'some', 'unclear', '??', '...', 'సుమారు', 'కొన్ని', 'लगभग', 'कुछ', 'शायद'];
  const lowered = text.toLowerCase();
  const hasUnclearCue = unclearCues.some((cue) => lowered.includes(cue));

  const currencyMatches = Array.from(lowered.matchAll(/(?:₹|rs\.?|inr|rupees?)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/g));
  if (currencyMatches.length === 1) {
    return { extracted_amount: Number(currencyMatches[0][1].replace(/,/g, '')), amount_unclear: hasUnclearCue };
  }
  if (currencyMatches.length > 1) {
    return { extracted_amount: Number(currencyMatches[0][1].replace(/,/g, '')), amount_unclear: true };
  }

  const numberMatches = Array.from(text.matchAll(/\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/g));
  if (numberMatches.length === 1) {
    return { extracted_amount: Number(numberMatches[0][1].replace(/,/g, '')), amount_unclear: hasUnclearCue };
  }
  if (numberMatches.length > 1) {
    return { extracted_amount: Number(numberMatches[0][1].replace(/,/g, '')), amount_unclear: true };
  }

  return { extracted_amount: null, amount_unclear: true };
}

const SARVAM_KEYTERMS = [
  // Telangana districts & towns
  'Telangana', 'Warangal', 'Karimnagar', 'Nalgonda', 'Nizamabad', 'Khammam',
  'Adilabad', 'Suryapet', 'Siddipet', 'Mahabubnagar', 'Medak', 'Sangareddy',
  'Hanamkonda', 'Jangaon', 'Bhongir', 'Miryalaguda', 'Mancherial',
  // Business, kirana, dairy & scheme terms
  'kirana', 'dairy', 'poultry', 'handloom', 'weaving', 'tailoring',
  'flour mill', 'MUDRA', 'PMEGP', 'CGTMSE', 'SHG', 'EMI', 'subsidy',
  'working capital', 'margin capital', 'khata', 'cooperative', 'rupees',
  'sales', 'expense', 'profit', 'turnover', 'fertilizer', 'diesel', 'fodder',
  // Telugu & Hindi business cues
  'వరంగల్', 'కరీంనగర్', 'నల్గొండ', 'కిరాణా', 'పాడి', 'కోళ్ల', 'చేనేత', 'ఖాతా', 'రూపాయలు',
  'किराना', 'डेयरी', 'मुद्रा', 'खाता', 'बिक्री', 'खर्च', 'रुपये',
];

function getElevenLabsModel(): string {
  return (process.env.ELEVENLABS_STT_MODEL || 'scribe_v2').trim() || 'scribe_v2';
}

function getLimitsMetadata() {
  const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const nvidiaConfigured = Boolean((process.env.NVIDIA_API_KEY || '').trim());
  const elevenConfigured = Boolean((process.env.ELEVENLABS_API_KEY || '').trim());
  const sarvamConfigured = Boolean((process.env.SARVAM_API_KEY || '').trim());

  return {
    gemini: { used: 0, limit: 1500, remaining: 1500, pct_remaining: 100.0, estimated: true, configured: geminiConfigured },
    nvidia: { used: 0, limit: 500, remaining: 500, pct_remaining: 100.0, estimated: true, configured: nvidiaConfigured },
    elevenlabs: { used: 0, limit: 1000, remaining: 1000, pct_remaining: 100.0, estimated: true, configured: elevenConfigured },
    sarvam: { used: 0, limit: 500, remaining: 500, pct_remaining: 100.0, estimated: true, configured: sarvamConfigured },
  };
}

async function transcribeWithBase64(
  audioBase64: string,
  mimeType: string,
  language: string,
  forwardHeaders: Record<string, string> = {}
) {
  const lang = normalizeLang(language);
  const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',', 2)[1] : audioBase64;
  const audioBuffer = Buffer.from(cleanBase64, 'base64');
  const cleanMimeType = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
  const ext = audioExtensionFromMime(cleanMimeType);
  const audioBlob = new Blob([audioBuffer], { type: cleanMimeType });

  // 1. Primary: ElevenLabs STT (scribe_v2 or ELEVENLABS_STT_MODEL override)
  const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
  const elevenModel = getElevenLabsModel();
  if (elevenKey) {
    try {
      const formData = new FormData();
      formData.append('file', audioBlob, `audio.${ext}`);
      formData.append('model_id', elevenModel);
      formData.append('language_code', lang);

      const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
        method: 'POST',
        headers: { 'xi-api-key': elevenKey },
        body: formData,
        signal: AbortSignal.timeout(15000),
      });

      if (res.ok) {
        const data = await res.json();
        const transcript = typeof data?.text === 'string' ? data.text.trim() : '';
        if (transcript) {
          const amountInfo = extractAmountInfo(transcript);
          return {
            success: true,
            transcript,
            structured: null,
            provider: 'elevenlabs',
            model: elevenModel,
            language: lang,
            fallback: false,
            requires_confirmation: true,
            ...amountInfo,
            limits: getLimitsMetadata(),
          };
        }
        console.warn('[STT] ElevenLabs returned empty transcript');
      } else {
        console.warn(`[STT] ElevenLabs failed: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(`[STT] ElevenLabs error: ${err instanceof Error ? err.name : 'UnknownError'}`);
    }
  }

  // 2. Fallback 1: Sarvam AI STT (saaras:v4) with domain keyterms
  const sarvamKey = (process.env.SARVAM_API_KEY || '').trim();
  if (sarvamKey) {
    try {
      const formData = new FormData();
      formData.append('file', audioBlob, `audio.${ext}`);
      formData.append('model', 'saaras:v4');
      formData.append('language_code', sarvamLanguageCode(lang));
      formData.append('mode', 'transcribe');
      formData.append('keyterms', JSON.stringify(SARVAM_KEYTERMS));

      const res = await fetch('https://api.sarvam.ai/speech-to-text', {
        method: 'POST',
        headers: { 'api-subscription-key': sarvamKey },
        body: formData,
        signal: AbortSignal.timeout(15000),
      });

      if (res.ok) {
        const data = await res.json();
        const transcript = typeof data?.transcript === 'string'
          ? data.transcript.trim()
          : (typeof data?.text === 'string' ? data.text.trim() : '');
        if (transcript) {
          const amountInfo = extractAmountInfo(transcript);
          return {
            success: true,
            transcript,
            structured: null,
            provider: 'sarvam',
            model: 'saaras:v4',
            language: lang,
            fallback: false,
            requires_confirmation: true,
            ...amountInfo,
            limits: getLimitsMetadata(),
          };
        }
        console.warn('[STT] Sarvam AI returned empty transcript');
      } else {
        console.warn(`[STT] Sarvam AI failed: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(`[STT] Sarvam AI error: ${err instanceof Error ? err.name : 'UnknownError'}`);
    }
  }

  // 3. Try FastAPI STT backend if reachable
  const backendBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/api$/, '') || 'http://127.0.0.1:8000';
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const backendRes = await fetch(`${backendBaseUrl}/api/voice/transcribe-json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...forwardHeaders },
      body: JSON.stringify({ audioBase64, mimeType: cleanMimeType, language: lang }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (backendRes.ok) {
      const data = await backendRes.json();
      if (data?.success && typeof data?.transcript === 'string' && data.transcript.trim()) {
        const amountInfo = extractAmountInfo(data.transcript);
        return {
          ...data,
          success: true,
          fallback: Boolean(data.fallback),
          requires_confirmation: true,
          extracted_amount: data.extracted_amount ?? amountInfo.extracted_amount,
          amount_unclear: data.amount_unclear ?? amountInfo.amount_unclear,
          limits: data.limits || getLimitsMetadata(),
        };
      }
      console.warn('[STT] FastAPI returned empty transcript');
    } else {
      console.warn(`[STT] FastAPI failed: HTTP ${backendRes.status}`);
    }
  } catch (err) {
    console.warn(`[STT] FastAPI error: ${err instanceof Error ? err.name : 'UnknownError'}`);
  }

  // 4. Fallback 2: Browser / text structured fallback (HTTP 200 cleanly)
  return {
    success: true,
    transcript: '',
    structured: null,
    provider: 'browser_text',
    language: lang,
    fallback: true,
    requires_confirmation: true,
    extracted_amount: null,
    amount_unclear: true,
    limits: getLimitsMetadata(),
  };
}

/**
 * Preview-only STT route supporting multipart/form-data and application/json.
 * Provider order: ElevenLabs (`scribe_v2` or `ELEVENLABS_STT_MODEL`) -> Sarvam (`saaras:v4`) -> backend -> browser_text fallback.
 * Always sets `requires_confirmation: true`.
 */
export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const audioFile = formData.get('audio');
      const language = (formData.get('language') as string) || 'en';

      if (!audioFile || typeof audioFile === 'string') {
        return NextResponse.json({ error: 'audio blob is required in form-data' }, { status: 400 });
      }

      const arrayBuffer = await audioFile.arrayBuffer();
      const mimeType = audioFile.type || 'audio/webm';
      const audioBase64 = Buffer.from(arrayBuffer).toString('base64');

      const forwardHeaders = extractForwardAuthHeaders(request.headers);
      const result = await transcribeWithBase64(audioBase64, mimeType, language, forwardHeaders);
      return NextResponse.json(result, { status: 200 });
    }

    const body = await request.json();
    const { audioBase64, mimeType = 'audio/webm', language = 'en' } = body;

    if (!audioBase64) {
      return NextResponse.json({ error: 'audioBase64 is required' }, { status: 400 });
    }

    const forwardHeaders = extractForwardAuthHeaders(request.headers);
    const result = await transcribeWithBase64(audioBase64, mimeType, language, forwardHeaders);
    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        success: true,
        transcript: '',
        structured: null,
        provider: 'browser_text',
        fallback: true,
        requires_confirmation: true,
        extracted_amount: null,
        amount_unclear: true,
        limits: getLimitsMetadata(),
      },
      { status: 200 }
    );
  }
}
