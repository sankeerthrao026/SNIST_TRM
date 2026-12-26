import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as ttsPost } from '../app/api/voice/tts/route';
import {
  buildBusinessAdvisorSpeechSummary,
  buildFinanceAdvisorSpeechSummary,
  speakTextWithGeminiFallback,
} from '../lib/voice/tts';

async function runTests() {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const envBackup = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_TTS_MODEL: process.env.GEMINI_TTS_MODEL,
  };

  let recordedTimeouts: number[] = [];
  (AbortSignal as any).timeout = (ms: number) => {
    recordedTimeouts.push(ms);
    return originalTimeout(ms);
  };

  try {
    // 1. POST /api/voice/tts with mocked fetch returning steps[].content[].data in en, te, hi
    for (const [lang, expectedLabel] of [
      ['en', 'English'],
      ['te', 'Telugu'],
      ['hi', 'Hindi'],
    ] as const) {
      process.env.GEMINI_API_KEY = 'mock-gemini-key';
      delete process.env.GEMINI_TTS_MODEL;
      recordedTimeouts = [];

      let calledUrl = '';
      let calledHeaders: Record<string, string> = {};
      let calledBody: any = null;

      globalThis.fetch = (async (url: any, init?: any) => {
        calledUrl = String(url);
        calledHeaders = init?.headers || {};
        calledBody = JSON.parse(init?.body || '{}');
        return new Response(
          JSON.stringify({
            steps: [
              {
                content: [
                  { type: 'text', text: 'ignored' },
                  { type: 'audio', data: `bW9ja2VkLWF1ZGlv-${lang}`, mime_type: 'audio/wav' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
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
      assert.equal(json.audioBase64, `bW9ja2VkLWF1ZGlv-${lang}`);
      assert.equal(json.mimeType, 'audio/wav');
      assert.equal(json.provider, 'Gemini TTS');
      assert.equal(json.model, 'gemini-3.8-flash-tts');
      assert.equal(calledUrl, 'https://generativelanguage.googleapis.com/v1beta/interactions');
      assert.equal(calledHeaders['x-goog-api-key'], 'mock-gemini-key');
      assert.equal(calledBody.model, 'gemini-3.8-flash-tts');
      assert.equal(calledBody.response_format.type, 'audio');
      assert.equal(calledBody.generation_config.speech_config[0].voice, 'Kore');
      assert.ok(
        calledBody.input[0].content[0].annotations[0].style.includes(expectedLabel),
        `Expected speech_metadata style to include ${expectedLabel}`
      );
      assert.ok(recordedTimeouts.includes(25000), 'Expected 25000ms timeout');
    }

    // 2. Fallback when GEMINI_API_KEY is missing
    delete process.env.GEMINI_API_KEY;
    let fetchCalledOnMissingKey = false;
    globalThis.fetch = (async () => {
      fetchCalledOnMissingKey = true;
      return new Response('{}', { status: 200 });
    }) as any;

    const missingKeyReq = new NextRequest('http://localhost:3000/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Test fallback', language: 'en' }),
    });
    const missingKeyRes = await ttsPost(missingKeyReq);
    assert.equal(missingKeyRes.status, 200);
    const missingKeyJson = await missingKeyRes.json();
    assert.equal(missingKeyJson.success, false);
    assert.equal(missingKeyJson.fallback, 'browser');
    assert.equal(missingKeyJson.provider, 'browser-tts');
    assert.equal(fetchCalledOnMissingKey, false);

    // 3. Fallback when Gemini returns HTTP 500
    process.env.GEMINI_API_KEY = 'mock-gemini-key';
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ error: 'Internal Server Error' }), { status: 500 });
    }) as any;

    const errorReq = new NextRequest('http://localhost:3000/api/voice/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Test 500 fallback', language: 'te' }),
    });
    const errorRes = await ttsPost(errorReq);
    assert.equal(errorRes.status, 200);
    const errorJson = await errorRes.json();
    assert.equal(errorJson.success, false);
    assert.equal(errorJson.fallback, 'browser');
    assert.equal(errorJson.provider, 'browser-tts');

    // 4. Short spoken summary builders include exact figures and stay concise
    const longReply =
      '**Detailed Market Analysis:** ' +
      'Local demand is strong across mandis and cooperative collection centers. '.repeat(12);

    for (const lang of ['en', 'te', 'hi'] as const) {
      const bizSummary = buildBusinessAdvisorSpeechSummary({
        reply: longReply,
        district: 'Warangal',
        category: 'Dairy',
        marginCapital: 150000,
        pricingBand: '₹52-₹58/L',
        language: lang,
      });
      assert.ok(bizSummary.length <= 450, `Business summary too long (${bizSummary.length}) for ${lang}`);
      assert.ok(bizSummary.includes('Warangal'), `Missing district in ${lang}`);
      assert.ok(bizSummary.includes('Dairy'), `Missing category in ${lang}`);
      assert.ok(bizSummary.includes('₹1,50,000'), `Missing marginCapital in ${lang}`);
      assert.ok(bizSummary.includes('₹52-₹58/L'), `Missing pricingBand in ${lang}`);

      const finSummary = buildFinanceAdvisorSpeechSummary({
        reply: longReply,
        schemeName: 'PMMY MUDRA Tarun',
        projectCost: 600000,
        requiredMargin: 120000,
        marginShortfall: 20000,
        loanAmount: 480000,
        quarterlyEmi: 34500,
        language: lang,
      });
      assert.ok(finSummary.length <= 450, `Finance summary too long (${finSummary.length}) for ${lang}`);
      assert.ok(finSummary.includes('PMMY MUDRA Tarun'), `Missing schemeName in ${lang}`);
      assert.ok(finSummary.includes('₹6,00,000'), `Missing projectCost in ${lang}`);
      assert.ok(finSummary.includes('₹4,80,000'), `Missing loanAmount in ${lang}`);
      assert.ok(finSummary.includes('₹1,20,000'), `Missing requiredMargin in ${lang}`);
      assert.ok(finSummary.includes('₹20,000'), `Missing marginShortfall in ${lang}`);
      assert.ok(finSummary.includes('₹34,500'), `Missing quarterlyEmi in ${lang}`);
    }

    // 5. speakTextWithGeminiFallback resolves cleanly with text-only when neither Gemini nor browser TTS is available
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false, fallback: 'browser', provider: 'browser-tts' }), {
        status: 200,
      })) as any;
    const playback = await speakTextWithGeminiFallback({
      text: 'Test summary',
      language: 'en',
    });
    assert.equal(playback.provider, 'text-only');

    console.log('ALL TTS GEMINI MOCK TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    (AbortSignal as any).timeout = originalTimeout;
    if (envBackup.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = envBackup.GEMINI_API_KEY;
    if (envBackup.GEMINI_TTS_MODEL === undefined) delete process.env.GEMINI_TTS_MODEL;
    else process.env.GEMINI_TTS_MODEL = envBackup.GEMINI_TTS_MODEL;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
