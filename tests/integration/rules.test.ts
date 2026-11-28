import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, getDocs, collection, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { newProduct } from '../../src/lib/inventory';
import { makeEnv, member } from './setup';
import type { Firestore } from 'firebase/firestore';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const prod = (id: string) => newProduct({ id, name: 'חלב', variant: '1 ליטר', category: 'dairy', tracking: 'count', unit: 'קרטון', trackExpiry: true }, 'alice', Date.now());

describe('Test 22: authorization enforced by security rules', () => {
  it('members can read and write household data', async () => {
    const db = member(env, 'alice');
    await assertSucceeds(setDoc(doc(db, 'households/main/products/p1'), prod('p1')));
    await assertSucceeds(getDoc(doc(member(env, 'bob'), 'households/main/products/p1')));
  });
  it('an unauthorized Google account is denied reads and writes', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore() as unknown as Firestore, 'households/main/products/p1'), prod('p1')); });
    const stranger = env.authenticatedContext('eve', { email: 'eve@gmail.com', email_verified: true }).firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(stranger, 'households/main/products/p1')));
    await assertFails(getDocs(collection(stranger, 'households/main/products')));
    await assertFails(setDoc(doc(stranger, 'households/main/products/p2'), prod('p2')));
    await assertFails(setDoc(doc(stranger, 'households/main/meta/settings'), { x: 1 }));
  });
  it('unauthenticated and unverified-email users are denied', async () => {
    const anon = env.unauthenticatedContext().firestore() as unknown as Firestore;
    await assertFails(getDocs(collection(anon, 'households/main/products')));
    const unverified = env.authenticatedContext('x', { email: 'alice@example.com', email_verified: false }).firestore() as unknown as Firestore;
    await assertFails(getDocs(collection(unverified, 'households/main/products')));
  });
  it('other households and root paths are denied even to members', async () => {
    const db = member(env, 'alice');
    await assertFails(setDoc(doc(db, 'households/other/products/p1'), prod('p1')));
    await assertFails(setDoc(doc(db, 'allowlist/eve@gmail.com'), { ok: true }));
  });
});

describe('data validation', () => {
  it('rejects negative inventory totals and negative batch quantities', async () => {
    const db = member(env, 'alice');
    await assertFails(setDoc(doc(db, 'households/main/products/p1'), { ...prod('p1'), total: -1 }));
    const bad = { ...prod('p1'), batches: [{ id: 'b', qty: -2, expiry: { kind: 'none', y: null, m: null, d: null, type: 'unknown' }, needsDate: false, costPerUnit: null, addedAt: 1, sessionId: null }], total: 0 };
    await assertFails(setDoc(doc(db, 'households/main/products/p1'), bad));
  });
  it('rejects malformed expiry dates', async () => {
    const db = member(env, 'alice');
    const bad = { ...prod('p1'), batches: [{ id: 'b', qty: 1, expiry: { kind: 'day', y: 2026, m: 13, d: 40, type: 'use_by' }, needsDate: false, costPerUnit: null, addedAt: 1, sessionId: null }], total: 1 };
    await assertFails(setDoc(doc(db, 'households/main/products/p1'), bad));
  });
  it('idempotency markers and receipt fingerprints are create-only', async () => {
    const db = member(env, 'alice');
    await assertSucceeds(setDoc(doc(db, 'households/main/applied/op1'), { type: 'adjust', at: 1 }));
    await assertFails(setDoc(doc(db, 'households/main/applied/op1'), { type: 'adjust', at: 2 }));
    await assertSucceeds(setDoc(doc(db, 'households/main/receipts/fp1'), { sessionId: 's1' }));
    await assertFails(setDoc(doc(db, 'households/main/receipts/fp1'), { sessionId: 's2' }));
  });
  it('a completed session cannot be rewritten with different purchase data', async () => {
    const db = member(env, 'alice');
    const s = { id: 's1', date: '2026-11-28', at: 1, store: 'אושר עד', kind: 'major', totalAgorot: 10000, items: [], categorySpend: {}, unattributedDiscount: 0, receiptFingerprints: [], completedBy: 'alice', completedByName: 'A' };
    await assertSucceeds(setDoc(doc(db, 'households/main/sessions/s1'), s));
    await assertFails(setDoc(doc(db, 'households/main/sessions/s1'), { ...s, at: 2 }));
    await assertSucceeds(updateDoc(doc(db, 'households/main/sessions/s1'), { totalAgorot: 12000 }));
  });
  it('shopping rows must be keyed by product id with a positive quantity', async () => {
    const db = member(env, 'alice');
    const item = { id: 'p1', productId: 'p1', desiredQty: 2, unit: 'מגש', note: '', purchased: false, purchasedQty: null, addedBy: 'alice', createdAt: 1, updatedAt: 1 };
    await assertSucceeds(setDoc(doc(db, 'households/main/shopping/p1'), item));
    await assertFails(setDoc(doc(db, 'households/main/shopping/p2'), item));
    await assertFails(setDoc(doc(db, 'households/main/shopping/p1'), { ...item, desiredQty: 0 }));
  });
});
