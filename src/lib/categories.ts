import type { Category, Tracking } from './types';

// Default categories, ordered in a practical supermarket walking sequence.
export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'produce', name: 'פירות וירקות', order: 1, warnDays: 3, expiryDefault: false },
  { id: 'bread', name: 'לחמים ומאפים', order: 2, warnDays: 2, expiryDefault: false },
  { id: 'dairy', name: 'מוצרי חלב', order: 3, warnDays: 3, expiryDefault: true },
  { id: 'meat_fresh', name: 'בשר ועוף טריים', order: 4, warnDays: 1, expiryDefault: true },
  { id: 'frozen', name: 'בשר, עוף ודגים קפואים', order: 5, warnDays: 30, expiryDefault: true },
  { id: 'dry', name: 'מזון יבש', order: 6, warnDays: 30, expiryDefault: true },
  { id: 'canned', name: 'שימורים', order: 7, warnDays: 60, expiryDefault: true },
  { id: 'sauces', name: 'רטבים וממרחים', order: 8, warnDays: 30, expiryDefault: true },
  { id: 'snacks', name: 'חטיפים וממתקים', order: 9, warnDays: 14, expiryDefault: false },
  { id: 'cleaning', name: 'מוצרי ניקיון', order: 10, warnDays: 30, expiryDefault: false },
  { id: 'laundry', name: 'מוצרי כביסה', order: 11, warnDays: 30, expiryDefault: false },
  { id: 'hygiene', name: 'היגיינה אישית', order: 12, warnDays: 30, expiryDefault: false },
  { id: 'paper', name: 'מוצרי נייר ומתכלים', order: 13, warnDays: 30, expiryDefault: false },
  { id: 'other', name: 'אחר', order: 14, warnDays: 7, expiryDefault: false },
];

export const COUNT_UNITS = ['יחידה', 'חבילה', 'קרטון', 'קופסה', 'בקבוק', 'שקית', 'גביע', 'מגש', 'אריזה', 'גליל', 'שפופרת', 'צנצנת'];
export const SHOP_UNITS = [...COUNT_UNITS, 'ק"ג', 'גרם', 'ליטר'];

const PLURAL: Record<string, string> = {
  'יחידה': 'יחידות', 'חבילה': 'חבילות', 'קרטון': 'קרטונים', 'קופסה': 'קופסאות', 'בקבוק': 'בקבוקים', 'שקית': 'שקיות',
  'גביע': 'גביעים', 'מגש': 'מגשים', 'אריזה': 'אריזות', 'גליל': 'גלילים', 'שפופרת': 'שפופרות', 'צנצנת': 'צנצנות', 'ליטר': 'ליטר', 'גרם': 'גרם',
};

/** Hebrew unit label agreeing with the number ("1 חבילה", "4 חבילות"). */
export function unitFor(n: number | null | undefined, unit: string): string {
  if (n === 1) return unit;
  return PLURAL[unit] ?? unit;
}

export function qtyText(n: number | null | undefined, unit: string): string {
  return `${n ?? '?'} ${unitFor(n, unit)}`;
}

export function recommendTracking(categoryId: string): Tracking {
  if (categoryId === 'meat_fresh' || categoryId === 'frozen') return 'weight';
  if (categoryId === 'produce' || categoryId === 'bread' || categoryId === 'paper') return 'status';
  return 'count';
}

export interface Suggestion {
  name: string;
  variant?: string;
  category: string;
  tracking: Tracking;
  unit: string;
}

/** Onboarding suggestions. These are NOT inventory: records are created only when users confirm. */
export const SUGGESTIONS: Suggestion[] = [
  { name: 'עגבניות', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'מלפפונים', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'בצל', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'תפוחי אדמה', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'בננות', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'תפוחים', category: 'produce', tracking: 'status', unit: 'יחידה' },
  { name: 'לחם', category: 'bread', tracking: 'status', unit: 'יחידה' },
  { name: 'פיתות', category: 'bread', tracking: 'status', unit: 'חבילה' },
  { name: 'חלב', variant: '1 ליטר', category: 'dairy', tracking: 'count', unit: 'קרטון' },
  { name: 'חלב', variant: '2 ליטר', category: 'dairy', tracking: 'count', unit: 'קרטון' },
  { name: 'ביצים', category: 'dairy', tracking: 'status', unit: 'מגש' },
  { name: 'גבינה לבנה', category: 'dairy', tracking: 'count', unit: 'גביע' },
  { name: "קוטג'", category: 'dairy', tracking: 'count', unit: 'גביע' },
  { name: 'יוגורט', category: 'dairy', tracking: 'count', unit: 'גביע' },
  { name: 'גבינה צהובה', category: 'dairy', tracking: 'count', unit: 'חבילה' },
  { name: 'חמאה', category: 'dairy', tracking: 'count', unit: 'חבילה' },
  { name: 'חזה עוף', category: 'meat_fresh', tracking: 'weight', unit: 'ק"ג' },
  { name: 'בשר טחון', category: 'meat_fresh', tracking: 'weight', unit: 'ק"ג' },
  { name: 'עוף קפוא', category: 'frozen', tracking: 'weight', unit: 'ק"ג' },
  { name: 'דג קפוא', category: 'frozen', tracking: 'weight', unit: 'ק"ג' },
  { name: 'שניצלים מוכנים', category: 'frozen', tracking: 'count', unit: 'שקית' },
  { name: 'אורז', category: 'dry', tracking: 'count', unit: 'שקית' },
  { name: 'פסטה', category: 'dry', tracking: 'count', unit: 'חבילה' },
  { name: 'קמח', category: 'dry', tracking: 'count', unit: 'שקית' },
  { name: 'סוכר', category: 'dry', tracking: 'count', unit: 'שקית' },
  { name: 'קורנפלקס', category: 'dry', tracking: 'count', unit: 'קופסה' },
  { name: 'טונה', variant: 'בשמן', category: 'canned', tracking: 'count', unit: 'קופסה' },
  { name: 'טונה', variant: 'במים', category: 'canned', tracking: 'count', unit: 'קופסה' },
  { name: 'תירס', category: 'canned', tracking: 'count', unit: 'קופסה' },
  { name: 'רסק עגבניות', category: 'canned', tracking: 'count', unit: 'קופסה' },
  { name: 'קטשופ', category: 'sauces', tracking: 'count', unit: 'בקבוק' },
  { name: 'טחינה', category: 'sauces', tracking: 'count', unit: 'צנצנת' },
  { name: 'שמן', category: 'sauces', tracking: 'count', unit: 'בקבוק' },
  { name: 'במבה', category: 'snacks', tracking: 'count', unit: 'שקית' },
  { name: 'נוזל כלים', category: 'cleaning', tracking: 'count', unit: 'בקבוק' },
  { name: 'אקונומיקה', category: 'cleaning', tracking: 'count', unit: 'בקבוק' },
  { name: 'נוזל כביסה', category: 'laundry', tracking: 'count', unit: 'בקבוק' },
  { name: 'מרכך כביסה', category: 'laundry', tracking: 'count', unit: 'בקבוק' },
  { name: 'שמפו', category: 'hygiene', tracking: 'count', unit: 'בקבוק' },
  { name: 'משחת שיניים', category: 'hygiene', tracking: 'count', unit: 'שפופרת' },
  { name: 'סבון', category: 'hygiene', tracking: 'count', unit: 'יחידה' },
  { name: 'נייר טואלט', category: 'paper', tracking: 'status', unit: 'חבילה' },
  { name: 'מגבות נייר', category: 'paper', tracking: 'status', unit: 'חבילה' },
  { name: 'שקיות אשפה', variant: 'קטנות', category: 'paper', tracking: 'count', unit: 'גליל' },
  { name: 'שקיות אשפה', variant: 'גדולות', category: 'paper', tracking: 'count', unit: 'גליל' },
];

export function categoryName(cats: Category[], id: string): string {
  return cats.find((c) => c.id === id)?.name ?? 'אחר';
}

export function sortedCategories(cats: Category[]): Category[] {
  return [...cats].sort((a, b) => a.order - b.order);
}
