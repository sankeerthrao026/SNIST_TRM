import type { UnifiedBusinessPlan } from '@/lib/finance/plan';
import {
  formatSpokenAmount,
  formatSpokenDate,
  formatSpokenPercent,
} from '@/lib/voice/spoken-format';

export type PlanExplanationLanguage = 'en' | 'te' | 'hi';

export type PlanExplanationSectionId =
  | 'what_business'
  | 'total_cost'
  | 'own_money'
  | 'loan'
  | 'monthly_emi'
  | 'expected_earnings'
  | 'money_left'
  | 'risks'
  | 'next_steps';

export interface PlanExplanationSection {
  id: PlanExplanationSectionId;
  title: string;
  spokenText: string;
}

export interface PlanExplainerInput extends UnifiedBusinessPlan {
  moneyLeftAfterStarting?: number | null;
  emergencyReserveKept?: number | null;
}

function normalizeLang(language?: string): PlanExplanationLanguage {
  if (language === 'te' || language === 'hi' || language === 'en') {
    return language;
  }
  return 'en';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function formatMoney(value: number, lang: PlanExplanationLanguage): string {
  return formatSpokenAmount(value, lang);
}

function formatRate(value: number, lang: PlanExplanationLanguage): string {
  return formatSpokenPercent(value, lang);
}

function buildPlanDateSentence(
  generatedDate: string | undefined,
  lang: PlanExplanationLanguage
): string {
  if (!generatedDate || !generatedDate.trim()) return '';
  const spokenDate = formatSpokenDate(generatedDate, lang);
  if (!spokenDate) return '';
  if (lang === 'te') return ` ఈ ప్లాన్ తేదీ ${spokenDate}.`;
  if (lang === 'hi') return ` इस योजना की तारीख ${spokenDate} है।`;
  return ` This plan is dated ${spokenDate}.`;
}

function buildExpectedEarningsText(
  plan: PlanExplainerInput,
  lang: PlanExplanationLanguage
): string {
  const years = plan.multiYearProjections?.years ?? [];
  const targetYears = [1, 3, 5]
    .map((yearNum) => years.find((row) => row.year === yearNum))
    .filter((row): row is NonNullable<typeof row> => Boolean(row));

  if (targetYears.length === 0) {
    if (lang === 'te') {
      return 'ఈ ప్లాన్‌లో 1, 3, మరియు 5 సంవత్సరాల అంచనా ఆదాయం ఇంకా అందుబాటులో లేదు. గుర్తుంచుకోండి, వ్యాపార ఆదాయం ఎప్పుడూ అంచనా మాత్రమే, హామీ కాదు.';
    }
    if (lang === 'hi') {
      return 'इस योजना में वर्ष 1, 3 और 5 की अनुमानित कमाई अभी उपलब्ध नहीं है। याद रखें, व्यापार की कमाई हमेशा अनुमान होती है, गारंटी नहीं।';
    }
    return 'Year 1, 3, and 5 earnings estimates are not available on this plan yet. Remember, business earnings are always estimates and are not guaranteed.';
  }

  if (lang === 'te') {
    const parts = targetYears.map(
      (row) =>
        `${row.year}వ సంవత్సరంలో నికర నగదు ప్రవాహం ${formatMoney(row.netCashFlow, lang)} అంచనా.`
    );
    return `ఈ ప్లాన్ ప్రకారం రాబడి వివరాలు ఇలా ఉన్నాయి. ${parts.join(' ')} ఇవి అంచనాలు మాత్రమే, ఖచ్చితమైన హామీ కాదు. అమ్మకాలు మరియు ఖర్చులు మారవచ్చు.`;
  }

  if (lang === 'hi') {
    const parts = targetYears.map(
      (row) =>
        `वर्ष ${row.year} में अनुमानित शुद्ध नकद बचत ${formatMoney(row.netCashFlow, lang)} है।`
    );
    return `इस योजना के अनुसार कमाई के अनुमान इस प्रकार हैं। ${parts.join(' ')} ये केवल अनुमान हैं, गारंटी नहीं हैं। बिक्री और खर्च बदल सकते हैं।`;
  }

  const parts = targetYears.map(
    (row) =>
      `In Year ${row.year}, estimated net cash flow is ${formatMoney(row.netCashFlow, lang)}.`
  );
  return `Here are the projected earnings for your business. ${parts.join(' ')} These numbers are estimates, not guaranteed. Actual sales and costs can change.`;
}

function buildMoneyLeftText(
  plan: PlanExplainerInput,
  lang: PlanExplanationLanguage
): string {
  const hasMoneyLeft = isFiniteNumber(plan.moneyLeftAfterStarting);
  const hasReserve = isFiniteNumber(plan.emergencyReserveKept);

  if (!hasMoneyLeft && !hasReserve) {
    if (lang === 'te') {
      return 'ఈ ప్లాన్‌లో వ్యాపారం ప్రారంభించిన తర్వాత మిగిలే డబ్బు లేదా అత్యవసర నిధి మొత్తం ఇంకా నమోదు కాలేదు. ప్రారంభించే ముందు కొంత అత్యవసర నిధి పక్కన పెట్టుకోవడం మంచిది.';
    }
    if (lang === 'hi') {
      return 'इस योजना में काम शुरू करने के बाद बची रकम या आपातकालीन फंड अभी तय नहीं किया गया है। शुरू करने से पहले थोड़ा आपातकालीन पैसा अलग रखना अच्छा रहता है।';
    }
    return 'A reserve amount or money left after starting is not set on this plan. It is a good idea to keep a small emergency reserve aside before you start.';
  }

  if (lang === 'te') {
    const parts: string[] = [];
    if (hasMoneyLeft) {
      parts.push(
        `వ్యాపారం ప్రారంభించిన తర్వాత మీ వద్ద సుమారు ${formatMoney(plan.moneyLeftAfterStarting!, lang)} మిగిలే అవకాశం ఉంది.`
      );
    }
    if (hasReserve) {
      parts.push(
        `అత్యవసర అవసరాల కోసం ${formatMoney(plan.emergencyReserveKept!, lang)} నిధిగా ఉంచబడింది.`
      );
    }
    return parts.join(' ');
  }

  if (lang === 'hi') {
    const parts: string[] = [];
    if (hasMoneyLeft) {
      parts.push(
        `काम शुरू करने के बाद आपके पास लगभग ${formatMoney(plan.moneyLeftAfterStarting!, lang)} बच सकते हैं।`
      );
    }
    if (hasReserve) {
      parts.push(
        `आपातकालीन जरूरत के लिए ${formatMoney(plan.emergencyReserveKept!, lang)} अलग रखा गया है।`
      );
    }
    return parts.join(' ');
  }

  const parts: string[] = [];
  if (hasMoneyLeft) {
    parts.push(
      `Money left after starting is ${formatMoney(plan.moneyLeftAfterStarting!, lang)}.`
    );
  }
  if (hasReserve) {
    parts.push(
      `Emergency reserve kept aside is ${formatMoney(plan.emergencyReserveKept!, lang)}.`
    );
  }
  return parts.join(' ');
}

function buildRisksText(
  plan: PlanExplainerInput,
  lang: PlanExplanationLanguage
): string {
  const list =
    lang === 'te' && Array.isArray(plan.riskMitigationsTe) && plan.riskMitigationsTe.length > 0
      ? plan.riskMitigationsTe
      : Array.isArray(plan.riskMitigations)
        ? plan.riskMitigations
        : [];

  const topItems = list.map((item) => item.trim()).filter(Boolean).slice(0, 3);

  if (topItems.length === 0) {
    if (lang === 'te') {
      return 'ఈ ప్లాన్‌లో ప్రత్యేక రిస్క్ రక్షణ పాయింట్లు ఇంకా నమోదు కాలేదు. వ్యాపారం ప్రారంభించే ముందు బ్యాంక్ అధికారితో ముఖ్యమైన రిస్కుల గురించి మాట్లాడండి.';
    }
    if (lang === 'hi') {
      return 'इस योजना में अभी कोई खास जोखिम बचाव बिंदु दर्ज नहीं हैं। शुरू करने से पहले बैंक अधिकारी से मुख्य जोखिमों पर बात कर लें।';
    }
    return 'No specific risk mitigations are listed on this plan. Please discuss key business risks with your bank officer before starting.';
  }

  if (lang === 'te') {
    return `మీ వ్యాపారాన్ని సురక్షితంగా ఉంచే ముఖ్యమైన సూచనలు ఇవి. ${topItems.join(' ')}`;
  }

  if (lang === 'hi') {
    return `इस योजना में दिए गए मुख्य जोखिम बचाव उपाय ये हैं। ${topItems.join(' ')}`;
  }

  return `Here are the key safeguards to manage risks in this plan. ${topItems.join(' ')}`;
}

export function buildPlanExplanationSections(
  plan: PlanExplainerInput,
  language: PlanExplanationLanguage = 'en'
): PlanExplanationSection[] {
  const lang = normalizeLang(language);
  const yearlyRepayment = Math.round(plan.monthlyEmi * 12);

  if (lang === 'te') {
    return [
      {
        id: 'what_business',
        title: 'ఇది ఏ వ్యాపారం?',
        spokenText: `మీ వ్యాపారం పేరు ${plan.enterpriseName}. ఇది ${plan.category} విభాగానికి చెందిన వ్యాపారం. దీని ప్రదేశం ${plan.location}.${buildPlanDateSentence(plan.generatedDate, lang)}`,
      },
      {
        id: 'total_cost',
        title: 'మొత్తం ఖర్చు ఎంత?',
        spokenText: `ఈ వ్యాపారానికి మొత్తం ప్రాజెక్ట్ ఖర్చు ${formatMoney(plan.totalProjectCost, lang)}.`,
      },
      {
        id: 'own_money',
        title: 'మీ స్వంత డబ్బు (మార్జిన్)',
        spokenText: `ఈ ప్లాన్‌లో మీరు పెట్టాల్సిన స్వంత డబ్బు ${formatMoney(plan.promoterMargin, lang)}. ఇది మొత్తం ఖర్చులో ${formatRate(plan.promoterMarginPercent, lang)}. మార్జిన్ అంటే బ్యాంక్ రుణం ఇవ్వడానికి ముందు మీరు మీ స్వంతంగా పెట్టే డబ్బు.`,
      },
      {
        id: 'loan',
        title: 'అవసరమైన రుణం',
        spokenText: `మీకు కావాల్సిన రుణం ${formatMoney(plan.requestedLoanAmount, lang)}. వార్షిక వడ్డీ రేటు ${formatRate(plan.interestRateAnnual, lang)}. రుణ కాలపరిమితి ${plan.tenureYears} సంవత్సరాలు.`,
      },
      {
        id: 'monthly_emi',
        title: 'నెలవారీ వాయిదా (EMI)',
        spokenText: `మీ నెలవారీ ఈఎంఐ ${formatMoney(plan.monthlyEmi, lang)}. సంవత్సరానికి చెల్లించాల్సిన మొత్తం సుమారు ${formatMoney(yearlyRepayment, lang)}. ఈఎంఐ అంటే ప్రతి నెల బ్యాంకుకు మీరు కట్టే ఒకే మొత్తంలో రుణ వాయిదా.`,
      },
      {
        id: 'expected_earnings',
        title: 'అంచనా ఆదాయం (హామీ కాదు)',
        spokenText: buildExpectedEarningsText(plan, lang),
      },
      {
        id: 'money_left',
        title: 'మిగిలే డబ్బు & అత్యవసర నిధి',
        spokenText: buildMoneyLeftText(plan, lang),
      },
      {
        id: 'risks',
        title: 'ముఖ్య రిస్కులు & జాగ్రత్తలు',
        spokenText: buildRisksText(plan, lang),
      },
      {
        id: 'next_steps',
        title: 'తర్వాతి అడుగులు',
        spokenText:
          'మొదట ప్లాన్‌లోని పత్రాల జాబితాను సరిచూసుకోండి. తర్వాత మీ బ్యాంక్ బ్రాంచ్‌లో ఈ ప్లాన్‌ను సమీక్షించి, మీ లెక్కల పుస్తకాన్ని రోజూ అప్‌డేట్ చేయండి.',
      },
    ];
  }

  if (lang === 'hi') {
    return [
      {
        id: 'what_business',
        title: 'यह कौन सा व्यापार है?',
        spokenText: `आपके व्यापार का नाम ${plan.enterpriseName} है। यह ${plan.category} श्रेणी का काम है। इसकी जगह ${plan.location} है।${buildPlanDateSentence(plan.generatedDate, lang)}`,
      },
      {
        id: 'total_cost',
        title: 'कुल खर्च कितना है?',
        spokenText: `इस व्यापार की कुल परियोजना लागत ${formatMoney(plan.totalProjectCost, lang)} है।`,
      },
      {
        id: 'own_money',
        title: 'आपका अपना पैसा (मार्जिन)',
        spokenText: `इस योजना में आपका अपना पैसा, यानी प्रमोटर मार्जिन, ${formatMoney(plan.promoterMargin, lang)} है। यह कुल लागत का ${formatRate(plan.promoterMarginPercent, lang)} है। मार्जिन का मतलब वह पैसा है जो बैंक लोन से पहले आप खुद लगाते हैं।`,
      },
      {
        id: 'loan',
        title: 'जरूरी लोन',
        spokenText: `आपको ${formatMoney(plan.requestedLoanAmount, lang)} का लोन चाहिए। सालाना ब्याज दर ${formatRate(plan.interestRateAnnual, lang)} है। लोन की अवधि ${plan.tenureYears} साल है।`,
      },
      {
        id: 'monthly_emi',
        title: 'महीने की किस्त (EMI)',
        spokenText: `आपकी महीने की ईएमआई ${formatMoney(plan.monthlyEmi, lang)} है। सालाना भुगतान लगभग ${formatMoney(yearlyRepayment, lang)} होगा। ईएमआई का मतलब है हर महीने बैंक को दी जाने वाली तय किस्त।`,
      },
      {
        id: 'expected_earnings',
        title: 'अनुमानित कमाई (गारंटी नहीं)',
        spokenText: buildExpectedEarningsText(plan, lang),
      },
      {
        id: 'money_left',
        title: 'बचा हुआ पैसा और आपातकालीन फंड',
        spokenText: buildMoneyLeftText(plan, lang),
      },
      {
        id: 'risks',
        title: 'मुख्य जोखिम और सावधानियां',
        spokenText: buildRisksText(plan, lang),
      },
      {
        id: 'next_steps',
        title: 'अगले कदम',
        spokenText:
          'सबसे पहले योजना में दिए गए दस्तावेज़ों की जांच करें। फिर अपने बैंक की शाखा में यह योजना दिखाकर जांच कराएं और अपने हिसाब-किताब के रिकॉर्ड नियमित रखें।',
      },
    ];
  }

  return [
    {
      id: 'what_business',
      title: 'What this business is',
      spokenText: `Your business is ${plan.enterpriseName}. It is in the ${plan.category} category, located in ${plan.location}.${buildPlanDateSentence(plan.generatedDate, lang)}`,
    },
    {
      id: 'total_cost',
      title: 'Total cost',
      spokenText: `The total project cost for this business is ${formatMoney(plan.totalProjectCost, lang)}.`,
    },
    {
      id: 'own_money',
      title: 'Your own money (margin)',
      spokenText: `Your own money, called promoter margin, is ${formatMoney(plan.promoterMargin, lang)}. That is ${formatRate(plan.promoterMarginPercent, lang)} of the total cost. Margin simply means the share of money you put in yourself before the bank gives a loan.`,
    },
    {
      id: 'loan',
      title: 'Loan needed',
      spokenText: `The loan amount needed is ${formatMoney(plan.requestedLoanAmount, lang)}. The yearly interest rate is ${formatRate(plan.interestRateAnnual, lang)}. The repayment period is ${plan.tenureYears} years.`,
    },
    {
      id: 'monthly_emi',
      title: 'Monthly payment (EMI)',
      spokenText: `Your monthly EMI is ${formatMoney(plan.monthlyEmi, lang)}. That comes to about ${formatMoney(yearlyRepayment, lang)} paid in a year. EMI means the fixed amount you pay back to the bank every month.`,
    },
    {
      id: 'expected_earnings',
      title: 'Expected earnings (estimates)',
      spokenText: buildExpectedEarningsText(plan, lang),
    },
    {
      id: 'money_left',
      title: 'Money left & reserve',
      spokenText: buildMoneyLeftText(plan, lang),
    },
    {
      id: 'risks',
      title: 'Risks & safeguards',
      spokenText: buildRisksText(plan, lang),
    },
    {
      id: 'next_steps',
      title: 'Next steps',
      spokenText:
        'First, verify all the documents listed in this plan. Next, review this plan with your bank branch and keep your business records updated regularly.',
    },
  ];
}
