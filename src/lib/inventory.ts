// Pure inventory reducer. Used both inside Firestore transactions (authoritative)
// and for the optimistic local view of pending operations. Never produces negative quantities.

import { NO_EXPIRY, expirySortKey, isValidExpiry } from './dates';
import { productNorm } from './normalize';
import { qtyText } from './categories';
import type { Batch, Expiry, Product, StockStatus, Tracking } from './types';

export interface BatchChange {
  /** snapshot of the batch before the change (or the new batch) */
  batch: Batch;
  delta: number;
}

export type InvOp =
  | { type: 'adjust'; productId: string; delta: number; batchId?: string | null }
  | { type: 'setQty'; productId: string; qty: number; seenTotal?: number | null }
  | { type: 'setStatus'; productId: string; status: StockStatus | null }
  | { type: 'discard'; productId: string; qty: number | null; batchId?: string | null; newStatus?: StockStatus | null }
  | { type: 'addBatch'; productId: string; qty: number | null; expiry: Expiry; needsDate?: boolean }
  | { type: 'editBatch'; productId: string; batchId: string; expiry: Expiry }
  | { type: 'splitBatch'; productId: string; batchId: string; parts: { qty: number; expiry: Expiry }[] }
  | { type: 'removeBatch'; productId: string; batchId: string }
  | { type: 'verify'; productId: string }
  | { type: 'changeTracking'; productId: string; tracking: Tracking; unit: string; qty: number | null; status: StockStatus | null }
  | { type: 'restore'; productId: string; changes: BatchChange[]; status?: StockStatus | null; restoreStatus?: boolean };

export interface OpEnvelope<O = InvOp> {
  id: string;
  at: number;
  by: string;
  byName: string;
  op: O;
}

export interface Effect {
  changes: BatchChange[];
  prevStatus: StockStatus | null;
  statusChanged: boolean;
  /** for discards: agorot, null when unknown */
  wasteCost?: number | null;
  wasteQty?: number | null;
}

export type ApplyResult =
  | { ok: true; product: Product; effect: Effect }
  | { ok: false; conflict: ConflictKind; message: string; current: Product };

export type ConflictKind = 'insufficient' | 'changed' | 'missing' | 'invalid';

export function sumBatches(batches: Batch[]): number {
  return batches.reduce((s, b) => s + (b.qty ?? 0), 0);
}

export function fifoOrder(batches: Batch[]): Batch[] {
  return [...batches].sort((a, b) => expirySortKey(a.expiry) - expirySortKey(b.expiry) || a.addedAt - b.addedAt);
}

/** Effective stock status for display. Numeric products derive "out" from quantity. */
export function effectiveStatus(p: Product): StockStatus {
  if (p.tracking === 'status') return p.status ?? 'enough';
  if (p.total <= 0) return 'out';
  return p.status === 'low' ? 'low' : 'enough';
}

function clone(p: Product): Product {
  return { ...p, batches: p.batches.map((b) => ({ ...b, expiry: { ...b.expiry } })), recent: [...p.recent], purchaseLog: [...p.purchaseLog], lastOps: [...p.lastOps], aliases: [...p.aliases] };
}

function isInt(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n);
}

/** Remove `amount` from batches (FIFO, or a specific batch first). Returns changes or null if insufficient. */
function takeFrom(p: Product, amount: number, batchId?: string | null): BatchChange[] | null {
  if (amount <= 0) return [];
  if (p.total < amount) return null;
  const order = fifoOrder(p.batches.filter((b) => (b.qty ?? 0) > 0));
  if (batchId) {
    const idx = order.findIndex((b) => b.id === batchId);
    if (idx > 0) order.unshift(...order.splice(idx, 1));
  }
  let left = amount;
  const changes: BatchChange[] = [];
  for (const b of order) {
    if (left <= 0) break;
    const take = Math.min(b.qty ?? 0, left);
    if (take > 0) {
      changes.push({ batch: { ...b, expiry: { ...b.expiry } }, delta: -take });
      left -= take;
    }
  }
  return left === 0 ? changes : null;
}

function applyChanges(p: Product, changes: BatchChange[]): void {
  for (const c of changes) {
    const idx = p.batches.findIndex((b) => b.id === c.batch.id);
    if (idx >= 0) {
      const b = p.batches[idx];
      const q = (b.qty ?? 0) + c.delta;
      if (q <= 0 && p.tracking !== 'status') p.batches.splice(idx, 1);
      else p.batches[idx] = { ...b, qty: Math.max(0, q) };
    } else if (c.delta > 0) {
      p.batches.push({ ...c.batch, qty: c.delta });
    }
  }
  p.total = sumBatches(p.batches);
}

function undatedBatchFor(p: Product, newId: string, at: number): Batch {
  const existing = p.batches.find((b) => b.expiry.kind === 'none' && !b.needsDate && b.costPerUnit === null && b.qty !== null);
  return existing ?? { id: newId, qty: 0, expiry: { ...NO_EXPIRY }, needsDate: false, costPerUnit: null, addedAt: at, sessionId: null };
}

function touch(p: Product, env: OpEnvelope): void {
  p.rev = (p.rev ?? 0) + 1;
  p.updatedAt = env.at;
  p.updatedBy = env.by;
  p.recent = [...p.recent, env.at].slice(-20);
  p.lastOps = [...p.lastOps, env.id].slice(-30);
}

/**
 * Apply an inventory operation to a product. Pure; returns a new product or a conflict.
 */
export function applyOp(current: Product | null, env: OpEnvelope): ApplyResult {
  const op = env.op;
  if (!current) {
    return { ok: false, conflict: 'missing', message: 'המוצר לא נמצא', current: current as unknown as Product };
  }
  const p = clone(current);
  const prevStatus = current.status;
  const fail = (conflict: ConflictKind, message: string): ApplyResult => ({ ok: false, conflict, message, current });
  let changes: BatchChange[] = [];
  let effectExtra: Partial<Effect> = {};
  const numeric = p.tracking !== 'status';

  switch (op.type) {
    case 'adjust': {
      if (!numeric || !isInt(op.delta) || op.delta === 0) return fail('invalid', 'כמות לא תקינה');
      if (op.delta < 0) {
        const c = takeFrom(p, -op.delta, op.batchId);
        if (!c) return fail('insufficient', 'אין מספיק במלאי לביצוע ההפחתה');
        changes = c;
      } else {
        const target = op.batchId ? p.batches.find((b) => b.id === op.batchId) : undefined;
        const b = target ?? undatedBatchFor(p, `b_${env.id}`, env.at);
        changes = [{ batch: { ...b, expiry: { ...b.expiry } }, delta: op.delta }];
        if (p.status === 'low') p.status = null;
      }
      applyChanges(p, changes);
      break;
    }
    case 'setQty': {
      if (!numeric || !isInt(op.qty) || op.qty < 0) return fail('invalid', 'כמות לא תקינה');
      if (op.seenTotal != null && op.seenTotal !== current.total) {
        return fail('changed', 'הכמות שונתה במקביל על ידי משתמש אחר');
      }
      const diff = op.qty - p.total;
      if (diff < 0) changes = takeFrom(p, -diff) ?? [];
      else if (diff > 0) {
        const b = undatedBatchFor(p, `b_${env.id}`, env.at);
        changes = [{ batch: { ...b, expiry: { ...b.expiry } }, delta: diff }];
      }
      applyChanges(p, changes);
      if (op.qty === 0 && p.status === 'low') p.status = null;
      p.lastVerifiedAt = env.at;
      break;
    }
    case 'setStatus': {
      if (op.status !== null && !['enough', 'low', 'out'].includes(op.status)) return fail('invalid', 'מצב לא תקין');
      if (numeric) {
        if (op.status === 'out') {
          changes = takeFrom(p, p.total) ?? [];
          applyChanges(p, changes);
          p.status = null;
        } else {
          p.status = op.status === 'low' ? 'low' : null;
        }
      } else {
        p.status = op.status ?? 'enough';
      }
      p.lastVerifiedAt = env.at;
      break;
    }
    case 'discard': {
      if (numeric) {
        if (!isInt(op.qty) || op.qty <= 0) return fail('invalid', 'כמות לא תקינה');
        const c = takeFrom(p, op.qty, op.batchId);
        if (!c) return fail('insufficient', 'אין מספיק במלאי לרישום הזריקה');
        changes = c;
        applyChanges(p, changes);
        let cost: number | null = 0;
        for (const ch of changes) {
          if (ch.batch.costPerUnit === null || cost === null) {
            cost = null;
            continue;
          }
          const amt = -ch.delta;
          cost += p.tracking === 'weight' ? Math.round((amt * ch.batch.costPerUnit) / 1000) : amt * ch.batch.costPerUnit;
        }
        effectExtra = { wasteCost: cost, wasteQty: op.qty };
      } else {
        if (op.batchId) {
          const idx = p.batches.findIndex((b) => b.id === op.batchId);
          if (idx >= 0) {
            changes = [{ batch: { ...p.batches[idx] }, delta: 0 }];
            p.batches.splice(idx, 1);
          }
        }
        if (op.newStatus) p.status = op.newStatus;
        effectExtra = { wasteCost: null, wasteQty: null };
      }
      break;
    }
    case 'addBatch': {
      if (!isValidExpiry(op.expiry)) return fail('invalid', 'תאריך לא תקין');
      if (numeric) {
        if (!isInt(op.qty) || op.qty <= 0) return fail('invalid', 'כמות לא תקינה');
      }
      const b: Batch = {
        id: `b_${env.id}`,
        qty: numeric ? op.qty : null,
        expiry: { ...op.expiry },
        needsDate: !!op.needsDate,
        costPerUnit: null,
        addedAt: env.at,
        sessionId: null,
      };
      if (numeric) {
        changes = [{ batch: b, delta: op.qty! }];
        applyChanges(p, changes);
        if (p.status === 'low') p.status = null;
      } else {
        if (op.expiry.kind !== 'none' || op.needsDate) p.batches.push(b);
        p.status = 'enough';
      }
      break;
    }
    case 'editBatch': {
      if (!isValidExpiry(op.expiry)) return fail('invalid', 'תאריך לא תקין');
      const idx = p.batches.findIndex((b) => b.id === op.batchId);
      if (idx < 0) return fail('missing', 'האצווה כבר לא קיימת');
      p.batches[idx] = { ...p.batches[idx], expiry: { ...op.expiry }, needsDate: false };
      break;
    }
    case 'splitBatch': {
      const idx = p.batches.findIndex((b) => b.id === op.batchId);
      if (idx < 0) return fail('missing', 'האצווה כבר לא קיימת');
      const src = p.batches[idx];
      const sum = op.parts.reduce((s, x) => s + x.qty, 0);
      if (!numeric || sum !== src.qty || op.parts.some((x) => !isInt(x.qty) || x.qty <= 0 || !isValidExpiry(x.expiry))) {
        return fail('invalid', 'חלוקת הכמות אינה תואמת');
      }
      if (sum !== src.qty) return fail('changed', 'כמות האצווה השתנתה');
      p.batches.splice(
        idx,
        1,
        ...op.parts.map((x, i) => ({ ...src, id: i === 0 ? src.id : `${src.id}_${i}`, qty: x.qty, expiry: { ...x.expiry }, needsDate: false })),
      );
      break;
    }
    case 'removeBatch': {
      const idx = p.batches.findIndex((b) => b.id === op.batchId);
      if (idx < 0) return fail('missing', 'האצווה כבר לא קיימת');
      changes = [{ batch: { ...p.batches[idx] }, delta: -(p.batches[idx].qty ?? 0) }];
      p.batches.splice(idx, 1);
      p.total = sumBatches(p.batches);
      break;
    }
    case 'verify': {
      p.lastVerifiedAt = env.at;
      break;
    }
    case 'changeTracking': {
      // Converting never silently destroys data: the caller must supply the new quantity/status explicitly.
      const keepDates = p.batches.filter((b) => b.expiry.kind !== 'none');
      if (op.tracking === 'status') {
        p.batches = keepDates.map((b) => ({ ...b, qty: null }));
        p.status = op.status ?? (p.total > 0 ? 'enough' : 'out');
        p.total = 0;
      } else {
        if (!isInt(op.qty) || op.qty < 0) return fail('invalid', 'יש להזין כמות חדשה');
        p.batches = op.qty > 0 ? [{ id: `b_${env.id}`, qty: op.qty, expiry: { ...NO_EXPIRY }, needsDate: false, costPerUnit: null, addedAt: env.at, sessionId: null }] : [];
        // keep known dates as zero-quantity info is meaningless for numeric; attach the earliest date to the new batch
        if (op.qty > 0 && keepDates.length) {
          const earliest = fifoOrder(keepDates)[0];
          p.batches[0].expiry = { ...earliest.expiry };
        }
        p.total = sumBatches(p.batches);
        p.status = null;
      }
      p.tracking = op.tracking;
      p.unit = op.unit;
      p.lastVerifiedAt = env.at;
      break;
    }
    case 'restore': {
      const rev: BatchChange[] = [];
      for (const c of op.changes) {
        const want = -c.delta;
        if (want > 0) rev.push({ batch: c.batch, delta: want });
        else if (want < 0) {
          const b = p.batches.find((x) => x.id === c.batch.id);
          const avail = b?.qty ?? 0;
          const take = Math.min(avail, -want);
          if (take > 0) rev.push({ batch: b!, delta: -take });
        } else if (c.delta === 0 && !numeric) {
          // restore a removed date mark
          if (!p.batches.some((x) => x.id === c.batch.id)) p.batches.push({ ...c.batch });
        }
      }
      changes = rev;
      applyChanges(p, changes);
      if (op.restoreStatus) p.status = op.status ?? null;
      break;
    }
  }
  if (p.total < 0) return fail('invalid', 'כמות שלילית אינה אפשרית');
  touch(p, env);
  return { ok: true, product: p, effect: { changes, prevStatus, statusChanged: prevStatus !== p.status, ...effectExtra } };
}

/** Build a compensating operation that reverses an applied effect without overwriting newer changes. */
export function buildRestore(productId: string, effect: Effect): InvOp {
  return { type: 'restore', productId, changes: effect.changes, status: effect.prevStatus, restoreStatus: effect.statusChanged };
}

export interface NewProductInput {
  id: string;
  name: string;
  variant: string;
  category: string;
  tracking: Tracking;
  unit: string;
  packageSize?: string;
  trackExpiry: boolean;
  favorite?: boolean;
  aliases?: string[];
}

export function newProduct(input: NewProductInput, by: string, at: number): Product {
  return {
    id: input.id,
    name: input.name.trim(),
    variant: input.variant.trim(),
    category: input.category,
    tracking: input.tracking,
    unit: input.tracking === 'weight' ? 'ק"ג' : input.unit,
    packageSize: input.packageSize ?? '',
    trackExpiry: input.trackExpiry,
    favorite: !!input.favorite,
    archived: false,
    status: input.tracking === 'status' ? 'enough' : null,
    batches: [],
    total: 0,
    aliases: input.aliases ?? [],
    norm: productNorm(input.name, input.variant),
    lastVerifiedAt: at,
    recent: [],
    purchaseLog: [],
    purchaseCount: 0,
    rev: 0,
    lastOps: [],
    createdAt: at,
    updatedAt: at,
    updatedBy: by,
  };
}

// ---- formatting ----

export function formatGrams(g: number): string {
  const kg = g / 1000;
  return `${Number.isInteger(kg) ? kg : kg.toFixed(kg * 100 === Math.round(kg * 100) ? 2 : 3).replace(/0+$/, '')} ק"ג`;
}

export function formatQty(p: Pick<Product, 'tracking' | 'unit'>, qty: number): string {
  if (p.tracking === 'weight') return formatGrams(qty);
  return qtyText(qty, p.unit || 'יחידה');
}

/** Parse a kg string like "1.5" or "0,75" to integer grams. */
export function kgToGrams(s: string | number): number | null {
  const n = typeof s === 'number' ? s : Number(String(s).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000);
}
