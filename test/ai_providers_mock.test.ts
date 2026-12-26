import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { callGeminiApi } from '../lib/ai/gemini';
import { generateBusinessAnalysis } from '../lib/ai/provider';
import { POST as financeAdvisorPost } from '../app/api/ai/finance-advisor/route';

async function runTests() {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const envBackup = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    OPENAI_MODEL: process.env.OPENAI_MODEL,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
    NVIDIA_MODEL: process.env.NVIDIA_MODEL,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
  };

  const clearKeys = () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_MODEL;
    delete process.env.NVIDIA_MODEL;
    delete process.env.GEMINI_MODEL;
  };

  let recordedTimeouts: number[] = [];
  (AbortSignal as any).timeout = (ms: number) => {
    recordedTimeouts.push(ms);
    return originalTimeout(ms);
  };

  try {
    // 1. Gemini primary (default gemini-3.5-flash-lite) even when OPENAI_API_KEY & NVIDIA_API_KEY are set
    clearKeys();
    process.env.OPENAI_API_KEY = 'test-openai-key';
    process.env.NVIDIA_API_KEY = 'test-nvidia-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    recordedTimeouts = [];
    const calledUrls: string[] = [];
    let calledHeaders: Record<string, string> = {};
    let calledBody: any = null;

    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      calledUrls.push(u);
      calledHeaders = init?.headers || {};
      calledBody = JSON.parse(init?.body || '{}');
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Gemini 3.8 mocked reply' }] } }],
          usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 25, totalTokenCount: 40 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    const geminiRes = await callGeminiApi({
      userPrompt: 'Hello Gemini',
      systemInstruction: 'Sys Gemini',
      responseMimeType: 'application/json',
    });
    assert.equal(geminiRes.success, true);
    assert.equal(geminiRes.provider, 'gemini');
    assert.equal(geminiRes.model, 'gemini-3.5-flash-lite');
    assert.equal(geminiRes.text, 'Gemini 3.8 mocked reply');
    assert.equal(calledUrls.length, 1);
    assert.equal(
      calledUrls[0],
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'
    );
    assert.equal(calledHeaders['x-goog-api-key'], 'test-gemini-key');
    assert.equal(calledBody.systemInstruction.parts[0].text, 'Sys Gemini');
    assert.equal(calledBody.generationConfig.responseMimeType, 'application/json');
    assert.ok(recordedTimeouts.includes(25000), 'Expected 25000ms timeout for Gemini');
    assert.ok(!calledUrls.some((u) => u.includes('openai.com')), 'OpenAI must never be called');

    // 2. Gemini fails -> falls back to NVIDIA NIM (and never calls OpenAI even if OPENAI_API_KEY is set)
    clearKeys();
    process.env.OPENAI_API_KEY = 'test-openai-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.NVIDIA_API_KEY = 'test-nvidia-key';
    process.env.NVIDIA_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
    recordedTimeouts = [];
    const fallbackUrls: string[] = [];
    let nvidiaAuth = '';

    globalThis.fetch = (async (url: any, init?: any) => {
      const u = String(url);
      fallbackUrls.push(u);
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 });
      }
      if (u.includes('integrate.api.nvidia.com')) {
        nvidiaAuth = init?.headers?.Authorization || '';
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'NVIDIA mocked reply' } }],
            usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected URL called: ${u}`);
    }) as any;

    const nvidiaRes = await callGeminiApi({ userPrompt: 'Hello', systemInstruction: 'Sys' });
    assert.equal(nvidiaRes.success, true);
    assert.equal(nvidiaRes.provider, 'nvidia');
    assert.equal(nvidiaRes.model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(nvidiaRes.text, 'NVIDIA mocked reply');
    assert.equal(nvidiaAuth, 'Bearer test-nvidia-key');
    assert.ok(fallbackUrls.some((u) => u.includes('generativelanguage.googleapis.com')));
    assert.ok(fallbackUrls.some((u) => u.includes('integrate.api.nvidia.com/v1/chat/completions')));
    assert.ok(!fallbackUrls.some((u) => u.includes('openai.com')), 'OpenAI must never be called');
    assert.ok(recordedTimeouts.includes(25000), 'Expected 25000ms timeout for NVIDIA');

    // 3. OpenAI key ONLY -> must NOT call OpenAI; returns clean Offline rules fallback
    clearKeys();
    process.env.OPENAI_API_KEY = 'test-openai-key';
    let openaiOnlyFetchCount = 0;
    globalThis.fetch = (async () => {
      openaiOnlyFetchCount++;
      throw new Error('Should not be called when only OPENAI_API_KEY is set');
    }) as any;

    const openaiIgnoredRes = await callGeminiApi({ userPrompt: 'Test' });
    assert.equal(openaiIgnoredRes.success, false);
    assert.equal(openaiOnlyFetchCount, 0);

    // 4. Missing keys -> no fetch, clean fallback
    clearKeys();
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount++;
      throw new Error('Should not be called');
    }) as any;

    const noKeyRes = await callGeminiApi({ userPrompt: 'Test' });
    assert.equal(noKeyRes.success, false);
    assert.equal(fetchCount, 0);

    // 5. Provider error -> clean fallback without throwing
    clearKeys();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 })) as any;

    const errRes = await callGeminiApi({ userPrompt: 'Test' });
    assert.equal(errRes.success, false);
    assert.equal(errRes.text, '');

    // 6. Business Advisor labeling: Live AI (Google Gemini • gemini-3.5-flash-lite) vs Offline rules
    clearKeys();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        reply: 'Live Gemini dairy guidance for Warangal.',
                        marketReach: {
                          headline: 'Warangal Dairy',
                          details: 'Strong local demand',
                          targetSegment: 'Households',
                          estimatedLocalDemand: 'High',
                        },
                        opportunityAnalysis: {
                          overview: 'Good growth',
                          primaryDrivers: ['Urban milk demand'],
                          seasonalOpportunity: 'Summer peak',
                        },
                        swot: {
                          strengths: ['Steady cash flow'],
                          weaknesses: ['Feed cost'],
                          opportunities: ['Value-added curd'],
                          threats: ['Heat stress'],
                        },
                        competitorDensity: {
                          densityLevel: 'Moderate',
                          description: 'Balanced market',
                          mitigationStrategy: 'Direct delivery',
                        },
                        pricingSuggestion: {
                          recommendedBand: '₹55-65/L',
                          benchmarkComparison: 'Aligned',
                          marginTarget: '22%',
                        },
                        risks: ['Fodder inflation'],
                        assumptions: ['10% margin'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Backend offline');
    }) as any;

    const liveBiz = await generateBusinessAnalysis({
      location: 'Warangal, Telangana',
      category: 'Dairy Farming',
      marginCapital: 100000,
      language: 'en',
      userQuery: 'Live AI test query unique 1',
    });
    assert.ok(
      liveBiz.providerUsed.startsWith('Live AI (Google Gemini • gemini-3.5-flash-lite)'),
      `Expected Live AI (Google Gemini • gemini-3.5-flash-lite) label, got: ${liveBiz.providerUsed}`
    );

    clearKeys();
    process.env.OPENAI_API_KEY = 'test-openai-key'; // Must still use Offline rules
    const offlineBiz = await generateBusinessAnalysis({
      location: 'Warangal, Telangana',
      category: 'Dairy Farming',
      marginCapital: 100000,
      language: 'en',
      userQuery: 'Offline rules test query unique 2',
    });
    assert.ok(
      offlineBiz.providerUsed.startsWith('Offline rules'),
      `Expected Offline rules label, got: ${offlineBiz.providerUsed}`
    );

    // 7. Finance Advisor route labeling: Live AI (Google Gemini • gemini-3.5-flash-lite) vs Offline rules
    clearKeys();
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    globalThis.fetch = (async (url: any) => {
      const u = String(url);
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Live Gemini finance answer.' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Backend offline');
    }) as any;

    const liveFinReq = new NextRequest('http://localhost:3000/api/ai/finance-advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        marginCapital: 100000,
        loanAmount: 900000,
        projectCost: 1000000,
        quarterlyEmi: 42000,
        category: 'Dairy Farming',
        gender: 'female',
        socialCategory: 'OBC',
        location: 'Warangal, Telangana',
        language: 'en',
        userQuery: 'Can I afford a second buffalo?',
      }),
    });
    const liveFinRes = await financeAdvisorPost(liveFinReq);
    const liveFinJson = await liveFinRes.json();
    assert.ok(
      liveFinJson.providerUsed.startsWith('Live AI (Google Gemini • gemini-3.5-flash-lite)'),
      `Expected Live AI (Google Gemini • gemini-3.5-flash-lite) label in finance route, got: ${liveFinJson.providerUsed}`
    );

    clearKeys();
    process.env.OPENAI_API_KEY = 'test-openai-key'; // Must still use Offline rules
    const offlineFinReq = new NextRequest('http://localhost:3000/api/ai/finance-advisor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        marginCapital: 100000,
        loanAmount: 900000,
        projectCost: 1000000,
        quarterlyEmi: 42000,
        category: 'Dairy Farming',
        gender: 'female',
        socialCategory: 'OBC',
        location: 'Warangal, Telangana',
        language: 'en',
        userQuery: 'Can I afford a second buffalo?',
      }),
    });
    const offlineFinRes = await financeAdvisorPost(offlineFinReq);
    const offlineFinJson = await offlineFinRes.json();
    assert.ok(
      offlineFinJson.providerUsed.startsWith('Offline rules'),
      `Expected Offline rules label in finance route, got: ${offlineFinJson.providerUsed}`
    );

    console.log('ALL NEXT.JS MOCKED AI PROVIDER TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    (AbortSignal as any).timeout = originalTimeout;
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
