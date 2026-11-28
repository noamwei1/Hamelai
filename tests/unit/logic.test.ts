import { describe, expect, it } from 'vitest';
import { dayNumber, expiryState, isReviewPending, reviewPeriodId } from '../../src/lib/dates';
import { monthStats, wasteSummary } from '../../src/lib/insights';
import { extractExpiryCandidates } from '../../src/lib/expiryText';
import { parseReceiptText } from '../../src/lib/receipt/parse';
import { parseShekels } from '../../src/lib/money';
import type { Expiry, ShoppingSession, WasteEvent } from '../../src/lib/types';

const month = (y: number, m: number): Expiry => ({ kind: 'month', y, m, d: null, type: 'best_before' });
const day = (y: number, m: number, d: number): Expiry => ({ kind: 'day', y, m, d, type: 'use_by' });
// Jerusalem noon timestamps (UTC+2 in winter)
const ts = (iso: string) => Date.parse(`${iso}T10:00:00Z`);

describe('expiry (month-only is conservative)', () => {
  it('month date warns from the 1st and passes only after the last day', () => {
    expect(expiryState(month(2026, 12), 3, dayNumber(2026, 11, 27))).toBe('ok');
    expect(expiryState(month(2026, 12), 3, dayNumber(2026, 11, 28))).toBe('soon');
    expect(expiryState(month(2026, 12), 3, dayNumber(2026, 12, 31))).toBe('soon');
    expect(expiryState(month(2026, 12), 3, dayNumber(2027, 1, 1))).toBe('passed');
  });
  it('full date passes the day after', () => {
    expect(expiryState(day(2026, 11, 28), 2, dayNumber(2026, 11, 28))).toBe('soon');
    expect(expiryState(day(2026, 11, 28), 2, dayNumber(2026, 11, 29))).toBe('passed');
  });
  it('no date is none', () => {
    expect(expiryState({ kind: 'none', y: null, m: null, d: null, type: 'unknown' }, 3, dayNumber(2026, 1, 1))).toBe('none');
  });
});

describe('weekly review (Sunday–Saturday week, due from Tuesday)', () => {
  // 2026-11-22 is a Sunday
  it('not pending Sunday/Monday, pending from Tuesday', () => {
    expect(isReviewPending(null, ts('2026-11-23'))).toBe(false);
    expect(isReviewPending(null, ts('2026-11-24'))).toBe(true);
  });
  it('a review done this week clears it; last week does not', () => {
    expect(isReviewPending(ts('2026-11-22'), ts('2026-11-26'))).toBe(false);
    expect(isReviewPending(ts('2026-11-21'), ts('2026-11-26'))).toBe(true);
  });
  it('period id is the week Sunday', () => {
    expect(reviewPeriodId(dayNumber(2026, 11, 26))).toBe('w-2026-11-22');
  });
});

describe('insights use only real data (Test 20)', () => {
  const s = (date: string, total: number | null, kind: 'major' | 'supplementary' = 'major'): ShoppingSession => ({ id: date, date, at: ts(date), store: 'x', kind, totalAgorot: total, items: [], categorySpend: {}, unattributedDiscount: 0, receiptFingerprints: [], completedBy: 'u', completedByName: 'u' });
  const w = (date: string, cost: number | null): WasteEvent => ({ id: date + cost, productId: 'p1', name: 'חלב', category: 'dairy', qty: 1, tracking: 'count', unit: 'יחידה', at: ts(date), date, costAgorot: cost, by: 'u' });
  it('missing totals and unknown waste cost are counted, not treated as zero', () => {
    const m = monthStats('2026-11', [s('2026-11-02', 45000), s('2026-11-10', null, 'supplementary'), s('2026-10-30', 9999)], [w('2026-11-05', 700), w('2026-11-06', null)], ts('2026-11-28'));
    expect(m.spendAgorot).toBe(45000);
    expect(m.sessionsWithoutTotal).toBe(1);
    expect(m.trips).toBe(2);
    expect(m.wasteKnownAgorot).toBe(700);
    expect(m.wasteUnknownCount).toBe(1);
    expect(m.partial).toBe(true);
  });
  it('waste summary groups by product and keeps unknown cost separate', () => {
    const r = wasteSummary([w('2026-11-05', 700), w('2026-11-06', null)]);
    expect(r.byProduct[0].count).toBe(2);
    expect(r.knownCount).toBe(1);
    expect(r.unknownCount).toBe(1);
  });
});

describe('expiry text from packaging OCR', () => {
  it('finds full and month-only dates', () => {
    const c = extractExpiryCandidates('בתוקף עד 12/03/27', 2026).map((x) => x.expiry);
    expect(c.some((e) => e.kind === 'day' && e.y === 2027 && e.m === 3 && e.d === 12)).toBe(true);
    const m = extractExpiryCandidates('EXP 05/2027', 2026).map((x) => x.expiry);
    expect(m.some((e) => e.kind === 'month' && e.y === 2027 && e.m === 5)).toBe(true);
  });
});

describe('receipt text parser', () => {
  it('extracts store, date, total, weighted line and attached discount', () => {
    const r = parseReceiptText('אושר עד\n24/11/2026\nלחם אחיד 8.50\nעגבניות 1.250 ק"ג 9.99\nהנחה -2.00\nסה"כ לתשלום 16.49', ts('2026-11-28'));
    expect(r.store).toBe('אושר עד');
    expect(r.date).toBe('2026-11-24');
    expect(r.totalAgorot).toBe(1649);
    expect(r.lines.find((l) => l.desc.includes('עגבניות'))?.weightGrams).toBe(1250);
    expect(r.lines.find((l) => l.desc.includes('עגבניות'))?.amountAgorot).toBe(799);
  });
  it('shekel parsing', () => {
    expect(parseShekels('₪12,40')).toBe(1240);
    expect(parseShekels('abc')).toBeNull();
  });
});
