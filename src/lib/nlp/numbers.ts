// Hebrew quantity / unit extraction.

export type UnitKind = 'count' | 'kg' | 'g' | 'l';

export interface UnitInfo {
  unit: string; // canonical Hebrew unit label
  kind: UnitKind;
}

const UNIT_WORDS: [RegExp, UnitInfo][] = [
  [/^(קרטון|קרטונים|קרטוני|קרטונ)$/, { unit: 'קרטון', kind: 'count' }],
  [/^(חבילה|חבילות|חבילת)$/, { unit: 'חבילה', kind: 'count' }],
  [/^(קופסה|קופסא|קופסאות|קופסת|קופסות|קופסאת)$/, { unit: 'קופסה', kind: 'count' }],
  [/^(בקבוק|בקבוקים|בקבוקי)$/, { unit: 'בקבוק', kind: 'count' }],
  [/^(מגש|מגשים|מגשי|תבנית|תבניות)$/, { unit: 'מגש', kind: 'count' }],
  [/^(שקית|שקיות)$/, { unit: 'שקית', kind: 'count' }],
  [/^(גביע|גביעים|גביעי)$/, { unit: 'גביע', kind: 'count' }],
  [/^(יחידה|יחידות|יח)$/, { unit: 'יחידה', kind: 'count' }],
  [/^(אריזה|אריזות|אריזת)$/, { unit: 'אריזה', kind: 'count' }],
  [/^(גליל|גלילים|גלילי)$/, { unit: 'גליל', kind: 'count' }],
  [/^(שפופרת|שפופרות)$/, { unit: 'שפופרת', kind: 'count' }],
  [/^(צנצנת|צנצנות)$/, { unit: 'צנצנת', kind: 'count' }],
  [/^(קילו|קילוגרם|קילוגרמים|קג|קילואים)$/, { unit: 'ק"ג', kind: 'kg' }],
  [/^(גרם|גרמים|גר)$/, { unit: 'גרם', kind: 'g' }],
  [/^(ליטר|ליטרים|ל)$/, { unit: 'ליטר', kind: 'l' }],
];

export function unitOf(word: string): UnitInfo | null {
  for (const [re, info] of UNIT_WORDS) if (re.test(word)) return info;
  return null;
}

const ONES: Record<string, number> = {
  'אחד': 1, 'אחת': 1,
  'שניים': 2, 'שנים': 2, 'שתיים': 2, 'שתים': 2, 'שני': 2, 'שתי': 2, 'זוג': 2,
  'שלושה': 3, 'שלוש': 3, 'שלושת': 3, 'שלש': 3,
  'ארבעה': 4, 'ארבע': 4, 'ארבעת': 4,
  'חמישה': 5, 'חמש': 5, 'חמשת': 5,
  'שישה': 6, 'שש': 6, 'ששת': 6,
  'שבעה': 7, 'שבע': 7, 'שבעת': 7,
  'שמונה': 8, 'שמונת': 8,
  'תשעה': 9, 'תשע': 9, 'תשעת': 9,
  'עשרה': 10, 'עשר': 10, 'עשרת': 10,
  'עשרים': 20, 'שלושים': 30, 'ארבעים': 40, 'חמישים': 50,
};

const FRACTIONS: Record<string, number> = { 'חצי': 0.5, 'רבע': 0.25 };

export function stripPrefix(w: string, prefixes: string): string {
  return w.length > 2 && prefixes.includes(w[0]) ? w.slice(1) : w;
}

function numberWord(w: string): number | null {
  if (/^\d+([.,]\d+)?$/.test(w)) return Number(w.replace(',', '.'));
  if (w in ONES) return ONES[w];
  if (w in FRACTIONS) return FRACTIONS[w];
  return null;
}

export interface QuantityParse {
  qty: number | null;
  unit: UnitInfo | null;
  /** remaining tokens (product phrase) */
  rest: string[];
}

/**
 * Parse a leading quantity + unit from tokens.
 * Supports: digits ("4", "1.5"), number words (masc./fem./construct), "חצי", "רבע",
 * "X וחצי", "קילו וחצי", "חצי קילו", "שלושת רבעי", teens ("שלוש עשרה"), tens + units ("עשרים ושתיים"),
 * and a "ב"/"ו" prefix on the first token ("בחצי קילו").
 */
export function parseQuantity(input: string[]): QuantityParse {
  const t = [...input];
  let i = 0;
  let qty: number | null = null;
  const tok = (k: number) => (k < t.length ? t[k] : '');
  const num = (k: number): number | null => {
    const w = tok(k);
    if (!w) return null;
    const n = numberWord(w);
    if (n !== null) return n;
    const s = stripPrefix(w, 'בו');
    return s !== w ? numberWord(s) : null;
  };

  const first = num(i);
  if (first !== null) {
    qty = first;
    i++;
    // "שלושת רבעי"
    if ((tok(i) === 'רבעי' || tok(i) === 'רבעים') && first <= 4) {
      qty = first * 0.25;
      i++;
    }
    // teens: "שלוש עשרה", "אחד עשר"
    if (first < 10 && (tok(i) === 'עשרה' || tok(i) === 'עשר')) {
      qty = first + 10;
      i++;
    }
    // tens + "ו<unit>": "עשרים ושתיים"
    if (first >= 20 && first % 10 === 0 && tok(i).startsWith('ו')) {
      const n = numberWord(tok(i).slice(1));
      if (n !== null && n < 10 && n >= 1) {
        qty = first + n;
        i++;
      }
    }
  }
  let unit = unitOf(tok(i)) ?? unitOf(stripPrefix(tok(i), 'ב'));
  if (unit) {
    i++;
    if (qty === null) qty = 1; // "קילו בשר" = 1 kg
  }
  // "וחצי" / "ורבע" after number or unit
  if (qty !== null && (tok(i) === 'וחצי' || tok(i) === 'ורבע')) {
    qty += tok(i) === 'וחצי' ? 0.5 : 0.25;
    i++;
  }
  if (!unit && qty !== null) {
    const u = unitOf(tok(i));
    if (u) {
      unit = u;
      i++;
      if (tok(i) === 'וחצי' || tok(i) === 'ורבע') {
        qty += tok(i) === 'וחצי' ? 0.5 : 0.25;
        i++;
      }
    }
  }
  return { qty, unit, rest: t.slice(i) };
}

export function isQuantityStart(word: string): boolean {
  return numberWord(word) !== null || unitOf(word) !== null;
}
