import { NextRequest, NextResponse } from 'next/server';

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-tts';

function resolveLanguageLabel(language?: string): string {
  if (language === 'te') return 'Telugu';
  if (language === 'hi') return 'Hindi';
  return 'English';
}

function extractAudioFromResponse(data: any): { audioBase64: string; mimeType: string } | null {
  if (typeof data?.output_audio?.data === 'string' && data.output_audio.data.trim().length > 0) {
    return {
      audioBase64: data.output_audio.data.trim(),
      mimeType: data.output_audio.mime_type || 'audio/wav',
    };
  }

  const steps = Array.isArray(data?.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const content = Array.isArray(steps[i]?.content) ? steps[i].content : [];
    for (let j = content.length - 1; j >= 0; j--) {
      const item = content[j];
      if (item?.type === 'audio' && typeof item?.data === 'string' && item.data.trim().length > 0) {
        return {
          audioBase64: item.data.trim(),
          mimeType: item.mime_type || 'audio/wav',
        };
      }
    }
  }

  return null;
}

function browserFallbackResponse() {
  return NextResponse.json(
    {
      success: false,
      fallback: 'browser',
      provider: 'browser-tts',
    },
    { status: 200 }
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const language = typeof body?.language === 'string' ? body.language : 'en';

    if (!text) {
      return browserFallbackResponse();
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return browserFallbackResponse();
    }

    const model = (process.env.GEMINI_TTS_MODEL || DEFAULT_TTS_MODEL).trim() || DEFAULT_TTS_MODEL;
    const languageLabel = resolveLanguageLabel(language);

    const payload = {
      model,
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: `warm, clear, and concise in ${languageLabel}`,
                },
              ],
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ voice: 'Kore' }],
      },
    };

    const res = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25000),
    });

    if (!res.ok) {
      console.warn(`[Voice TTS] Gemini TTS failed with status ${res.status}, falling back to browser TTS.`);
      return browserFallbackResponse();
    }

    const data = await res.json();
    const audio = extractAudioFromResponse(data);
    if (!audio) {
      console.warn('[Voice TTS] Gemini TTS returned no audio payload, falling back to browser TTS.');
      return browserFallbackResponse();
    }

    return NextResponse.json({
      success: true,
      audioBase64: audio.audioBase64,
      mimeType: audio.mimeType,
      provider: 'Gemini TTS',
      model,
    });
  } catch (err: any) {
    console.warn('[Voice TTS] Request failed, falling back to browser TTS:', err?.name || 'Error');
    return browserFallbackResponse();
  }
}
