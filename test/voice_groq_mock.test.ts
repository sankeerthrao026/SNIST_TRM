import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as transcribePost } from '../app/api/voice/transcribe/route';

async function runTests() {
  const originalFetch = globalThis.fetch;
  const envBackup = {
    ELEVENLABS_API_KEY: process.env.ELEVENLABS_API_KEY,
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
    // 1. ElevenLabs STT primary (scribe_v1) for en, te, hi (JSON payload)
    for (const [lang, expectedText, expectedAmount, expectedUnclear] of [
      ['en', 'Sold milk for ₹1,250 today', 1250, false],
      ['te', 'సుమారు 500 రూపాయల పాలు అమ్మాను', 500, true],
      ['hi', 'आज ₹2,000 की बिक्री हुई', 2000, false],
    ] as const) {
      process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
      delete process.env.SARVAM_API_KEY;
      delete process.env.GEMINI_API_KEY;

      const calls: Array<{ url: string; apiKey: string; form: FormData }> = [];

      globalThis.fetch = (async (url: any, init?: any) => {
        const u = String(url);
        const headers = init?.headers || {};
        calls.push({
          url: u,
          apiKey: headers['xi-api-key'] || '',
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
      assert.equal(data.provider, 'elevenlabs');
      assert.equal(data.model, 'scribe_v1');
      assert.equal(data.language, lang);
      assert.equal(data.fallback, false);
      assert.equal(data.requires_confirmation, true);
      assert.equal(data.extracted_amount, expectedAmount);
      assert.equal(data.amount_unclear, expectedUnclear);
      assert.ok(data.limits?.elevenlabs && data.limits?.sarvam);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.elevenlabs.io/v1/speech-to-text');
      assert.equal(calls[0].apiKey, 'mock-eleven-key');
      assert.equal(calls[0].form.get('model_id'), 'scribe_v1');
      assert.equal(calls[0].form.get('language_code'), lang);
      assert.ok(calls[0].form.get('file') instanceof Blob);
    }

    // 2. Multipart form-data upload with ElevenLabs STT
    process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
    delete process.env.SARVAM_API_KEY;
    let multipartForm: FormData | null = null;

    globalThis.fetch = (async (_url: any, init?: any) => {
      multipartForm = init?.body as FormData;
      return new Response(JSON.stringify({ text: 'Paid Rs. 350 for feed' }), {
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
    assert.equal(mpRes.status, 200);
    const mpData = await mpRes.json();
    assert.equal(mpData.success, true);
    assert.equal(mpData.transcript, 'Paid Rs. 350 for feed');
    assert.equal(mpData.provider, 'elevenlabs');
    assert.equal(mpData.model, 'scribe_v1');
    assert.equal(mpData.requires_confirmation, true);
    assert.equal(mpData.extracted_amount, 350);
    assert.equal(mpData.amount_unclear, false);
    assert.equal(multipartForm!.get('model_id'), 'scribe_v1');
    assert.equal(multipartForm!.get('language_code'), 'te');

    // 3. ElevenLabs error -> falls back to Sarvam AI STT (saaras:v4)
    process.env.ELEVENLABS_API_KEY = 'mock-eleven-key';
    process.env.SARVAM_API_KEY = 'mock-sarvam-key';
    const fallbackCalls: Array<{ url: string; apiKey: string; form: FormData }> = [];

    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      const headers = init?.headers || {};
      fallbackCalls.push({
        url: u,
        apiKey: headers['api-subscription-key'] || headers['xi-api-key'] || '',
        form: init?.body as FormData,
      });
      if (u.includes('api.elevenlabs.io')) {
        return new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 });
      }
      if (u.includes('api.sarvam.ai/speech-to-text')) {
        return new Response(JSON.stringify({ transcript: '₹850 feed purchase' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as any;

    const sarvamReq = new NextRequest('http://localhost:3000/api/voice/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: Buffer.from('mock-audio').toString('base64'),
        mimeType: 'audio/webm',
        language: 'hi',
      }),
    });
    const sarvamRes = await transcribePost(sarvamReq);
    assert.equal(sarvamRes.status, 200);
    const sarvamData = await sarvamRes.json();
    assert.equal(sarvamData.success, true);
    assert.equal(sarvamData.transcript, '₹850 feed purchase');
    assert.equal(sarvamData.provider, 'sarvam');
    assert.equal(sarvamData.model, 'saaras:v4');
    assert.equal(sarvamData.language, 'hi');
    assert.equal(sarvamData.fallback, false);
    assert.equal(sarvamData.requires_confirmation, true);
    assert.equal(sarvamData.extracted_amount, 850);
    assert.equal(sarvamData.amount_unclear, false);
    assert.equal(fallbackCalls.length, 2);
    assert.ok(fallbackCalls[0].url.includes('api.elevenlabs.io/v1/speech-to-text'));
    assert.ok(fallbackCalls[1].url.includes('api.sarvam.ai/speech-to-text'));
    assert.equal(fallbackCalls[1].apiKey, 'mock-sarvam-key');
    assert.equal(fallbackCalls[1].form.get('model'), 'saaras:v4');
    assert.equal(fallbackCalls[1].form.get('language_code'), 'hi-IN');

    // 4. All providers unavailable -> browser_text fallback (HTTP 200 cleanly)
    for (const lang of ['en', 'te', 'hi'] as const) {
      delete process.env.ELEVENLABS_API_KEY;
      delete process.env.SARVAM_API_KEY;

      globalThis.fetch = (async () => {
        throw new Error('network down');
      }) as any;

      const fbReq = new NextRequest('http://localhost:3000/api/voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: Buffer.from('mock-audio').toString('base64'),
          mimeType: 'audio/webm',
          language: lang,
        }),
      });
      const fbRes = await transcribePost(fbReq);
      assert.equal(fbRes.status, 200);
      const fbData = await fbRes.json();
      assert.equal(fbData.success, true);
      assert.equal(fbData.provider, 'browser_text');
      assert.equal(fbData.fallback, true);
      assert.equal(fbData.requires_confirmation, true);
      assert.equal(fbData.extracted_amount, null);
      assert.equal(fbData.amount_unclear, true);
      assert.equal(fbData.language, lang);
    }

    console.log('ALL STAGE 4 STT VOICE MOCK TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
