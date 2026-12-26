export type SpokenLanguage = 'en' | 'te' | 'hi';

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTHS_TE = [
  'జనవరి',
  'ఫిబ్రవరి',
  'మార్చి',
  'ఏప్రిల్',
  'మే',
  'జూన్',
  'జూలై',
  'ఆగస్టు',
  'సెప్టెంబర్',
  'అక్టోబర్',
  'నవంబర్',
  'డిసెంబర్',
] as const;

const MONTHS_HI = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
] as const;

function normalizeSpokenLang(language?: string): SpokenLanguage {
  if (language === 'te' || language === 'hi' || language === 'en') {
    return language;
  }
  return 'en';
}

/**
 * Formats a rupee amount into natural Indian-system spoken phrasing
 * while keeping every digit exact for TTS clarity.
 *
 * Examples:
 * - 140000 -> EN "1 lakh 40 thousand rupees" / TE "1 లక్ష 40 వేల రూపాయలు" / HI "1 लाख 40 हज़ार रुपये"
 * - 27500  -> EN "27 thousand 5 hundred rupees" / TE "27 వేల 5 వందల రూపాయలు" / HI "27 हज़ार 5 सौ रुपये"
 * - 581    -> EN "581 rupees" / TE "581 రూపాయలు" / HI "581 रुपये"
 * - 0      -> EN "zero rupees" / TE "సున్నా రూపాయలు" / HI "शून्य रुपये"
 */
export function formatSpokenAmount(
  amount: number,
  language: SpokenLanguage = 'en'
): string {
  const lang = normalizeSpokenLang(language);

  if (!Number.isFinite(amount)) {
    return lang === 'te'
      ? 'సున్నా రూపాయలు'
      : lang === 'hi'
        ? 'शून्य रुपये'
        : 'zero rupees';
  }

  const rounded = Math.round(amount);
  if (rounded === 0) {
    return lang === 'te'
      ? 'సున్నా రూపాయలు'
      : lang === 'hi'
        ? 'शून्य रुपये'
        : 'zero rupees';
  }

  const isNegative = rounded < 0;
  let remaining = Math.abs(rounded);

  const crores = Math.floor(remaining / 10000000);
  remaining %= 10000000;

  const lakhs = Math.floor(remaining / 100000);
  remaining %= 100000;

  const thousands = Math.floor(remaining / 1000);
  remaining %= 1000;

  const parts: string[] = [];

  if (lang === 'te') {
    if (crores > 0) parts.push(`${crores} ${crores === 1 ? 'కోటి' : 'కోట్ల'}`);
    if (lakhs > 0) parts.push(`${lakhs} ${lakhs === 1 ? 'లక్ష' : 'లక్షల'}`);
    if (thousands > 0) parts.push(`${thousands} ${thousands === 1 ? 'వెయ్యి' : 'వేల'}`);
    if (remaining > 0) {
      if (remaining % 100 === 0) {
        const hundreds = remaining / 100;
        parts.push(`${hundreds} ${hundreds === 1 ? 'వంద' : 'వందల'}`);
      } else {
        parts.push(`${remaining}`);
      }
    }
    const prefix = isNegative ? 'మైనస్ ' : '';
    return `${prefix}${parts.join(' ')} రూపాయలు`;
  }

  if (lang === 'hi') {
    if (crores > 0) parts.push(`${crores} करोड़`);
    if (lakhs > 0) parts.push(`${lakhs} लाख`);
    if (thousands > 0) parts.push(`${thousands} हज़ार`);
    if (remaining > 0) {
      if (remaining % 100 === 0) {
        parts.push(`${remaining / 100} सौ`);
      } else {
        parts.push(`${remaining}`);
      }
    }
    const prefix = isNegative ? 'माइनस ' : '';
    return `${prefix}${parts.join(' ')} रुपये`;
  }

  if (crores > 0) parts.push(`${crores} crore`);
  if (lakhs > 0) parts.push(`${lakhs} lakh`);
  if (thousands > 0) parts.push(`${thousands} thousand`);
  if (remaining > 0) {
    if (remaining % 100 === 0) {
      parts.push(`${remaining / 100} hundred`);
    } else {
      parts.push(`${remaining}`);
    }
  }
  const prefix = isNegative ? 'minus ' : '';
  const unit = Math.abs(rounded) === 1 ? 'rupee' : 'rupees';
  return `${prefix}${parts.join(' ')} ${unit}`;
}

/**
 * Formats a percentage value into natural spoken phrasing while keeping exact precision.
 *
 * Example: 9.75 -> EN "9.75 percent" / TE "9.75 శాతం" / HI "9.75 प्रतिशत"
 */
export function formatSpokenPercent(
  pct: number,
  language: SpokenLanguage = 'en'
): string {
  const lang = normalizeSpokenLang(language);
  const valueStr = Number.isFinite(pct)
    ? Number.isInteger(pct)
      ? `${pct}`
      : `${parseFloat(pct.toFixed(4))}`
    : '0';

  if (lang === 'te') return `${valueStr} శాతం`;
  if (lang === 'hi') return `${valueStr} प्रतिशत`;
  return `${valueStr} percent`;
}

/**
 * Formats an ISO date string (YYYY-MM-DD or full ISO timestamp) with natural month names.
 *
 * Example: "2026-12-26" -> EN "26 December 2026" / TE "26 డిసెంబర్ 2026" / HI "26 दिसंबर 2026"
 */
export function formatSpokenDate(
  isoDate: string,
  language: SpokenLanguage = 'en'
): string {
  const lang = normalizeSpokenLang(language);
  const trimmed = (isoDate || '').trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return trimmed;

  const year = match[1];
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);

  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) {
    return trimmed;
  }

  const monthName =
    lang === 'te'
      ? MONTHS_TE[monthIndex]
      : lang === 'hi'
        ? MONTHS_HI[monthIndex]
        : MONTHS_EN[monthIndex];

  return `${day} ${monthName} ${year}`;
}
