// Generic Israeli supermarket receipt parser (rule-based) with retailer hints.
// Input: text lines from OCR or PDF text extraction. All output is UNTRUSTED and is
// always shown in an editable review screen before anything is applied.

import { normalizeText } from '../normalize';

export interface ReceiptLine {
  raw: string;
  desc: string;
  qty: number;
  weightGrams: number | null;
  /** final line amount after attached discounts (agorot), negative for returns */
  amountAgorot: number | null;
  discountAgorot: number;
  isReturn: boolean;
  confidence: 'high' | 'low';
}

export interface ParsedReceipt {
  store: string | null;
  date: string | null; // YYYY-MM-DD
  totalAgorot: number | null;
  lines: ReceiptLine[];
  /** discounts that appeared without a clear item (agorot, positive) */
  unattributedDiscount: number;
  warnings: string[];
}

export const RETAILERS: { name: string; patterns: RegExp[] }[] = [
  { name: 'אושר עד', patterns: [/אושר\s*עד/, /osher\s*ad/i, /אושרעד/] },
  { name: 'יוניברס', patterns: [/יוניברס/, /universe/i] },
  { name: 'יוחננוף', patterns: [/יוחננוף/, /yochananof/i, /יוחנונוף/] },
  { name: 'קשת טעמים', patterns: [/קשת\s*טעמים/, /keshet/i] },
];

const SKIP = /(סה.?כ|סך\s*הכל|לתשלום|מע.?מ|עודף|אשראי|ויזה|visa|mastercard|מאסטרקארד|ישראכרט|אמריקן|מזומן|כרטיס|תאריך|קופה|קופאי|קופאית|חשבונית|ח\.?פ|עוסק|טלפון|טל[:.]|שעה|אישור|תשלום|חיוב|סניף|כתובת|מספר\s*עסקה|עסקה|ברקוד|תודה|להתראות|נקודות|מועדון|יתרה|ספרות|\*{3,}|x{4,}|total|cash|change|vat)/i;
const DISCOUNT = /(הנחה|הנחת|מבצע|הטבה|זיכוי|הנ\b|discount)/i;
const AMOUNT_RE = /(-?)\s*(\d{1,4})[.,](\d{2})(?!\d)\s*(-?)/g;

function amounts(line: string): { value: number; negative: boolean; index: number }[] {
  const out: { value: number; negative: boolean; index: number }[] = [];
  for (const m of line.matchAll(AMOUNT_RE)) {
    // skip weights like 1.250 (3 decimals) — regex already requires exactly 2 decimals followed by non-digit
    const v = Number(m[2]) * 100 + Number(m[3]);
    out.push({ value: v, negative: m[1] === '-' || m[4] === '-', index: m.index ?? 0 });
  }
  return out;
}

export function detectStore(text: string): string | null {
  for (const r of RETAILERS) if (r.patterns.some((p) => p.test(text))) return r.name;
  return null;
}

export function detectDate(text: string, now: number = Date.now()): string | null {
  const re = /(?<!\d)(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})(?!\d)/g;
  const nowD = new Date(now);
  for (const m of text.matchAll(re)) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
    const dt = Date.UTC(y, mo - 1, d);
    const diffDays = (dt - Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth(), nowD.getUTCDate())) / 86400000;
    if (diffDays > 2 || diffDays < -730) continue;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

function detectTotal(lines: string[]): number | null {
  const strong = /(לתשלום|סה.?כ\s*לתשלום|total)/i;
  const weak = /(סה.?כ|סך\s*הכל)/;
  let best: number | null = null;
  for (const l of lines) {
    if (strong.test(l)) {
      const a = amounts(l).filter((x) => !x.negative);
      if (a.length) best = Math.max(best ?? 0, ...a.map((x) => x.value));
    }
  }
  if (best !== null) return best;
  for (const l of lines) {
    if (weak.test(l) && !/(הנחה|חסכת|חיסכון|מע.?מ|פריטים)/.test(l)) {
      const a = amounts(l).filter((x) => !x.negative);
      if (a.length) best = Math.max(best ?? 0, ...a.map((x) => x.value));
    }
  }
  return best;
}

function cleanDesc(line: string): string {
  return line
    .replace(/(\d+)\s*[xX*×]\s*\d{1,4}[.,]\d{2}/g, ' ')
    .replace(/-?\d{1,4}[.,]\d{2}(?!\d)-?/g, ' ')
    .replace(/\d+[.,]\d{3}\s*(ק"?ג|קג|kg)?/gi, ' ')
    .replace(/\b\d{6,14}\b/g, ' ') // barcodes
    .replace(/[|*#_=~^<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fix Hebrew text extracted in visual (reversed) order, as some PDFs store it. */
export function fixVisualHebrew(line: string): string {
  const words = line.split(/\s+/).filter((w) => /[א-ת]/.test(w));
  if (words.length === 0) return line;
  const startsFinal = words.filter((w) => /^[ךםןףץ]/.test(w)).length;
  const endsNonFinal = words.filter((w) => /[כמנפצ]$/.test(w) && w.length > 1).length;
  if (startsFinal === 0 || startsFinal + endsNonFinal < Math.max(1, words.length * 0.2)) return line;
  // reverse character order of the whole line, then re-reverse digit runs so numbers read correctly
  const rev = [...line].reverse().join('');
  return rev.replace(/[\d.,:/\-]+/g, (s) => [...s].reverse().join(''));
}

export function parseReceiptText(text: string, now: number = Date.now()): ParsedReceipt {
  const rawLines = text
    .split(/\n+/)
    .map((l) => fixVisualHebrew(l.replace(/\s+/g, ' ').trim()))
    .filter((l) => l.length > 1);
  const all = rawLines.join('\n');
  const warnings: string[] = [];
  const store = detectStore(all);
  const date = detectDate(all, now);
  const totalAgorot = detectTotal(rawLines);
  const lines: ReceiptLine[] = [];
  let unattributedDiscount = 0;
  let totalSeen = false;

  for (const l of rawLines) {
    if (/(לתשלום|סה.?כ\s*לתשלום)/.test(l)) totalSeen = true;
    if (totalSeen) continue; // everything after the total is payment/footer
    const amts = amounts(l);
    const hasHebrew = (l.match(/[א-ת]/g) ?? []).length >= 2;
    if (DISCOUNT.test(l) && amts.length) {
      const v = amts[amts.length - 1].value;
      const prev = lines[lines.length - 1];
      if (prev && prev.amountAgorot !== null && prev.amountAgorot > v) {
        prev.discountAgorot += v;
        prev.amountAgorot -= v;
      } else unattributedDiscount += v;
      continue;
    }
    if (SKIP.test(l) || !hasHebrew || amts.length === 0) continue;
    // quantity patterns
    let qty = 1;
    let weightGrams: number | null = null;
    const mult = l.match(/(\d{1,3})\s*[xX*×]\s*(\d{1,4})[.,](\d{2})/) ?? l.match(/(\d{1,4})[.,](\d{2})\s*[xX*×]\s*(\d{1,3})(?![.,\d])/);
    if (mult) {
      const a = Number(mult[1]);
      qty = mult[0].match(/^\d{1,3}\s*[xX*×]/) ? a : Number(mult[3]);
      if (!(qty >= 1 && qty <= 99)) qty = 1;
    }
    const w = l.match(/(\d{1,2})[.,](\d{3})\s*(ק"?ג|קג|kg)?/i);
    if (w) {
      weightGrams = Number(w[1]) * 1000 + Number(w[2]);
      if (weightGrams <= 0 || weightGrams > 30000) weightGrams = null;
    }
    const kamut = l.match(/כמות[:\s]*(\d{1,3})/);
    if (kamut) qty = Number(kamut[1]);
    const last = amts[amts.length - 1];
    const isReturn = last.negative || /(החזרה|ביטול)/.test(l);
    const desc = cleanDesc(l);
    if (normalizeText(desc).length < 2) continue;
    lines.push({
      raw: l,
      desc,
      qty: isReturn ? -Math.abs(qty) : qty,
      weightGrams,
      amountAgorot: isReturn ? -last.value : last.value,
      discountAgorot: 0,
      isReturn,
      confidence: amts.length >= 1 && desc.length >= 3 ? 'high' : 'low',
    });
  }

  if (!store) warnings.push('לא זוהתה רשת השיווק');
  if (!date) warnings.push('לא זוהה תאריך הקנייה');
  if (totalAgorot === null) warnings.push('לא זוהה סכום לתשלום');
  if (lines.length === 0) warnings.push('לא זוהו שורות מוצרים');
  if (totalAgorot !== null && lines.length) {
    const sum = lines.reduce((s, x) => s + (x.amountAgorot ?? 0), 0) - unattributedDiscount;
    if (Math.abs(sum - totalAgorot) > 100) warnings.push('סכום השורות שזוהו אינו תואם את הסכום לתשלום — ייתכן שחלק מהשורות לא זוהו נכון');
  }
  return { store, date, totalAgorot, lines, unattributedDiscount, warnings };
}

export async function sha256(s: string | ArrayBuffer): Promise<string> {
  const data = typeof s === 'string' ? new TextEncoder().encode(s) : new Uint8Array(s);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

/** Fingerprint from normalized receipt metadata, so re-uploading the same receipt (even a new photo) is detected. */
export async function receiptFingerprint(r: Pick<ParsedReceipt, 'store' | 'date' | 'totalAgorot'>, fallbackFileHash: string): Promise<string> {
  if (r.date && r.totalAgorot !== null) {
    return 'm_' + (await sha256(`${r.store ?? ''}|${r.date}|${r.totalAgorot}`));
  }
  return 'f_' + fallbackFileHash;
}

export function mappingKey(desc: string): string {
  return 'm_' + normalizeText(desc).replace(/\s+/g, '_').replace(/[/.]/g, '').slice(0, 120);
}
