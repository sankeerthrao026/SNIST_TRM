import assert from 'node:assert/strict';
import {
  formatSpokenAmount,
  formatSpokenDate,
  formatSpokenPercent,
} from '../lib/voice/spoken-format';
import {
  buildPlanExplanationSections,
  type PlanExplainerInput,
  type PlanExplanationSectionId,
} from '../lib/voice/plan-explainer';
import { splitTextIntoSpeechChunks, DEFAULT_TTS_CHUNK_MAX_CHARS } from '../lib/voice/tts';

const EXPECTED_SECTION_IDS: PlanExplanationSectionId[] = [
  'what_business',
  'total_cost',
  'own_money',
  'loan',
  'monthly_emi',
  'expected_earnings',
  'money_left',
  'risks',
  'next_steps',
];

function createTailoringPlan(): PlanExplainerInput {
  return {
    enterpriseName: 'Tailoring & Garments',
    entrepreneurName: 'Lakshmi Devi',
    location: 'Warangal',
    category: 'Tailoring & Garments',
    gender: 'Female',
    socialCategory: 'General',
    isNewEnterprise: true,
    generatedDate: '2026-12-26',
    executiveSummary: 'Small tailoring and garment unit.',
    marketOpportunitySummary: 'Strong local festival and school uniform demand.',
    localDemandDrivers: ['School uniforms', 'Festival wear'],
    seasonalAdvice: 'Stock fabric ahead of festive months.',
    totalProjectCost: 140000,
    promoterMargin: 27500,
    promoterMarginPercent: 19.64,
    userAvailableCapital: 37500,
    marginShortfall: 0,
    requestedLoanAmount: 112500,
    selectedSchemeId: 'mudra_kishore',
    selectedSchemeName: 'PMMY MUDRA Kishore',
    selectedSchemeNameTe: 'పీఎంఎంవై ముద్రా కిషోర్',
    interestRateAnnual: 9.75,
    tenureYears: 5,
    monthlyEmi: 581,
    riskMitigations: ['Keep separate cash book.', 'Build advance orders.'],
    riskMitigationsTe: ['ప్రత్యేక లెక్కల పుస్తకం ఉంచండి.', 'ముందస్తు ఆర్డర్లు తీసుకోండి.'],
    moneyLeftAfterStarting: 10000,
    emergencyReserveKept: 10000,
    multiYearProjections: {
      years: [
        { year: 1, netCashFlow: 37500 },
        { year: 3, netCashFlow: 58000 },
        { year: 5, netCashFlow: 82000 },
      ],
    },
  } as unknown as PlanExplainerInput;
}

function testSpokenFormatHelpers() {
  // Amounts
  assert.equal(formatSpokenAmount(140000, 'en'), '1 lakh 40 thousand rupees');
  assert.equal(formatSpokenAmount(140000, 'te'), '1 లక్ష 40 వేల రూపాయలు');
  assert.equal(formatSpokenAmount(140000, 'hi'), '1 लाख 40 हज़ार रुपये');

  assert.equal(formatSpokenAmount(27500, 'en'), '27 thousand 5 hundred rupees');
  assert.equal(formatSpokenAmount(27500, 'te'), '27 వేల 5 వందల రూపాయలు');
  assert.equal(formatSpokenAmount(27500, 'hi'), '27 हज़ार 5 सौ रुपये');

  assert.equal(formatSpokenAmount(581, 'en'), '581 rupees');
  assert.equal(formatSpokenAmount(581, 'te'), '581 రూపాయలు');
  assert.equal(formatSpokenAmount(581, 'hi'), '581 रुपये');

  assert.equal(formatSpokenAmount(0, 'en'), 'zero rupees');
  assert.equal(formatSpokenAmount(0, 'te'), 'సున్నా రూపాయలు');
  assert.equal(formatSpokenAmount(0, 'hi'), 'शून्य रुपये');

  // Additional Tailoring numbers
  assert.equal(formatSpokenAmount(112500, 'en'), '1 lakh 12 thousand 5 hundred rupees');
  assert.equal(formatSpokenAmount(112500, 'te'), '1 లక్ష 12 వేల 5 వందల రూపాయలు');
  assert.equal(formatSpokenAmount(112500, 'hi'), '1 लाख 12 हज़ार 5 सौ रुपये');

  assert.equal(formatSpokenAmount(37500, 'en'), '37 thousand 5 hundred rupees');
  assert.equal(formatSpokenAmount(37500, 'te'), '37 వేల 5 వందల రూపాయలు');
  assert.equal(formatSpokenAmount(37500, 'hi'), '37 हज़ार 5 सौ रुपये');

  assert.equal(formatSpokenAmount(6972, 'en'), '6 thousand 972 rupees');
  assert.equal(formatSpokenAmount(6972, 'te'), '6 వేల 972 రూపాయలు');
  assert.equal(formatSpokenAmount(6972, 'hi'), '6 हज़ार 972 रुपये');

  // Percentages
  assert.equal(formatSpokenPercent(9.75, 'en'), '9.75 percent');
  assert.equal(formatSpokenPercent(9.75, 'te'), '9.75 శాతం');
  assert.equal(formatSpokenPercent(9.75, 'hi'), '9.75 प्रतिशत');

  // Dates
  assert.equal(formatSpokenDate('2026-12-26', 'en'), '26 December 2026');
  assert.equal(formatSpokenDate('2026-12-26', 'te'), '26 డిసెంబర్ 2026');
  assert.equal(formatSpokenDate('2026-12-26', 'hi'), '26 दिसंबर 2026');

  // Full ISO timestamp support & invalid fallback
  assert.equal(formatSpokenDate('2026-01-05T10:30:00Z', 'en'), '5 January 2026');
  assert.equal(formatSpokenDate('invalid-date', 'en'), 'invalid-date');
}

function testAllNineSections() {
  const plan = createTailoringPlan();

  for (const lang of ['en', 'te', 'hi'] as const) {
    const sections = buildPlanExplanationSections(plan, lang);
    assert.equal(sections.length, 9, `Expected 9 sections for ${lang}`);
    assert.deepEqual(
      sections.map((s) => s.id),
      EXPECTED_SECTION_IDS,
      `Section order mismatch for ${lang}`
    );

    const byId = Object.fromEntries(sections.map((s) => [s.id, s]));

    // Date in what_business
    assert.ok(
      byId.what_business.spokenText.includes(formatSpokenDate('2026-12-26', lang)),
      `what_business missing spoken date for ${lang}`
    );

    // Exact spoken numbers
    assert.ok(
      byId.total_cost.spokenText.includes(formatSpokenAmount(140000, lang)),
      `total_cost missing 140000 spoken amount for ${lang}`
    );
    assert.ok(
      byId.own_money.spokenText.includes(formatSpokenAmount(27500, lang)),
      `own_money missing 27500 spoken amount for ${lang}`
    );
    assert.ok(
      byId.loan.spokenText.includes(formatSpokenAmount(112500, lang)),
      `loan missing 112500 spoken amount for ${lang}`
    );
    assert.ok(
      byId.loan.spokenText.includes(formatSpokenPercent(9.75, lang)),
      `loan missing exact 9.75% for ${lang}`
    );
    assert.ok(
      byId.monthly_emi.spokenText.includes(formatSpokenAmount(581, lang)),
      `monthly_emi missing 581 spoken amount for ${lang}`
    );
    assert.ok(
      byId.monthly_emi.spokenText.includes(formatSpokenAmount(6972, lang)),
      `monthly_emi missing yearly repayment 6972 spoken amount for ${lang}`
    );
    assert.ok(
      byId.expected_earnings.spokenText.includes(formatSpokenAmount(37500, lang)),
      `expected_earnings missing year 1 cash flow 37500 for ${lang}`
    );

    // Plain-word explanations and estimate disclaimer
    if (lang === 'en') {
      assert.ok(/estimate/i.test(byId.expected_earnings.spokenText));
      assert.ok(/margin simply means/i.test(byId.own_money.spokenText));
      assert.ok(/emi means/i.test(byId.monthly_emi.spokenText));
    } else if (lang === 'te') {
      assert.ok(byId.expected_earnings.spokenText.includes('అంచనా'));
      assert.ok(byId.own_money.spokenText.includes('మార్జిన్ అంటే'));
      assert.ok(byId.monthly_emi.spokenText.includes('ఈఎంఐ అంటే'));
    } else {
      assert.ok(byId.expected_earnings.spokenText.includes('अनुमान'));
      assert.ok(byId.own_money.spokenText.includes('मार्जिन का मतलब'));
      assert.ok(byId.monthly_emi.spokenText.includes('ईएमआई का मतलब'));
    }
  }
}

function testSpeechChunkSplitting() {
  const sentences = [
    'Your business is Tailoring and Garments in Warangal with a total project cost of 1 lakh 40 thousand rupees.',
    'You bring your own promoter margin of 27 thousand 5 hundred rupees, which is 19.64 percent of the project.',
    'The bank loan needed under MUDRA Kishore is 1 lakh 12 thousand 5 hundred rupees at 9.75 percent yearly interest.',
    'Your monthly EMI payment is 581 rupees, which equals about 6 thousand 972 rupees over twelve full months.',
    'Remember that EMI means the fixed amount you pay back to the bank every single month on the same date.',
    'In year one, estimated net cash flow is 37 thousand 5 hundred rupees based on regular local tailoring orders.',
    'In year three, estimated net cash flow could reach 58 thousand rupees if school uniform contracts continue.',
    'In year five, estimated net cash flow could reach 82 thousand rupees with steady repeat customers and care.',
    'These earnings numbers are estimates only and are never guaranteed because sales and fabric costs can change.',
    'Keep a separate cash book every day, verify all required documents, and discuss key risks with your branch.',
    'Keep a small emergency reserve aside so unexpected sewing machine repairs or slow festival weeks never stop your shop.',
    'Before signing the final loan papers, review the repayment schedule, interest rate, and total yearly payment once more.',
  ];
  const longText = sentences.join(' ');
  assert.ok(longText.length >= 1200, `Expected long text >= 1200 chars, got ${longText.length}`);

  const chunks = splitTextIntoSpeechChunks(longText, DEFAULT_TTS_CHUNK_MAX_CHARS);
  assert.ok(chunks.length >= 3, `Expected multiple chunks, got ${chunks.length}`);

  for (const chunk of chunks) {
    assert.ok(
      chunk.length <= DEFAULT_TTS_CHUNK_MAX_CHARS,
      `Chunk exceeded ${DEFAULT_TTS_CHUNK_MAX_CHARS} chars: ${chunk.length}`
    );
  }

  const originalWords = longText.split(/\s+/).filter(Boolean);
  const chunkWords = chunks.join(' ').split(/\s+/).filter(Boolean);
  assert.deepEqual(chunkWords, originalWords, 'Chunk splitting dropped or reordered words');
}

function run() {
  testSpokenFormatHelpers();
  testAllNineSections();
  testSpeechChunkSplitting();
  console.log('ALL VOICE-FIRST PLAN EXPLAINER TESTS PASSED');
}

run();
