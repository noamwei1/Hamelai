import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, onSnapshot } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newProduct, type InvOp, type OpEnvelope } from '../../src/lib/inventory';
import { createRepo, type QueuedOp } from '../../src/lib/repo';
import { OpQueue, type KVStore } from '../../src/lib/queue';
import type { SessionDraft, ReconcileDraft } from '../../src/lib/session';
import type { Product, ShoppingItem, ShoppingSession, WasteEvent } from '../../src/lib/types';
import { makeEnv, member } from './setup';

let env: RulesTestEnvironment;
let n = 0;
const id = () => `op${Date.now()}_${n++}`;
const E = <O,>(op: O, by = 'alice'): OpEnvelope<O> => ({ id: id(), at: Date.now(), by, byName: by, op });

beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const A = () => createRepo(member(env, 'alice'));
const B = () => createRepo(member(env, 'bob'));
async function getProduct(repo = A(), pid = 'milk') { return (await getDoc(repo.r('products', pid))).data() as Product; }
async function seed(repo: ReturnType<typeof createRepo>, p: Partial<Product> & { id: string; name: string }) {
  const base = newProduct({ id: p.id, name: p.name, variant: p.variant ?? '', category: p.category ?? 'dairy', tracking: p.tracking ?? 'count', unit: p.unit ?? 'קרטון', trackExpiry: p.trackExpiry ?? true }, 'alice', 1);
  await repo.createProduct(base);
  return base;
}
const day = (y: number, m: number, d: number) => ({ kind: 'day' as const, y, m, d, type: 'use_by' as const });

describe('inventory operations against Firestore', () => {
  it('Test 4: consume one of four cartons, undo restores 4', async () => {
    const repo = A();
    await seed(repo, { id: 'milk', name: 'חלב' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 4, expiry: day(2030, 1, 1) }));
    const consume = E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 });
    const res = await repo.run(consume);
    expect((await getProduct()).total).toBe(3);
    expect(res.kind).toBe('applied');
    const effect = (res as { effect: never }).effect;
    const { buildRestore } = await import('../../src/lib/inventory');
    await repo.run(E<InvOp>(buildRestore('milk', effect)));
    expect((await getProduct()).total).toBe(4);
  });

  it('Test 5: 2 kg ground meat minus 500 g = 1.5 kg (integer grams)', async () => {
    const repo = A();
    await seed(repo, { id: 'meat', name: 'בשר טחון', tracking: 'weight', category: 'meat_fresh' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'meat', qty: 2000, expiry: day(2030, 1, 1) }));
    await repo.run(E<InvOp>({ type: 'adjust', productId: 'meat', delta: -500 }));
    expect((await getProduct(repo, 'meat')).total).toBe(1500);
  });

  it('Test 6: consumption reduces the earliest-expiring batch first', async () => {
    const repo = A();
    await seed(repo, { id: 'milk', name: 'חלב' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 3, expiry: day(2026, 12, 10) }));
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 2, expiry: day(2026, 12, 4) }));
    await repo.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }));
    const p = await getProduct();
    const early = p.batches.find((b) => b.expiry.d === 4)!;
    const late = p.batches.find((b) => b.expiry.d === 10)!;
    expect(early.qty).toBe(1);
    expect(late.qty).toBe(3);
    expect(p.total).toBe(4);
  });

  it('negative inventory is refused (conflict, not applied)', async () => {
    const repo = A();
    await seed(repo, { id: 'milk', name: 'חלב' });
    const r = await repo.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }));
    expect(r.kind).toBe('conflict');
    expect((await getProduct()).total).toBe(0);
  });

  it('replaying the same operation id applies it once', async () => {
    const repo = A();
    await seed(repo, { id: 'milk', name: 'חלב' });
    const op = E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 2, expiry: day(2030, 1, 1) });
    await repo.run(op);
    const again = await repo.run(op);
    expect(again.kind).toBe('duplicate');
    expect((await getProduct()).total).toBe(2);
  });

  it('Test 17: both users consume one carton concurrently, both changes are kept', async () => {
    const a = A(), b = B();
    await seed(a, { id: 'milk', name: 'חלב' });
    await a.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 4, expiry: day(2030, 1, 1) }));
    await Promise.all([
      a.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }, 'alice')),
      b.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }, 'bob')),
    ]);
    expect((await getProduct()).total).toBe(2);
  });

  it('Test 18: an offline absolute update made against a stale value raises a conflict instead of overwriting', async () => {
    const a = A(), b = B();
    await seed(a, { id: 'milk', name: 'חלב' });
    await a.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 4, expiry: day(2030, 1, 1) }));
    // Bob (online) consumes one
    await b.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }, 'bob'));
    // Alice had seen 4 while offline and set the quantity to 2
    const r = await a.run(E<InvOp>({ type: 'setQty', productId: 'milk', qty: 2, seenTotal: 4 }));
    expect(r.kind).toBe('conflict');
    expect((await getProduct()).total).toBe(3);
    // an offline delta (consume 1) replays safely on top of the other user's change
    await a.run(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }));
    expect((await getProduct()).total).toBe(2);
  });

  it('Test 21: discarding without a cost basis records the waste with unknown cost (null, not 0)', async () => {
    const repo = A();
    await seed(repo, { id: 'yog', name: 'יוגורט', unit: 'גביע' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'yog', qty: 3, expiry: day(2026, 11, 1) }));
    const op = E<InvOp>({ type: 'discard', productId: 'yog', qty: 1 });
    await repo.run(op);
    const w = (await getDoc(repo.r('waste', op.id))).data() as WasteEvent;
    expect(w.qty).toBe(1);
    expect(w.costAgorot).toBeNull();
    expect((await getProduct(repo, 'yog')).total).toBe(2);
  });
});

function draft(sessionId: string, items: SessionDraft['items'], extra: Partial<SessionDraft> = {}): SessionDraft {
  return { id: sessionId, date: '2026-11-28', store: 'אושר עד', kind: 'major', totalAgorot: 45000, items, categorySpend: {}, unattributedDiscount: 0, receiptFingerprint: null, ...extra };
}
const item = (productId: string, qty: number, invQty: number | null, unit = 'קופסה', leftover: 'keep' | 'drop' = 'keep') =>
  ({ productId, name: productId, category: 'canned', qty, unit, invQty, expiry: null, leftover, lineAgorot: null });
const shop = (pid: string, qty: number, unit = 'קופסה', purchased = false): ShoppingItem => ({ id: pid, productId: pid, desiredQty: qty, unit, note: '', purchased, purchasedQty: purchased ? qty : null, addedBy: 'alice', createdAt: 1, updatedAt: 1 });

describe('shopping sessions', () => {
  it('Test 9: planned 4 tuna, bought 6 -> session records 6, inventory +6', async () => {
    const repo = A();
    await seed(repo, { id: 'tuna', name: 'טונה', variant: 'בשמן', unit: 'קופסה', category: 'canned' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'tuna', qty: 6, expiry: day(2028, 1, 1) }));
    await repo.setShopping(shop('tuna', 4));
    await repo.run(E({ type: 'completeSession' as const, draft: draft('s1', [item('tuna', 6, 6)]) }));
    expect((await getProduct(repo, 'tuna')).total).toBe(12);
    const s = (await getDoc(repo.r('sessions', 's1'))).data() as ShoppingSession;
    expect(s.items[0].qty).toBe(6);
    expect((await getDoc(repo.r('shopping', 'tuna'))).exists()).toBe(false);
  });

  it('Test 10: 10 planned, 7 bought -> 3 stay on the list', async () => {
    const repo = A();
    const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);
    for (const pid of ids) { await seed(repo, { id: pid, name: `מוצר ${pid}`, unit: 'קופסה' }); await repo.setShopping(shop(pid, 1)); }
    await repo.run(E({ type: 'completeSession' as const, draft: draft('s2', ids.slice(0, 7).map((pid) => item(pid, 1, 1))) }));
    const left = (await getDocs(repo.c('shopping'))).docs.map((d) => d.id).sort();
    expect(left).toEqual(['p7', 'p8', 'p9']);
  });

  it('partial purchase keeps the remainder on the list when requested', async () => {
    const repo = A();
    await seed(repo, { id: 'tuna', name: 'טונה', unit: 'קופסה' });
    await repo.setShopping(shop('tuna', 5));
    await repo.run(E({ type: 'completeSession' as const, draft: draft('s3', [item('tuna', 2, 2, 'קופסה', 'keep')]) }));
    const sh = (await getDoc(repo.r('shopping', 'tuna'))).data() as ShoppingItem;
    expect(sh.desiredQty).toBe(3);
    expect(sh.purchased).toBe(false);
  });

  it('Test 11: completing the same session twice (double tap / retry / second device) adds inventory once', async () => {
    const a = A(), b = B();
    await seed(a, { id: 'tuna', name: 'טונה', unit: 'קופסה' });
    const d = draft('s4', [item('tuna', 4, 4)]);
    const op1 = E({ type: 'completeSession' as const, draft: d });
    const op2 = E({ type: 'completeSession' as const, draft: d }, 'bob');
    const results = await Promise.all([a.run(op1), a.run(op1), b.run(op2)]);
    expect(results.filter((r) => r.kind === 'applied')).toHaveLength(1);
    expect((await getProduct(a, 'tuna')).total).toBe(4);
    expect((await getDocs(a.c('sessions'))).size).toBe(1);
  });

  it('qualitative products are set to "enough" without inventing a quantity', async () => {
    const repo = A();
    await seed(repo, { id: 'eggs', name: 'ביצים', tracking: 'status', unit: 'מגש', trackExpiry: false });
    await repo.run(E<InvOp>({ type: 'setStatus', productId: 'eggs', status: 'low' }));
    await repo.run(E({ type: 'completeSession' as const, draft: draft('s5', [item('eggs', 2, null, 'מגש')]) }));
    const p = await getProduct(repo, 'eggs');
    expect(p.status).toBe('enough');
    expect(p.total).toBe(0);
  });

  it('Test 12: importing the receipt of an already-completed session does not add products again', async () => {
    const repo = A();
    await seed(repo, { id: 'tuna', name: 'טונה', unit: 'קופסה' });
    await seed(repo, { id: 'rice', name: 'אורז', unit: 'שקית' });
    await repo.run(E({ type: 'completeSession' as const, draft: draft('s6', [item('tuna', 4, 4)], { totalAgorot: null }) }));
    const rec: ReconcileDraft = {
      sessionId: 's6', fingerprint: 'fp-abc', totalAgorot: 5590, categorySpend: { canned: 2390, dry: 3200 }, unattributedDiscount: 0,
      lines: [
        { productId: 'tuna', name: 'טונה', category: 'canned', receiptInvQty: 4, receiptQty: 4, unit: 'קופסה', lineAgorot: 2390, addInvQty: 0, apply: true },
        { productId: 'rice', name: 'אורז', category: 'dry', receiptInvQty: 1, receiptQty: 1, unit: 'שקית', lineAgorot: 3200, addInvQty: 1, apply: true },
      ],
    };
    const r1 = await repo.run(E({ type: 'reconcile' as const, draft: rec }));
    expect(r1.kind).toBe('applied');
    expect((await getProduct(repo, 'tuna')).total).toBe(4); // not 8
    expect((await getProduct(repo, 'rice')).total).toBe(1); // missing purchase added
    // the same receipt again
    const r2 = await repo.run(E({ type: 'reconcile' as const, draft: rec }));
    expect(r2.kind).toBe('duplicate');
    expect((await getProduct(repo, 'rice')).total).toBe(1);
    const s = (await getDoc(repo.r('sessions', 's6'))).data() as ShoppingSession;
    expect(s.totalAgorot).toBe(5590);
    expect(s.receiptFingerprints).toEqual(['fp-abc']);
    // cost basis now known for the tuna batch -> waste cost is computable
    const tuna = await getProduct(repo, 'tuna');
    expect(tuna.batches[0].costPerUnit).toBe(598);
  });
});

describe('Test 1: real-time synchronization between users', () => {
  it('Bob sees milk added to the shopping list by Alice without refreshing', async () => {
    const a = A(), b = B();
    await seed(a, { id: 'milk', name: 'חלב' });
    const seen = new Promise<string[]>((resolve) => {
      const unsub = onSnapshot(collection(member(env, 'bob'), 'households/main/shopping'), (snap) => {
        const ids = snap.docs.map((d) => d.id);
        if (ids.includes('milk')) { unsub(); resolve(ids); }
      });
    });
    void b;
    await a.setShopping(shop('milk', 3, 'קרטון'));
    expect(await seen).toContain('milk');
  });
});

describe('Test 16: durable offline queue', () => {
  it('ops queued while offline persist and sync once when connectivity returns', async () => {
    const repo = A();
    await seed(repo, { id: 'milk', name: 'חלב' });
    await repo.run(E<InvOp>({ type: 'addBatch', productId: 'milk', qty: 5, expiry: day(2030, 1, 1) }));
    const mem = new Map<string, string>();
    const store: KVStore = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
    let online = false;
    const q = new OpQueue((op: QueuedOp) => repo.run(op), store, () => online);
    q.load('alice');
    const op = E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 });
    q.enqueue(op);
    q.enqueue(op); // double tap
    q.enqueue(E<InvOp>({ type: 'adjust', productId: 'milk', delta: -1 }));
    await new Promise((r) => setTimeout(r, 50));
    expect((await getProduct()).total).toBe(5);
    // simulate app restart: a new queue instance reads the persisted ops
    const q2 = new OpQueue((o: QueuedOp) => repo.run(o), store, () => online);
    q2.load('alice');
    expect(q2.items).toHaveLength(2);
    online = true;
    await q2.process();
    expect(q2.items).toHaveLength(0);
    expect((await getProduct()).total).toBe(3);
    // the stale first queue retrying the same ops must not double-apply
    await q.process();
    expect((await getProduct()).total).toBe(3);
  });
});
