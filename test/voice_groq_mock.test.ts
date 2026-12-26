import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as transcribePost } from '../app/api/voice/transcribe/route';

async function runTests() {
  const originalFetch = globalThis.fetch;
  const envBackup = {
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_WHISPER_MODEL: process.env.GROQ_WHISPER_MODEL,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };

  const restoreEnv = () => {
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  try {
    // 1. Groq Whisper primary for en, te, hi (JSON payload)
    for (const [lang, expectedText] of [
      ['en', 'How much working capital do I need for 4 buffaloes?'],
      ['te', 'నాకు పాల వ్యాపారానికి ఎంత లోన్ వస్తుంది?'],
      ['hi', 'मुझे डेयरी व्यवसाय के लिए कितना ऋण मिल सकता है?'],
    ] as const) {
      process.env.GROQ_API_KEY = 'mock-groq-key';
      delete process.env.GROQ_WHISPER_MODEL;
      delete process.env.GEMINI_API_KEY;

      const calls: Array<{ url: string; auth: string; form: FormData }> = [];

      globalThis.fetch = (async (url: any, init?: any) => {
        const u = String(url);
        const headers = init?.headers || {};
        calls.push({
          url: u,
          auth: headers.Authorization || headers.authorization || '',
          form: init?.body as FormData,
        });
        return new Response(JSON.stringify({ text: expectedText }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as any;

      const req = new NextRequest('http://localhost:3000/api/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: Buffer.from('mock-audio-bytes').toString('base64'),
          mimeType: 'audio/webm',
          language: lang,
        }),
      });

      const res = await transcribePost(req);
      assert.equal(res.status, 200);
      const data = await res.json();

      assert.equal(data.success, true);
      assert.equal(data.transcript, expectedText);
      assert.equal(data.provider, 'Groq Whisper (whisper-large-v3-turbo)');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
      assert.equal(calls[0].auth, 'Bearer mock-groq-key');
      assert.equal(calls[0].form.get('model'), 'whisper-large-v3-turbo');
      assert.equal(calls[0].form.get('language'), lang);
      assert.equal(calls[0].form.get('response_format'), 'json');
      assert.ok(calls[0].form.get('file') instanceof Blob);
    }

    // 2. Multipart form-data upload + custom GROQ_WHISPER_MODEL
    process.env.GROQ_API_KEY = 'mock-groq-key';
    process.env.GROQ_WHISPER_MODEL = 'whisper-large-v3';
    let multipartForm: FormData | null = null;

    globalThis.fetch = (async (_url: any, init?: any) => {
      multipartForm = init?.body as FormData;
      return new Response(JSON.stringify({ text: 'Multipart Telugu test' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as any;

    const uploadForm = new FormData();
    uploadForm.append('audio', new Blob(['fake-wav'], { type: 'audio/wav' }), 'speech.wav');
    uploadForm.append('language', 'te');

    const mpReq = new NextRequest('http://localhost:3000/api/voice/transcribe', {
      method: 'POST',
      body: uploadForm,
    });
    const mpRes = await transcribePost(mpReq);
    const mpData = await mpRes.json();
    assert.equal(mpData.success, true);
    assert.equal(mpData.transcript, 'Multipart Telugu test');
    assert.equal(mpData.provider, 'Groq Whisper (whisper-large-v3)');
    assert.equal(multipartForm!.get('model'), 'whisper-large-v3');
    assert.equal(multipartForm!.get('language'), 'te');

    // 3. Groq error -> falls back to FastAPI /api/voice/transcribe-json
    process.env.GROQ_API_KEY = 'mock-groq-key';
    delete process.env.GROQ_WHISPER_MODEL;
    const fallbackUrls: string[] = [];

    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      fallbackUrls.push(u);
      if (u.includes('api.groq.com')) {
        return new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 });
      }
      if (u.includes('/api/voice/transcribe-json')) {
        return new Response(
          JSON.stringify({
            success: true,
            transcript: 'Fallback backend transcript',
            provider: 'Google Gemini (gemini-3.8-flash) Audio STT',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as any;

    const fbReq = new NextRequest('http://localhost:3000/api/voice/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: Buffer.from('mock-audio').toString('base64'),
        mimeType: 'audio/webm',
        language: 'hi',
      }),
    });
    const fbRes = await transcribePost(fbReq);
    const fbData = await fbRes.json();
    assert.equal(fbData.success, true);
    assert.equal(fbData.transcript, 'Fallback backend transcript');
    assert.equal(fallbackUrls.length, 2);
    assert.ok(fallbackUrls[0].includes('api.groq.com/openai/v1/audio/transcriptions'));
    assert.ok(fallbackUrls[1].includes('/api/voice/transcribe-json'));

    console.log('ALL GROQ VOICE MOCK TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
