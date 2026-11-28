import { describe, expect, it } from 'vitest';
import { parseCommands, resolveAction, toProductQty, type ResolvableProduct } from '../../src/lib/nlp/parser';

const P = (id: string, name: string, variant = '', tracking: ResolvableProduct['tracking'] = 'count', unit = 'יחידה'): ResolvableProduct => ({ id, name, variant, aliases: [], tracking, unit });
const products = [
  P('milk1', 'חלב', '1 ליטר', 'count', 'קרטון'),
  P('tunaOil', 'טונה', 'בשמן', 'count', 'קופסה'),
  P('tunaWater', 'טונה', 'במים', 'count', 'קופסה'),
  P('rice', 'אורז', '', 'count', 'שקית'),
  P('pasta', 'פסטה', '', 'count', 'חבילה'),
  P('cheese', 'גבינה לבנה', '', 'count', 'גביע'),
  P('meat', 'בשר טחון', '', 'weight', 'ק"ג'),
  P('yogurt', 'יוגורט', '', 'count', 'גביע'),
  P('eggs', 'ביצים', '', 'status', 'מגש'),
  P('bread', 'לחם', '', 'status', 'יחידה'),
  P('corn', 'קורנפלקס', '', 'count', 'קופסה'),
];
const run = (s: string) => parseCommands(s, products).map((a) => {
  const r = resolveAction(a, products);
  return { intent: a.intent, qty: a.qty, unit: a.unit?.unit ?? null, phrase: a.phrase, product: r.product?.id ?? null, amb: r.ambiguous ? r.candidates.map((c) => c.id) : [] };
});

describe('Hebrew command parser', () => {
  it('נגמר החלב', () => {
    expect(run('נגמר החלב')).toMatchObject([{ intent: 'out', product: 'milk1' }]);
  });
  it('נשארו ארבע קופסאות טונה בשמן', () => {
    expect(run('נשארו ארבע קופסאות טונה בשמן')).toMatchObject([{ intent: 'setQty', qty: 4, unit: 'קופסה', product: 'tunaOil' }]);
  });
  it('multiple items in one clause', () => {
    expect(run('נשארו שתי חבילות אורז ושלוש חבילות פסטה')).toMatchObject([
      { intent: 'setQty', qty: 2, product: 'rice' },
      { intent: 'setQty', qty: 3, product: 'pasta' },
    ]);
  });
  it('shopping list with two items', () => {
    const r = run('תוסיף לרשימת הקניות שלושה קרטוני חלב ושתי גבינות');
    expect(r).toMatchObject([
      { intent: 'shopping', qty: 3, unit: 'קרטון', product: 'milk1' },
      { intent: 'shopping', qty: 2 },
    ]);
    expect(r[1].product === 'cheese' || r[1].amb.includes('cheese')).toBe(true);
  });
  it('half a kilo of ground meat', () => {
    const r = run('השתמשנו בחצי קילו בשר טחון');
    expect(r).toMatchObject([{ intent: 'decrease', qty: 0.5, unit: 'ק"ג', product: 'meat' }]);
    expect(toProductQty(products[6], 0.5, { unit: 'ק"ג', kind: 'kg' }).value).toBe(500);
  });
  it('discard expired yogurt', () => {
    expect(run('זרקתי יוגורט שפג תוקפו')).toMatchObject([{ intent: 'discard', product: 'yogurt' }]);
  });
  it('two statuses joined by אבל', () => {
    expect(run('יש מספיק ביצים אבל הלחם עומד להיגמר')).toMatchObject([
      { intent: 'enough', product: 'eggs' },
      { intent: 'low', product: 'bread' },
    ]);
  });
  it('purchase', () => {
    expect(run('קנינו שתי חבילות קורנפלקס')).toMatchObject([{ intent: 'increase', qty: 2, product: 'corn' }]);
  });
  it('ambiguous tuna (test 14)', () => {
    const r = run('נגמרה הטונה');
    expect(r).toHaveLength(1);
    expect(r[0].product).toBeNull();
    expect(r[0].amb.sort()).toEqual(['tunaOil', 'tunaWater']);
  });
  it('three operations (test 15)', () => {
    expect(run('נגמר החלב, יש מספיק ביצים והשתמשנו בחצי קילו בשר טחון')).toMatchObject([
      { intent: 'out', product: 'milk1' },
      { intent: 'enough', product: 'eggs' },
      { intent: 'decrease', qty: 0.5, product: 'meat' },
    ]);
  });
  it('digits and kilo-and-a-half', () => {
    expect(run('נשארו 3 קופסאות טונה במים')).toMatchObject([{ qty: 3, product: 'tunaWater' }]);
    expect(run('השתמשנו בקילו וחצי בשר טחון')).toMatchObject([{ qty: 1.5, product: 'meat' }]);
  });
});
