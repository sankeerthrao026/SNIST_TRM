import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { UnifiedBusinessPlan } from '@/lib/finance/plan';

export type PdfLanguage = 'en' | 'te' | 'hi';

/**
 * Standard built-in jsPDF Helvetica does not include Telugu or Devanagari glyphs.
 * Set to true only after bundling and registering Unicode TTF fonts in jsPDF.
 */
export const HAS_BUNDLED_INDIC_PDF_FONT = false;

export function resolvePdfLanguage(languageOrIsTelugu: boolean | PdfLanguage = false): PdfLanguage {
  if (languageOrIsTelugu === true) return 'te';
  if (languageOrIsTelugu === false) return 'en';
  return languageOrIsTelugu;
}

interface PdfLabels {
  bannerTitle: string;
  generated: string;
  confidential: string;
  scheme: string;
  section1: string;
  applicantName: string;
  enterpriseType: string;
  districtLocation: string;
  socialCategory: string;
  enterpriseStage: string;
  newGreenfield: string;
  expansionUnit: string;
  statutoryStatus: string;
  udyamRegistered: string;
  udyamPending: string;
  section2: string;
  section3: string;
  totalProjectCost: string;
  promoterMargin: string;
  estimatedLoan: string;
  interestRate: string;
  govtSubsidy: string;
  directRefinance: string;
  tenureGrace: string;
  monthsGrace: string;
  yearsLabel: string;
  monthlyEmi: string;
  quarterlyEmi: string;
  marginShortfallTitle: string;
  requires: string;
  availableCapital: string;
  additionalMargin: string;
  section4: string;
  assetItem: string;
  category: string;
  amount: string;
  sharePct: string;
  capex: string;
  workingCapital: string;
  contingency: string;
  section5: string;
  benchmark: string;
  annualNoiLabel: string;
  annualDebtLabel: string;
  section6: string;
  section7: string;
  month: string;
  grossRevenue: string;
  operatingExp: string;
  noi: string;
  debtServiceEmi: string;
  netSurplus: string;
  cumulativeCash: string;
  graceZero: string;
  section8: string;
  year: string;
  netCashFlow: string;
  closingLoanBal: string;
  section9: string;
  scenarioCase: string;
  delta: string;
  monthlyRevenue: string;
  monthlyNoi: string;
  annualNetCash: string;
  riskLevel: string;
  baseCase: string;
  conservativeCase: string;
  optimisticCase: string;
  section10: string;
  docRequirement: string;
  complianceStatus: string;
  verificationObj: string;
  section11: string;
  declarationText: string;
  applicantSignature: string;
  bankManagerStamp: string;
  printHint: string;
  printButton: string;
  page2Annexures: string;
  estimateNote: string;
}

export const PDF_LABELS: Record<PdfLanguage, PdfLabels> = {
  en: {
    bannerTitle: 'RURALCRED ADVISOR • BANK-READY CREDIT APPRAISAL MEMORANDUM',
    generated: 'Generated',
    confidential: 'Confidential Banking Proposal',
    scheme: 'Scheme',
    section1: '1. APPLICANT & ENTERPRISE PROFILE',
    applicantName: 'Applicant Name',
    enterpriseType: 'Enterprise Type',
    districtLocation: 'District / Location',
    socialCategory: 'Social Category',
    enterpriseStage: 'Enterprise Stage',
    newGreenfield: 'New Greenfield Unit',
    expansionUnit: 'Expansion / Modernization',
    statutoryStatus: 'Statutory Status',
    udyamRegistered: 'Udyam MSME Registered',
    udyamPending: 'Udyam Registration Pending',
    section2: '2. PROJECT EXECUTIVE SUMMARY',
    section3: '3. FINANCING STRUCTURE & REPAYMENT TERMS',
    totalProjectCost: 'Total Project Cost',
    promoterMargin: 'Promoter Margin',
    estimatedLoan: 'Estimated Loan',
    interestRate: 'Interest Rate p.a.',
    govtSubsidy: 'Govt Capital Subsidy',
    directRefinance: 'Direct Credit Refinance',
    tenureGrace: 'Tenure & Grace',
    monthsGrace: 'm grace',
    yearsLabel: 'Years',
    monthlyEmi: 'Monthly EMI',
    quarterlyEmi: 'Quarterly EMI',
    marginShortfallTitle: 'MARGIN SHORTFALL NOTICE',
    requires: 'requires',
    availableCapital: 'while available capital is',
    additionalMargin: 'Additional promoter margin to arrange',
    section4: '4. CAPITAL OUTLAY ALLOCATION (CAPEX vs WORKING CAPITAL)',
    assetItem: 'Asset / Expenditure Allocation Item',
    category: 'Category',
    amount: 'Amount (Rs.)',
    sharePct: 'Share (%)',
    capex: 'Capital Assets (Capex)',
    workingCapital: 'Working Capital (Opex)',
    contingency: 'Contingency / Licensing',
    section5: '5. DEBT SERVICE COVERAGE (DSCR)',
    benchmark: 'Benchmark',
    annualNoiLabel: 'Projected Annual Net Operating Income',
    annualDebtLabel: 'Annual Debt Service',
    section6: '6. SOVEREIGN COLLATERAL-FREE GUARANTEE',
    section7: '7. 12-MONTH PROJECTED CASH FLOW & DEBT SERVICING STATEMENT',
    month: 'Month',
    grossRevenue: 'Gross Revenue (Rs.)',
    operatingExp: 'Operating Exp (Rs.)',
    noi: 'Net Operating Income',
    debtServiceEmi: 'Debt Service (EMI)',
    netSurplus: 'Net Surplus',
    cumulativeCash: 'Cumulative Cash',
    graceZero: '0 (Grace)',
    section8: '8. 5-YEAR STRATEGIC FINANCIAL & DSCR PROJECTIONS',
    year: 'Year',
    netCashFlow: 'Net Cash Flow (Rs.)',
    closingLoanBal: 'Closing Loan Bal',
    section9: '9. SCENARIO SIMULATION & STRESS TEST ANALYSIS',
    scenarioCase: 'Scenario Case',
    delta: 'Revenue / Opex Delta',
    monthlyRevenue: 'Monthly Revenue',
    monthlyNoi: 'Monthly NOI',
    annualNetCash: 'Annual Net Cash',
    riskLevel: 'Risk Level',
    baseCase: 'Base Case (Expected)',
    conservativeCase: 'Conservative (Stress)',
    optimisticCase: 'Optimistic (Growth)',
    section10: '10. MANDATORY BANK APPRAISAL & COMPLIANCE CHECKLIST',
    docRequirement: 'Document / Statutory Requirement',
    complianceStatus: 'Compliance Status',
    verificationObj: 'Verification Objective',
    section11: '11. DECLARATION & BANK APPRAISAL ENDORSEMENT',
    declarationText:
      'I hereby declare that all particulars furnished in this project proposal are true and accurate to the best of my knowledge.',
    applicantSignature: 'Applicant Signature',
    bankManagerStamp: 'Branch Credit Manager Appraisal & Stamp',
    printHint: 'Use Print → Save as PDF to preserve exact font rendering.',
    printButton: 'Print / Save as PDF',
    page2Annexures: 'CREDIT APPRAISAL ANNEXURES',
    estimateNote: 'Estimate — based on assumed figures; not guaranteed.',
  },
  te: {
    bannerTitle: 'రూరల్‌క్రెడ్ అడ్వైజర్ • బ్యాంక్ క్రెడిట్ ప్రపోజల్ మెమోరాండం',
    generated: 'రూపొందించిన తేదీ',
    confidential: 'గోప్యమైన బ్యాంకింగ్ ప్రతిపాదన',
    scheme: 'పథకం',
    section1: '1. దరఖాస్తుదారు & వ్యాపార వివరాలు',
    applicantName: 'దరఖాస్తుదారు పేరు',
    enterpriseType: 'వ్యాపార రకం',
    districtLocation: 'జిల్లా / ప్రాంతం',
    socialCategory: 'సామాజిక వర్గం',
    enterpriseStage: 'వ్యాపార దశ',
    newGreenfield: 'కొత్త వ్యాపార యూనిట్',
    expansionUnit: 'విస్తరణ / ఆధునీకరణ',
    statutoryStatus: 'చట్టబద్ధమైన స్థితి',
    udyamRegistered: 'ఉద్యమ్ MSME నమోదు చేయబడింది',
    udyamPending: 'ఉద్యమ్ నమోదు పెండింగ్‌లో ఉంది',
    section2: '2. ప్రాజెక్ట్ కార్యనిర్వాహక సారాంశం',
    section3: '3. ఆర్థిక నిర్మాణం & తిరిగి చెల్లింపు నిబంధనలు',
    totalProjectCost: 'మొత్తం ప్రాజెక్ట్ ఖర్చు',
    promoterMargin: 'సొంత పెట్టుబడి (మార్జిన్)',
    estimatedLoan: 'అంచనా రుణం',
    interestRate: 'వార్షిక వడ్డీ రేటు',
    govtSubsidy: 'ప్రభుత్వ సబ్సిడీ',
    directRefinance: 'ప్రత్యక్ష రుణ రీఫైనాన్స్',
    tenureGrace: 'కాలపరిమితి & గ్రేస్',
    monthsGrace: 'నెలల గ్రేస్',
    yearsLabel: 'సంవత్సరాలు',
    monthlyEmi: 'నెలవారీ EMI',
    quarterlyEmi: 'త్రైమాసిక EMI',
    marginShortfallTitle: 'మార్జిన్ లోటు గమనిక',
    requires: 'కు అవసరం',
    availableCapital: 'కానీ మీ వద్ద ఉన్న మూలధనం',
    additionalMargin: 'సమకూర్చుకోవాల్సిన అదనపు మార్జిన్',
    section4: '4. మూలధన కేటాయింపు (కాపెక్స్ vs వర్కింగ్ క్యాపిటల్)',
    assetItem: 'ఆస్తి / ఖర్చు అంశం',
    category: 'వర్గం',
    amount: 'మొత్తం (₹)',
    sharePct: 'వాటా (%)',
    capex: 'మూలధన ఆస్తులు (Capex)',
    workingCapital: 'నిర్వహణ మూలధనం (Opex)',
    contingency: 'అత్యవసర / లైసెన్సింగ్',
    section5: '5. రుణ చెల్లింపు సామర్థ్యం (DSCR)',
    benchmark: 'బెంచ్‌మార్క్',
    annualNoiLabel: 'అంచనా వార్షిక నికర ఆదాయం',
    annualDebtLabel: 'వార్షిక రుణ చెల్లింపు',
    section6: '6. పూచీకత్తు లేని ప్రభుత్వ హామీ',
    section7: '7. 12-నెలల అంచనా నగదు ప్రవాహ నివేదిక',
    month: 'నెల',
    grossRevenue: 'మొత్తం ఆదాయం (₹)',
    operatingExp: 'నిర్వహణ ఖర్చు (₹)',
    noi: 'నికర ఆదాయం (NOI)',
    debtServiceEmi: 'రుణ చెల్లింపు (EMI)',
    netSurplus: 'నికర మిగులు',
    cumulativeCash: 'సంచిత నగదు',
    graceZero: '0 (గ్రేస్)',
    section8: '8. 5-సంవత్సరాల ఆర్థిక & DSCR అంచనాలు',
    year: 'సంవత్సరం',
    netCashFlow: 'నికర నగదు ప్రవాహం (₹)',
    closingLoanBal: 'మిగిలిన రుణ నిల్వ',
    section9: '9. పరిస్థితుల అనుకరణ & ఒత్తిడి పరీక్ష విశ్లేషణ',
    scenarioCase: 'పరిస్థితి',
    delta: 'ఆదాయం / ఖర్చు మార్పు',
    monthlyRevenue: 'నెలవారీ ఆదాయం',
    monthlyNoi: 'నెలవారీ NOI',
    annualNetCash: 'వార్షిక నికర నగదు',
    riskLevel: 'రిస్క్ స్థాయి',
    baseCase: 'సాధారణ పరిస్థితి',
    conservativeCase: 'ఒత్తిడి పరిస్థితి',
    optimisticCase: 'వృద్ధి పరిస్థితి',
    section10: '10. తప్పనిసరి బ్యాంక్ పత్రాల చెక్‌లిస్ట్',
    docRequirement: 'పత్రం / చట్టబద్ధ అవసరాలు',
    complianceStatus: 'స్థితి',
    verificationObj: 'ధృవీకరణ ఉద్దేశ్యం',
    section11: '11. డిక్లరేషన్ & బ్యాంక్ ఆమోదం',
    declarationText:
      'ఈ ప్రాజెక్ట్ ప్రతిపాదనలో ఇచ్చిన వివరాలు అన్నీ నాకు తెలిసినంతవరకు సత్యమైనవని ధృవీకరిస్తున్నాను.',
    applicantSignature: 'దరఖాస్తుదారు సంతకం',
    bankManagerStamp: 'బ్రాంచ్ క్రెడిట్ మేనేజర్ సంతకం & స్టాంప్',
    printHint: 'తెలుగు అక్షరాలు స్పష్టంగా రావడానికి Print → Save as PDF ఎంచుకోండి.',
    printButton: 'ప్రింట్ / PDF గా సేవ్ చేయండి',
    page2Annexures: 'క్రెడిట్ అప్రైజల్ అనుబంధాలు',
    estimateNote: 'అంచనా — ఊహాజనిత గణాంకాల ఆధారంగా; హామీ కాదు.',
  },
  hi: {
    bannerTitle: 'रूरलक्रेड एडवाइज़र • बैंक-रेडी क्रेडिट अप्रेज़ल मेमोरेंडम',
    generated: 'दिनांक',
    confidential: 'गोपनीय बैंकिंग प्रस्ताव',
    scheme: 'योजना',
    section1: '1. आवेदक और उद्यम विवरण',
    applicantName: 'आवेदक का नाम',
    enterpriseType: 'उद्यम प्रकार',
    districtLocation: 'ज़िला / स्थान',
    socialCategory: 'सामाजिक वर्ग',
    enterpriseStage: 'उद्यम चरण',
    newGreenfield: 'नया उद्यम',
    expansionUnit: 'विस्तार / आधुनिकीकरण',
    statutoryStatus: 'वैधानिक स्थिति',
    udyamRegistered: 'उद्यम MSME पंजीकृत',
    udyamPending: 'उद्यम पंजीकरण लंबित',
    section2: '2. परियोजना कार्यकारी सारांश',
    section3: '3. वित्तपोषण संरचना और पुनर्भुगतान शर्तें',
    totalProjectCost: 'कुल परियोजना लागत',
    promoterMargin: 'अपनी पूंजी (मार्जिन)',
    estimatedLoan: 'अनुमानित ऋण',
    interestRate: 'वार्षिक ब्याज दर',
    govtSubsidy: 'सरकारी पूंजी सब्सिडी',
    directRefinance: 'प्रत्यक्ष ऋण रीफ़ाइनेंस',
    tenureGrace: 'अवधि और ग्रेस',
    monthsGrace: 'माह ग्रेस',
    yearsLabel: 'वर्ष',
    monthlyEmi: 'मासिक EMI',
    quarterlyEmi: 'त्रैमासिक EMI',
    marginShortfallTitle: 'मार्जिन कमी सूचना',
    requires: 'के लिए आवश्यक है',
    availableCapital: 'जबकि उपलब्ध पूंजी है',
    additionalMargin: 'अतिरिक्त मार्जिन व्यवस्था',
    section4: '4. पूंजी आवंटन (कैपेक्स बनाम कार्यशील पूंजी)',
    assetItem: 'संपत्ति / व्यय मद',
    category: 'श्रेणी',
    amount: 'राशि (₹)',
    sharePct: 'हिस्सा (%)',
    capex: 'पूंजीगत संपत्ति (Capex)',
    workingCapital: 'कार्यशील पूंजी (Opex)',
    contingency: 'आकस्मिक / लाइसेंसिंग',
    section5: '5. ऋण सेवा कवरेज (DSCR)',
    benchmark: 'बेंचमार्क',
    annualNoiLabel: 'अनुमानित वार्षिक शुद्ध आय',
    annualDebtLabel: 'वार्षिक ऋण भुगतान',
    section6: '6. बिना गारंटी सरकारी ऋण कवरेज',
    section7: '7. 12-माह अनुमानित नकदी प्रवाह विवरण',
    month: 'माह',
    grossRevenue: 'कुल राजस्व (₹)',
    operatingExp: 'संचालन व्यय (₹)',
    noi: 'शुद्ध संचालन आय',
    debtServiceEmi: 'ऋण किस्त (EMI)',
    netSurplus: 'शुद्ध अधिशेष',
    cumulativeCash: 'संचयी नकदी',
    graceZero: '0 (ग्रेस)',
    section8: '8. 5-वर्षीय वित्तीय और DSCR अनुमान',
    year: 'वर्ष',
    netCashFlow: 'शुद्ध नकदी प्रवाह (₹)',
    closingLoanBal: 'शेष ऋण राशि',
    section9: '9. परिदृश्य सिमुलेशन और स्ट्रेस टेस्ट विश्लेषण',
    scenarioCase: 'परिदृश्य',
    delta: 'राजस्व / व्यय परिवर्तन',
    monthlyRevenue: 'मासिक राजस्व',
    monthlyNoi: 'मासिक NOI',
    annualNetCash: 'वार्षिक शुद्ध नकदी',
    riskLevel: 'जोखिम स्तर',
    baseCase: 'सामान्य स्थिति',
    conservativeCase: 'दबाव स्थिति',
    optimisticCase: 'वृद्धि स्थिति',
    section10: '10. अनिवार्य बैंक दस्तावेज़ चेकलिस्ट',
    docRequirement: 'दस्तावेज़ / वैधानिक आवश्यकता',
    complianceStatus: 'स्थिति',
    verificationObj: 'सत्यापन उद्देश्य',
    section11: '11. घोषणा और बैंक अनुमोदन',
    declarationText:
      'मैं घोषणा करता/करती हूं कि इस परियोजना प्रस्ताव में दी गई सभी जानकारी मेरी जानकारी के अनुसार सत्य और सटीक है।',
    applicantSignature: 'आवेदक के हस्ताक्षर',
    bankManagerStamp: 'शाखा क्रेडिट प्रबंधक हस्ताक्षर व मुहर',
    printHint: 'हिंदी अक्षरों के सही प्रदर्शन के लिए Print → Save as PDF चुनें।',
    printButton: 'प्रिंट / PDF सेव करें',
    page2Annexures: 'क्रेडिट अप्रेज़ल अनुलग्नक',
    estimateNote: 'अनुमान — मानी गई संख्याओं के आधार पर; गारंटी नहीं।',
  },
};

export function sanitizePdfLatin(text: string): string {
  if (!text) return '';
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/Rs\.\s{2,}/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '*')
    .replace(/→/g, '->')
    .replace(/…/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function formatSeparateSchemeNote(raw: string): string {
  const clean = sanitizePdfLatin(raw).trim();
  if (!clean) return '';
  if (/^scheme option to check separately:/i.test(clean)) {
    return clean;
  }
  return `Scheme option to check separately: ${clean} (verify current eligibility separately; figures above use the locked comparison estimate).`;
}

const BUSINESS_NAME_TRANSLATIONS: Record<string, { te: string; hi: string }> = {
  'dairy farming': { te: 'డెయిరీ ఫార్మింగ్', hi: 'डेयरी फार्मिंग' },
  'tailoring & garments': { te: 'టైలరింగ్ & వస్త్రాలు', hi: 'सिलाई और कपड़े' },
  'rural grocery / kirana': { te: 'గ్రామీణ కిరాణా దుకాణం', hi: 'ग्रामीण किराना दुकान' },
  'poultry farming': { te: 'పౌల్ట్రీ ఫార్మింగ్', hi: 'मुर्गी पालन (पोल्ट्री)' },
  'handloom weaving': { te: 'చేనేత నేయడం', hi: 'हथकरघा बुनाई' },
  'flour mill / mini rice mill': { te: 'పిండి మిల్లు / మినీ రైస్ మిల్లు', hi: 'आटा चक्की / मिनी राइस मिल' },
};

function localizePdfBusinessName(name: string, lang: PdfLanguage): string {
  if (lang === 'en' || !name) return name;
  const trimmed = name.trim();
  const suffixMatch = trimmed.match(/^(.*?)(\s*\(Draft Plan\))$/i);
  const baseName = (suffixMatch ? suffixMatch[1] : trimmed).trim();
  const suffix = suffixMatch ? (lang === 'te' ? ' (డ్రాఫ్ట్ ప్లాన్)' : ' (ड्राफ्ट योजना)') : '';
  const exact = BUSINESS_NAME_TRANSLATIONS[baseName.toLowerCase()];
  if (exact) {
    return `${exact[lang]}${suffix}`;
  }
  return name;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildLocalizedSummaryText(plan: UnifiedBusinessPlan, lang: PdfLanguage): string {
  if (lang === 'en') return plan.executiveSummary;
  const businessLabel = localizePdfBusinessName(plan.enterpriseName.replace(/\s*\(Draft Plan\)\s*$/i, ''), lang);
  const moneyLeft = (plan as any).moneyLeftAfterStarting;
  const reserveKept = (plan as any).emergencyReserveKept;

  if (lang === 'te') {
    const parts = [
      `${plan.location} ప్రాంతంలో ${businessLabel} కోసం డ్రాఫ్ట్ బిజినెస్ ప్లాన్ (ఊహాజనిత గణాంకాల ఆధారంగా, హామీ కాదు).`,
      `మొత్తం ప్రాజెక్ట్ ఖర్చు: ₹${plan.totalProjectCost.toLocaleString('en-IN')}.`,
      `సొంత పెట్టుబడి: ₹${plan.promoterMargin.toLocaleString('en-IN')} (${plan.promoterMarginPercent}%).`,
      `అంచనా రుణం: ₹${plan.requestedLoanAmount.toLocaleString('en-IN')}.`,
      `వడ్డీ రేటు: ${plan.interestRateAnnual.toFixed(1)}% వార్షికం.`,
      `కాలపరిమితి: ${plan.tenureYears} సంవత్సరాలు.`,
      `నెలవారీ EMI: ₹${plan.monthlyEmi.toLocaleString('en-IN')}/నెల.`,
    ];
    if (typeof moneyLeft === 'number') {
      parts.push(`ప్రారంభించిన తర్వాత మిగిలే డబ్బు: ₹${moneyLeft.toLocaleString('en-IN')}.`);
    }
    if (typeof reserveKept === 'number' && reserveKept > 0) {
      parts.push(`అత్యవసర నిధి (ఊహాజనిత అంచనా): ₹${reserveKept.toLocaleString('en-IN')}.`);
    }
    return parts.join(' ');
  }

  const parts = [
    `${plan.location} में ${businessLabel} के लिए ड्राफ्ट व्यापार योजना (मानी गई संख्याओं के आधार पर, गारंटी नहीं)।`,
    `कुल परियोजना लागत: ₹${plan.totalProjectCost.toLocaleString('en-IN')}।`,
    `अपनी पूंजी: ₹${plan.promoterMargin.toLocaleString('en-IN')} (${plan.promoterMarginPercent}%)।`,
    `अनुमानित ऋण: ₹${plan.requestedLoanAmount.toLocaleString('en-IN')}।`,
    `ब्याज दर: ${plan.interestRateAnnual.toFixed(1)}% वार्षिक।`,
    `अवधि: ${plan.tenureYears} वर्ष।`,
    `मासिक EMI: ₹${plan.monthlyEmi.toLocaleString('en-IN')}/माह।`,
  ];
  if (typeof moneyLeft === 'number') {
    parts.push(`शुरू करने के बाद बचा पैसा: ₹${moneyLeft.toLocaleString('en-IN')}।`);
  }
  if (typeof reserveKept === 'number' && reserveKept > 0) {
    parts.push(`आपातकालीन आरक्षित राशि (अनुमान): ₹${reserveKept.toLocaleString('en-IN')}।`);
  }
  return parts.join(' ');
}

/**
 * Generates an HTML printable report for Telugu/Hindi using system Unicode fonts.
 * Needed because standard built-in jsPDF Helvetica cannot render Telugu or Devanagari glyphs.
 */
export function buildPrintablePlanHtml(plan: UnifiedBusinessPlan, lang: PdfLanguage): string {
  const L = PDF_LABELS[lang];
  const fontFamily =
    lang === 'te'
      ? `'Noto Sans Telugu', 'Nirmala UI', 'Gautami', 'Kohinoor Telugu', sans-serif`
      : lang === 'hi'
        ? `'Noto Sans Devanagari', 'Nirmala UI', 'Mangal', 'Kohinoor Devanagari', sans-serif`
        : `'Inter', system-ui, -apple-system, sans-serif`;

  const allocRows = plan.capitalAllocations
    .map(
      (item) => `
      <tr>
        <td>${escapeHtml(item.item)}</td>
        <td>${escapeHtml(item.category === 'capex' ? L.capex : item.category === 'working_capital' ? L.workingCapital : L.contingency)}</td>
        <td class="num">₹${item.amount.toLocaleString('en-IN')}</td>
        <td class="num">${item.percentage}%</td>
      </tr>`
    )
    .join('');

  const cashFlowRows = plan.cashFlowForecast
    .map(
      (m) => `
      <tr>
        <td>${escapeHtml(m.monthName.split(' ')[0])}</td>
        <td class="num">₹${m.projectedRevenue.toLocaleString('en-IN')}</td>
        <td class="num">₹${m.projectedExpense.toLocaleString('en-IN')}</td>
        <td class="num">₹${m.netOperatingIncome.toLocaleString('en-IN')}</td>
        <td class="num">${m.debtService > 0 ? `₹${m.debtService.toLocaleString('en-IN')}` : escapeHtml(L.graceZero)}</td>
        <td class="num">₹${m.netCashFlow.toLocaleString('en-IN')}</td>
        <td class="num">₹${m.closingCashBalance.toLocaleString('en-IN')}</td>
      </tr>`
    )
    .join('');

  const multiYearHtml =
    plan.multiYearProjections && plan.multiYearProjections.years.length > 0
      ? `
      <h2>${escapeHtml(L.section8)}</h2>
      <table>
        <thead>
          <tr>
            <th>${escapeHtml(L.year)}</th>
            <th>${escapeHtml(L.grossRevenue)}</th>
            <th>${escapeHtml(L.operatingExp)}</th>
            <th>${escapeHtml(L.noi)}</th>
            <th>${escapeHtml(L.debtServiceEmi)}</th>
            <th>${escapeHtml(L.netCashFlow)}</th>
            <th>${escapeHtml(L.closingLoanBal)}</th>
            <th>DSCR</th>
          </tr>
        </thead>
        <tbody>
          ${plan.multiYearProjections.years
            .map(
              (y) => `
            <tr>
              <td>${escapeHtml(`${L.year} ${y.year}`)}</td>
              <td class="num">₹${y.grossRevenue.toLocaleString('en-IN')}</td>
              <td class="num">₹${y.operatingExpenses.toLocaleString('en-IN')}</td>
              <td class="num">₹${y.netOperatingIncome.toLocaleString('en-IN')}</td>
              <td class="num">₹${y.totalDebtService.toLocaleString('en-IN')}</td>
              <td class="num">₹${y.netCashFlow.toLocaleString('en-IN')}</td>
              <td class="num">₹${y.closingLoanBalance.toLocaleString('en-IN')}</td>
              <td class="num">${y.dscr.toFixed(2)}x</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`
      : '';

  const docsRows = plan.documentChecklist
    .map(
      (d) => `
      <tr>
        <td>${escapeHtml(d.name)}</td>
        <td>${escapeHtml(d.importance.toUpperCase())}</td>
        <td>${escapeHtml(d.description)}</td>
      </tr>`
    )
    .join('');

  const shortfallHtml =
    (plan.marginShortfall ?? 0) > 0
      ? `<div class="notice">
          <strong>${escapeHtml(L.marginShortfallTitle)}:</strong>
          ${escapeHtml(plan.selectedSchemeName)} ${escapeHtml(L.requires)} ₹${plan.promoterMargin.toLocaleString('en-IN')} (${plan.promoterMarginPercent}%),
          ${escapeHtml(L.availableCapital)} ₹${(plan.userAvailableCapital ?? Math.max(0, plan.promoterMargin - (plan.marginShortfall ?? 0))).toLocaleString('en-IN')}.
          ${escapeHtml(L.additionalMargin)}: <strong>₹${(plan.marginShortfall ?? 0).toLocaleString('en-IN')}</strong>.
        </div>`
      : '';

  const displayEnterpriseName = localizePdfBusinessName(plan.enterpriseName, lang);
  const displayCategory = localizePdfBusinessName(plan.category, lang);
  const localizedSummary = buildLocalizedSummaryText(plan, lang);
  const rawSeparateScheme = (plan as any).schemeToCheckSeparately as string | undefined;
  const separateSchemeHtml = rawSeparateScheme
    ? `<div class="notice" style="background:#f8fafc;border-color:#cbd5e1;color:#334155;">${escapeHtml(
        lang === 'te'
          ? `విడిగా తనిఖీ చేయగల పథకం: ${rawSeparateScheme.replace(/^Scheme option to check separately:\s*/i, '').replace(/\s*\(.*\)\.?$/, '')} (అర్హతను బ్యాంక్‌తో విడిగా నిర్ధారించండి; పై గణాంకాలు పోలిక అంచనా ప్రకారమే ఉన్నాయి).`
          : lang === 'hi'
            ? `अलग से जांचने योग्य योजना: ${rawSeparateScheme.replace(/^Scheme option to check separately:\s*/i, '').replace(/\s*\(.*\)\.?$/, '')} (पात्रता बैंक से अलग से जांचें; ऊपर दिए आंकड़े तुलना अनुमान के अनुसार हैं)।`
            : formatSeparateSchemeNote(rawSeparateScheme)
      )}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(displayEnterpriseName)} - Business Plan</title>
  <style>
    body { font-family: ${fontFamily}; color: #1e293b; margin: 20px; line-height: 1.45; font-size: 12px; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; background: #fef3c7; border: 1px solid #f59e0b; padding: 10px 14px; border-radius: 8px; margin-bottom: 16px; }
    .toolbar button { background: #0f4c3a; color: #fff; border: none; border-radius: 6px; padding: 8px 14px; font-weight: 700; cursor: pointer; font-family: inherit; }
    .banner { background: #0f4c3a; color: #fff; padding: 18px 20px; border-radius: 8px; display: flex; justify-content: space-between; gap: 12px; }
    .banner h1 { margin: 4px 0 0; font-size: 20px; }
    .banner .meta { text-align: right; font-size: 11px; opacity: 0.92; }
    .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-top: 14px; }
    h2 { color: #0f4c3a; font-size: 13px; margin: 16px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 8px; }
    .metric { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; }
    .metric .lbl { font-size: 10px; color: #64748b; }
    .metric .val { font-size: 13px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .notice { background: #fef3c7; border: 1px solid #f59e0b; color: #92400e; padding: 10px 12px; border-radius: 6px; margin-top: 10px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11px; }
    th { background: #0f4c3a; color: #fff; text-align: left; padding: 6px 8px; border: 1px solid #0f4c3a; }
    td { padding: 5px 8px; border: 1px solid #e2e8f0; }
    tr:nth-child(even) td { background: #f8fafc; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 30px; padding-top: 14px; }
    .sig-line { border-top: 1px solid #475569; padding-top: 6px; font-size: 11px; color: #475569; }
    .est { font-size: 10px; color: #92400e; background: #fffbeb; border: 1px dashed #f59e0b; padding: 6px 10px; border-radius: 6px; margin-top: 10px; }
    @media print { .toolbar { display: none; } body { margin: 8mm; } }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>${escapeHtml(L.printHint)}</span>
    <button onclick="window.print()">${escapeHtml(L.printButton)}</button>
  </div>

  <div class="banner">
    <div>
      <div style="font-size:11px;font-weight:700;opacity:0.9;">${escapeHtml(L.bannerTitle)}</div>
      <h1>${escapeHtml(displayEnterpriseName)}</h1>
    </div>
    <div class="meta">
      <div>${escapeHtml(L.generated)}: ${escapeHtml(plan.generatedDate)}</div>
      <div>${escapeHtml(L.confidential)}</div>
      <div>${escapeHtml(L.scheme)}: ${escapeHtml(plan.selectedSchemeName)}</div>
    </div>
  </div>

  <div class="est">${escapeHtml(L.estimateNote)}</div>

  <div class="card">
    <strong style="color:#0f172a;">${escapeHtml(L.section1)}</strong>
    <div class="grid-3" style="margin-top:8px;">
      <div><strong>${escapeHtml(L.applicantName)}:</strong> ${escapeHtml(plan.entrepreneurName)}</div>
      <div><strong>${escapeHtml(L.districtLocation)}:</strong> ${escapeHtml(plan.location)}</div>
      <div><strong>${escapeHtml(L.enterpriseStage)}:</strong> ${escapeHtml(plan.isNewEnterprise ? L.newGreenfield : L.expansionUnit)}</div>
      <div><strong>${escapeHtml(L.enterpriseType)}:</strong> ${escapeHtml(displayCategory)}</div>
      <div><strong>${escapeHtml(L.socialCategory)}:</strong> ${escapeHtml(`${plan.socialCategory} (${plan.gender})`)}</div>
      <div><strong>${escapeHtml(L.statutoryStatus)}:</strong> ${escapeHtml(plan.hasUdyamRegistration ? L.udyamRegistered : L.udyamPending)}</div>
    </div>
  </div>

  <h2>${escapeHtml(L.section2)}</h2>
  <p style="margin:0;">${escapeHtml(localizedSummary)}</p>
  ${separateSchemeHtml}

  <h2>${escapeHtml(L.section3)}</h2>
  <div class="grid-4">
    <div class="metric"><div class="lbl">${escapeHtml(L.totalProjectCost)}</div><div class="val">₹${plan.totalProjectCost.toLocaleString('en-IN')}</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(`${L.promoterMargin} (${plan.promoterMarginPercent}%)`)}</div><div class="val">₹${plan.promoterMargin.toLocaleString('en-IN')}</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.estimatedLoan)}</div><div class="val">₹${plan.requestedLoanAmount.toLocaleString('en-IN')}</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.interestRate)}</div><div class="val">${plan.interestRateAnnual.toFixed(1)}% p.a.</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.govtSubsidy)}</div><div class="val">${plan.subsidyAmount ? `${plan.subsidyPercent}% (₹${plan.subsidyAmount.toLocaleString('en-IN')})` : escapeHtml(L.directRefinance)}</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.tenureGrace)}</div><div class="val">${plan.tenureYears} ${escapeHtml(L.yearsLabel)} (${plan.moratoriumMonths} ${escapeHtml(L.monthsGrace)})</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.monthlyEmi)}</div><div class="val">₹${plan.monthlyEmi.toLocaleString('en-IN')}</div></div>
    <div class="metric"><div class="lbl">${escapeHtml(L.quarterlyEmi)}</div><div class="val">₹${plan.quarterlyEmi.toLocaleString('en-IN')}</div></div>
  </div>
  ${shortfallHtml}

  <h2>${escapeHtml(L.section4)}</h2>
  <table>
    <thead>
      <tr>
        <th>${escapeHtml(L.assetItem)}</th>
        <th>${escapeHtml(L.category)}</th>
        <th>${escapeHtml(L.amount)}</th>
        <th>${escapeHtml(L.sharePct)}</th>
      </tr>
    </thead>
    <tbody>${allocRows}</tbody>
  </table>

  <h2>${escapeHtml(`${L.section5}: ${plan.dscr.dscrValue.toFixed(2)}x`)}</h2>
  <p style="margin:0;">${escapeHtml(L.benchmark)}: ${escapeHtml(plan.dscr.benchmark)} • ${escapeHtml(L.annualNoiLabel)}: ₹${plan.dscr.annualNetOperatingIncome.toLocaleString('en-IN')} • ${escapeHtml(L.annualDebtLabel)}: ₹${plan.dscr.annualDebtService.toLocaleString('en-IN')}</p>

  <h2>${escapeHtml(L.section6)}</h2>
  <p style="margin:0;">${escapeHtml(`${plan.guaranteeInfo.guaranteeAgency} (${plan.guaranteeInfo.coveragePercent}%)`)}</p>

  <h2>${escapeHtml(L.section7)}</h2>
  <table>
    <thead>
      <tr>
        <th>${escapeHtml(L.month)}</th>
        <th>${escapeHtml(L.grossRevenue)}</th>
        <th>${escapeHtml(L.operatingExp)}</th>
        <th>${escapeHtml(L.noi)}</th>
        <th>${escapeHtml(L.debtServiceEmi)}</th>
        <th>${escapeHtml(L.netSurplus)}</th>
        <th>${escapeHtml(L.cumulativeCash)}</th>
      </tr>
    </thead>
    <tbody>${cashFlowRows}</tbody>
  </table>

  ${multiYearHtml}

  <h2>${escapeHtml(L.section10)}</h2>
  <table>
    <thead>
      <tr>
        <th>${escapeHtml(L.docRequirement)}</th>
        <th>${escapeHtml(L.complianceStatus)}</th>
        <th>${escapeHtml(L.verificationObj)}</th>
      </tr>
    </thead>
    <tbody>${docsRows}</tbody>
  </table>

  <div class="card">
    <strong>${escapeHtml(L.section11)}</strong>
    <p style="margin:6px 0 0;font-size:11px;color:#475569;">${escapeHtml(L.declarationText)}</p>
    <div class="sigs">
      <div class="sig-line">${escapeHtml(L.applicantSignature)}: ${escapeHtml(plan.entrepreneurName)}</div>
      <div class="sig-line">${escapeHtml(L.bankManagerStamp)}</div>
    </div>
  </div>
</body>
</html>`;
}

export function generatePlanPdfDoc(
  plan: UnifiedBusinessPlan,
  languageOrIsTelugu: boolean | PdfLanguage = false
): jsPDF {
  const lang = resolvePdfLanguage(languageOrIsTelugu);
  if (lang !== 'en' && !HAS_BUNDLED_INDIC_PDF_FONT) {
    console.warn(
      `[pdf] Requested "${lang}" PDF via raw jsPDF, but no Unicode ${
        lang === 'te' ? 'Telugu' : 'Devanagari'
      } TTF font is bundled. Falling back to English labels to avoid broken glyph boxes. Use exportPlanToPdf(plan, "${lang}") for browser Print-to-PDF with crisp Unicode script rendering.`
    );
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const s = sanitizePdfLatin;

  // Colors
  const primaryColor: [number, number, number] = [15, 76, 58]; // Deep Forest Emerald
  const slateDark: [number, number, number] = [30, 41, 59];
  const slateMuted: [number, number, number] = [100, 116, 139];
  const cardBg: [number, number, number] = [248, 250, 252];
  const accentBorder: [number, number, number] = [226, 232, 240];

  let currentY = 14;

  // Header Banner (padded, non-overlapping left/right zones + dedicated scheme line)
  const leftZoneWidth = 104;
  const bannerPadX = 6;
  const innerWidth = contentWidth - bannerPadX * 2;

  doc.setFontSize(12.5);
  doc.setFont('helvetica', 'bold');
  const titleLines = doc.splitTextToSize(s(plan.enterpriseName.toUpperCase()), leftZoneWidth);

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  const schemeLines = doc.splitTextToSize(
    s(`Scheme: ${plan.selectedSchemeName}`),
    innerWidth
  );

  const bannerHeight = 16 + titleLines.length * 5.2 + schemeLines.length * 3.8 + 4;
  doc.setFillColor(...primaryColor);
  doc.rect(margin, currentY, contentWidth, bannerHeight, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    s('RURALCRED ADVISOR - CREDIT APPRAISAL MEMORANDUM'),
    margin + bannerPadX,
    currentY + 7
  );

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.text(
    s(`Generated: ${plan.generatedDate}`),
    pageWidth - margin - bannerPadX,
    currentY + 7,
    { align: 'right' }
  );

  doc.setFontSize(12.5);
  doc.setFont('helvetica', 'bold');
  doc.text(titleLines, margin + bannerPadX, currentY + 14.5);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(220, 235, 228);
  doc.text(
    s('Confidential Banking Proposal'),
    pageWidth - margin - bannerPadX,
    currentY + 13.5,
    { align: 'right' }
  );

  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(255, 255, 255);
  const schemeY = currentY + 15.5 + titleLines.length * 5.2;
  doc.text(schemeLines, margin + bannerPadX, schemeY);

  currentY += bannerHeight + 6;

  // Section 1: Entrepreneur & Enterprise Profile Card
  doc.setFillColor(...cardBg);
  doc.setDrawColor(...accentBorder);
  doc.roundedRect(margin, currentY, contentWidth, 28, 2, 2, 'FD');

  doc.setFontSize(9);
  doc.setTextColor(...slateDark);
  doc.setFont('helvetica', 'bold');
  doc.text(s('1. APPLICANT & ENTERPRISE PROFILE'), margin + 4, currentY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  const col1X = margin + 4;
  const col2X = margin + 63;
  const col3X = margin + 121;
  const colW = 55;

  doc.text(doc.splitTextToSize(s(`Applicant Name: ${plan.entrepreneurName}`), colW)[0], col1X, currentY + 13);
  doc.text(doc.splitTextToSize(s(`Enterprise Type: ${plan.category}`), colW)[0], col1X, currentY + 20);

  doc.text(doc.splitTextToSize(s(`District / Location: ${plan.location}`), colW)[0], col2X, currentY + 13);
  doc.text(doc.splitTextToSize(s(`Social Category: ${plan.socialCategory} (${plan.gender})`), colW)[0], col2X, currentY + 20);

  doc.text(doc.splitTextToSize(s(`Stage: ${plan.isNewEnterprise ? 'New Greenfield Unit' : 'Expansion / Modernization'}`), colW)[0], col3X, currentY + 13);
  const udyamStatus = plan.hasUdyamRegistration ? 'Udyam MSME Registered' : 'Udyam Registration Pending';
  doc.text(doc.splitTextToSize(s(`Status: ${udyamStatus}`), colW)[0], col3X, currentY + 20);

  currentY += 34;

  // Section 2: Executive Summary
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...primaryColor);
  doc.text(s('2. PROJECT EXECUTIVE SUMMARY'), margin, currentY);
  currentY += 4.5;

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateDark);

  const splitSummary = doc.splitTextToSize(s(plan.executiveSummary), contentWidth);
  doc.text(splitSummary, margin, currentY);
  currentY += splitSummary.length * 3.8 + 4;

  const rawSeparateScheme = (plan as any).schemeToCheckSeparately as string | undefined;
  if (rawSeparateScheme && rawSeparateScheme.trim()) {
    const schemeNoteText = formatSeparateSchemeNote(rawSeparateScheme);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    const schemeNoteLines = doc.splitTextToSize(schemeNoteText, contentWidth - 6);
    const noteBoxHeight = Math.max(8, schemeNoteLines.length * 3.6 + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, currentY, contentWidth, noteBoxHeight, 1.5, 1.5, 'FD');
    doc.setTextColor(51, 65, 85);
    doc.text(schemeNoteLines, margin + 3, currentY + 4.8);
    currentY += noteBoxHeight + 4;
  }

  // Section 3: Financing Structure & Scheme Terms (Side-by-side metric boxes)
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...primaryColor);
  doc.text(s('3. FINANCING STRUCTURE & REPAYMENT TERMS'), margin, currentY);
  currentY += 4;

  const boxWidth = (pageWidth - margin * 2 - 9) / 4;
  const boxHeight = 16;

  const finMetrics = [
    { label: 'Total Project Cost', val: `Rs. ${plan.totalProjectCost.toLocaleString('en-IN')}` },
    { label: `Promoter Margin (${plan.promoterMarginPercent}%)`, val: `Rs. ${plan.promoterMargin.toLocaleString('en-IN')}` },
    { label: 'Estimated Loan', val: `Rs. ${plan.requestedLoanAmount.toLocaleString('en-IN')}` },
    { label: 'Interest Rate p.a.', val: `${plan.interestRateAnnual.toFixed(1)}% p.a.` },
  ];

  finMetrics.forEach((m, idx) => {
    const x = margin + idx * (boxWidth + 3);
    doc.setFillColor(...cardBg);
    doc.setDrawColor(...accentBorder);
    doc.roundedRect(x, currentY, boxWidth, boxHeight, 1.5, 1.5, 'FD');

    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...slateMuted);
    doc.text(m.label, x + 3, currentY + 5);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...slateDark);
    doc.text(m.val, x + 3, currentY + 12);
  });

  currentY += boxHeight + 4;

  // Secondary Terms Row
  const termMetrics = [
    { label: 'Govt Capital Subsidy', val: plan.subsidyAmount ? `${plan.subsidyPercent}% (Rs. ${plan.subsidyAmount.toLocaleString('en-IN')})` : 'Direct Credit Refinance' },
    { label: 'Tenure & Grace', val: `${plan.tenureYears} Years (${plan.moratoriumMonths}m grace)` },
    { label: 'Monthly EMI', val: `Rs. ${plan.monthlyEmi.toLocaleString('en-IN')}` },
    { label: 'Quarterly EMI', val: `Rs. ${plan.quarterlyEmi.toLocaleString('en-IN')}` },
  ];

  termMetrics.forEach((m, idx) => {
    const x = margin + idx * (boxWidth + 3);
    doc.setFillColor(...cardBg);
    doc.setDrawColor(...accentBorder);
    doc.roundedRect(x, currentY, boxWidth, boxHeight, 1.5, 1.5, 'FD');

    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...slateMuted);
    doc.text(m.label, x + 3, currentY + 5);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryColor);
    doc.text(m.val, x + 3, currentY + 12);
  });

  currentY += boxHeight + 6;

  if ((plan.marginShortfall ?? 0) > 0) {
    const avail = plan.userAvailableCapital ?? Math.max(0, plan.promoterMargin - (plan.marginShortfall ?? 0));
    const shortfall = plan.marginShortfall ?? 0;
    doc.setFillColor(254, 243, 199); // Amber 100
    doc.setDrawColor(245, 158, 11);  // Amber 500
    doc.roundedRect(margin, currentY, pageWidth - margin * 2, 13, 1.5, 1.5, 'FD');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(146, 64, 14);
    doc.text(
      s(`MARGIN SHORTFALL NOTICE: ${plan.selectedSchemeName} requires Rs. ${plan.promoterMargin.toLocaleString('en-IN')} (${plan.promoterMarginPercent}%),`),
      margin + 3,
      currentY + 5
    );
    doc.setFont('helvetica', 'normal');
    doc.text(
      s(`while available capital is Rs. ${avail.toLocaleString('en-IN')}. Additional promoter margin to arrange: Rs. ${shortfall.toLocaleString('en-IN')}.`),
      margin + 3,
      currentY + 10
    );
    currentY += 17;
  }

  // Section 4: Capital Deployment Breakdown Table
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...primaryColor);
  doc.text(s('4. CAPITAL OUTLAY ALLOCATION (CAPEX vs WORKING CAPITAL)'), margin, currentY);
  currentY += 2;

  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    head: [['Asset / Expenditure Allocation Item', 'Category', 'Amount (Rs.)', 'Share (%)']],
    body: plan.capitalAllocations.map((item) => [
      s(item.item),
      item.category === 'capex' ? 'Capital Assets (Capex)' : item.category === 'working_capital' ? 'Working Capital (Opex)' : 'Contingency / Licensing',
      `Rs. ${item.amount.toLocaleString('en-IN')}`,
      `${item.percentage}%`,
    ]),
    headStyles: { fillColor: primaryColor, fontSize: 8, fontStyle: 'bold' },
    bodyStyles: { fontSize: 7.5, textColor: slateDark },
    theme: 'grid',
    styles: { cellPadding: 2 },
  });

  currentY = (doc as any).lastAutoTable.finalY + 6;

  // Section 5: DSCR & Sovereign Guarantee Callout (Side-by-side cards)
  const dscrBoxWidth = (pageWidth - margin * 2 - 4) / 2;

  // DSCR Card
  doc.setFillColor(240, 253, 244); // Light emerald
  doc.setDrawColor(187, 247, 208);
  doc.roundedRect(margin, currentY, dscrBoxWidth, 26, 2, 2, 'FD');

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(22, 101, 52);
  doc.text(`5. DEBT SERVICE COVERAGE (DSCR): ${plan.dscr.dscrValue.toFixed(2)}x`, margin + 4, currentY + 6);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateDark);
  const dscrText = doc.splitTextToSize(
    s(`Benchmark: ${plan.dscr.benchmark}. Projected Annual Net Operating Income is Rs. ${plan.dscr.annualNetOperatingIncome.toLocaleString('en-IN')} against Rs. ${plan.dscr.annualDebtService.toLocaleString('en-IN')} annual debt service. ${plan.dscr.interpretation.slice(0, 140)}...`),
    dscrBoxWidth - 8
  );
  doc.text(dscrText, margin + 4, currentY + 11);

  // Guarantee Card
  const gX = margin + dscrBoxWidth + 4;
  doc.setFillColor(239, 246, 255); // Light blue
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(gX, currentY, dscrBoxWidth, 26, 2, 2, 'FD');

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 64, 175);
  doc.text(s('6. SOVEREIGN COLLATERAL-FREE GUARANTEE'), gX + 4, currentY + 6);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateDark);
  const gText = doc.splitTextToSize(
    s(`Covered under ${plan.guaranteeInfo.guaranteeAgency} (${plan.guaranteeInfo.coveragePercent}% cover). Under RBI Master Directions, lending banks are strictly exempted from requiring personal collateral or third-party guarantee.`),
    dscrBoxWidth - 8
  );
  doc.text(gText, gX + 4, currentY + 11);

  currentY += 32;

  // ---------------- Page 2: Cash Flow Statement & Documents ----------------
  doc.addPage();
  currentY = 16;

  // Page 2 Header
  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...slateMuted);
  doc.text(s(`${plan.enterpriseName.toUpperCase()} * CREDIT APPRAISAL ANNEXURES`), margin, currentY);
  doc.text(`Page 2 of 2`, pageWidth - margin, currentY, { align: 'right' });
  currentY += 6;

  // Section 7: 12-Month Projected Cash Flow Statement
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...primaryColor);
  doc.text('7. 12-MONTH PROJECTED CASH FLOW & DEBT SERVICING STATEMENT', margin, currentY);
  currentY += 2;

  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    head: [['Month', 'Gross Revenue (Rs.)', 'Operating Exp (Rs.)', 'Net Operating Income', 'Debt Service (EMI)', 'Net Surplus', 'Cumulative Cash']],
    body: plan.cashFlowForecast.map((m) => [
      m.monthName.split(' ')[0],
      `Rs. ${m.projectedRevenue.toLocaleString('en-IN')}`,
      `Rs. ${m.projectedExpense.toLocaleString('en-IN')}`,
      `Rs. ${m.netOperatingIncome.toLocaleString('en-IN')}`,
      m.debtService > 0 ? `Rs. ${m.debtService.toLocaleString('en-IN')}` : '0 (Grace)',
      `Rs. ${m.netCashFlow.toLocaleString('en-IN')}`,
      `Rs. ${m.closingCashBalance.toLocaleString('en-IN')}`,
    ]),
    headStyles: { fillColor: primaryColor, fontSize: 7, fontStyle: 'bold' },
    bodyStyles: { fontSize: 6.8, textColor: slateDark },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    theme: 'grid',
    styles: { cellPadding: 1.5 },
  });

  currentY = (doc as any).lastAutoTable.finalY + 6;

  // Section 8: 5-Year Financial Projection Table (if available)
  if (plan.multiYearProjections && plan.multiYearProjections.years.length > 0) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryColor);
    doc.text('8. 5-YEAR STRATEGIC FINANCIAL & DSCR PROJECTIONS', margin, currentY);
    currentY += 2;

    autoTable(doc, {
      startY: currentY,
      margin: { left: margin, right: margin },
      head: [['Year', 'Gross Revenue (Rs.)', 'Operating Exp (Rs.)', 'NOI / EBITDA (Rs.)', 'Debt Service (Rs.)', 'Net Cash Flow (Rs.)', 'Closing Loan Bal', 'DSCR']],
      body: plan.multiYearProjections.years.map((y) => [
        `Year ${y.year}`,
        `Rs. ${y.grossRevenue.toLocaleString('en-IN')}`,
        `Rs. ${y.operatingExpenses.toLocaleString('en-IN')}`,
        `Rs. ${y.netOperatingIncome.toLocaleString('en-IN')}`,
        `Rs. ${y.totalDebtService.toLocaleString('en-IN')}`,
        `Rs. ${y.netCashFlow.toLocaleString('en-IN')}`,
        `Rs. ${y.closingLoanBalance.toLocaleString('en-IN')}`,
        `${y.dscr.toFixed(2)}x`,
      ]),
      headStyles: { fillColor: [15, 76, 58], fontSize: 6.8, fontStyle: 'bold' },
      bodyStyles: { fontSize: 6.5, textColor: slateDark },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      theme: 'grid',
      styles: { cellPadding: 1.4 },
    });

    currentY = (doc as any).lastAutoTable.finalY + 6;
  }

  // Section 9: Business Scenario & Stress Test Analysis
  if (plan.scenarioAnalysis) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...primaryColor);
    doc.text('9. SCENARIO SIMULATION & STRESS TEST ANALYSIS', margin, currentY);
    currentY += 2;

    const sBase = plan.scenarioAnalysis.base;
    const sCons = plan.scenarioAnalysis.conservative;
    const sOpt = plan.scenarioAnalysis.optimistic;

    autoTable(doc, {
      startY: currentY,
      margin: { left: margin, right: margin },
      head: [['Scenario Case', 'Revenue / Opex Delta', 'Monthly Revenue', 'Monthly NOI', 'DSCR', 'Annual Net Cash', 'Risk Level']],
      body: [
        ['Base Case (Expected)', 'Normal (0% / 0%)', `Rs. ${sBase.monthlyRevenue.toLocaleString('en-IN')}`, `Rs. ${sBase.monthlyNetOperatingIncome.toLocaleString('en-IN')}`, `${sBase.dscr.toFixed(2)}x`, `Rs. ${sBase.netAnnualCashFlow.toLocaleString('en-IN')}`, sBase.riskSeverity.toUpperCase()],
        ['Conservative (Stress)', '-20% Rev / +10% Exp', `Rs. ${sCons.monthlyRevenue.toLocaleString('en-IN')}`, `Rs. ${sCons.monthlyNetOperatingIncome.toLocaleString('en-IN')}`, `${sCons.dscr.toFixed(2)}x`, `Rs. ${sCons.netAnnualCashFlow.toLocaleString('en-IN')}`, sCons.riskSeverity.toUpperCase()],
        ['Optimistic (Growth)', '+15% Rev / -5% Exp', `Rs. ${sOpt.monthlyRevenue.toLocaleString('en-IN')}`, `Rs. ${sOpt.monthlyNetOperatingIncome.toLocaleString('en-IN')}`, `${sOpt.dscr.toFixed(2)}x`, `Rs. ${sOpt.netAnnualCashFlow.toLocaleString('en-IN')}`, sOpt.riskSeverity.toUpperCase()],
      ],
      headStyles: { fillColor: slateDark, fontSize: 6.8, fontStyle: 'bold' },
      bodyStyles: { fontSize: 6.5, textColor: slateDark },
      theme: 'grid',
      styles: { cellPadding: 1.4 },
    });

    currentY = (doc as any).lastAutoTable.finalY + 6;
  }

  // Section 10: Supporting Document Checklist Table
  if (currentY + 50 > pageHeight) {
    doc.addPage();
    currentY = 16;
  }

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...primaryColor);
  doc.text('10. MANDATORY BANK APPRAISAL & COMPLIANCE CHECKLIST', margin, currentY);
  currentY += 2;

  autoTable(doc, {
    startY: currentY,
    margin: { left: margin, right: margin },
    head: [['Document / Statutory Requirement', 'Compliance Status', 'Verification Objective']],
    body: plan.documentChecklist.map((d) => [
      s(d.name),
      s(d.importance.toUpperCase()),
      s(d.description),
    ]),
    headStyles: { fillColor: slateDark, fontSize: 7, fontStyle: 'bold' },
    bodyStyles: { fontSize: 6.8, textColor: slateDark },
    theme: 'grid',
    styles: { cellPadding: 1.6 },
  });

  currentY = (doc as any).lastAutoTable.finalY + 8;

  // Section 11: Formal Declaration & Signatures Block
  if (currentY + 36 > pageHeight) {
    doc.addPage();
    currentY = 20;
  }

  doc.setFillColor(...cardBg);
  doc.setDrawColor(...accentBorder);
  doc.roundedRect(margin, currentY, pageWidth - margin * 2, 30, 2, 2, 'FD');

  doc.setFontSize(8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...slateDark);
  doc.text('11. DECLARATION & BANK APPRAISAL ENDORSEMENT', margin + 4, currentY + 5);

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...slateMuted);
  doc.text(
    'I hereby declare that all particulars furnished in this project proposal are true and accurate to the best of my knowledge.',
    margin + 4,
    currentY + 10
  );

  const sigCol1 = margin + 10;
  const sigCol2 = margin + 110;

  doc.line(sigCol1, currentY + 22, sigCol1 + 60, currentY + 22);
  doc.text(s(`Applicant Signature: ${plan.entrepreneurName}`), sigCol1, currentY + 26);

  doc.line(sigCol2, currentY + 22, sigCol2 + 60, currentY + 22);
  doc.text('Branch Credit Manager Appraisal & Stamp', sigCol2, currentY + 26);

  return doc;
}

export function exportPlanToPdf(
  plan: UnifiedBusinessPlan,
  languageOrIsTelugu: boolean | PdfLanguage = false
): jsPDF {
  const lang = resolvePdfLanguage(languageOrIsTelugu);

  if (lang !== 'en' && !HAS_BUNDLED_INDIC_PDF_FONT && typeof window !== 'undefined') {
    const html = buildPrintablePlanHtml(plan, lang);
    const printWin = window.open('', '_blank', 'width=960,height=780');
    if (printWin) {
      printWin.document.open();
      printWin.document.write(html);
      printWin.document.close();
      printWin.focus();
      setTimeout(() => {
        try {
          printWin.print();
        } catch {
          // User can click the Print / Save as PDF button inside the window.
        }
      }, 300);
      // Return a Latin-safe jsPDF instance for callers expecting a jsPDF object without downloading broken boxes.
      return generatePlanPdfDoc(plan, 'en');
    }
    console.warn(
      `[pdf] Popup blocked while opening printable ${lang} report. Falling back to English jsPDF download because no Unicode ${
        lang === 'te' ? 'Telugu' : 'Devanagari'
      } TTF font is bundled.`
    );
  }

  const doc = generatePlanPdfDoc(plan, lang);
  const filenameSafe = plan.enterpriseName.replace(/[^a-zA-Z0-9_-]/g, '_');
  doc.save(`Business_Plan_${filenameSafe}.pdf`);
  return doc;
}
