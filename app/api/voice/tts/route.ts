import { NextRequest, NextResponse } from 'next/server';

const DEFAULT_ELEVENLABS_TTS_MODEL = 'eleven_v4_turbo';
const DEFAULT_ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
const DEFAULT_SARVAM_TTS_MODEL = 'bulbul:v4-flash';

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

function browserFallbackResponse(text: string, language: 'en' | 'te' | 'hi') {
  return NextResponse.json(
    {
      success: true,
      audioBase64: null,
      audio_base64: null,
      mimeType: null,
      provider: 'browser_text',
      fallback: true,
      text,
      language,
      limits: getLimitsMetadata(),
    },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  let text = '';
  let lang: 'en' | 'te' | 'hi' = 'en';

  try {
    const body = await req.json().catch(() => ({}));
    text = typeof body?.text === 'string' ? body.text.trim() : '';
    lang = normalizeLang(typeof body?.language === 'string' ? body.language : 'en');

    if (!text) {
      return browserFallbackResponse(text, lang);
    }

    // 1. Primary: ElevenLabs TTS (default eleven_v4_turbo)
    const elevenKey = (process.env.ELEVENLABS_API_KEY || '').trim();
    const elevenModel =
      (process.env.ELEVENLABS_TTS_MODEL || DEFAULT_ELEVENLABS_TTS_MODEL).trim() || DEFAULT_ELEVENLABS_TTS_MODEL;
    const elevenVoiceId =
      (process.env.ELEVENLABS_VOICE_ID || '').trim() || DEFAULT_ELEVENLABS_VOICE_ID;

    if (elevenKey) {
      try {
        const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${elevenVoiceId}`, {
          method: 'POST',
          headers: {
            'xi-api-key': elevenKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text,
            model_id: elevenModel,
            voice_settings: { stability: 0.5, similarity_boost: 0.75 },
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (res.ok) {
          const arrayBuffer = await res.arrayBuffer();
          if (arrayBuffer.byteLength > 0) {
            const audioBase64 = Buffer.from(arrayBuffer).toString('base64');
            return NextResponse.json({
              success: true,
              audioBase64,
              audio_base64: audioBase64,
              mimeType: 'audio/mpeg',
              provider: 'elevenlabs',
              model: elevenModel,
              language: lang,
              fallback: false,
              limits: getLimitsMetadata(),
            });
          }
        }
      } catch {
        // Fall through to Sarvam AI
      }
    }

    // 2. Fallback 1: Sarvam AI TTS (bulbul:v4-flash)
    const sarvamKey = (process.env.SARVAM_API_KEY || '').trim();
    if (sarvamKey) {
      try {
        const res = await fetch('https://api.sarvam.ai/text-to-speech', {
          method: 'POST',
          headers: {
            'api-subscription-key': sarvamKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            inputs: [text],
            target_language_code: sarvamLanguageCode(lang),
            model: DEFAULT_SARVAM_TTS_MODEL,
            speaker: 'anushka',
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (res.ok) {
          const data = await res.json();
          const audioBase64 = Array.isArray(data?.audios) && typeof data.audios[0] === 'string'
            ? data.audios[0].trim()
            : '';
          if (audioBase64) {
            return NextResponse.json({
              success: true,
              audioBase64,
              audio_base64: audioBase64,
              mimeType: 'audio/wav',
              provider: 'sarvam',
              model: DEFAULT_SARVAM_TTS_MODEL,
              language: lang,
              fallback: false,
              limits: getLimitsMetadata(),
            });
          }
        }
      } catch {
        // Fall through to browser_text fallback
      }
    }

    // 3. Fallback 2: Browser / text structured fallback
    return browserFallbackResponse(text, lang);
  } catch {
    return browserFallbackResponse(text, lang);
  }
}
