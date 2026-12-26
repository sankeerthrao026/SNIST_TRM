import { NextRequest, NextResponse } from 'next/server';
import { callGeminiApi } from '@/lib/ai/gemini';
import { extractForwardAuthHeaders } from '@/lib/api/forward-headers';

function audioExtensionFromMime(mimeType: string): string {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (base.includes('wav')) return 'wav';
  if (base.includes('mp3') || base.includes('mpeg')) return 'mp3';
  if (base.includes('ogg')) return 'ogg';
  if (base.includes('mp4') || base.includes('m4a')) return 'm4a';
  return 'webm';
}

async function transcribeWithBase64(
  audioBase64: string,
  mimeType: string,
  language: string,
  forwardHeaders: Record<string, string> = {}
) {
  const lang = language === 'te' || language === 'hi' || language === 'en' ? language : 'en';
  const groqApiKey = (process.env.GROQ_API_KEY || '').trim();
  const groqModel = (process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo').trim() || 'whisper-large-v3-turbo';

  // 1. Primary: Direct Groq Whisper STT when GROQ_API_KEY is configured
  if (groqApiKey) {
    try {
      const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',', 2)[1] : audioBase64;
      const audioBuffer = Buffer.from(cleanBase64, 'base64');
      const ext = audioExtensionFromMime(mimeType);
      const audioBlob = new Blob([audioBuffer], { type: mimeType || 'audio/webm' });

      const formData = new FormData();
      formData.append('file', audioBlob, `audio.${ext}`);
      formData.append('model', groqModel);
      formData.append('language', lang);
      formData.append('response_format', 'json');

      const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
        },
        body: formData,
        signal: AbortSignal.timeout(20000),
      });

      if (groqRes.ok) {
        const data = await groqRes.json();
        const transcript = typeof data?.text === 'string' ? data.text.trim() : '';
        if (transcript) {
          return {
            success: true,
            transcript,
            structured: null,
            provider: `Groq Whisper (${groqModel})`,
          };
        }
      } else {
        console.warn(`[Voice STT] Groq Whisper failed with status ${groqRes.status}, falling back.`);
      }
    } catch (groqErr: any) {
      console.warn('[Voice STT] Groq Whisper request error, falling back:', groqErr?.name || 'Error');
    }
  }

  const backendBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/api$/, '') || 'http://127.0.0.1:8000';

  // 2. Try FastAPI STT Backend
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const backendRes = await fetch(`${backendBaseUrl}/api/voice/transcribe-json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...forwardHeaders },
      body: JSON.stringify({ audioBase64, mimeType, language: lang }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (backendRes.ok) {
      const data = await backendRes.json();
      if (data.success) {
        return { success: true, ...data };
      }
    }
  } catch (backendErr) {
    console.warn('[Voice STT] Backend STT endpoint unreachable, using local transcription fallback:', backendErr);
  }

  // 2. Fallback: Direct Local Audio Transcription
  if (process.env.GEMINI_API_KEY) {
    const langName = language === 'te' ? 'Telugu (తెలుగు)' : language === 'hi' ? 'Hindi (हिन्दी)' : 'Indian English';
    const prompt = `Transcribe the speech in this audio accurately. The speaker is speaking in ${langName} (or a mix of Indian languages).
Extract any business transaction mentioned.
Return JSON:
{
  "transcript": "exact spoken words",
  "structured": {
    "amount": number or null,
    "type": "income" or "expense",
    "category": "string",
    "note": "string (specific item/purpose description, or empty string if pure command)"
  }
}`;

    const geminiRes = await callGeminiApi({
      userPrompt: prompt,
      audioInline: {
        mimeType,
        dataBase64: audioBase64,
      },
      responseMimeType: 'application/json',
      temperature: 0.1,
    });

    if (geminiRes.success && geminiRes.text) {
      const rawText = geminiRes.text.trim();
      try {
        const cleanText = rawText.replace(/```(?:json)?/g, '').trim();
        const parsed = JSON.parse(cleanText);
        return {
          success: true,
          transcript: parsed.transcript || '',
          structured: parsed.structured || null,
          provider: 'Voice Recognition Engine',
        };
      } catch (parseErr) {
        return {
          success: true,
          transcript: rawText,
          structured: null,
          provider: 'Voice Recognition Engine',
        };
      }
    }
  }

  return {
    success: false,
    transcript: '',
    error: 'Audio STT service currently unavailable.',
  };
}

/**
 * Accepts both:
 *  - multipart/form-data  →  audio blob + language  (used by the browser MediaRecorder fallback)
 *  - application/json     →  { audioBase64, mimeType, language }
 * Both paths normalize to base64 and share a single transcription pipeline.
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
      return NextResponse.json(result);
    }

    const body = await request.json();
    const { audioBase64, mimeType = 'audio/webm', language = 'en' } = body;

    if (!audioBase64) {
      return NextResponse.json({ error: 'audioBase64 is required' }, { status: 400 });
    }

    const forwardHeaders = extractForwardAuthHeaders(request.headers);
    const result = await transcribeWithBase64(audioBase64, mimeType, language, forwardHeaders);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error('Error in /api/voice/transcribe:', error);
    return NextResponse.json({ error: error?.message || 'Failed to process audio' }, { status: 500 });
  }
}