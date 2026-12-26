import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as ttsPost } from '../app/api/voice/tts/route';

async function runTests() {
  const originalFetch = globalThis.fetch;
  const envBackup = {
    ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY,
    ELEVENLABS_TTS_MODEL: process.env.ELEVENLABS_TTS_MODEL,
    ELEVENLABS_VOICE_ID: process.env.ELEVENLABS_VOICE_ID,
    SARVAM_API_KEY: process.env.SARVAM_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  };

  const restoreEnv = () => {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  try {
    // 1. ElevenLabs TTS primary (eleven_v4_turbo) for en, te, hi
    for (const lang of ['en', 'te', 'hi'] as const) {
      process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
      delete process.env.ELEVENLABS_TTS_MODEL;
      delete process.env.ELEVENLABS_VOICE_ID;
      delete process.env.SARVAM_API_KEY;

      let calledUrl = '';
      let calledHeaders: Record<string, string> = {};
      let calledBody: any = null;
      const fakeAudio = Buffer.from(`mock-mp3-${lang}`);

      globalThis.fetch = (async (url: any, init?: any) => {
        calledUrl = String(url);
        calledHeaders = init?.headers || {};
        calledBody = JSON.parse(init?.body || '{}');
        return new Response(fakeAudio, {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      }) as any;

      const req = new NextRequest('http://localhost:3000/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `Hello in ${lang}`, language: lang }),
      });

      const res = await ttsPost(req);
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.success, true);
      assert.equal(json.audioBase64, fakeAudio.toString('base64'));
      assert.equal(json.audio_base64, fakeAudio.toString('base64'));
      assert.equal(json.mimeType, 'audio/mpeg');
      assert.equal(json.provider, 'elevenlabs');
      assert.equal(json.model, 'eleven_v4_turbo');
      assert.equal(json.language, lang);
      assert.equal(json.fallback, false);
      assert.ok(json.limits?.elevenlabs && json.limits?.sarvam && json.limits?.gemini && json.limits?.nvidia);
      assert.equal(json.limits.elevenlabs.configured, true);
      assert.equal(json.limits.sarvam.configured, false);
      assert.ok(calledUrl.startsWith('https://api.elevenlabs.io/v1/text-to-speech/'));
      assert.equal(calledHeaders['xi-api-key'], 'mock-eleven-key');
      assert.equal(calledBody.model_id, 'eleven_v4_turbo');
      assert.equal(calledBody.text, `Hello in ${lang}`);
    }

    // 2. Optional ELEVENLABS_VOICE_ID override
    process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
    process.env.ELEVENLABS_VOICE_ID = 'custom-voice-123';
    delete process.env.SARVAM_API_KEY;
    let customVoiceUrl = '';

    globalThis.fetch = (async (url: any) => {
      customVoiceUrl = String(url);
      return new Response(Buffer.from('custom-voice-audio'), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    }) as any;

    const customVoiceReq = new NextRequest('http://localhost:3000/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Voice override test', language: 'en' }),
    });
    const customVoiceRes = await ttsPost(customVoiceReq);
    assert.equal(customVoiceRes.status, 200);
    assert.equal(customVoiceUrl, 'https://api.elevenlabs.io/v1/text-to-speech/custom-voice-123');

    // 3. ElevenLabs error -> Sarvam AI TTS fallback (bulbul:v4-flash) for en, te, hi
    for (const [lang, expectedSarvamLang] of [
      ['en', 'en-IN'],
      ['te', 'te-IN'],
      ['hi', 'hi-IN'],
    ] as const) {
      process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
      process.env.SARVAM_API_KEY = 'mock-sarvam-key';
      delete process.env.ELEVENLABS_VOICE_ID;

      const urls: string[] = [];
      let sarvamHeaders: Record<string, string> = {};
      let sarvamBody: any = null;

      globalThis.fetch = (async (url: any, init?: any) => {
        const u = String(url);
        urls.push(u);
        if (u.includes('api.elevenlabs.io')) {
          return new Response(JSON.stringify({ error: 'quota exceeded' }), { status: 429 });
        }
        if (u.includes('api.sarvam.ai/text-to-speech')) {
          sarvamHeaders = init?.headers || {};
          sarvamBody = JSON.parse(init?.body || '{}');
          return new Response(JSON.stringify({ audios: [`sarvam-wav-${lang}`] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error(`Unexpected URL: ${u}`);
      }) as any;

      const req = new NextRequest('http://localhost:3000/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `Fallback ${lang}`, language: lang }),
      });

      const res = await ttsPost(req);
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.success, true);
      assert.equal(json.audioBase64, `sarvam-wav-${lang}`);
      assert.equal(json.audio_base64, `sarvam-wav-${lang}`);
      assert.equal(json.mimeType, 'audio/wav');
      assert.equal(json.provider, 'sarvam');
      assert.equal(json.model, 'bulbul:v4-flash');
      assert.equal(json.language, lang);
      assert.equal(json.fallback, false);
      assert.ok(json.limits?.sarvam?.configured === true);
      assert.equal(urls.length, 2);
      assert.ok(urls[0].includes('api.elevenlabs.io/v1/text-to-speech/'));
      assert.ok(urls[1].includes('api.sarvam.ai/text-to-speech'));
      assert.equal(sarvamHeaders['api-subscription-key'], 'mock-sarvam-key');
      assert.equal(sarvamBody.model, 'bulbul:v4-flash');
      assert.equal(sarvamBody.language_code, expectedSarvamLang);
      assert.equal(sarvamBody.text, `Fallback ${lang}`);
      assert.equal(sarvamBody.speaker, 'shubh_enhi_ads');
    }

    // 4. All providers missing -> browser_text fallback (HTTP 200 cleanly) with limits metadata
    delete process.env.ELEVENLABS_API_KEY;
    delete process.env.SARVAM_API_KEY;
    let fetchCalledOnMissingKeys = false;
    globalThis.fetch = (async () => {
      fetchCalledOnMissingKeys = true;
      return new Response('{}', { status: 200 });
    }) as any;

    for (const lang of ['en', 'te', 'hi'] as const) {
      const missingKeyReq = new NextRequest('http://localhost:3000/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: `Fallback text ${lang}`, language: lang }),
      });
      const missingKeyRes = await ttsPost(missingKeyReq);
      assert.equal(missingKeyRes.status, 200);
      const missingKeyJson = await missingKeyRes.json();
      assert.equal(missingKeyJson.success, true);
      assert.equal(missingKeyJson.audioBase64, null);
      assert.equal(missingKeyJson.provider, 'browser_text');
      assert.equal(missingKeyJson.fallback, true);
      assert.equal(missingKeyJson.language, lang);
      assert.equal(missingKeyJson.text, `Fallback text ${lang}`);
      assert.ok(missingKeyJson.limits?.elevenlabs && missingKeyJson.limits?.sarvam);
      assert.equal(missingKeyJson.limits.elevenlabs.configured, false);
      assert.equal(missingKeyJson.limits.sarvam.configured, false);
    }
    assert.equal(fetchCalledOnMissingKeys, false);

    console.log('ALL STAGE 4 TTS VOICE MOCK TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
