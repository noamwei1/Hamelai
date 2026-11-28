// Rule-based Hebrew command interpreter. It supports a documented practical vocabulary
// (see COMMAND_HELP) rather than arbitrary natural language. Every interpretation is shown
// to the user for confirmation before anything is executed.

import { findProducts, normalizeText, stemWord, type Matchable } from '../normalize';
import { isQuantityStart, parseQuantity, stripPrefix, type UnitInfo } from './numbers';

export type Intent = 'out' | 'low' | 'enough' | 'setQty' | 'increase' | 'decrease' | 'shopping' | 'discard';

export interface ParsedAction {
  intent: Intent;
  qty: number | null;
  unit: UnitInfo | null;
  phrase: string;
  clause: string;
}

interface IntentRule {
  intent: Intent;
  re: RegExp;
}

// Order matters: more specific patterns first.
const RULES: IntentRule[] = [
  { intent: 'shopping', re: /(?:^|\s)ו?(?:תוסיף|תוסיפי|תוסיפו|להוסיף|הוסף|הוסיפי|תכניס|תכניסי|תרשום|תרשמי|לרשום)\s+(?:גם\s+)?(?:ל|אל\s+)?(?:רשימת\s+הקניות|רשימת\s+קניות|הרשימה|רשימה|קניות|הקניות)(?=\s|$)/ },
  { intent: 'shopping', re: /(?:^|\s)ו?(?:ל|אל\s+)?(?:רשימת\s+הקניות|רשימת\s+קניות|הרשימה|הקניות)(?=\s|$)/ },
  { intent: 'shopping', re: /(?:^|\s)ו?(?:צריך|צריכים|צריכה|צריכות)\s+(?:גם\s+)?לקנות(?=\s|$)/ },
  { intent: 'shopping', re: /(?:^|\s)ו?(?:לקנות|תקנה|תקני|תקנו)(?=\s|$)/ },
  { intent: 'discard', re: /(?:^|\s)ו?(?:זרקנו|זרקתי|זרקת|זרקה|זרק|זרקו|נזרק|נזרקה|נזרקו|לזרוק)(?=\s|$)/ },
  { intent: 'low', re: /(?:^|\s)ו?(?:עומד|עומדת|עומדים|עומדות|מתחיל|מתחילה|מתחילים)\s+להיגמר(?=\s|$)/ },
  { intent: 'low', re: /(?:^|\s)ו?כמעט\s+(?:נגמר|נגמרה|נגמרו|אזל|אזלה|אזלו|אין)(?=\s|$)/ },
  { intent: 'low', re: /(?:^|\s)ו?(?:נשאר|נשארה|נשארו)\s+(?:רק\s+)?(?:מעט|קצת)(?=\s|$)/ },
  { intent: 'enough', re: /(?:^|\s)ו?(?:יש|יש\s+לנו|יש\s+בבית)?\s*(?:מספיק|הרבה)(?=\s|$)/ },
  { intent: 'out', re: /(?:^|\s)ו?(?:נגמר|נגמרה|נגמרו|נגמרים|נגמרות|אזל|אזלה|אזלו|גמרנו|גמרתי|סיימנו)(?=\s|$)/ },
  { intent: 'out', re: /(?:^|\s)ו?(?:אין\s+יותר|אין\s+לנו|אין\s+בבית|אין)(?=\s|$)/ },
  { intent: 'decrease', re: /(?:^|\s)ו?(?:השתמשנו|השתמשתי|השתמשו|השתמשה|השתמש|אכלנו|אכלתי|אכלו|צרכנו|צרכתי|שתינו|שתיתי|הורדנו|הורדתי|להוריד|תוריד|תורידי|הוצאנו|הוצאתי|פתחנו|פתחתי|בישלנו|בישלתי|הפשרנו|הפשרתי)(?=\s|$)/ },
  { intent: 'increase', re: /(?:^|\s)ו?(?:קנינו|קניתי|קנתה|קנה|קנו|הבאנו|הבאתי|הביא|הביאה|הוספנו|הוספתי|קיבלנו|קיבלתי)(?=\s|$)/ },
  { intent: 'setQty', re: /(?:^|\s)ו?(?:נשאר|נשארה|נשארו|נשארים|נשארות|עכשיו\s+יש|יש\s+לנו|יש\s+בבית|יש|עדכן|תעדכן|תעדכני|לעדכן)(?=\s|$)/ },
];

const STOP_PHRASES = [
  /שפג(?:ו)?\s+תוקפ(?:ו|ה|ם|ן)?/g,
  /שפג\s+התוקף/g,
  /שהתקלקל(?:ו|ה)?/g,
  /שעבר(?:ו|ה)?\s+(?:לו|לה|להם)?\s*התוקף/g,
  /(?:^|\s)(?:את|של|גם|עוד|כבר|רק|בערך|בבית|לנו|למלאי|מהמקרר|מהמזווה|מהמקפיא|בשבוע|היום|אתמול)(?=\s|$)/g,
];

/** Words that, after a "ו" prefix, start a new clause. */
const CLAUSE_VERBS = /^(השתמשנו|השתמשתי|אכלנו|צרכנו|זרקנו|זרקתי|קנינו|קניתי|נגמר|נגמרה|נגמרו|נשאר|נשארה|נשארו|יש|אין|תוסיף|הוספנו|הבאנו|הורדנו|הלחם|נזרק)$/;

export const COMMAND_HELP: { title: string; examples: string[] }[] = [
  { title: 'סימון מצב', examples: ['נגמר החלב', 'הלחם עומד להיגמר', 'יש מספיק ביצים'] },
  { title: 'עדכון כמות', examples: ['נשארו ארבע קופסאות טונה בשמן', 'יש 2 חבילות אורז'] },
  { title: 'הפחתה / הוספה', examples: ['השתמשנו בחצי קילו בשר טחון', 'קנינו שתי חבילות קורנפלקס'] },
  { title: 'רשימת קניות', examples: ['תוסיף לרשימת הקניות שלושה קרטוני חלב ושתי גבינות'] },
  { title: 'זריקה', examples: ['זרקתי יוגורט שפג תוקפו'] },
];

function splitClauses(text: string): string[] {
  const parts = text.split(/[,.;!?\n]+|\s+(?:אבל|וגם|ואז|ואחר\s+כך)\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const words = part.split(' ');
    let cur: string[] = [];
    for (const w of words) {
      if (cur.length > 0 && w.length > 2 && w.startsWith('ו') && CLAUSE_VERBS.test(w.slice(1)) && hasIntent(cur.join(' '))) {
        out.push(cur.join(' '));
        cur = [w.slice(1)];
      } else cur.push(w);
    }
    if (cur.length) out.push(cur.join(' '));
  }
  return out;
}

function hasIntent(clause: string): boolean {
  return RULES.some((r) => r.re.test(clause));
}

function detectIntent(clause: string): { intent: Intent | null; rest: string } {
  for (const r of RULES) {
    const m = clause.match(r.re);
    if (m) {
      const rest = (clause.slice(0, m.index) + ' ' + clause.slice((m.index ?? 0) + m[0].length)).replace(/\s+/g, ' ').trim();
      return { intent: r.intent, rest };
    }
  }
  return { intent: null, rest: clause };
}

function cleanPhrase(s: string): string {
  let out = ` ${s} `;
  for (const re of STOP_PHRASES) out = out.replace(re, ' ');
  // a "ב" preposition before the product after decrease verbs: "השתמשנו בבשר" -> "בשר" handled in matching
  return out.replace(/\s+/g, ' ').trim();
}

/** Split an item list like "שלושה קרטוני חלב ושתי גבינות" into item phrases. */
function splitItems(rest: string, knownStems: Set<string>): string[] {
  const words = rest.split(' ').filter(Boolean);
  const items: string[][] = [];
  let cur: string[] = [];
  for (const w of words) {
    const bare = w.length > 2 && w.startsWith('ו') ? w.slice(1) : null;
    const startsNew =
      cur.length > 0 &&
      bare !== null &&
      !(bare === 'חצי' || bare === 'רבע') &&
      (isQuantityStart(bare) || knownStems.has(stemWord(bare)) || knownStems.has(stemWord(stripPrefix(bare, 'ה'))));
    if (startsNew) {
      items.push(cur);
      cur = [bare!];
    } else cur.push(w);
  }
  if (cur.length) items.push(cur);
  return items.map((x) => x.join(' '));
}

export function parseCommands(input: string, knownProducts: Matchable[] = []): ParsedAction[] {
  const text = input
    .split(/[,،.;!?\n]+/)
    .map((seg) => normalizeText(seg))
    .filter(Boolean)
    .join(', ');
  const knownStems = new Set<string>();
  for (const p of knownProducts) {
    const first = normalizeText(p.name).split(' ')[0];
    if (first) knownStems.add(stemWord(first));
  }
  const actions: ParsedAction[] = [];
  let lastIntent: Intent | null = null;
  for (const clause of splitClauses(text)) {
    const { intent: found, rest } = detectIntent(clause);
    const intent: Intent | null = found ?? lastIntent;
    if (!intent) continue;
    lastIntent = intent;
    for (const item of splitItems(cleanPhrase(rest), knownStems)) {
      const q = parseQuantity(item.split(' ').filter(Boolean));
      let phraseWords = q.rest;
      // after quantity, "של" or "ב" prefix may remain
      if (phraseWords[0] === 'של') phraseWords = phraseWords.slice(1);
      // trailing unit (e.g. "בשר טחון חצי קילו")
      let qty = q.qty;
      let unit = q.unit;
      if (qty === null && phraseWords.length > 1) {
        // quantity at end: "חלב שלושה" / "בשר חצי קילו"
        for (let k = 1; k < phraseWords.length; k++) {
          const tail = parseQuantity(phraseWords.slice(k));
          if (tail.qty !== null && tail.rest.length === 0) {
            qty = tail.qty;
            unit = tail.unit;
            phraseWords = phraseWords.slice(0, k);
            break;
          }
        }
      }
      const phrase = phraseWords.join(' ').trim();
      if (!phrase) continue;
      actions.push({ intent, qty, unit, phrase, clause });
    }
  }
  return actions;
}

// ---- Resolution against household products ----

export interface ResolvableProduct extends Matchable {
  tracking: 'status' | 'count' | 'weight';
  unit: string;
}

export interface ResolvedAction<P extends ResolvableProduct = ResolvableProduct> {
  parsed: ParsedAction;
  product: P | null;
  candidates: P[];
  ambiguous: boolean;
}

export function resolveAction<P extends ResolvableProduct>(a: ParsedAction, products: P[]): ResolvedAction<P> {
  const tries = [a.phrase];
  const first = a.phrase.split(' ')[0];
  if (first.length > 2 && (first.startsWith('ב') || first.startsWith('ו') || first.startsWith('ה') || first.startsWith('מ'))) {
    tries.push(first.slice(1) + a.phrase.slice(first.length));
  }
  let best: ResolvedAction<P> | null = null;
  for (const t of tries) {
    const r = findProducts(t, products);
    const res: ResolvedAction<P> = { parsed: { ...a, phrase: t }, product: r.best, candidates: r.candidates, ambiguous: r.ambiguous };
    if (r.best) return res;
    if (!best || (r.candidates.length > 0 && best.candidates.length === 0)) best = res;
  }
  return best!;
}

/** Convert a parsed quantity to product units: integer units (count) or grams (weight). */
export function toProductQty(p: ResolvableProduct, qty: number | null, unit: UnitInfo | null): { value: number | null; note: string | null } {
  if (qty === null) return { value: null, note: null };
  if (p.tracking === 'weight') {
    if (!unit || unit.kind === 'kg') return { value: Math.round(qty * 1000), note: unit ? null : 'הכמות פורשה כק"ג' };
    if (unit.kind === 'g') return { value: Math.round(qty), note: null };
    return { value: null, note: 'יחידת המידה אינה תואמת מוצר הנמדד במשקל' };
  }
  if (p.tracking === 'count') {
    if (unit && unit.kind !== 'count') return { value: null, note: 'יחידת המידה אינה תואמת. יש להזין מספר יחידות' };
    if (!Number.isInteger(qty)) return { value: null, note: 'יש להזין מספר שלם של יחידות' };
    return { value: qty, note: null };
  }
  return { value: null, note: null };
}
