// Analytics derived exclusively from recorded household data.

import { dayNumberToISO, isoToDayNumber, jerusalemParts, monthKey, pad, todayNumber, weekStart } from './dates';
import { effectiveStatus, formatQty } from './inventory';
import type { Product, ShoppingSession, WasteEvent } from './types';

export interface MonthStats {
  month: string;
  spendAgorot: number;
  sessionsWithoutTotal: number;
  trips: number;
  major: number;
  supplementary: number;
  disposals: number;
  wasteKnownAgorot: number;
  wasteUnknownCount: number;
  partial: boolean;
}

export function monthStats(month: string, sessions: ShoppingSession[], waste: WasteEvent[], now: number = Date.now()): MonthStats {
  const ss = sessions.filter((s) => s.date.startsWith(month));
  const ww = waste.filter((w) => w.date.startsWith(month));
  return {
    month,
    spendAgorot: ss.reduce((s, x) => s + (x.totalAgorot ?? 0), 0),
    sessionsWithoutTotal: ss.filter((x) => x.totalAgorot === null).length,
    trips: ss.length,
    major: ss.filter((x) => x.kind === 'major').length,
    supplementary: ss.filter((x) => x.kind === 'supplementary').length,
    disposals: ww.length,
    wasteKnownAgorot: ww.reduce((s, x) => s + (x.costAgorot ?? 0), 0),
    wasteUnknownCount: ww.filter((x) => x.costAgorot === null).length,
    partial: month === monthKey(now),
  };
}

export function lastMonths(n: number, now: number = Date.now()): string[] {
  const p = jerusalemParts(now);
  const out: string[] = [];
  let y = p.y;
  let m = p.m;
  for (let i = 0; i < n; i++) {
    out.unshift(`${y}-${pad(m)}`);
    m--;
    if (m === 0) {
      m = 12;
      y--;
    }
  }
  return out;
}

export interface CategorySpend {
  byCategory: Record<string, number>;
  /** recorded spending with no category breakdown ("הוצאה ללא פירוט קטגוריות") */
  unspecified: number;
  unattributedDiscount: number;
  total: number;
}

/**
 * Category expenditure only from confirmed receipt line amounts. Sessions recorded with a
 * total but no line prices contribute to "unspecified" — never to invented categories.
 */
export function categorySpend(sessions: ShoppingSession[]): CategorySpend {
  const byCategory: Record<string, number> = {};
  let unspecified = 0;
  let unattributedDiscount = 0;
  let total = 0;
  for (const s of sessions) {
    const cat = Object.values(s.categorySpend ?? {}).reduce((a, b) => a + b, 0);
    for (const [k, v] of Object.entries(s.categorySpend ?? {})) byCategory[k] = (byCategory[k] ?? 0) + v;
    unattributedDiscount += s.unattributedDiscount ?? 0;
    if (s.totalAgorot !== null) {
      total += s.totalAgorot;
      unspecified += Math.max(0, s.totalAgorot - cat + (s.unattributedDiscount ?? 0));
    }
  }
  return { byCategory, unspecified, unattributedDiscount, total };
}

export function weeklySpend(sessions: ShoppingSession[], weeks: number, now: number = Date.now()): { weekStart: string; spendAgorot: number; trips: number }[] {
  const ws = weekStart(todayNumber(now));
  const out = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = ws - i * 7;
    const ss = sessions.filter((s) => {
      const d = isoToDayNumber(s.date);
      return d >= start && d < start + 7;
    });
    out.push({ weekStart: dayNumberToISO(start), spendAgorot: ss.reduce((a, s) => a + (s.totalAgorot ?? 0), 0), trips: ss.length });
  }
  return out;
}

export interface WasteSummary {
  events: number;
  byProduct: { name: string; count: number; qtyText: string }[];
  knownCostAgorot: number;
  knownCount: number;
  unknownCount: number;
}

export function wasteSummary(waste: WasteEvent[]): WasteSummary {
  const map = new Map<string, { name: string; count: number; qty: number; tracking: WasteEvent['tracking']; unit: string; hasQty: boolean }>();
  for (const w of waste) {
    const k = `${w.productId}`;
    const e = map.get(k) ?? { name: w.name, count: 0, qty: 0, tracking: w.tracking, unit: w.unit, hasQty: false };
    e.count++;
    if (w.qty !== null) {
      e.qty += w.qty;
      e.hasQty = true;
    }
    map.set(k, e);
  }
  const byProduct = [...map.values()]
    .sort((a, b) => b.count - a.count)
    .map((e) => ({ name: e.name, count: e.count, qtyText: e.hasQty ? formatQty({ tracking: e.tracking, unit: e.unit }, e.qty) : '—' }));
  return {
    events: waste.length,
    byProduct,
    knownCostAgorot: waste.reduce((s, w) => s + (w.costAgorot ?? 0), 0),
    knownCount: waste.filter((w) => w.costAgorot !== null).length,
    unknownCount: waste.filter((w) => w.costAgorot === null).length,
  };
}

export function topPurchased(sessions: ShoppingSession[], limit = 8): { name: string; count: number }[] {
  const m = new Map<string, { name: string; count: number }>();
  for (const s of sessions) for (const i of s.items) {
    const e = m.get(i.productId) ?? { name: i.name, count: 0 };
    e.count++;
    m.set(i.productId, e);
  }
  return [...m.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

// ---- Smart verification suggestions (simple, explainable heuristics) ----

export interface VerifySuggestion {
  product: Product;
  text: string;
  basis: string;
}

const DAY = 86400000;

export function verificationSuggestions(products: Product[], now: number = Date.now()): VerifySuggestion[] {
  const out: VerifySuggestion[] = [];
  for (const p of products) {
    if (p.archived) continue;
    const st = effectiveStatus(p);
    if (st !== 'enough') continue;
    const log = [...p.purchaseLog].sort((a, b) => a - b);
    const lastVerified = p.lastVerifiedAt ?? 0;
    if (log.length >= 3) {
      const intervals = log.slice(1).map((t, i) => t - log[i]);
      const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const last = log[log.length - 1];
      const since = now - last;
      if (mean > DAY && since > mean * 1.3 && now - lastVerified > 3 * DAY) {
        out.push({
          product: p,
          text: `ייתכן ש${p.name}${p.variant ? ' ' + p.variant : ''} עומד להיגמר. כדאי לבדוק.`,
          basis: `בדרך כלל נקנה כל ${Math.round(mean / DAY)} ימים בערך (על סמך ${log.length} קניות); הקנייה האחרונה לפני ${Math.round(since / DAY)} ימים. זו הערכה בלבד.`,
        });
        continue;
      }
    }
    const activity = p.recent.filter((t) => now - t < 60 * DAY).length + p.purchaseCount;
    if (activity >= 4 && now - lastVerified > 21 * DAY) {
      out.push({
        product: p,
        text: `${p.name}${p.variant ? ' ' + p.variant : ''} לא נבדק מזה ${Math.round((now - lastVerified) / DAY)} ימים. כדאי לוודא שהמלאי נכון.`,
        basis: 'מוצר בשימוש תדיר שלא אומת לאחרונה.',
      });
    }
  }
  return out.slice(0, 5);
}

/** Frequency score used for "frequent products" and prioritisation. */
export function frequencyScore(p: Product, now: number = Date.now()): number {
  return p.recent.filter((t) => now - t < 45 * DAY).length + 2 * p.purchaseLog.filter((t) => now - t < 90 * DAY).length;
}
