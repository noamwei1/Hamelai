// Shopping session completion and receipt reconciliation (pure logic).
// Executed inside a single Firestore transaction that first checks the session/receipt
// documents do not already exist, which makes completion idempotent.

import { NO_EXPIRY, isValidExpiry } from './dates';
import { sumBatches } from './inventory';
import type { Batch, Expiry, Product, SessionItem, SessionKind, ShoppingItem, ShoppingSession } from './types';

export interface DraftItem {
  productId: string;
  name: string;
  category: string;
  /** purchased quantity, in the shopping unit */
  qty: number;
  unit: string;
  /** amount to add to inventory in product units (units / grams); null for status products */
  invQty: number | null;
  expiry: Expiry | null;
  /** for partially purchased list items: keep the remainder on the list or drop it */
  leftover: 'keep' | 'drop';
  lineAgorot: number | null;
}

export interface SessionDraft {
  id: string;
  date: string;
  store: string;
  kind: SessionKind;
  totalAgorot: number | null;
  items: DraftItem[];
  categorySpend: Record<string, number>;
  unattributedDiscount: number;
  receiptFingerprint: string | null;
}

export interface SessionApplyResult {
  products: Product[];
  shoppingDeletes: string[];
  shoppingUpdates: { id: string; desiredQty: number }[];
  session: ShoppingSession;
}

export function batchIdFor(sessionId: string, productId: string): string {
  return `s_${sessionId}_${productId}`;
}

function costPerUnit(p: Product, invQty: number | null, lineAgorot: number | null): number | null {
  if (lineAgorot === null || lineAgorot <= 0 || !invQty || invQty <= 0) return null;
  if (p.tracking === 'weight') return Math.round((lineAgorot * 1000) / invQty); // per kg
  return Math.round(lineAgorot / invQty);
}

/** Add purchased quantity to a product as a new batch (or update status for status products). */
export function addPurchase(prod: Product, item: Pick<DraftItem, 'invQty' | 'expiry' | 'lineAgorot'>, sessionId: string, at: number, by: string): Product {
  const p: Product = { ...prod, batches: prod.batches.map((b) => ({ ...b })), recent: [...prod.recent], purchaseLog: [...prod.purchaseLog], lastOps: [...prod.lastOps] };
  const expiry = item.expiry && isValidExpiry(item.expiry) ? item.expiry : { ...NO_EXPIRY };
  const needsDate = p.trackExpiry && !item.expiry;
  const id = batchIdFor(sessionId, p.id);
  if (p.tracking === 'status') {
    p.status = 'enough';
    if (expiry.kind !== 'none' || needsDate) {
      if (!p.batches.some((b) => b.id === id)) p.batches.push({ id, qty: null, expiry, needsDate, costPerUnit: null, addedAt: at, sessionId });
    }
  } else if (item.invQty && item.invQty > 0) {
    const existing = p.batches.find((b) => b.id === id);
    if (existing) existing.qty = (existing.qty ?? 0) + item.invQty;
    else {
      const b: Batch = { id, qty: item.invQty, expiry, needsDate, costPerUnit: costPerUnit(p, item.invQty, item.lineAgorot), addedAt: at, sessionId };
      p.batches.push(b);
    }
    if (p.status === 'low') p.status = null;
  }
  p.total = sumBatches(p.batches);
  p.purchaseCount = (p.purchaseCount ?? 0) + 1;
  p.purchaseLog = [...p.purchaseLog, at].slice(-12);
  p.recent = [...p.recent, at].slice(-20);
  p.lastVerifiedAt = at;
  p.rev = (p.rev ?? 0) + 1;
  p.updatedAt = at;
  p.updatedBy = by;
  p.lastOps = [...p.lastOps, `sess_${sessionId}`].slice(-30);
  if (p.archived) p.archived = false;
  return p;
}

export function applySession(
  draft: SessionDraft,
  products: Map<string, Product>,
  shopping: Map<string, ShoppingItem>,
  at: number,
  by: string,
  byName: string,
): SessionApplyResult {
  const updated = new Map<string, Product>();
  const shoppingDeletes: string[] = [];
  const shoppingUpdates: { id: string; desiredQty: number }[] = [];
  const items: SessionItem[] = [];
  for (const it of draft.items) {
    if (!(it.qty > 0)) continue;
    const prod = updated.get(it.productId) ?? products.get(it.productId);
    if (!prod) throw new Error(`missing product ${it.productId}`);
    updated.set(prod.id, addPurchase(prod, it, draft.id, at, by));
    items.push({ productId: it.productId, name: it.name, category: it.category, qty: it.qty, unit: it.unit, invQty: prod.tracking === 'status' ? null : it.invQty, lineAgorot: it.lineAgorot });
    const sh = shopping.get(it.productId);
    if (sh) {
      const remaining = sh.unit === it.unit ? sh.desiredQty - it.qty : 0;
      if (remaining > 0 && it.leftover === 'keep') shoppingUpdates.push({ id: sh.id, desiredQty: remaining });
      else shoppingDeletes.push(sh.id);
    }
  }
  const session: ShoppingSession = {
    id: draft.id,
    date: draft.date,
    at,
    store: draft.store.trim(),
    kind: draft.kind,
    totalAgorot: draft.totalAgorot,
    items,
    categorySpend: draft.categorySpend,
    unattributedDiscount: draft.unattributedDiscount,
    receiptFingerprints: draft.receiptFingerprint ? [draft.receiptFingerprint] : [],
    completedBy: by,
    completedByName: byName,
  };
  return { products: [...updated.values()], shoppingDeletes, shoppingUpdates, session };
}

// ---- Receipt reconciliation against an existing session ----

export interface ReconcileLine {
  productId: string;
  name: string;
  category: string;
  /** quantity on the receipt in product terms (units / grams) or null for status */
  receiptInvQty: number | null;
  receiptQty: number;
  unit: string;
  lineAgorot: number | null;
  /** user decision: how much to ADD to inventory beyond what the session already recorded */
  addInvQty: number | null;
  /** confirmed: apply this line */
  apply: boolean;
}

export interface ReconcileDraft {
  sessionId: string;
  fingerprint: string;
  totalAgorot: number | null;
  categorySpend: Record<string, number>;
  unattributedDiscount: number;
  lines: ReconcileLine[];
}

/**
 * Compare receipt lines with what a session already recorded.
 * Returns the default "additional quantity" for each line: receipt minus recorded (never negative).
 */
export function diffAgainstSession(session: ShoppingSession, lines: { productId: string; invQty: number | null; qty: number }[]): { productId: string; recorded: number | null; receipt: number | null; extra: number | null; status: 'same' | 'more' | 'less' | 'new' }[] {
  return lines.map((l) => {
    const rec = session.items.filter((i) => i.productId === l.productId);
    if (rec.length === 0) return { productId: l.productId, recorded: null, receipt: l.invQty, extra: l.invQty, status: 'new' as const };
    const recorded = rec.reduce((s, i) => s + (i.invQty ?? 0), 0);
    if (l.invQty === null) return { productId: l.productId, recorded, receipt: null, extra: null, status: 'same' as const };
    const diff = l.invQty - recorded;
    return { productId: l.productId, recorded, receipt: l.invQty, extra: Math.max(0, diff), status: diff === 0 ? ('same' as const) : diff > 0 ? ('more' as const) : ('less' as const) };
  });
}

export function applyReconcile(
  draft: ReconcileDraft,
  session: ShoppingSession,
  products: Map<string, Product>,
  at: number,
  by: string,
): { products: Product[]; session: ShoppingSession } {
  const updated = new Map<string, Product>();
  const items = session.items.map((i) => ({ ...i }));
  for (const l of draft.lines) {
    if (!l.apply) continue;
    const prod = updated.get(l.productId) ?? products.get(l.productId);
    if (!prod) continue;
    const existingItem = items.find((i) => i.productId === l.productId);
    if (existingItem && l.lineAgorot !== null) existingItem.lineAgorot = l.lineAgorot;
    // set the cost basis on the session batch when we learned the line price
    let p = prod;
    if (l.lineAgorot !== null && existingItem?.invQty) {
      const bid = batchIdFor(session.id, l.productId);
      p = { ...p, batches: p.batches.map((b) => (b.id === bid ? { ...b, costPerUnit: costPerUnit(p, existingItem.invQty, l.lineAgorot) } : b)) };
    }
    const extra = l.addInvQty ?? 0;
    if (extra > 0 || (!existingItem && p.tracking === 'status')) {
      p = addPurchase(p, { invQty: extra, expiry: null, lineAgorot: existingItem ? null : l.lineAgorot }, `${session.id}_r`, at, by);
      if (existingItem) {
        existingItem.qty = Math.max(existingItem.qty, l.receiptQty);
        existingItem.invQty = (existingItem.invQty ?? 0) + extra;
      } else {
        items.push({ productId: l.productId, name: l.name, category: l.category, qty: l.receiptQty, unit: l.unit, invQty: p.tracking === 'status' ? null : extra, lineAgorot: l.lineAgorot });
      }
    } else if (!existingItem) {
      items.push({ productId: l.productId, name: l.name, category: l.category, qty: l.receiptQty, unit: l.unit, invQty: null, lineAgorot: l.lineAgorot });
    }
    updated.set(p.id, p);
  }
  const newSession: ShoppingSession = {
    ...session,
    items,
    totalAgorot: draft.totalAgorot ?? session.totalAgorot,
    categorySpend: Object.keys(draft.categorySpend).length ? draft.categorySpend : session.categorySpend,
    unattributedDiscount: draft.unattributedDiscount || session.unattributedDiscount,
    receiptFingerprints: [...session.receiptFingerprints, draft.fingerprint],
  };
  return { products: [...updated.values()], session: newSession };
}
