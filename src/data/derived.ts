import { useMemo } from 'react';
import { daysUntil, expiryState, isReviewPending, monthKey, todayNumber } from '../lib/dates';
import { effectiveStatus } from '../lib/inventory';
import type { Batch, Product } from '../lib/types';
import { useStore } from './store';

export interface ExpiryItem {
  product: Product;
  batch: Batch;
  state: 'soon' | 'passed';
  days: number;
}

export function useDerived() {
  const { products, categories, shopping, recentSessions, settings } = useStore();
  return useMemo(() => {
    const active = products.filter((p) => !p.archived);
    const today = todayNumber();
    const warnOf = (cat: string) => categories.find((c) => c.id === cat)?.warnDays ?? 7;
    const expiring: ExpiryItem[] = [];
    const missingDates: { product: Product; batch: Batch }[] = [];
    for (const p of active) {
      for (const b of p.batches) {
        const hasQty = p.tracking === 'status' || (b.qty ?? 0) > 0;
        if (!hasQty) continue;
        if (b.needsDate) {
          missingDates.push({ product: p, batch: b });
          continue;
        }
        const st = expiryState(b.expiry, warnOf(p.category), today);
        if (st === 'soon' || st === 'passed') expiring.push({ product: p, batch: b, state: st, days: daysUntil(b.expiry, today) ?? 0 });
      }
    }
    expiring.sort((a, b) => a.days - b.days);
    const low = active.filter((p) => effectiveStatus(p) === 'low');
    const out = active.filter((p) => effectiveStatus(p) === 'out');
    const mk = monthKey();
    const monthSessions = recentSessions.filter((s) => s.date.startsWith(mk));
    const monthSpend = monthSessions.reduce((s, x) => s + (x.totalAgorot ?? 0), 0);
    const monthMissingTotals = monthSessions.filter((s) => s.totalAgorot === null).length;
    const oldMissing = missingDates.filter((m) => todayNumber(m.batch.addedAt) < today);
    return {
      active,
      expiring,
      soon: expiring.filter((e) => e.state === 'soon'),
      passed: expiring.filter((e) => e.state === 'passed'),
      missingDates,
      oldMissing,
      low,
      out,
      shoppingOpen: shopping.filter((s) => !s.purchased).length,
      shoppingPurchased: shopping.filter((s) => s.purchased).length,
      monthSpend,
      monthSessions,
      monthMissingTotals,
      reviewPending: isReviewPending(settings.lastReviewCompletedAt),
    };
  }, [products, categories, shopping, recentSessions, settings]);
}
