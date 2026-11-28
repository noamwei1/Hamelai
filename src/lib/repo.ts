// Firestore data access. All inventory mutations run inside transactions that
// (1) check an idempotency marker, (2) apply the pure reducer, (3) write the result + marker.

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { todayISO, monthKey } from './dates';
import { applyOp, type Effect, type InvOp, type OpEnvelope } from './inventory';
import { applyReconcile, applySession, type ReconcileDraft, type SessionDraft } from './session';
import type { Category, Product, ShoppingItem, ShoppingSession, WasteEvent } from './types';

export const HH = 'main';

export type QueuedOp =
  | OpEnvelope<InvOp>
  | OpEnvelope<{ type: 'completeSession'; draft: SessionDraft }>
  | OpEnvelope<{ type: 'reconcile'; draft: ReconcileDraft }>;

export type RunResult =
  | { kind: 'applied'; effect?: Effect }
  | { kind: 'duplicate'; effect?: Effect }
  | { kind: 'conflict'; conflict: string; message: string };

export function createRepo(db: Firestore) {
  const c = (name: string) => collection(db, 'households', HH, name);
  const r = (name: string, id: string) => doc(db, 'households', HH, name, id);

  async function runInvOp(env: OpEnvelope<InvOp>): Promise<RunResult> {
    return runTransaction(db, async (tx) => {
      const appliedRef = r('applied', env.id);
      const a = await tx.get(appliedRef);
      if (a.exists()) return { kind: 'duplicate', effect: a.data().effect as Effect } as RunResult;
      const pref = r('products', env.op.productId);
      const ps = await tx.get(pref);
      const res = applyOp(ps.exists() ? (ps.data() as Product) : null, env);
      if (!res.ok) return { kind: 'conflict', conflict: res.conflict, message: res.message } as RunResult;
      tx.set(pref, res.product);
      if (env.op.type === 'discard') {
        const p = res.product;
        const w: WasteEvent = {
          id: env.id,
          productId: p.id,
          name: p.variant ? `${p.name} ${p.variant}` : p.name,
          category: p.category,
          qty: res.effect.wasteQty ?? null,
          tracking: p.tracking,
          unit: p.unit,
          at: env.at,
          date: todayISO(env.at),
          costAgorot: res.effect.wasteCost ?? null,
          by: env.by,
        };
        tx.set(r('waste', env.id), w);
      }
      tx.set(appliedRef, { at: env.at, by: env.by, type: env.op.type, productId: env.op.productId, effect: res.effect });
      return { kind: 'applied', effect: res.effect } as RunResult;
    });
  }

  async function completeSession(env: OpEnvelope<{ type: 'completeSession'; draft: SessionDraft }>): Promise<RunResult> {
    const d = env.op.draft;
    return runTransaction(db, async (tx) => {
      const sref = r('sessions', d.id);
      const s = await tx.get(sref);
      if (s.exists()) return { kind: 'duplicate' } as RunResult; // idempotent: already completed
      let fpRef = null;
      if (d.receiptFingerprint) {
        fpRef = r('receipts', d.receiptFingerprint);
        const f = await tx.get(fpRef);
        if (f.exists()) return { kind: 'conflict', conflict: 'duplicate-receipt', message: 'הקבלה הזו כבר נקלטה בעבר' } as RunResult;
      }
      const ids = [...new Set(d.items.map((i) => i.productId))];
      const products = new Map<string, Product>();
      const shopping = new Map<string, ShoppingItem>();
      for (const id of ids) {
        const ps = await tx.get(r('products', id));
        if (ps.exists()) products.set(id, ps.data() as Product);
        const ss = await tx.get(r('shopping', id));
        if (ss.exists()) shopping.set(id, ss.data() as ShoppingItem);
      }
      const missing = ids.filter((id) => !products.has(id));
      if (missing.length) return { kind: 'conflict', conflict: 'missing', message: 'חלק מהמוצרים כבר לא קיימים' } as RunResult;
      const res = applySession(d, products, shopping, env.at, env.by, env.byName);
      for (const p of res.products) tx.set(r('products', p.id), p);
      for (const id of res.shoppingDeletes) tx.delete(r('shopping', id));
      for (const u of res.shoppingUpdates) tx.update(r('shopping', u.id), { desiredQty: u.desiredQty, purchased: false, purchasedQty: null, updatedAt: env.at });
      tx.set(sref, res.session);
      if (fpRef) tx.set(fpRef, { sessionId: d.id, at: env.at, by: env.by, store: d.store, date: d.date, totalAgorot: d.totalAgorot });
      return { kind: 'applied' } as RunResult;
    });
  }

  async function reconcile(env: OpEnvelope<{ type: 'reconcile'; draft: ReconcileDraft }>): Promise<RunResult> {
    const d = env.op.draft;
    return runTransaction(db, async (tx) => {
      const fpRef = r('receipts', d.fingerprint);
      const f = await tx.get(fpRef);
      if (f.exists()) {
        return (f.data().sessionId === d.sessionId
          ? { kind: 'duplicate' }
          : { kind: 'conflict', conflict: 'duplicate-receipt', message: 'הקבלה הזו כבר נקלטה בעבר' }) as RunResult;
      }
      const sref = r('sessions', d.sessionId);
      const s = await tx.get(sref);
      if (!s.exists()) return { kind: 'conflict', conflict: 'missing', message: 'הקנייה המקושרת לא נמצאה' } as RunResult;
      const session = s.data() as ShoppingSession;
      const ids = [...new Set(d.lines.filter((l) => l.apply).map((l) => l.productId))];
      const products = new Map<string, Product>();
      for (const id of ids) {
        const ps = await tx.get(r('products', id));
        if (ps.exists()) products.set(id, ps.data() as Product);
      }
      const res = applyReconcile(d, session, products, env.at, env.by);
      for (const p of res.products) tx.set(r('products', p.id), p);
      tx.update(sref, {
        items: res.session.items,
        totalAgorot: res.session.totalAgorot,
        categorySpend: res.session.categorySpend,
        unattributedDiscount: res.session.unattributedDiscount,
        receiptFingerprints: res.session.receiptFingerprints,
      });
      tx.set(fpRef, { sessionId: d.sessionId, at: env.at, by: env.by, store: session.store, date: session.date, totalAgorot: d.totalAgorot });
      return { kind: 'applied' } as RunResult;
    });
  }

  async function run(env: QueuedOp): Promise<RunResult> {
    const t = env.op.type;
    if (t === 'completeSession') return completeSession(env as OpEnvelope<{ type: 'completeSession'; draft: SessionDraft }>);
    if (t === 'reconcile') return reconcile(env as OpEnvelope<{ type: 'reconcile'; draft: ReconcileDraft }>);
    return runInvOp(env as OpEnvelope<InvOp>);
  }

  // ---- simple writes (Firestore offline cache queues these natively) ----

  return {
    run,
    c,
    r,
    createProduct: (p: Product) => setDoc(r('products', p.id), p),
    updateProduct: (id: string, fields: Partial<Product>) => updateDoc(r('products', id), { ...fields, updatedAt: Date.now() }),
    setShopping: (item: ShoppingItem) => setDoc(r('shopping', item.id), item),
    updateShopping: (id: string, fields: Partial<ShoppingItem>) => updateDoc(r('shopping', id), { ...fields, updatedAt: Date.now() }),
    deleteShopping: (id: string) => deleteDoc(r('shopping', id)),
    saveCategories: (list: Category[]) => setDoc(r('meta', 'categories'), { list, updatedAt: Date.now() }),
    setMeta: (id: string, data: Record<string, unknown>) => setDoc(r('meta', id), data, { merge: true }),
    getMeta: (id: string) => getDoc(r('meta', id)),
    setReview: (id: string, data: Record<string, unknown>) => setDoc(r('reviews', id), data, { merge: true }),
    saveMapping: (key: string, text: string, productId: string) => setDoc(r('mappings', key), { text, productId, updatedAt: Date.now() }),
    countDuplicateWarning: () => setDoc(r('stats', monthKey()), { dupWarnings: increment(1) }, { merge: true }),
    batch: () => writeBatch(db),
  };
}

export type Repo = ReturnType<typeof createRepo>;
