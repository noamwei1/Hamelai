// Inventory review prioritisation. Prioritises without hiding any product.

import { expiryState, todayNumber } from './dates';
import { effectiveStatus } from './inventory';
import { frequencyScore } from './insights';
import type { Category, Product } from './types';

const DAY = 86400000;

export function reviewPriority(p: Product, cats: Category[], now: number = Date.now()): number {
  let s = frequencyScore(p, now) * 2;
  const st = effectiveStatus(p);
  if (st === 'out') s += 15;
  if (st === 'low') s += 20;
  const since = now - (p.lastVerifiedAt ?? 0);
  s += Math.min(20, since / DAY / 2);
  const warn = cats.find((c) => c.id === p.category)?.warnDays ?? 7;
  const today = todayNumber(now);
  for (const b of p.batches) {
    const e = expiryState(b.expiry, warn, today);
    if (e === 'passed') s += 25;
    else if (e === 'soon') s += 15;
  }
  if (p.favorite) s += 5;
  return s;
}

export function reviewOrder(products: Product[], cats: Category[], now: number = Date.now()): Product[] {
  return products
    .filter((p) => !p.archived)
    .map((p) => ({ p, s: reviewPriority(p, cats, now) }))
    .sort((a, b) => b.s - a.s || a.p.name.localeCompare(b.p.name, 'he'))
    .map((x) => x.p);
}
